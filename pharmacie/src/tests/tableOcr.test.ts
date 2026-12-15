import { describe, expect, it } from 'vitest'
import { amountCandidates, assembleRows, findNumberColumns, wordNumber, type Box, type Cell } from '../domain/tableOcr'
import { mergeReadings, oneDigitOff, pageComplete, parseLine } from '../domain/invoiceText'
import { adaptiveThreshold, cleanCell, estimateSkew, otsu, removeLines, type Gray } from '../utils/imageprep'

// Données synthétiques uniquement (aucune facture réelle).

describe('lecture des montants', () => {
  it('lit un mot-nombre', () => {
    expect(wordNumber('1,850.000')?.value).toBe(1850)
    expect(wordNumber('30')?.value).toBe(30)
    expect(wordNumber('ABC')).toBeUndefined()
  })
  it('propose les suffixes quand une coche précède le prix', () => {
    const c = amountCandidates('1030529.000')
    expect(c).toContain(529)
    expect(c).toContain(30529)
    expect(c).not.toContain(0)
  })
  it('3 décimales sans point lu', () => {
    expect(amountCandidates('529000', true)).toContain(529)
    expect(amountCandidates('529000', false)).toContain(529000)
  })
  it('un chiffre de différence', () => {
    expect(oneDigitOff(11090, 11098)).toBe(true)
    expect(oneDigitOff(11090, 21098)).toBe(false)
    expect(oneDigitOff(5, 6)).toBe(false) // trop court pour être sûr
  })
  it('corrige un total mal lu d’un chiffre', () => {
    const r = parseLine('DOLIPRANE 500MG 10 1850 18580')
    expect(r && { q: r.qty, pu: r.unitPrice, t: r.total }).toEqual({ q: 10, pu: 1850, t: 18500 })
  })
})

const box = (text: string, x1: number, y: number): Box => ({ text, x0: x1 - text.length * 12, x1, y0: y - 10, y1: y + 10 })

describe('tableau colonne par colonne', () => {
  const rows = [[10, 185], [5, 1386], [5, 759], [30, 529], [1, 3136]] as const
  const words: Box[] = rows.flatMap(([q, pu], i) => {
    const y = 300 + i * 40
    return [box('ARTICLE', 200, y), box(String(q), 600, y), box(`${pu}.000`, 800, y), box(`${q * pu}.000`, 1000, y)]
  })
  it('trouve qté, prix, total', () => {
    const cols = findNumberColumns(words, 1100)
    expect(cols).toHaveLength(3)
    expect(cols.map((c) => Math.round(c.x1 / 100))).toEqual([6, 8, 10])
  })
  it('assemble les lignes et déduit la quantité cochée', () => {
    const cell = (v: number, y: number, raw = String(v)): Cell => ({ value: v, yc: y, h: 20, decimals: false, raw, cands: amountCandidates(raw, true) })
    const qty = rows.map(([q], i) => cell(q, 300 + i * 40)).filter((_, i) => i !== 1) // 2e quantité illisible
    const pu = rows.map(([, p], i) => cell(p, 300 + i * 40, i === 3 ? `7${p}000` : `${p}000`)) // débris de coche devant 529
    const tot = rows.map(([q, p], i) => cell(q * p, 300 + i * 40))
    const names = rows.map((_, i) => box(`PRODUIT${i}`, 300, 300 + i * 40))
    const lines = assembleRows([qty, pu, tot], names, 500)
    expect(lines.map((l) => `${l.qty}x${l.unitPrice}=${l.total}`)).toEqual(rows.map(([q, p]) => `${q}x${p}=${q * p}`))
    expect(lines[0].name).toBe('PRODUIT0')
  })
})

describe('fusion des lectures', () => {
  it('vote : une variante d’échelle ne crée pas de ligne en plus', () => {
    const a = 'PARACETAMOL 10 1850 18500\nAMOXICILLINE 5 1386 6930'
    const b = 'PARACETAMOL 10 1850 18500\nAMOXICILLINE 5 1386000 6930000'
    const lines = mergeReadings([a, b, a])
    expect(lines).toHaveLength(2)
    expect(lines.find((l) => l.name.includes('AMOX'))?.unitPrice).toBe(1386)
  })
  it('garde deux lignes identiques vues dans une même lecture', () => {
    const a = 'COTON 3 1965 5895\nCOTON 3 1965 5895'
    expect(mergeReadings([a, a])).toHaveLength(2)
  })
  it('ligne du tableau sans nom', () => {
    const lines = mergeReadings([], [{ name: '', qty: 2, unitPrice: 100, total: 200, confidence: 0.8 }])
    expect(lines[0].name).toBe('ARTICLE ILLISIBLE')
    expect(lines[0].confidence).toBeLessThan(0.75)
  })
  it('page complète quand la somme retrouve le total', () => {
    expect(pageComplete(['PARACETAMOL 10 1850 18500\nAMOXICILLINE 5 1386 6930\nTOTAL 25430'])).toBe(true)
    expect(pageComplete(['PARACETAMOL 10 1850 18500\nTOTAL 25430'])).toBe(false)
  })
})

const img = (w: number, h: number, f: (x: number, y: number) => number): Gray => {
  const d = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[y * w + x] = f(x, y)
  return { w, h, d }
}

describe('préparation d’image', () => {
  it('seuil d’Otsu entre deux niveaux', () => {
    const t = otsu(img(40, 40, (x) => (x < 20 ? 40 : 220)))
    expect(t).toBeGreaterThanOrEqual(40)
    expect(t).toBeLessThan(220)
  })
  it('seuillage adaptatif malgré un dégradé', () => {
    const g = img(200, 100, (x, y) => (x % 20 < 3 && y > 30 && y < 70 ? 60 + x / 4 : 150 + x / 3))
    const b = adaptiveThreshold(g)
    expect(b.d[50 * 200 + 181]).toBe(0) // trait sombre côté clair
    expect(b.d[50 * 200 + 190]).toBe(255)
  })
  it('efface les règles du tableau et garde le texte', () => {
    const b = img(300, 400, (x, y) => (y === 50 || (x >= 100 && x < 106 && y >= 20 && y < 35) ? 0 : 255))
    const r = removeLines(b)
    expect(r.d[50 * 300 + 10]).toBe(255)
    expect(r.d[25 * 300 + 102]).toBe(0)
  })
  it('redressement : inclinaison estimée', () => {
    const slope = Math.tan((2 * Math.PI) / 180)
    const g = img(400, 300, (x, y) => (Math.round(y - x * slope) % 30 < 4 && x > 20 && x < 380 ? 0 : 255))
    expect(Math.abs(Math.abs(estimateSkew(g)) - 2)).toBeLessThan(0.6)
  })
  it('nettoyage de cellule : enlève une rayure longue et fine', () => {
    const g = img(200, 40, (x, y) => ((x >= 80 && x < 90 && y >= 10 && y < 30) || (y === 35 && x > 5 && x < 195) ? 0 : 255))
    const c = cleanCell(g)
    expect(c.d[35 * 200 + 10]).toBe(255)
    expect(c.d[15 * 200 + 85]).toBe(0)
  })
})
