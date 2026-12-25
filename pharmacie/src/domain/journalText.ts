// Analyse d'une page de cahier de caisse écrite à la main (texte issu de l'OCR ou saisi).
// Formats acceptés, par exemple :
//   « Paracétamol 2 plq 1000 »   « 2 Amoxi 3000 »   « Doliprane x2 = 2 500 F »   « Total 45 500 »
import type { Product, UnitType } from './types'
import { normalize, similarity } from './rules'

export interface JournalParsedLine {
  raw: string; name: string; qty: number; amount: number; unitHint?: UnitType
  /** 0..1 : faible si la quantité a été supposée ou si le texte est court / douteux */
  confidence: number
}
export interface JournalParsed { date?: string; declaredTotal?: number; lines: JournalParsedLine[]; ignored: string[] }

const UNIT_WORDS: [RegExp, UnitType][] = [
  [/^(p[l1i][qga9]|plaq|plaquette|plaquettes|pl|blister|bl)\.?$/i, 'blister'],
  [/^(bte|btes|boite|boites|boîte|boîtes|bt|b)\.?$/i, 'box'],
  [/^(cp|cps|comp|comprime|comprimé|comprimés|ces|u|unite|unité|unités|ampoule|amp|fl|flacon|flacons|tube|sachet|sach)\.?$/i, 'unit'],
]
const unitOf = (w: string) => UNIT_WORDS.find(([re]) => re.test(w))?.[1]

/** « 2 500 », « 2.500 », « 2,500 », « 2500F » → 2500 ; « 12,5 » → 12.5 */
function num(raw: string): number {
  const t = raw.replace(/f(c)?$/i, '')
  if (/^\d{1,3}([ .,]\d{3})+$/.test(t)) return Number(t.replace(/[ .,]/g, ''))
  return Number(t.replace(',', '.'))
}

interface Tok { text: string; value?: number; unit?: UnitType; mult?: boolean }

function tokenize(line: string): Tok[] {
  // regroupe les milliers séparés par un espace : « 2 500 » → « 2500 »
  const l = line
    .replace(/([A-Za-zÀ-ÿ])[-–]+(?=[\d!|])/g, '$1 ') // « Quinine-4 » → « Quinine 4 »
    .replace(/(\d)\s(?=\d{3}(?!\d))/g, '$1')
    .replace(/[=:;|_]+/g, ' ')
    .replace(/(\d)\s*(f|fc|cdf)\b\.?/gi, '$1 ')
    .replace(/([x×*])\s*(\d)/gi, ' $1$2')
  return l.split(/\s+/).filter(Boolean).map((w0) => {
    // Confusions fréquentes de la lecture d'écriture : « l », « I », « | », « ! » pour 1 ; « O » pour 0
    const w = /^[\dlI|!Oo.,x×*]+$/.test(w0) && /\d/.test(w0) ? w0.replace(/[lI|!]/g, '1').replace(/[Oo]/g, '0') : /^[lI|!]$/.test(w0) ? '1' : w0
    const mult = /^[x×*]\d+$/i.test(w)
    const n = w.replace(/^[x×*]/i, '')
    if (/^\d{1,7}([.,]\d{1,3})*$/.test(n)) return { text: w, value: num(n), mult }
    const qu = w.match(/^(\d{1,3})(p[l1i][qga9]|plaq|bte|boite|cp|comp|ces|fl|amp|u)$/i) // « 2plq »
    if (qu) return { text: w, value: Number(qu[1]), unit: unitOf(qu[2]) }
    return { text: w, unit: unitOf(w) }
  })
}

