// Lecture d'un tableau de facture colonne par colonne.
// Sur une photo froissée avec des coches au stylo, l'OCR pleine page mélange les lignes. Ici :
// 1. on repère les colonnes de nombres (alignés à droite) grâce aux positions des mots lus ;
// 2. chaque colonne est relue seule, en bande étroite (fait par l'appelant) ;
// 3. on réassemble les lignes par leur hauteur : total ↔ prix ↔ quantité, contrôlés par qté × prix = total.
//    Quantité illisible (cochée) : déduite de total ÷ prix quand c'est un entier.
import { cleanSeparators, numberTokens, oneDigitOff, type ParsedLine } from './invoiceText'

export interface Box { text: string; x0: number; y0: number; x1: number; y1: number }
export interface Column { x0: number; x1: number; y0: number; y1: number; n: number; big: number }
export interface Cell { value: number; yc: number; h: number; decimals: boolean; raw: string; cands?: number[]; w?: number }

/**
 * Valeurs possibles d'un montant lu avec des débris devant (coche au stylo, chiffre de la colonne voisine) :
 * « 1030529.000 » → 529, 30529, 0529… La bonne est celle qui divise exactement le total de la ligne.
 * `dec3` : la facture écrit ses montants avec 3 décimales (« 529.000 »), même quand le point n'est pas lu.
 */
export function amountCandidates(raw: string, dec3 = false): number[] {
  const s = cleanSeparators(raw).replace(/[^\d.,]/g, '')
  let int = s, frac = ''
  const m = s.match(/^(.*?)[.,](\d{2,3})$/)
  if (m) { int = m[1]; frac = m[2] }
  int = int.replace(/[.,]/g, '')
  if (!m && dec3 && int.length > 3 && int.endsWith('000')) { frac = '000'; int = int.slice(0, -3) }
  const out: number[] = []
  for (let k = int.length; k >= 1; k--) {
    const d = int.slice(int.length - k)
    if (k > 1 && d.startsWith('0')) continue
    const v = Number(d + (frac ? '.' + frac : ''))
    if (v > 0 && !out.includes(v)) out.push(v)
  }
  return out
}

const yc = (b: Box) => (b.y0 + b.y1) / 2

