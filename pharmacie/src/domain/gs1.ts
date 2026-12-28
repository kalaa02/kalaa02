// Lecture des codes GS1 imprimés sur les boîtes de médicaments (DataMatrix carré, GS1-128, QR GS1).
// Un tel code contient le code produit (GTIN, AI 01), la date de péremption (AI 17), le n° de lot (AI 10)
// et souvent un n° de série (AI 21). Un simple n° de lot, seul, ne permet PAS de connaître la péremption.
import type { Product } from './types'

export interface Gs1 { gtin?: string; expiry?: string; batch?: string; serial?: string; raw: string }

const GS = '\x1d'
// Longueur fixe (sans séparateur) des AI courants ; les autres sont variables et finissent par GS.
const FIXED: Record<string, number> = { '00': 18, '01': 14, '02': 14, '11': 6, '12': 6, '13': 6, '15': 6, '16': 6, '17': 6, '20': 2 }
const VAR = ['10', '21', '22', '30', '37', '90', '91', '92', '93', '94', '95', '96', '97', '98', '99', '240', '241', '250', '710', '711', '712', '713', '714', '715']

/** AAMMJJ → AAAA-MM-JJ ; JJ = 00 signifie « fin du mois ». */
export function gs1Date(v: string): string | undefined {
  if (!/^\d{6}$/.test(v)) return undefined
  const y = 2000 + Number(v.slice(0, 2)), m = Number(v.slice(2, 4))
  let d = Number(v.slice(4, 6))
  if (m < 1 || m > 12) return undefined
  if (d === 0) d = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Analyse un code lu. Renvoie null si ce n'est pas un code GS1 (EAN simple, QR quelconque). */
export function parseGs1(input: string): Gs1 | null {
  let s = input.trim().replace(/^\][A-Za-z]\d/, '') // identifiant de symbologie (]d2, ]C1, ]Q3)
  const out: Gs1 = { raw: input.trim() }
  // QR « GS1 Digital Link » : https://…/01/03400930000120/10/ABC/21/X?17=270331
  if (/^https?:\/\//i.test(s)) return parseDigitalLink(s, out)
  // QR en texte : « GTIN: … LOT: … EXP: 03/2027 »
  if (/\b(GTIN|EAN|LOT|BATCH|EXP|PER)\b/i.test(s) && /[\s:;|,]/.test(s)) return parseQrText(s, out)
  // Forme lisible : (01)03400930000120(17)270331(10)ABC
  if (/^\(\d{2,4}\)/.test(s)) {
    for (const m of s.matchAll(/\((\d{2,4})\)([^(]*)/g)) set(out, m[1], m[2].trim())
    return out.gtin || out.expiry ? out : null
  }
  if (!/^(01|02|17|10|21)\d/.test(s.replace(GS, '')) && !s.includes(GS)) return null
  if (s.startsWith(GS)) s = s.slice(1)
  let i = 0, guard = 0
  while (i < s.length && guard++ < 20) {
    const ai2 = s.slice(i, i + 2), ai3 = s.slice(i, i + 3)
    if (FIXED[ai2] !== undefined) {
      const len = FIXED[ai2]
      const v = s.slice(i + 2, i + 2 + len)
      if (v.length < len || !/^\d+$/.test(v)) break
      set(out, ai2, v); i += 2 + len
    } else {
      const ai = VAR.includes(ai3) ? ai3 : VAR.includes(ai2) ? ai2 : null
      if (!ai) break
      const start = i + ai.length
      let end = s.indexOf(GS, start)
      if (end < 0) end = s.length
      // Sans séparateur, un lot (10) peut être collé à la suite : on coupe avant un « 17 » / « 21 » plausible.
      let v = s.slice(start, end)
      if (end === s.length && (ai === '10' || ai === '21')) {
        const m = v.slice(1).search(/(17\d{6}(?:$|10|21))|(21[A-Za-z0-9]{4,20}$)/)
        if (m >= 0) { v = v.slice(0, m + 1); end = start + v.length }
      }
      set(out, ai, v.slice(0, 20)); i = end + (s[end] === GS ? 1 : 0)
    }
    if (s[i] === GS) i++
  }
  return out.gtin || out.expiry ? out : null
}

/** Lien GS1 Digital Link (QR des nouvelles boîtes) : paires « /AI/valeur » dans le chemin, et ?17=AAMMJJ. */
function parseDigitalLink(url: string, out: Gs1): Gs1 | null {
  let u: URL
  try { u = new URL(url) } catch { return null }
  const parts = u.pathname.split('/').filter(Boolean).map((x) => decodeURIComponent(x))
  const at = parts.findIndex((x, i) => (x === '01' || x === '02') && /^\d{8,14}$/.test(parts[i + 1] ?? ''))
  if (at < 0) return null
  for (let i = at; i + 1 < parts.length; i += 2) set(out, parts[i], parts[i + 1])
  out.gtin = out.gtin!.padStart(14, '0')
  u.searchParams.forEach((v, k) => { if (/^\d{2,4}$/.test(k)) set(out, k, v) })
  return out
}

/** QR texte libre avec étiquettes (GTIN/EAN, LOT/BATCH, EXP/PER). Renvoie null si rien d'utile. */
function parseQrText(s: string, out: Gs1): Gs1 | null {
  const gtin = s.match(/\b(?:GTIN|EAN|PC)\s*[:=#]?\s*(\d{8,14})\b/i)?.[1]
  const batch = s.match(/\b(?:LOT|BATCH|BN)\s*(?:N[O°.]?)?\s*[:=#]?\s*([A-Z0-9-]{3,20})\b/i)?.[1]
  const exp = s.match(/\b(?:EXP(?:IRY)?|PER(?:EMPTION)?)\b[^\n]{0,20}/i)?.[0]
  if (gtin) out.gtin = gtin.padStart(14, '0')
  if (batch) out.batch = batch
  if (exp) out.expiry = parseExpiryText(exp)
  return out.gtin || out.expiry ? out : null
}

function set(o: Gs1, ai: string, v: string) {
  if (ai === '01' || ai === '02') o.gtin = v
  else if (ai === '17') o.expiry = gs1Date(v)
  else if (ai === '15' && !o.expiry) o.expiry = gs1Date(v)
  else if (ai === '10') o.batch = v
  else if (ai === '21') o.serial = v
}

/** Clé de comparaison : un GTIN-14 « 0 + EAN-13 » vaut l'EAN-13 imprimé sous la barre. */
export const codeKey = (c: string) => { const t = c.trim(); return /^\d+$/.test(t) ? t.replace(/^0+/, '') : t.toUpperCase() }

/** Le code à enregistrer sur la fiche produit : le GTIN pour un code GS1 (le lot et la série changent à chaque boîte). */
export function productCode(raw: string): string {
  const g = parseGs1(raw)
  return g?.gtin ?? raw.trim()
}

/** Trouve le produit d'un code scanné (EAN, GTIN, DataMatrix GS1 complet ou code interne). */
export function findByCode<P extends Pick<Product, 'barcodes'>>(products: P[], raw: string): P | undefined {
  const t = raw.trim()
  if (!t) return undefined
  const exact = products.find((p) => p.barcodes.includes(t))
  if (exact) return exact
  const g = parseGs1(t)
  const keys = new Set([codeKey(t), ...(g?.gtin ? [codeKey(g.gtin)] : [])])
  return products.find((p) => p.barcodes.some((b) => b.trim() && keys.has(codeKey(productCode(b)))))
}

/** Une date lue sur l'emballage (« EXP 03/2027 », « EXP.: 2027-03 », « 31.03.27 »…), pour la saisie au clavier ou la photo. */
export function parseExpiryText(text: string): string | undefined {
  const t = text.toUpperCase().replace(/(?<=\d)O|O(?=\d)/g, '0')
  const after = t.match(/(?:EXP(?:IRY|\.|IRATION)?|PER(?:EMPTION)?|USE BY|BEST BEFORE|EXP\. DATE|EXPIRY DATE|DATE D'EXP)[^0-9A-Z]{0,6}([0-9A-Z./\- ]{4,14})/)
  const cands = after ? [after[1]] : [t]
  const MONTHS: Record<string, number> = { JAN: 1, FEB: 2, FEV: 2, MAR: 3, APR: 4, AVR: 4, MAY: 5, MAI: 5, JUN: 6, JUI: 7, JUL: 7, AUG: 8, AOU: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 }
  const end = (y: number, m: number, d?: number) => {
    if (y < 100) y += 2000
    if (m < 1 || m > 12 || y < 2000 || y > 2099) return undefined
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    const dd = d && d >= 1 && d <= last ? d : last
    return `${y}-${String(m).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
  }
  for (const c of cands) {
    let m = c.match(/\b(\d{1,2})[./\- ](\d{1,2})[./\- ](\d{2,4})\b/)
    if (m) return end(Number(m[3]), Number(m[2]), Number(m[1]))
    m = c.match(/\b(\d{4})[./\- ](\d{1,2})(?:[./\- ](\d{1,2}))?\b/)
    if (m) return end(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined)
    m = c.match(/\b(\d{1,2})[./\- ](\d{2,4})\b/)
    if (m) return end(Number(m[2]), Number(m[1]))
    m = c.match(/\b([A-Z]{3})[A-Z]*[./\- ]?(\d{2,4})\b/)
    if (m && MONTHS[m[1]]) return end(Number(m[2]), MONTHS[m[1]])
  }
  return undefined
}

/** Clé de contrôle des codes EAN-8 / EAN-13 / UPC-A / GTIN-14 : écarte une lecture erronée de la caméra. */
export function validGtin(code: string): boolean {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) return true // autre format : pas de clé connue
  const d = code.split('').map(Number), check = d.pop()!
  const sum = d.reverse().reduce((a, x, i) => a + x * (i % 2 === 0 ? 3 : 1), 0)
  return (10 - (sum % 10)) % 10 === check
}