export function parseJournalLine(raw: string): JournalParsedLine | null {
  const toks = tokenize(raw.trim())
  const nums = toks.map((t, i) => ({ t, i })).filter((x) => x.t.value !== undefined)
  if (nums.length === 0) return null
  const amountTok = nums[nums.length - 1]
  if (!(amountTok.t.value! >= 50)) return null // un montant en FC est au moins 50
  let qtyIdx = -1
  let unitHint: UnitType | undefined
  // 1) « x2 »  2) nombre suivi d'une unité (« 2 plq », « 2plq »)  3) nombre en tête de ligne  4) avant-dernier nombre ≤ 100
  const mult = nums.find((x) => x.t.mult && x !== amountTok)
  if (mult) qtyIdx = mult.i
  if (qtyIdx < 0) {
    const withUnit = nums.find((x) => x !== amountTok && (x.t.unit || toks[x.i + 1]?.unit) && x.t.value! <= 500)
    if (withUnit) { qtyIdx = withUnit.i; unitHint = withUnit.t.unit ?? toks[withUnit.i + 1]?.unit }
  }
  if (qtyIdx < 0 && nums[0] !== amountTok && nums[0].i === 0 && nums[0].t.value! <= 500) qtyIdx = 0
  if (qtyIdx < 0 && nums.length >= 2) {
    const prev = nums[nums.length - 2]
    if (prev.t.value! <= 100 && Number.isInteger(prev.t.value)) qtyIdx = prev.i
  }
  if (!unitHint && qtyIdx >= 0) unitHint = toks[qtyIdx + 1]?.unit
  const qty = qtyIdx >= 0 ? toks[qtyIdx].value! : 1
  const skip = new Set([amountTok.i, qtyIdx])
  if (qtyIdx >= 0 && toks[qtyIdx + 1]?.unit && toks[qtyIdx + 1].value === undefined) skip.add(qtyIdx + 1)
  const name = toks.filter((_, i) => !skip.has(i)).map((t) => t.text).join(' ')
    .replace(/^[-–—•.,)\]]+|[-–—•.,(]+$/g, '').replace(/\s{2,}/g, ' ').trim()
  const letters = name.replace(/[^A-Za-zÀ-ÿ]/g, '').length
  if (letters < 2) return null
  let confidence = 0.9
  if (qtyIdx < 0) confidence -= 0.25
  if (letters < 4) confidence -= 0.3
  if (!Number.isInteger(qty) || qty <= 0) confidence -= 0.4
  return { raw: raw.trim(), name, qty: Math.max(1, Math.round(qty)), amount: amountTok.t.value!, unitHint, confidence: Math.max(0.1, confidence) }
}

const MONTHS: Record<string, number> = { janv: 1, jan: 1, fev: 2, fevr: 2, mars: 3, mar: 3, avr: 4, avril: 4, mai: 5, juin: 6, juil: 7, aout: 8, sept: 9, sep: 9, oct: 10, nov: 11, dec: 12 }

