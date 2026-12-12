// Analyse du texte d'une facture (issu de l'OCR local ou d'un PDF texte).
// Principe : sur chaque ligne, on cherche trois nombres « quantité × prix = total ».
// Ce contrôle arithmétique rend la lecture fiable même quand l'OCR décale les colonnes.
import type { ImportInvoice, ImportLine } from '../data/importInvoices'


interface Tok { value: number; start: number; end: number; decimals: boolean }

/** Nombres isolés : « 1,346.000 », « 3 150,00 », « 9450 » (mais pas « 1GR » ni « 500MG »). */
export function numberTokens(line: string): Tok[] {
  const out: Tok[] = []
  line = cleanSeparators(line)
  const re = /(?<![\w.,/*+-])(\d{1,3}(?:[ ,]\d{3})+(?:\.\d+)?|\d{1,3}(?:[ .]\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?![\w%/*])/g
  for (const m of line.matchAll(re)) {
    const raw = m[1]
    out.push({ value: parseNumber(raw), start: m.index!, end: m.index! + raw.length, decimals: /[.,]\d{1,3}$/.test(raw) })
  }
  return out
}

export function parseNumber(raw: string): number {
  let t = raw.trim()
  if (/^\d{1,3}([.,]\d{3})*[.,]\d{3}$/.test(t) && /[.,]000$|[.,]\d{3}[.,]\d{3}$/.test(t) && /[.,]\d{3}[.,]\d{3}$/.test(t)) {
    // « 6.894.000 » ou « 6,894.000 » (format Sifa à 3 décimales lu par l'OCR)
    const parts = t.split(/[.,]/)
    return Number(parts.slice(0, -1).join('') + '.' + parts[parts.length - 1])
  }
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '') // 1,346.000
  else if (/^\d{1,3}( \d{3})+(,\d+)?$/.test(t)) t = t.replace(/ /g, '').replace(',', '.') // 1 346,00
  else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(t)) t = t.replace(/\./g, '').replace(',', '.') // 1.346,00
  else if (/^\d{1,3}( \d{3})+(\.\d+)?$/.test(t)) t = t.replace(/ /g, '')
  else t = t.replace(',', '.')
  return Number(t)
}

/** L'OCR lit les bordures de tableau comme « | _ [ ] { } » : on les remplace par des espaces (même longueur). */
export const cleanSeparators = (line: string) => line.replace(/[|_[\]{}¦]/g, ' ')

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(b) * 0.002)

function cleanName(s: string) {
  return s
    .replace(/\b(CDF|FC|Pc|PCS?)\b/gi, ' ')
    .replace(/^[\s|.:;,_~\-–—»«*#']+|[\s|.:;,_~\-–—»«*']+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export interface ParsedLine extends ImportLine { confidence: number }

/** Cherche « qté prix total » sur une ligne. Renvoie aussi le nom restant. */
export function parseLine(line: string): { qty: number; unitPrice: number; total: number; name: string; derived?: boolean } | null {
  line = cleanSeparators(line)
  const toks = numberTokens(line)
  if (toks.length < 2) return null
  // Le total est en principe le dernier nombre ; le prix, celui juste avant.
  for (let k = toks.length - 1; k >= 2; k--) {
    const pt = toks[k], pu = toks[k - 1]
    for (let i = k - 2; i >= 0; i--) {
      const q = toks[i]
      if (!Number.isInteger(q.value) || q.value <= 0 || q.value > 5000 || q.decimals) continue
      if (!close(q.value * pu.value, pt.value)) continue
      const before = line.slice(0, q.start)
      const between = line.slice(q.end, pu.start)
      // Quantité en tête (QTY | NOM | PRIX | TOTAL) ou juste avant le prix (NOM | QTE | PU | PT)
      let name = cleanName(between).length >= 3 && cleanName(before).replace(/^\d+$/, '').length < 2 ? between : before
      name = cleanName(name).replace(/^\d{1,2}\s+(?=[A-Za-z])/, '').replace(/(\s+\d{1,3})+$/, '') // n° de ligne Sifa, chiffres parasites
      return { qty: q.value, unitPrice: pu.value, total: pt.value, name }
    }
  }
  // Quantité illisible : on la déduit de total ÷ prix si le résultat est entier.
  const pt = toks[toks.length - 1], pu = toks[toks.length - 2]
  if (pu.value > 0 && pt.value >= pu.value && pu.decimals && pt.decimals) {
    const q = Math.round(pt.value / pu.value)
    if (q >= 1 && close(q * pu.value, pt.value)) {
      const name = cleanName(line.slice(0, pu.start)).replace(/(\s+\d{1,4})+$/, '').replace(/^\d{1,2}\s+(?=[A-Za-z])/, '')
      return { qty: q, unitPrice: pu.value, total: pt.value, name: name.replace(/[^A-Za-z]/g, '').length >= 3 ? cleanName(name) : '', derived: true }
    }
  }
  return null
}

/** Fournisseur reconnu d'après la liste des fournisseurs déjà enregistrés dans l'application. */
function detectSupplier(text: string, known: string[]): string | undefined {
  const up = text.toUpperCase().replace(/\s+/g, ' ')
  return [...known].sort((a, b) => b.length - a.length).find((k) => k.length > 3 && up.includes(k.toUpperCase()))
}

const MONTHS: Record<string, string> = { jan: '01', feb: '02', fev: '02', mar: '03', apr: '04', avr: '04', may: '05', mai: '05', jun: '06', jui: '07', jul: '07', aug: '08', aou: '08', sep: '09', oct: '10', nov: '11', dec: '12' }

export function detectDate(text: string): string | undefined {
  const iss = text.match(/\b(jan|feb|fev|mar|apr|avr|may|mai|jun|jul|aug|aou|sep|oct|nov|dec)[a-zéû]*\.?\s+(\d{1,2}),?\s+(20\d{2})/i)
  if (iss) return `${iss[3]}-${MONTHS[iss[1].toLowerCase()]}-${iss[2].padStart(2, '0')}`
  const m = text.match(/\b(\d{1,2})[/.-](\d{1,2})[/.-](20\d{2})\b/)
  if (m) {
    let d = Number(m[1]), mo = Number(m[2])
    // Les tickets de caisse avec heure AM/PM sont au format américain M/J/AAAA.
    if (/\d{1,2}:\d{2}(:\d{2})?\s*(AM|PM)\b/.test(text) && d <= 12) [d, mo] = [mo, d]
    if (mo > 12) [d, mo] = [mo, d]
    if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${m[3]}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return undefined
}

export function detectNumber(text: string): string | undefined {
  const pats = [
    /\b(INV\/[A-Z0-9+]+(?:\/[A-Z0-9]+){1,3})\b/i,
    /POS\s*TRANSACTION\s*\n?\s*([A-Z0-9]{6,10})\b/i,
    /Factur\w*\s*N[o°º]?\.?\s*[:.]?\s*([A-Z]{0,3}-?[A-Z]{0,3}-?\d{3,})/i,
    /Facture\s*:\s*([A-Z0-9/+-]{5,})/i,
    /\bN?o\.\s*:\s*([A-Z0-9-]{6,})/,
  ]
  for (const p of pats) { const m = text.match(p); if (m) return m[1].toUpperCase() }
  return undefined
}

export function detectTotal(text: string): number | undefined {
  const pats = [
    /Net\s*a\s*payer[^\d]*([\d][\d,. ]*\d)/i,
    /Total\s*[AÀ]\s*Payer\s*F?c?[^\d]*([\d][\d,. ]*\d)/i,
    /CDF\s*Net\s*Total[^\d]*([\d][\d,. ]*\d)/i,
    /^\s*Total\s*(?:CDF)?\s*:?\s*(?:CDF)?\s*([\d][\d,. ]*\d)\s*$/im,
    /Total\s*à\s*payer[^\d]*([\d][\d,. ]*\d)/i,
  ]
  for (const p of pats) { const m = text.match(p); if (m) { const n = parseNumber(m[1].replace(/\s+$/, '')); if (n > 0) return n } }
  return undefined
}

/** Analyse le texte d'une page. Les lignes « nom » seules (tickets Prince Pharma) sont rattachées à la ligne de chiffres suivante. */
export function parsePage(text: string): ParsedLine[] {
  const rows = text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean)
  const out: ParsedLine[] = []
  let pendingName = ''
  for (const r of rows) {
    const p = parseLine(r)
    if (!p) {
      const letters = r.replace(/[^A-Za-z]/g, '').length
      pendingName = letters >= 4 && !/total|remise|facture|client|caissier|date|page|payer|discount|articles|qte\b|produit|libelle/i.test(r) ? cleanName(r) : ''
      continue
    }
    let name = p.name
    if (name.replace(/[^A-Za-z]/g, '').length < 3 && pendingName) name = pendingName
    pendingName = ''
    if (!name) continue
    const conf = (name.replace(/[^A-Za-z]/g, '').length >= 4 ? 0.9 : 0.6) - (p.derived ? 0.2 : 0)
    out.push({ name: name.toUpperCase(), qty: p.qty, unitPrice: p.unitPrice, total: p.total, confidence: conf })
  }
  return out
}

/** Regroupe les pages d'un PDF en factures : une page sans en-tête continue la facture précédente. */
export function textToInvoices(pages: string[], knownSuppliers: string[] = []): (Omit<ImportInvoice, 'lines'> & { pages: number[]; lines: ParsedLine[] })[] {
  const res: (Omit<ImportInvoice, 'lines'> & { pages: number[]; lines: ParsedLine[] })[] = []
  pages.forEach((text, idx) => {
    const number = detectNumber(text)
    const supplier = detectSupplier(text, knownSuppliers)
    const lines = parsePage(text)
    const prev = res[res.length - 1]
    const date = detectDate(text)
    // Une page de suite n'a ni numéro, ni fournisseur, ni date (ou répète ceux de la facture en cours).
    const continuation = prev && (number ? number === prev.number : !date && (!supplier || supplier === prev.supplier))
    if (continuation) {
      for (const l of lines) if (!prev.lines.some((x) => x.name === l.name && x.qty === l.qty && x.unitPrice === l.unitPrice)) prev.lines.push(l)
      prev.pages.push(idx + 1)
      prev.declaredTotal ??= detectTotal(text)
      return
    }
    if (!lines.length && !number) return
    res.push({
      supplier: supplier ?? 'Fournisseur à préciser', number: number ?? '', date: date ?? '', lines, pages: [idx + 1],
      declaredTotal: detectTotal(text), discountPct: /remise\s*5\s*%/i.test(text) ? 5 : undefined,
    })
  })
  return res
}
