// Préparation des photos de factures avant l'OCR (fonctions pures sur des niveaux de gris, testables).
// Photos de téléphone : papier froissé, ombres, page penchée, bordures de tableau, coches au stylo.
// 1. redressement (angle estimé par profil de projection), 2. seuillage local (Bradley : chaque pixel
// comparé à la moyenne de son voisinage, insensible aux ombres), 3. effacement des longs traits du tableau.

export interface Gray { w: number; h: number; d: Uint8ClampedArray }

export function toGray(rgba: Uint8ClampedArray, w: number, h: number): Gray {
  const d = new Uint8ClampedArray(w * h)
  for (let i = 0, j = 0; i < d.length; i++, j += 4) d[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8
  return { w, h, d }
}

/** Seuil d'Otsu (histogramme global). */
export function otsu(g: Gray): number {
  const hist = new Float64Array(256)
  for (let i = 0; i < g.d.length; i++) hist[g.d[i]]++
  const n = g.d.length
  let sum = 0
  for (let t = 0; t < 256; t++) sum += t * hist[t]
  let sumB = 0, wB = 0, best = 0, th = 128
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue
    const wF = n - wB; if (!wF) break
    sumB += t * hist[t]
    const mB = sumB / wB, mF = (sum - sumB) / wF
    const v = wB * wF * (mB - mF) ** 2
    if (v > best) { best = v; th = t }
  }
  return th
}

/**
 * Angle (en degrés) qui aligne le mieux les lignes de texte à l'horizontale : on cherche la rotation
 * qui rend le profil horizontal des pixels sombres le plus « contrasté » (lignes nettes, interlignes vides).
 */
export function estimateSkew(g: Gray, maxDeg = 6): number {
  // image réduite (~900 px de large) pour aller vite
  const f = Math.max(1, Math.round(g.w / 900))
  const w = Math.floor(g.w / f), h = Math.floor(g.h / f)
  const small = new Uint8ClampedArray(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) small[y * w + x] = g.d[(y * f) * g.w + x * f]
  const th = otsu({ w, h, d: small })
  const xs: number[] = [], ys: number[] = []
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (small[y * w + x] <= th) { xs.push(x - w / 2); ys.push(y) }
  if (xs.length < 200) return 0
  const score = (deg: number) => {
    const a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a)
    const bins = new Float64Array(h * 2 + w)
    const off = w
    for (let i = 0; i < xs.length; i++) bins[Math.round(ys[i] * c - xs[i] * s) + off]++
    let v = 0
    for (let i = 1; i < bins.length; i++) { const dlt = bins[i] - bins[i - 1]; v += dlt * dlt }
    return v
  }
  let best = 0, bestV = -1
  for (let d = -maxDeg; d <= maxDeg + 1e-9; d += 0.5) { const v = score(d); if (v > bestV) { bestV = v; best = d } }
  const c0 = best
  for (let d = c0 - 0.5; d <= c0 + 0.5 + 1e-9; d += 0.1) { const v = score(d); if (v > bestV) { bestV = v; best = d } }
  return Math.round(best * 10) / 10
}

/** Seuillage local de Bradley-Roth : noir si le pixel est plus sombre de `t` % que la moyenne de sa fenêtre. */
export function adaptiveThreshold(g: Gray, win = Math.max(15, Math.round(g.w / 40)), t = 0.15): Gray {
  const { w, h, d } = g
  const W = w + 1
  const integ = new Uint32Array(W * (h + 1))
  for (let y = 0; y < h; y++) {
    let row = 0
    for (let x = 0; x < w; x++) { row += d[y * w + x]; integ[(y + 1) * W + x + 1] = integ[y * W + x + 1] + row }
  }
  const out = new Uint8ClampedArray(w * h)
  const r = win >> 1
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r)
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r)
      const n = (x1 - x0 + 1) * (y1 - y0 + 1)
      const sum = integ[(y1 + 1) * W + x1 + 1] - integ[y0 * W + x1 + 1] - integ[(y1 + 1) * W + x0] + integ[y0 * W + x0]
      out[y * w + x] = d[y * w + x] * n < sum * (1 - t) ? 0 : 255
    }
  }
  return { w, h, d: out }
}

/** Efface les longs traits horizontaux et verticaux (bordures de tableau) d'une image noir/blanc. */
export function removeLines(b: Gray, minH = Math.round(b.w / 10), minV = Math.round(b.h / 18)): Gray {
  const { w, h } = b
  const d = new Uint8ClampedArray(b.d)
  const erase: number[] = []
  for (let y = 0; y < h; y++) {
    let run = 0
    for (let x = 0; x <= w; x++) {
      const black = x < w && b.d[y * w + x] === 0
      if (black) run++
      else { if (run >= minH) for (let k = x - run; k < x; k++) erase.push(y * w + k); run = 0 }
    }
  }
  for (let x = 0; x < w; x++) {
    let run = 0
    for (let y = 0; y <= h; y++) {
      const black = y < h && b.d[y * w + x] === 0
      if (black) run++
      else { if (run >= minV) for (let k = y - run; k < y; k++) erase.push(k * w + x); run = 0 }
    }
  }
  for (const i of erase) d[i] = 255
  return { w, h, d }
}

/** Retire les points isolés (bruit de photocopie, grain du papier) : pixel noir sans voisin noir. */
export function despeckle(b: Gray): Gray {
  const { w, h } = b
  const d = new Uint8ClampedArray(b.d)
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x
    if (b.d[i] !== 0) continue
    let n = 0
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && b.d[i + dy * w + dx] === 0) n++
    if (n === 0) d[i] = 255
  }
  return { w, h, d }
}

/**
 * Nettoyage d'une petite case de tableau avant OCR : noir/blanc (Otsu), bordures effacées, puis on retire
 * les taches qui ne sont pas des caractères : fragments des lignes voisines (coupés par le haut ou le bas),
 * traits de stylo longs et fins (coches), poussières.
 */
export function cleanCell(g: Gray): Gray {
  const th = otsu(g)
  let b: Gray = { w: g.w, h: g.h, d: g.d.map((v) => (v <= th ? 0 : 255)) }
  b = removeLines(b, Math.round(g.w * 0.3), Math.round(g.h * 0.6))
  const { w, h } = b
  const d = new Uint8ClampedArray(b.d)
  const seen = new Uint8Array(w * h)
  const stack: number[] = []
  for (let s = 0; s < w * h; s++) {
    if (d[s] !== 0 || seen[s]) continue
    const pix: number[] = []
    let x0 = w, x1 = 0, y0 = h, y1 = 0
    stack.push(s); seen[s] = 1
    while (stack.length) {
      const i = stack.pop()!
      pix.push(i)
      const x = i % w, y = (i - x) / w
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        if (j < 0 || j >= w * h || seen[j] || d[j] !== 0) continue
        if ((j === i - 1 && x === 0) || (j === i + 1 && x === w - 1)) continue
        seen[j] = 1; stack.push(j)
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1
    const fill = pix.length / (bw * bh)
    const edge = (y0 === 0 || y1 === h - 1) && bh < h * 0.55
    const stroke = bw > bh * 3.5 && fill < 0.25 && bw > h * 0.8
    const dust = pix.length < Math.max(6, (h * h) / 900)
    if (edge || stroke || dust) for (const i of pix) d[i] = 255
  }
  return { w, h, d }
}
