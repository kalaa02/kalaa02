// Reconnaissance intelligente des noms de produits pharmaceutiques.
// Les grossistes n'écrivent pas un même produit de la même façon :
//   « ERYTHROMICIN 250MG 10*10 CES » = « ERYTHROMYCINE 250MG B/10 CES »
//   « ANAFLAM 60ML SIROP » = « ANAFLAM SIROP 60M.L »
// On en tire un nom de base, les dosages, la forme et le conditionnement, pour :
//  - éviter les doublons à l'import (même produit = regroupé, cas douteux = à confirmer) ;
//  - une recherche qui tolère abréviations, fautes de frappe et variantes d'écriture.
import type { Product } from './types'

/** Formes galéniques : abréviations des grossistes → classe. */
const FORM_WORDS: Record<string, string> = {
  CES: 'cp', CE: 'cp', CP: 'cp', CPS: 'cp', CPR: 'cp', COMP: 'cp', COMPRIME: 'cp', COMPRIMES: 'cp', COMPRIMEES: 'cp', TAB: 'cp', TABS: 'cp', TABLET: 'cp', TABLETS: 'cp', DRAGEE: 'cp', DRAGEES: 'cp', EFF: 'cp',
  CAPS: 'gel', CAP: 'gel', CAPSULE: 'gel', CAPSULES: 'gel', GELULE: 'gel', GELULES: 'gel', SOFTGEL: 'gel',
  INJ: 'inj', INJECTION: 'inj', INJECTABLE: 'inj', INJECTABLES: 'inj', AMP: 'inj', AMPS: 'inj', AMPOULE: 'inj', AMPOULES: 'inj', VIAL: 'inj', VIALS: 'inj', IV: 'inj', IM: 'inj',
  SIROP: 'sir', SIROPS: 'sir', SYRUP: 'sir', SYR: 'sir', SP: 'sir', SUSP: 'sir', SUSPENSION: 'sir', TONIC: 'sir', TONIQUE: 'sir', ELIXIR: 'sir',
  SUPPO: 'sup', SUPPOS: 'sup', SUPP: 'sup', SUPPOSITOIRE: 'sup', SUPPOSITOIRES: 'sup',
  OV: 'ovu', OVULE: 'ovu', OVULES: 'ovu',
  CREME: 'cre', CREAM: 'cre', POMMADE: 'cre', PDE: 'cre', OINTMENT: 'cre', BAUME: 'cre',
  GOUTTE: 'gtt', GOUTTES: 'gtt', GTTE: 'gtt', GTTES: 'gtt', DROPS: 'gtt', COLLYRE: 'gtt', COLLYR: 'gtt',
  SACHET: 'sac', SACHETS: 'sac', POUDRE: 'sac', PDR: 'sac',
  SHAMPOO: 'sha', SHAMPOING: 'sha', SHAMPOOING: 'sha',
  LIQ: 'sol', LIQUIDE: 'sol', LIQUID: 'sol', SOLUTION: 'sol', SOL: 'sol', SPRAY: 'sol', LOTION: 'sol',
}
/** Libellé de forme utilisé dans la fiche produit, par classe. */
export const FORM_LABEL: Record<string, string> = {
  cp: 'Comprimé', gel: 'Gélule', inj: 'Injectable', sir: 'Sirop', sup: 'Suppositoire', ovu: 'Ovule',
  cre: 'Crème / pommade', gtt: 'Gouttes', sac: 'Sachet / poudre', sol: 'Solution',
}
/** Nom de l'unité de base par classe de forme. */
export const UNIT_NAME: Record<string, string> = { cp: 'comprimé', gel: 'gélule', inj: 'ampoule', sup: 'suppositoire', ovu: 'ovule', sac: 'sachet' }

/** Classe de forme d'après la forme saisie dans la fiche (« Comprimé », « Sirop / suspension »…). */
export function formClass(form: string): string {
  const w = canonText(form).split(' ')
  for (const x of w) if (FORM_WORDS[x]) return FORM_WORDS[x]
  if (/^GEL/.test(w[0] ?? '')) return 'gel'
  return ''
}

/** Mots sans valeur pour distinguer deux produits. */
const NOISE = new Set(['DE', 'DU', 'DES', 'LA', 'LE', 'LES', 'ET', 'EN', 'A', 'AU', 'POUR', 'AVEC', 'X', 'B', 'BTE', 'BOITE', 'BOX', 'PCE', 'PCES', 'PC', 'PCS', 'PIECE', 'PIECES', 'PICE', 'PLQ', 'PLAQ', 'PLAQUETTE', 'PLAQUETTES', 'FL', 'FLACON', 'FLACONS', 'TUBE', 'UNITE', 'NO', 'N', 'NR', 'NUM'])

