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

/** Deux montants qui ne diffèrent que d'un chiffre (même nombre de chiffres). */
export function oneDigitOff(a: number, b: number): boolean {
  const x = String(Math.round(a * 100)), y = String(Math.round(b * 100))
  if (x.length !== y.length || x.length < 4) return false
  let d = 0
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) d++
  return d === 1
}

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
  // Un seul chiffre mal lu (8 lu 5, 0 lu 6…) : qté × prix et total ne diffèrent que d'un chiffre → on garde le calcul.
  for (let k = toks.length - 1; k >= 2; k--) {
    const pt = toks[k], pu = toks[k - 1]
    for (let i = k - 2; i >= 0; i--) {
      const q = toks[i]
      if (!Number.isInteger(q.value) || q.value <= 0 || q.value > 1000 || q.decimals || !(pu.value > 0)) continue
      const name = cleanName(line.slice(0, q.start)).replace(/^\d{1,2}\s+(?=[A-Za-z])/, '').replace(/(\s+\d{1,3})+$/, '')
      if (oneDigitOff(q.value * pu.value, pt.value)) return { qty: q.value, unitPrice: pu.value, total: Math.round(q.value * pu.value * 100) / 100, name, derived: true }
      const pu2 = pt.value / q.value
      if (Math.abs(pu2 * 100 - Math.round(pu2 * 100)) < 1e-6 && oneDigitOff(pu2, pu.value)) return { qty: q.value, unitPrice: pu2, total: pt.value, name, derived: true }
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

/**
 * Fusionne plusieurs lectures OCR d'une même page par vote.
 * Deux lignes de lectures différentes qui ont le même total (aux zéros près : « 3860 » / « 3860000 ») désignent
 * la même ligne du tableau ; on garde la variante la plus souvent lue et la plus plausible. Une ligne n'est
 * comptée deux fois que si une même lecture l'a vue deux fois. Le nom retenu est le plus lisible.
 */
export function mergeReadings(texts: string[], extra: ParsedLine[] = []): ParsedLine[] {
  const readings = [...texts.map(parsePage), extra].filter((r) => r.length)
  const sig = (v: number) => String(Math.round(v * 100)).replace(/0+$/, '')
  const all = readings.flat()
  const logs = all.map((l) => Math.log10(Math.max(1, l.total ?? l.qty * l.unitPrice))).sort((a, b) => a - b)
  const medLog = logs[Math.floor(logs.length / 2)] ?? 3
  interface Group { key: string; mult: number; variants: Map<string, { line: ParsedLine; votes: number; mult: number; names: string[]; first: number }>; first: number }
  const groups = new Map<string, Group>()
  let order = 0
  readings.forEach((lines) => {
    const inThis = new Map<string, number>(), vIn = new Map<string, number>()
    const votedHere = new Set<string>()
    for (const l of lines) {
      const g0 = sig(l.total ?? l.qty * l.unitPrice)
      const g = groups.get(g0) ?? { key: g0, mult: 0, variants: new Map(), first: order++ }
      groups.set(g0, g)
      const n = (inThis.get(g0) ?? 0) + 1
      inThis.set(g0, n)
      g.mult = Math.max(g.mult, n)
      const vk = `${l.qty}|${l.unitPrice}|${l.total}`
      const v = g.variants.get(vk) ?? { line: { ...l }, votes: 0, mult: 0, names: [], first: order++ }
      g.variants.set(vk, v)
      if (!votedHere.has(vk)) { v.votes++; votedHere.add(vk) }
      const vn = (vIn.get(vk) ?? 0) + 1
      vIn.set(vk, vn)
      v.mult = Math.max(v.mult, vn)
      v.names.push(l.name)
      v.line.confidence = Math.max(v.line.confidence, l.confidence)
    }
  })
  const letters = (s: string) => s.replace(/[^A-Z]/g, '').length
  const plausible = (l: ParsedLine) => (l.qty > 500 ? -1 : 0) + (Math.abs(Math.log10(Math.max(1, l.total ?? 0)) - medLog) > 2.4 ? -1.5 : 0) + (l.confidence >= 0.85 ? 0.3 : 0)
  const out: ParsedLine[] = []
  for (const g of [...groups.values()].sort((a, b) => a.first - b.first)) {
    const ranked = [...g.variants.values()].sort((a, b) => (b.votes + plausible(b.line)) - (a.votes + plausible(a.line)) || a.first - b.first)
    const names = [...g.variants.values()].flatMap((v) => v.names).filter(Boolean)
    const freq = new Map<string, number>()
    for (const n of names) freq.set(n, (freq.get(n) ?? 0) + 1)
    const best = [...freq.entries()].sort((a, b) => b[1] - a[1] || letters(b[0]) - letters(a[0]))[0]?.[0] ?? ''
    const picked = ranked.flatMap((v) => Array<typeof v>(v.mult).fill(v)).slice(0, g.mult)
    for (const v of picked) {
      const own = [...v.names].filter(Boolean).sort((a, b) => letters(b) - letters(a))[0]
      const name = g.mult > 1 ? own ?? best : best
      const conf = Math.min(0.95, v.line.confidence + (v.votes > 1 ? 0.05 : 0) - (name ? 0 : 0.2))
      out.push({ ...v.line, name: name || 'ARTICLE ILLISIBLE', confidence: conf })
    }
  }
  return out
}

export type PageInput = string | { text: string; passes?: string[]; lines?: ParsedLine[] }
const allTexts = (p: PageInput) => (typeof p === 'string' ? [p] : p.passes?.length ? p.passes : [p.text])
const firstOf = <T>(texts: string[], f: (t: string) => T | undefined) => { for (const t of texts) { const v = f(t); if (v !== undefined) return v } return undefined }

/** Regroupe les pages d'un PDF en factures : une page sans en-tête continue la facture précédente. */
export function textToInvoices(pages: PageInput[], knownSuppliers: string[] = []): (Omit<ImportInvoice, 'lines'> & { pages: number[]; lines: ParsedLine[] })[] {
  const res: (Omit<ImportInvoice, 'lines'> & { pages: number[]; lines: ParsedLine[] })[] = []
  pages.forEach((page, idx) => {
    const texts = allTexts(page)
    const all = texts.join('\n')
    const number = firstOf(texts, detectNumber)
    const supplier = detectSupplier(all, knownSuppliers)
    const extra = typeof page === 'string' ? [] : page.lines ?? []
    const lines = texts.length > 1 || extra.length ? mergeReadings(texts, extra) : parsePage(texts[0])
    const prev = res[res.length - 1]
    const date = firstOf(texts, detectDate)
    const total = bestTotal(texts, lines)
    // Une page de suite n'a ni numéro, ni fournisseur, ni date (ou répète ceux de la facture en cours).
    const continuation = prev && (number ? number === prev.number : !date && (!supplier || supplier === prev.supplier))
    if (continuation) {
      for (const l of lines) if (!prev.lines.some((x) => x.name === l.name && x.qty === l.qty && x.unitPrice === l.unitPrice)) prev.lines.push(l)
      prev.pages.push(idx + 1)
      prev.declaredTotal ??= total
      return
    }
    if (!lines.length && !number) return
    res.push({
      supplier: supplier ?? 'Fournisseur à préciser', number: number ?? '', date: date ?? '', lines, pages: [idx + 1],
      declaredTotal: total, discountPct: /remise\s*5\s*%/i.test(all) ? 5 : undefined,
    })
  })
  return res
}

/** Total de la facture : parmi les lectures, celui qui correspond à la somme des lignes, sinon le premier lu. */
function bestTotal(texts: string[], lines: ParsedLine[]): number | undefined {
  const sum = lines.reduce((a, l) => a + l.qty * l.unitPrice, 0)
  const found = texts.map(detectTotal).filter((x): x is number => x !== undefined)
  return found.find((t) => Math.abs(t - sum) <= 1) ?? found[0]
}

/** Vrai quand les lectures d'une page suffisent : la somme des lignes retrouve le total imprimé (évite des lectures inutiles). */
export function pageComplete(texts: string[], table: ParsedLine[] = []): boolean {
  const lines = mergeReadings(texts, table)
  if (!lines.length) return false
  const sum = lines.reduce((a, l) => a + l.qty * l.unitPrice, 0)
  return texts.map(detectTotal).some((t) => t !== undefined && t > 0 && Math.abs(t - sum) <= Math.max(1, t * 0.0005))
}