/** Valeur d'un mot qui n'est qu'un nombre (« 1,850.000 », « 30 », « 6.930.000) »). */
export function wordNumber(text: string): { value: number; decimals: boolean } | undefined {
  const t = cleanSeparators(text).replace(/[)(}{!»«"'`’:;—–~-]+/g, ' ').trim()
  if (!/^\d[\d.,]*$/.test(t)) return undefined
  const tok = numberTokens(t)
  return tok.length === 1 && tok[0].start === 0 && tok[0].end === t.length ? { value: tok[0].value, decimals: tok[0].decimals } : undefined
}

/**
 * Colonnes de nombres : mots numériques regroupés par bord droit (tableaux alignés à droite).
 * Renvoie au plus les 3 colonnes les plus à droite qui partagent la zone du tableau (qté, prix, total).
 */
export function findNumberColumns(words: Box[], width: number): Column[] {
  const nums = words.filter((w) => wordNumber(w.text) !== undefined && w.x1 > width * 0.2)
  // histogramme des bords droits (les nombres d'un tableau sont alignés à droite), lissé
  const bin = Math.max(4, Math.round(width / 200))
  const nb = Math.ceil(width / bin) + 1
  const hist = new Float64Array(nb)
  for (const w of nums) hist[Math.min(nb - 1, Math.round(w.x1 / bin))]++
  const sm = hist.map((_, i) => { let s = 0; for (let k = -2; k <= 2; k++) s += hist[i + k] ?? 0; return s })
  const tol = width * 0.022
  const peaks: number[] = []
  const order = [...sm.keys()].filter((i) => sm[i] >= 3).sort((a, b) => sm[b] - sm[a])
  for (const i of order) if (peaks.every((p) => Math.abs(p - i * bin) > width * 0.05)) peaks.push(i * bin)
  const cols = peaks.map((px) => {
    const g = nums.filter((w) => Math.abs(w.x1 - px) <= tol)
    const xs1 = g.map((w) => w.x1).sort((a, b) => a - b)
    return {
      x0: Math.min(...g.map((w) => w.x0)), x1: xs1[Math.floor(xs1.length * 0.9)] ?? px,
      y0: Math.min(...g.map((w) => w.y0)), y1: Math.max(...g.map((w) => w.y1)), n: g.length,
      big: g.filter((w) => (wordNumber(w.text)?.value ?? 0) >= 100).length,
    }
  }).filter((c) => c.n >= 3).sort((a, b) => a.x1 - b.x1)
  // colonne des totaux : la plus à droite avec surtout de « gros » nombres
  const totals = [...cols].reverse().find((c) => c.big >= 3)
  if (!totals) return []
  const overlap = (c: Column) => Math.min(c.y1, totals.y1) - Math.max(c.y0, totals.y0) > (totals.y1 - totals.y0) * 0.3
  const before = (x: number) => cols.filter((c) => c.x1 < x - width * 0.03 && overlap(c))
  // prix : la colonne de montants la plus proche à gauche des totaux
  const prices = before(totals.x1).reverse().find((c) => c.big >= Math.max(3, totals.big * 0.4))
  if (!prices) return []
  // quantités : petits entiers, à gauche des prix
  const qty = before(prices.x1).reverse().find((c) => c.n >= 3 && c.n - c.big >= 3)
  return qty ? [qty, prices, totals] : [prices, totals]
}

/** Assemble les lignes à partir des colonnes relues (gauche → droite : [qté?], prix, total) et des mots pour les noms. */
export function assembleRows(cols: Cell[][], words: Box[], namesRight: number): ParsedLine[] {
  if (cols.length < 2) return []
  const totals = cols[cols.length - 1], prices = cols[cols.length - 2], qtys = cols.length >= 3 ? cols[0] : []
  const rowH = median(totals.map((c) => c.h)) || 30
  const near = (list: Cell[], y: number, used: Set<Cell>) => {
    let best: Cell | undefined, d = rowH * 0.7
    for (const c of list) if (!used.has(c) && Math.abs(c.yc - y) < d) { d = Math.abs(c.yc - y); best = c }
    return best
  }
  const usedP = new Set<Cell>(), usedQ = new Set<Cell>()
  const out: (ParsedLine & { y: number })[] = []
  for (const t of totals) {
    if (!(t.value >= 20)) continue
    const q = near(qtys, t.yc, new Set(usedQ))
    // prix candidats sur la même hauteur, du plus proche au plus loin ; on garde celui qui divise le total
    const ps = prices.filter((c) => !usedP.has(c) && Math.abs(c.yc - t.yc) < rowH * 0.8).sort((a, b) => Math.abs(a.yc - t.yc) - Math.abs(b.yc - t.yc))
    let hit: { p: Cell; pu: number; qty: number; conf: number } | undefined
    for (const p of ps) {
      for (const pu of p.cands ?? [p.value]) {
        // quantité 1 : prix = total, à un chiffre près
        if (oneDigitOff(pu, t.value) && (!q || q.value === 1)) { hit ??= { p, pu: t.value, qty: 1, conf: 0.7 }; continue }
        if (!(pu > 0) || pu > t.value) continue
        const ratio = t.value / pu, qn = Math.round(ratio)
        if (qn < 1 || qn > 1000 || !close(qn * pu, t.value)) continue
        if (q && q.value === qn) { hit = { p, pu, qty: qn, conf: 0.93 }; break }
        // un prix très court (« 10 ») qui divise par hasard : seulement s'il a été lu tel quel
        if (pu < 100 && pu !== p.value) continue
        hit ??= { p, pu, qty: qn, conf: pu === p.value ? 0.85 : 0.75 }
      }
      if (hit) break
    }
    // premier chiffre abîmé par une coche (1 lu 7, 4, 5…) : on essaie les 9 autres
    for (const p of hit ? [] : ps) {
      for (const pu0 of p.cands ?? [p.value]) {
        const s = String(pu0)
        if (pu0 < 100) continue
        for (let dgt = 1; dgt <= 9 && !hit; dgt++) {
          const pu = Number(String(dgt) + s.slice(1)), qn = Math.round(t.value / pu)
          if (pu === pu0 || qn < 1 || qn > 200 || !close(qn * pu, t.value)) continue
          if (!q || q.value === qn) hit = { p, pu, qty: qn, conf: 0.65 }
        }
        if (hit) break
      }
      if (hit) break
    }
    if (!hit) continue
    usedP.add(hit.p); if (q && q.value === hit.qty) usedQ.add(q)
    out.push({ name: '', qty: hit.qty, unitPrice: hit.pu, total: t.value, confidence: hit.conf, y: (t.yc + hit.p.yc) / 2 })
  }
  // noms : mots à gauche des colonnes de nombres, sur la même hauteur (pente locale corrigée)
  const left = words.filter((w) => w.x1 < namesRight && /[A-Za-z]{2,}/.test(w.text))
  for (const r of out) {
    const line = left.filter((w) => Math.abs(yc(w) - r.y) < rowH * 0.55).sort((a, b) => a.x0 - b.x0)
    r.name = line.map((w) => w.text).join(' ').replace(/[|[\]{}_]+/g, ' ').replace(/^\W*\d{1,2}\s+/, '').replace(/\s{2,}/g, ' ').trim().toUpperCase()
    if (r.name.replace(/[^A-Z]/g, '').length < 3) { r.name = ''; r.confidence -= 0.15 }
  }
  return out.map(({ y: _y, ...l }) => { void _y; return l })
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.6, Math.abs(b) * 0.0003)
function median(xs: number[]) { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0 }