export function detectJournalDate(text: string, year = new Date().getFullYear()): string | undefined {
  const m = text.match(/\b(\d{1,2})\s*[/.-]\s*(\d{1,2})(?:\s*[/.-]\s*(\d{2,4}))?\b/)
  if (m) {
    const d = Number(m[1]), mo = Number(m[2])
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : year
    if (d >= 1 && d <= 31 && mo >= 1 && mo <= 12) return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  const w = normalize(text).match(/\b(\d{1,2})\s+(janv?|fevr?|mars?|avr(?:il)?|mai|juin|juil|aout|sept?|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?/)
  if (w) return `${w[3] ?? year}-${String(MONTHS[w[2]]).padStart(2, '0')}-${w[1].padStart(2, '0')}`
  return undefined
}

export function parseJournal(text: string): JournalParsed {
  const res: JournalParsed = { lines: [], ignored: [] }
  for (const raw of text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean)) {
    const n = normalize(raw)
    if (/\b(total|tot|recette|somme|caisse)\b/.test(n)) {
      // Total : tous les chiffres après le mot (« Total 45 500 », « Total} I1700 »)
      const after = raw.replace(/^.*?(total|tot|recette|somme|caisse)\W*/i, '').replace(/[lI|!]/g, '1').replace(/[Oo]/g, '0').replace(/(f|fc|cdf)\.?\s*$/i, '')
      const digits = after.replace(/[.,]\d{1,2}$/, '').replace(/\D/g, '')
      if (digits) res.declaredTotal = Number(digits)
      continue
    }
    // Ligne de date (« Lundi 07/12/2026 », « 7 déc ») : une date et rien d'autre à vendre
    const dateRe = /\b\d{1,2}\s*[/.-]\s*\d{1,2}(\s*[/.-]\s*\d{2,4})?\b/
    if (!res.date && detectJournalDate(raw) && !parseJournalLine(raw.replace(dateRe, ' '))) { res.date = detectJournalDate(raw); continue }
    const l = parseJournalLine(raw)
    if (l) res.lines.push(l)
    else if (raw.replace(/[^A-Za-z0-9]/g, '').length > 2) res.ignored.push(raw)
  }
  return res
}

/** Rapproche un nom écrit à la main d'un produit du catalogue (abréviations comprises : « Amoxi » → Amoxicilline). */
export function matchProduct(products: Product[], written: string): { product?: Product; score: number } {
  products = products.filter((p) => !p.deletedAt)
  const w = normalize(written).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!w) return { score: 0 }
  const first = w.split(' ')[0]
  let best: { product?: Product; score: number } = { score: 0 }
  for (const p of products) {
    if (!p.active) continue
    const names = [p.name, `${p.name} ${p.dosage}`, ...p.aliases].map((x) => normalize(x).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim())
    let sc = Math.max(...names.map((n) => similarity(n, w)))
    if (names.some((n) => n === w)) sc = 1
    else if (first.length >= 4 && names.some((n) => n.split(' ').some((x) => x.startsWith(first)))) sc = Math.max(sc, 0.72)
    // le dosage écrit (« 500 ») départage les variantes
    const dose = w.match(/\b(\d{2,4})\b/)?.[1]
    if (dose && normalize(`${p.name} ${p.dosage}`).includes(dose)) sc += 0.08
    if (sc > best.score) best = { product: p, score: Math.min(1, sc) }
  }
  return best
}

const NUMBER_WORDS: Record<string, number> = {
  un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10,
  onze: 11, douze: 12, quinze: 15, vingt: 20, trente: 30,
}

/**
 * Recherche à la caisse avec quantité tapée :
 * « 2 paracétamol », « paracetamol x3 », « deux plaquettes d'amoxi », « 3 bte doliprane ».
 * Un nombre collé à un mot de dosage (« 500 mg ») reste dans la recherche.
 */
export function parseSaleQuery(q: string): { text: string; qty: number; unit?: UnitType } {
  const words = q.trim().split(/\s+/).filter(Boolean)
  let qty = 1, unit: UnitType | undefined
  const rest: string[] = []
  words.forEach((w0, i) => {
    const w = w0.toLowerCase().replace(/^(d'|de)$/, '')
    if (!w) return
    const next = words[i + 1]?.toLowerCase() ?? ''
    const isDose = /^(mg|g|ml|mcg|µg|ui|%)$/.test(next) || /^\d+(mg|g|ml|mcg|ui)$/.test(w)
    const n = /^[x×*]\d{1,3}$/.test(w) ? Number(w.slice(1)) : /^\d{1,3}$/.test(w) && !isDose && rest.length === 0 && qty === 1 ? Number(w) : NUMBER_WORDS[w] && rest.length === 0 && qty === 1 ? NUMBER_WORDS[w] : NaN
    if (n > 0 && !(i > 0 && /^\d/.test(w) && !/^[x×*]/.test(w) && rest.length > 0)) { qty = n; return }
    const u = unitOf(w.replace(/s$/, '')) ?? unitOf(w)
    if (u && !unit && (rest.length === 0 || qty > 1)) { unit = u; return }
    if (/^(d|de|des)$/.test(w)) return
    rest.push(w0.replace(/^d'/i, ''))
  })
  return { text: rest.join(' '), qty, unit }
}