/** Majuscules sans accents, ponctuation réduite. */
export function canonText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase()
    .replace(/M\.L\b/g, 'ML').replace(/\bGM\b/g, 'G')
    .replace(/[^A-Z0-9%.,/*+\-() ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Forme sonore d'un mot : ERYTHROMYCINE → ERITROMICIN, C-XONE → XON, AMOXYCILLINE → AMOXICILIN. */
export function phon(w: string): string {
  let x = w.toUpperCase().replace(/PH/g, 'F').replace(/TH/g, 'T').replace(/Y/g, 'I').replace(/CK/g, 'K').replace(/QU/g, 'K')
  x = x.replace(/(.)\1+/g, '$1')
  if (x.length > 3) x = x.replace(/E$/, '')
  return x
}

export interface NameInfo {
  /** mots du nom (forme sonore), sans forme ni conditionnement */
  words: string[]
  /** nom de base collé (« C-XON » = « CXON ») */
  base: string
  /** dosages et repères chiffrés normalisés : 500MG, 1000MG, 100ML, 5%, G24, B12… */
  specs: string[]
  /** classe de forme : cp, gel, inj, sir… ('' si inconnue) */
  form: string
  /** unités par boîte et par plaquette lues dans le nom (10*10 → 100 et 10 ; B/20 → 20) */
  perBox?: number
  perBlister?: number
  /** principe actif écrit entre parenthèses, ex. « C-XONE (CEFTRIAXON) » */
  ingredient?: string
  /** dosage lisible, ex. « 500 mg » */
  dosage: string
}

const DOSE_RE = /^(\d+(?:[.,]\d+)?)(MG|G|GR|MCG|UG|UI|IU|ML|L|CL|%|CM|MM|M)$/

function normDose(n: string, u: string): { spec: string; label: string } {
  const v = Number(n.replace(',', '.'))
  const unit = u === 'GR' ? 'G' : u === 'UG' ? 'MCG' : u === 'IU' ? 'UI' : u
  // 1 G = 1000 MG : « 1GR » et « 1000MG » sont le même dosage
  if (unit === 'G' && v < 50) return { spec: `${Math.round(v * 1000)}MG`, label: `${n.replace('.', ',')} g` }
  if (unit === 'L') return { spec: `${Math.round(v * 1000)}ML`, label: `${n} L` }
  if (unit === 'CL') return { spec: `${Math.round(v * 10)}ML`, label: `${n} cl` }
  return { spec: `${String(v)}${unit}`, label: `${n.replace('.', ',')} ${unit === '%' ? '%' : unit.toLowerCase()}`.replace(' %', ' %') }
}

/** Analyse d'un nom de produit tel qu'écrit sur une facture ou dans la fiche. */
export function analyzeName(raw: string): NameInfo {
  let t = ` ${canonText(raw)} `
  let perBox: number | undefined, perBlister: number | undefined, form = ''
  // Parenthèses d'abord : conditionnement (« (B/3 CES) ») gardé, principe actif mis à part, labo ou couleur ignorés
  let ingredient: string | undefined
  t = t.replace(/\(([^)]*)\)/g, (_m, inside: string) => {
    const x = inside.trim()
    if (/\bB ?[/*-] ?\d|\d ?(CES|CP|CAPS|AMP|SUPPO|OV|SACHET|ML|MG)\b/.test(x)) return ` ${x} `
    if (/[A-Z]{4,}/.test(x) && /(INE|OL|ON|ONE|AZOL|AZOLE|CINE|MYCIN|CILLIN|VIT|ATE|IDE|AINE|FENE?|AC)\b|\+/.test(x) && !/\b(AVEC|EAU|JAUNE|BLEU|ROUGE|VERT|VAGINAL)\b/.test(x)) ingredient ??= x
    return ' '
  })
  // Conditionnement « 10*10 », « 10 X 10 », « 10-10 », « 25*6 » (plaquettes × unités), pas une dimension (2.5X5M)
  t = t.replace(/ (\d{1,3}) ?[X*-] ?(\d{1,3})(?![\d.,]| ?(?:M|CM|MM|ML|MG|G)\b)/, (_m, a, b) => { perBox = Number(a) * Number(b); perBlister = Number(b); return ' ' })
  // « B/20 », « B10 », « B-30 », « B*30 », « B 30 », « BTE/10 »
  // (« B12 » sans séparateur n'est une boîte que suivi d'une forme : sinon c'est la vitamine B12)
  t = t.replace(/ (?:B|BT|BTE|BOITE)(?: ?[/*-] ?| )(\d{1,4})(?=\s|[A-Z])/, (_m, n) => { perBox ??= Number(n); return ' ' })
  t = t.replace(/ (?:B|BTE)(\d{1,4}) ?\/? ?(?=(CES|CP|CAPS|AMPS?|SUPPOS?|OV|OVULES?|SACHETS?|COMPRIMES|GELULES?|VIALS?)\b)/, (_m, n) => { perBox ??= Number(n); return ' ' })
  // « FL/50 ML » → volume ; « FL/1 » → un flacon
  t = t.replace(/ FL ?\/ ?(\d+) ?(ML)?\b/, (_m, n, ml) => (ml || Number(n) > 5 ? ` ${n}ML ` : ' '))
  // nombre collé à la forme : « 6CES », « 10 SUPPOS », « 10AMP », « 3 CES »
  t = t.replace(/ (\d{1,3}) ?(CES|CE|CP|CPS|COMPRIMES|CAPS|CAP|AMPS?|AMPOULES?|VIALS?|SUPPOS?|SUPP|OV|OVULES?|SACHETS?|GELULES?)\b/, (_m, n, f) => { perBox ??= Number(n); return ` ${f} ` })
  // « 1 PCE », « 1 PC », « B/1 PC »
  t = t.replace(/ \d+ ?(PCE|PCES|PC|PCS|PIECES?|PICE)\b/g, ' ')
  // dosage séparé : « 500 MG », « 1 G », « 60 ML »
  t = t.replace(/(\d+(?:[.,]\d+)?) (MG|G|GR|MCG|UI|ML|L|CL|%)\b/g, '$1$2')
  const words: string[] = [], specs: string[] = [], dosage: string[] = []
  for (let tok of t.split(/[\s/*+]+/)) {
    tok = tok.replace(/^[-.,]+|[-.,]+$/g, '')
    if (!tok) continue
    const d = tok.match(DOSE_RE)
    if (d) { const nd = normDose(d[1], d[2]); specs.push(nd.spec); if (!['CM', 'MM', 'M'].includes(d[2])) dosage.push(nd.label); continue }
    // repères alphanumériques : G24, B12, K1, NO-16 → spécifications (deux produits différents)
    const parts = tok.split('-').filter(Boolean)
    for (const p of parts) {
      if (FORM_WORDS[p]) { form ||= FORM_WORDS[p]; continue }
      if (/^\d+(?:[.,]\d+)?$/.test(p)) { specs.push(p.replace(',', '.')); continue }
      if (/\d/.test(p)) { specs.push(p.replace(/^NO/, '')); continue }
      if (NOISE.has(p) || p.length < 1) continue
      words.push(phon(p))
    }
  }
  if (perBox === 1) perBox = undefined
  // un mot de forme placé au début est aussi une forme (« PDE CAMPHRE ») ; « SPARADRAP 2.5X5M » reste un article
  return {
    words, base: words.join(''), specs: [...new Set(specs)].sort(), form, perBox, perBlister,
    ingredient: ingredient ? ingredient.replace(/\s+/g, ' ').toLowerCase().replace(/(^|[\s+])\p{L}/gu, (m) => m.toUpperCase()) : undefined,
    dosage: dosage.join(' + '),
  }
}

/** Analyse d'un produit du catalogue (nom + dosage + forme saisis séparément). */
export function analyzeProduct(p: Pick<Product, 'name' | 'dosage' | 'form'>): NameInfo {
  const a = analyzeName(`${p.name} ${p.dosage ?? ''}`)
  if (!a.form) a.form = formClass(p.form ?? '')
  return a
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i])

function lev(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      rowMin = Math.min(rowMin, cur[j])
    }
    if (rowMin > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

/** Deux mots se ressemblent : même forme sonore, abréviation (AMOXY → AMOXICILIN) ou une faute de frappe. */
export function wordsClose(a: string, b: string): boolean {
  if (a === b) return true
  const [s, l] = a.length <= b.length ? [a, b] : [b, a]
  if (s.length >= 4 && l.startsWith(s)) return true
  // une faute ; deux pour un mot long qui commence pareil (INDOMETACIN / INDOMETAZIN, mais pas AMOXICILIN / AMPICILIN)
  if (s.length >= 5) { const max = s.length >= 10 && a.slice(0, 4) === b.slice(0, 4) ? 2 : 1; return lev(a, b, max) <= max }
  return false
}

export type MatchLevel = 'sure' | 'maybe'

/**
 * Même produit ?
 *  - « sure » : même nom de base, mêmes dosages, même forme, même conditionnement (ou non précisé des deux côtés).
 *  - « maybe » : nom proche (abréviation, faute, mot en plus), dosages et forme compatibles → à confirmer.
 */
export function compareNames(a: NameInfo, b: NameInfo): MatchLevel | null {
  if (!a.base || !b.base) return null
  const formOk = !a.form || !b.form || a.form === b.form
  if (!formOk) return null
  const specsEq = sameSet(a.specs, b.specs)
  const specsOk = specsEq || !a.specs.length || !b.specs.length
  if (!specsOk) return null
  const baseEq = a.base === b.base || (a.base.length >= 6 && lev(a.base, b.base, 1) <= 1)
  const boxEq = a.perBox === b.perBox
  if (baseEq && specsEq && a.form === b.form && boxEq) return 'sure'
  // même nom, mêmes dosages, un seul côté précise la forme ou le conditionnement (« KETAMIN INJ » / « KETAMINE AMP INJ »)
  if (baseEq && specsEq && (a.form === b.form || !a.form || !b.form) && boxEq) return 'sure'
  const first = wordsClose(a.words[0] ?? '', b.words[0] ?? '')
  if (first && (baseEq || specsEq || a.words.length === 1 || b.words.length === 1)) return 'maybe'
  if (baseEq) return 'maybe'
  return null
}

export interface SimilarProduct { product: Product; level: MatchLevel }

/** Produit du catalogue correspondant à un nom écrit : d'abord « sûr », sinon le meilleur « probable ». */
export function findSimilarProduct(products: Product[], name: string, cache?: Map<string, NameInfo>): SimilarProduct | undefined {
  const a = analyzeName(name)
  let maybe: Product | undefined
  for (const p of products) {
    if (p.deletedAt || !p.active) continue
    const infos = [cache?.get(p.id) ?? analyzeProduct(p), ...p.aliases.map(analyzeName)]
    if (cache && !cache.has(p.id)) cache.set(p.id, infos[0])
    let best: MatchLevel | null = null
    for (const i of infos) { const l = compareNames(a, i); if (l === 'sure') { best = 'sure'; break } if (l) best = l }
    if (best === 'sure') return { product: p, level: 'sure' }
    if (best && !maybe) maybe = p
  }
  return maybe ? { product: maybe, level: 'maybe' } : undefined
}

// ---------- Recherche ----------

interface SearchTok { raw: string; ph: string; spec?: string; num?: string; form?: string }

function searchTokens(q: string): SearchTok[] {
  const t = canonText(q).replace(/(\d+(?:[.,]\d+)?) (MG|G|GR|MCG|UI|ML|L|%)\b/g, '$1$2')
  return t.split(/[\s/*+()-]+/).filter(Boolean).map((raw) => {
    const d = raw.match(DOSE_RE)
    if (d) return { raw, ph: raw, spec: normDose(d[1], d[2]).spec }
    if (/^\d+([.,]\d+)?$/.test(raw)) return { raw, ph: raw, num: raw.replace(',', '.') }
    return { raw, ph: phon(raw), form: FORM_WORDS[raw] }
  })
}

const hayCache = new WeakMap<object, { words: string[]; specs: string[]; nums: string[]; form: string; plain: string }>()

function hayOf(p: Product) {
  let h = hayCache.get(p)
  if (h) return h
  const texts = [`${p.name} ${p.dosage}`, ...p.aliases, p.activeIngredient ?? '']
  const words = new Set<string>(), specs = new Set<string>(), nums = new Set<string>()
  for (const x of texts) {
    const a = analyzeName(x)
    a.words.forEach((w) => words.add(w)); if (a.words.length > 1) words.add(a.base); a.specs.forEach((s) => { specs.add(s); const n = s.match(/^\d+(?:\.\d+)?/)?.[0]; if (n) nums.add(n) })
    if (a.ingredient) analyzeName(a.ingredient).words.forEach((w) => words.add(w))
  }
  // un dosage en grammes se cherche aussi en grammes (« 1 g » = 1000MG)
  for (const s of [...specs]) { const m = s.match(/^(\d+)MG$/); if (m && Number(m[1]) >= 1000) nums.add(String(Number(m[1]) / 1000)) }
  h = { words: [...words], specs: [...specs], nums: [...nums], form: analyzeProduct(p).form, plain: canonText(`${p.name} ${p.dosage} ${p.aliases.join(' ')} ${p.barcodes.join(' ')} ${p.activeIngredient ?? ''}`) }
  hayCache.set(p, h)
  return h
}

/**
 * Score de recherche d'un produit (0 = ne correspond pas). Tolère :
 * accents et majuscules, abréviations (« amox », « cp », « inj »), variantes (« erythromicin »),
 * une faute de frappe, le dosage écrit autrement (« 1g » = « 1000 mg », « 500 » = « 500mg »),
 * le principe actif et les autres noms (alias), l'ordre des mots.
 */
export function searchScore(p: Product, q: string): number {
  const toks = searchTokens(q)
  if (!toks.length) return 0
  const h = hayOf(p)
  let score = 0
  for (const t of toks) {
    if (t.spec) { if (h.specs.includes(t.spec)) score += 3; else if (h.plain.includes(t.raw)) score += 2; else return 0; continue }
    if (t.num) { if (h.nums.includes(t.num) || h.plain.includes(t.raw)) score += 2; else return 0; continue }
    if (t.form) { if (h.form === t.form || h.plain.includes(t.raw)) score += 1; else return 0; continue }
    if (h.plain.includes(t.raw)) { score += h.plain.startsWith(t.raw) ? 5 : 4; continue }
    let best = 0
    for (const w of h.words) {
      if (w === t.ph) { best = Math.max(best, 4); break }
      if (t.ph.length >= 2 && w.startsWith(t.ph)) best = Math.max(best, 3.5)
      else if (t.ph.length >= 4 && wordsClose(w, t.ph)) best = Math.max(best, 2.5)
    }
    if (!best) return 0
    score += best
  }
  return score
}

/** Produits correspondant à une recherche, les meilleurs d'abord. */
export function searchProducts<T extends Product>(products: T[], q: string): T[] {
  return products.map((p) => ({ p, sc: searchScore(p, q) })).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc || a.p.name.localeCompare(b.p.name)).map((x) => x.p)
}

/** Unités de vente d'un nouveau produit d'après son conditionnement lu dans le nom. */
export function unitsFromName(info: NameInfo): { units: Product['units']; unitName?: string } {
  const box = info.perBox && info.perBox > 1 && info.perBox <= 2000 ? info.perBox : 0
  if (!box) return { units: [{ unitType: 'box', factorToBaseUnit: 1, isDefaultSaleUnit: true }] }
  const bl = info.perBlister && info.perBlister > 1 && info.perBlister < box && box % info.perBlister === 0 ? info.perBlister : 0
  const units: Product['units'] = [{ unitType: 'box', factorToBaseUnit: box, isDefaultSaleUnit: false }]
  if (bl) units.push({ unitType: 'blister', factorToBaseUnit: bl, isDefaultSaleUnit: true })
  units.push({ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: !bl })
  return { units, unitName: UNIT_NAME[info.form] }
}

/** Prix de vente proposé = coût + marge, arrondi au-dessus (50 FC, ou 10 FC sous 500 FC). */
export function priceWithMargin(cost: number, marginPct: number): number {
  const p = cost * (1 + marginPct / 100)
  const step = p >= 500 ? 50 : 10
  return Math.ceil(p / step - 1e-9) * step
}

/**
 * Groupes de doublons probables dans le catalogue (même produit écrit autrement).
 * Rend, pour chaque produit concerné, le numéro de son groupe (les produits d'un groupe se suivent dans la liste).
 */
export function duplicateGroups(products: Product[]): Map<string, number> {
  const infos = products.map((p) => ({ p, a: analyzeProduct(p) }))
  // regroupement par premier mot (forme sonore, 4 lettres) pour ne pas tout comparer à tout
  const buckets = new Map<string, typeof infos>()
  for (const x of infos) { const k = (x.a.words[0] ?? '').slice(0, 4); if (!k) continue; const b = buckets.get(k) ?? []; b.push(x); buckets.set(k, b) }
  const parent = new Map<string, string>()
  const find = (id: string): string => { const q = parent.get(id); if (!q || q === id) return id; const r = find(q); parent.set(id, r); return r }
  for (const b of buckets.values()) {
    for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
      if (b[i].p.distinctFrom?.includes(b[j].p.id) || b[j].p.distinctFrom?.includes(b[i].p.id)) continue
      if (compareNames(b[i].a, b[j].a)) parent.set(find(b[j].p.id), find(b[i].p.id))
    }
  }
  const groups = new Map<string, string[]>()
  for (const x of infos) { const r = find(x.p.id); const g = groups.get(r) ?? []; g.push(x.p.id); groups.set(r, g) }
  const out = new Map<string, number>()
  let n = 0
  for (const g of groups.values()) { if (g.length < 2) continue; n++; for (const id of g) out.set(id, n) }
  return out
}
