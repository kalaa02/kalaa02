// Lecture locale et gratuite de factures : PDF (texte ou scanné) et photos.
// Tout est exécuté sur l'appareil (pdf.js + Tesseract) : aucune donnée n'est envoyée à un service payant.
// Les bibliothèques sont chargées à la demande pour ne pas alourdir l'application.
import { cleanSeparators, numberTokens, parsePage, type ParsedLine } from '../domain/invoiceText'
import { amountCandidates, assembleRows, findNumberColumns, wordNumber, type Box, type Cell } from '../domain/tableOcr'
import { adaptiveThreshold, cleanCell, despeckle, estimateSkew, removeLines, toGray } from './imageprep'

export interface PageText { page: number; text: string; thumb: string; ocr: boolean; confidence?: number; passes?: string[]; lines?: ParsedLine[] }
export type OnProgress = (message: string, ratio: number) => void

type TessWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>

async function makeWorker(onProgress: OnProgress, label: () => string): Promise<TessWorker> {
  const { createWorker } = await import('tesseract.js')
  const w = await createWorker('fra', 1, {
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress(`${label()} — lecture du texte`, m.progress)
      else if (/load|init/i.test(m.status)) onProgress('Préparation du lecteur (1re fois : téléchargement ~2 Mo)…', m.progress)
    },
  })
  // PSM 4 : une colonne de lignes de tailles variables — adapté aux tableaux de factures.
  await w.setParameters({ tessedit_pageseg_mode: '4' as never, preserve_interword_spaces: '1' })
  return w
}

/** Agrandissement (~300 dpi) + niveaux de gris : améliore nettement la lecture des photos de factures. */
function toCanvas(src: CanvasImageSource, w: number, h: number, targetWidth = 2500) {
  const scale = Math.min(3, targetWidth / w)
  const c = document.createElement('canvas')
  c.width = Math.round(w * scale); c.height = Math.round(h * scale)
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(src, 0, 0, c.width, c.height)
  const img = ctx.getImageData(0, 0, c.width, c.height), d = img.data
  for (let i = 0; i < d.length; i += 4) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    d[i] = d[i + 1] = d[i + 2] = g
  }
  ctx.putImageData(img, 0, 0)
  return c
}

function thumbOf(c: HTMLCanvasElement) {
  const t = document.createElement('canvas')
  const s = 700 / c.width
  t.width = 700; t.height = Math.round(c.height * s)
  t.getContext('2d')!.drawImage(c, 0, 0, t.width, t.height)
  return t.toDataURL('image/jpeg', 0.6)
}

async function loadImage(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

/** Reconstitue les lignes d'une page PDF « texte » à partir de la position des mots. */
function linesFromTextContent(items: { str: string; transform: number[] }[]) {
  const rows = new Map<number, { x: number; s: string }[]>()
  for (const it of items) {
    if (!it.str.trim()) continue
    const y = Math.round(it.transform[5] / 3) * 3
    const row = rows.get(y) ?? []
    row.push({ x: it.transform[4], s: it.str })
    rows.set(y, row)
  }
  return [...rows.entries()].sort((a, b) => b[0] - a[0]).map(([, r]) => r.sort((a, b) => a.x - b.x).map((x) => x.s).join('   ')).join('\n')
}

/** Une lecture = une version de l'image (noir/blanc nettoyé ou niveaux de gris) × un mode de découpage Tesseract. */
export interface Pass { img: 'bin' | 'gray'; psm: '4' | '6' | '11' }
// PSM 6 : bloc de texte uniforme (garde les lignes du tableau entières) ; PSM 4 : colonne de lignes de tailles variables.
export const PASSES: Pass[] = [{ img: 'bin', psm: '6' }, { img: 'gray', psm: '6' }, { img: 'bin', psm: '4' }, { img: 'gray', psm: '4' }]

export interface ReadOptions {
  /** Lectures à essayer, dans l'ordre (par défaut PASSES). */
  passes?: Pass[]
  /** Arrêt anticipé : renvoie vrai quand les lectures déjà faites suffisent (ex. total de la facture retrouvé). */
  done?: (texts: string[], table: ParsedLine[]) => boolean
  /** Lecture du tableau colonne par colonne (factures) : oui par défaut. */
  table?: boolean
}

/** Prépare une page : redressée, agrandie, en gris et en noir/blanc nettoyé (ombres, bordures, points). */
export function prepare(src: CanvasImageSource, w: number, h: number) {
  // recadrage sur le document (un ticket étroit au milieu d'une page A4 est agrandi d'autant)
  const c = contentBox(src, w, h)
  const scale = Math.min(4, 2400 / c.w)
  const W = Math.round(c.w * scale), H = Math.round(c.h * scale)
  const base = document.createElement('canvas')
  base.width = W; base.height = H
  const bctx = base.getContext('2d', { willReadFrequently: true })!
  bctx.imageSmoothingQuality = 'high'
  bctx.fillStyle = '#fff'; bctx.fillRect(0, 0, W, H)
  bctx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, W, H)
  const skew = estimateSkew(toGray(bctx.getImageData(0, 0, W, H).data, W, H))
  const gray = document.createElement('canvas')
  gray.width = W; gray.height = H
  const gctx = gray.getContext('2d', { willReadFrequently: true })!
  gctx.fillStyle = '#fff'; gctx.fillRect(0, 0, W, H)
  if (skew) { gctx.translate(W / 2, H / 2); gctx.rotate((-skew * Math.PI) / 180); gctx.translate(-W / 2, -H / 2) }
  gctx.drawImage(base, 0, 0)
  gctx.setTransform(1, 0, 0, 1, 0, 0)
  const img = gctx.getImageData(0, 0, W, H)
  const g = toGray(img.data, W, H)
  for (let i = 0, j = 0; i < g.d.length; i++, j += 4) img.data[j] = img.data[j + 1] = img.data[j + 2] = g.d[i]
  gctx.putImageData(img, 0, 0)
  let bin: HTMLCanvasElement | null = null
  const binary = () => {
    if (bin) return bin
    const b = despeckle(removeLines(adaptiveThreshold(g)))
    bin = document.createElement('canvas')
    bin.width = W; bin.height = H
    const ctx = bin.getContext('2d')!
    const out = ctx.createImageData(W, H)
    for (let i = 0, j = 0; i < b.d.length; i++, j += 4) { out.data[j] = out.data[j + 1] = out.data[j + 2] = b.d[i]; out.data[j + 3] = 255 }
    ctx.putImageData(out, 0, 0)
    return bin
  }
  return { gray, binary, skew, W, H }
}

/** Zone utile : là où se trouve l'encre (percentiles des pixels sombres), avec une marge. */
function contentBox(src: CanvasImageSource, w: number, h: number) {
  const f = Math.min(1, 700 / Math.max(w, h))
  const sw = Math.max(1, Math.round(w * f)), sh = Math.max(1, Math.round(h * f))
  const c = document.createElement('canvas')
  c.width = sw; c.height = sh
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, sw, sh)
  ctx.drawImage(src, 0, 0, sw, sh)
  const b = adaptiveThreshold(toGray(ctx.getImageData(0, 0, sw, sh).data, sw, sh), Math.max(15, Math.round(sw / 25)), 0.2)
  const xs: number[] = [], ys: number[] = []
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (b.d[y * sw + x] === 0) { xs.push(x); ys.push(y) }
  if (xs.length < 100) return { x: 0, y: 0, w, h }
  xs.sort((a, z) => a - z); ys.sort((a, z) => a - z)
  const q = (a: number[], p: number) => a[Math.min(a.length - 1, Math.floor(a.length * p))]
  const mx = sw * 0.04, my = sh * 0.03
  const x0 = Math.max(0, q(xs, 0.005) - mx), x1 = Math.min(sw, q(xs, 0.995) + mx)
  const y0 = Math.max(0, q(ys, 0.003) - my), y1 = Math.min(sh, q(ys, 0.997) + my)
  if ((x1 - x0) * (y1 - y0) > sw * sh * 0.85) return { x: 0, y: 0, w, h }
  return { x: x0 / f, y: y0 / f, w: (x1 - x0) / f, h: (y1 - y0) / f }
}

type Data = Awaited<ReturnType<TessWorker['recognize']>>['data']
export const wordsOf = (d: Data, dx = 0, dy = 0, k = 1): Box[] => {
  const out: Box[] = []
  for (const b of d.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words)
    out.push({ text: w.text, x0: w.bbox.x0 / k + dx, y0: w.bbox.y0 / k + dy, x1: w.bbox.x1 / k + dx, y1: w.bbox.y1 / k + dy })
  return out
}
const linesOf = (d: Data, dy = 0, k = 1): Box[] => {
  const out: Box[] = []
  for (const b of d.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines)
    out.push({ text: l.text.trim(), x0: l.bbox.x0 / k, y0: l.bbox.y0 / k + dy, x1: l.bbox.x1 / k, y1: l.bbox.y1 / k + dy })
  return out
}

/** Lecture du tableau colonne par colonne (voir domain/tableOcr). */
export const ocrDebug: { on: boolean; log: unknown[] } = { on: false, log: [] }

/** Lecture du tableau colonne par colonne (exportée pour les tests). */
export async function readTable(worker: TessWorker, img: HTMLCanvasElement, W: number, H: number, words: Box[], setPsm: (p: string) => Promise<void>, gray?: HTMLCanvasElement): Promise<ParsedLine[]> {
  await setPsm('11')
  await worker.setParameters({ tessedit_char_whitelist: '0123456789.,' })
  try {
    const nums = wordsOf((await worker.recognize(img, {}, { blocks: true })).data)
    const cols = findNumberColumns([...nums, ...words], W)
    if (ocrDebug.on) ocrDebug.log.push({ cols, nums: nums.map((x) => [x.text, Math.round(x.x1), Math.round(x.y0)]) })
    if (cols.length < 2) return []
    const hs = nums.filter((x) => wordNumber(x.text)).map((x) => x.y1 - x.y0).sort((a, z) => a - z)
    const rowH = hs[Math.floor(hs.length / 2)] || 30
    const y0 = Math.max(0, Math.min(...cols.map((c) => c.y0)) - rowH * 2), y1 = Math.min(H, Math.max(...cols.map((c) => c.y1)) + rowH * 2)
    const k = Math.max(1, Math.min(2.5, 45 / rowH))
    await setPsm('6')
    const cells: Cell[][] = []
    let dec3 = false
    for (let i = cols.length - 1; i >= 0; i--) {
      const left = i === 0 ? Math.max(0, cols[i].x0 - W * 0.03) : cols[i - 1].x1 + W * 0.004
      const right = Math.min(W, cols[i].x1 + W * 0.015)
      const strip = document.createElement('canvas')
      strip.width = Math.round((right - left) * k); strip.height = Math.round((y1 - y0) * k)
      const sctx = strip.getContext('2d')!
      sctx.fillStyle = '#fff'; sctx.fillRect(0, 0, strip.width, strip.height)
      sctx.drawImage(img, left, y0, right - left, y1 - y0, 0, 0, strip.width, strip.height)
      const lines = linesOf((await worker.recognize(strip, {}, { blocks: true })).data, y0, k)
      const isPrice = i === cols.length - 2
      cells.unshift(lines.flatMap((l) => {
        const toks = numberTokens(cleanSeparators(l.text))
        const tk = toks.sort((a, z) => (z.end - z.start) - (a.end - a.start))[0]
        if (ocrDebug.on) ocrDebug.log.push(['strip', i, l.text, Math.round(l.y0)])
        return tk ? [{ value: tk.value, decimals: tk.decimals, raw: l.text, yc: (l.y0 + l.y1) / 2, h: l.y1 - l.y0, w: (l.x1 - l.x0), cands: isPrice ? amountCandidates(l.text, dec3) : undefined }] : []
      }))
      // colonne des totaux lue en premier : montants à 3 décimales (« 1,850.000 ») ?
      if (i === cols.length - 1) dec3 = lines.filter((l) => /[.,]\d{3}\W*$/.test(l.text)).length >= Math.max(2, lines.length / 3)
    }
    // relecture case par case du prix, sur la hauteur de chaque total (gris et noir/blanc)
    const totalsCells = cells[cells.length - 1], priceCells = cells[cells.length - 2]
    const widths = totalsCells.map((c) => c.w ?? 0).filter((x) => x > 0).sort((a, z) => a - z)
    const wP = widths[Math.floor(widths.length * 0.75)] || W * 0.1
    const pc = cols[cols.length - 2]
    const right = Math.min(W, pc.x1 + W * 0.012), left = Math.max(0, pc.x1 - wP * 1.25)
    await setPsm('7')
    // lignes du tableau : hauteurs des totaux + des prix sans total en face
    const rows: { y: number; hasTotal: boolean }[] = totalsCells.filter((c) => c.value >= 20).map((c) => ({ y: c.yc, hasTotal: true }))
    for (const c of priceCells) if (c.value >= 20 && !rows.some((r) => Math.abs(r.y - c.yc) < rowH * 0.6)) rows.push({ y: c.yc, hasTotal: false })
    const tcol = cols[cols.length - 1]
    const tRight = Math.min(W, tcol.x1 + W * 0.012), tLeft = Math.max(pc.x1 + W * 0.004, tcol.x1 - wP * 1.25)
    const readCell = async (x0: number, x1: number, y: number, clean: boolean) => {
      const top = Math.max(0, y - rowH * 0.7), hh = Math.min(H - top, rowH * 1.4)
      const src = gray ?? img
      const kk = Math.max(1, Math.min(3, 50 / rowH))
      const cell = document.createElement('canvas')
      cell.width = Math.round((x1 - x0) * kk); cell.height = Math.round(hh * kk)
      const cctx = cell.getContext('2d', { willReadFrequently: true })!
      cctx.fillStyle = '#fff'; cctx.fillRect(0, 0, cell.width, cell.height)
      cctx.drawImage(clean ? src : img, x0, top, x1 - x0, hh, 0, 0, cell.width, cell.height)
      if (clean) {
        const id = cctx.getImageData(0, 0, cell.width, cell.height)
        const c = cleanCell(toGray(id.data, cell.width, cell.height))
        for (let i = 0, j = 0; i < c.d.length; i++, j += 4) id.data[j] = id.data[j + 1] = id.data[j + 2] = c.d[i]
        cctx.putImageData(id, 0, 0)
      }
      return (await worker.recognize(cell)).data.text.trim()
    }
    for (const row of rows) {
      if (!row.hasTotal) {
        for (const clean of [true, false]) {
          const tok = numberTokens(cleanSeparators(await readCell(tLeft, tRight, row.y, clean))).sort((a, z) => (z.end - z.start) - (a.end - a.start))[0]
          if (tok && tok.value >= 20) { totalsCells.push({ value: tok.value, decimals: tok.decimals, raw: '', yc: row.y, h: rowH }); break }
        }
      }
      const tc = { yc: row.y }
      for (const clean of [true, false]) {
        const text = await readCell(left, right, tc.yc, clean)
        if (ocrDebug.on) ocrDebug.log.push(['cell', Math.round(tc.yc), text])
        const cands = amountCandidates(text, dec3)
        if (cands.length) priceCells.push({ value: cands[0], decimals: true, raw: text, yc: tc.yc, h: rowH, cands })
      }
    }
    return assembleRows(cells, words, cols[0].x0 - W * 0.01)
  } finally {
    await worker.setParameters({ tessedit_char_whitelist: '' })
  }
}

/**
 * Lit des PDF (texte ou scannés) et des photos. Chaque page scannée est lue plusieurs fois (versions d'image × modes) :
 * `passes` garde toutes les lectures (l'analyse des factures les fusionne), `text` la meilleure selon `score`.
 */
export async function readInvoiceFiles(files: File[], onProgress: OnProgress, score: (text: string) => number = (t) => parsePage(t).length, opts: ReadOptions = {}): Promise<PageText[]> {
  const out: PageText[] = []
  const passes = opts.passes ?? PASSES
  let worker: TessWorker | null = null
  let label = ''
  let psm = ''
  const ocr = async (src: CanvasImageSource, w: number, h: number) => {
    worker ??= await makeWorker(onProgress, () => label)
    const w0 = worker
    const prep = prepare(src, w, h)
    const texts: string[] = []
    let best = { text: '', confidence: 0, score: -1 }
    let table: ParsedLine[] = []
    const setPsm = async (v: string) => { if (psm !== v) { await w0.setParameters({ tessedit_pageseg_mode: v as never }); psm = v } }
    const base = label
    const total = passes.length + (opts.table === false ? 0 : 1)
    for (let i = 0; i < passes.length; i++) {
      const p = passes[i]
      label = `${base} — lecture ${i + 1}/${total}`
      await setPsm(p.psm)
      const { data } = await w0.recognize(p.img === 'bin' ? prep.binary() : prep.gray, {}, { blocks: i === 0, text: true })
      texts.push(data.text)
      const sc = score(data.text)
      if (sc > best.score) best = { text: data.text, confidence: data.confidence / 100, score: sc }
      // après la 1re lecture : le tableau, colonne par colonne
      if (i === 0 && opts.table !== false) {
        label = `${base} — lecture du tableau`
        try { table = await readTable(w0, prep.binary(), prep.W, prep.H, wordsOf(data), setPsm, prep.gray) } catch (e) { console.warn('tableau', e) }
      }
      if (opts.done?.(texts, table)) break
    }
    label = base
    return { ...best, texts, table, thumb: thumbOf(prep.gray) }
  }
  try {
    for (const file of files) {
      if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
        const pdfjs = await import('pdfjs-dist')
        pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
        const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
        for (let i = 1; i <= doc.numPages; i++) {
          label = `${file.name} · page ${i}/${doc.numPages}`
          onProgress(label, 0)
          const page = await doc.getPage(i)
          const vp = page.getViewport({ scale: 1 })
          const raw = document.createElement('canvas')
          const scale = Math.min(4, 2400 / vp.width)
          const v2 = page.getViewport({ scale })
          raw.width = Math.round(v2.width); raw.height = Math.round(v2.height)
          await page.render({ canvas: raw, canvasContext: raw.getContext('2d')!, viewport: v2 }).promise
          const tc = await page.getTextContent()
          const text = linesFromTextContent(tc.items as { str: string; transform: number[] }[])
          if (text.replace(/[^A-Za-z0-9]/g, '').length > 80) {
            out.push({ page: out.length + 1, text, thumb: thumbOf(raw), ocr: false })
          } else {
            const r = await ocr(raw, raw.width, raw.height)
            out.push({ page: out.length + 1, text: r.text, passes: r.texts, lines: r.table, thumb: r.thumb, ocr: true, confidence: r.confidence })
          }
        }
      } else if (file.type.startsWith('image/')) {
        label = file.name
        onProgress(label, 0)
        const img = await loadImage(file)
        const r = await ocr(img, img.naturalWidth, img.naturalHeight)
        out.push({ page: out.length + 1, text: r.text, passes: r.texts, lines: r.table, thumb: r.thumb, ocr: true, confidence: r.confidence })
      }
    }
  } finally {
    await (worker as TessWorker | null)?.terminate()
  }
  return out
}

/** Texte d'une photo d'emballage (ex. la mention « EXP 03/2027 ») : mode « texte épars », plus adapté qu'à une facture. */
export async function readImageText(file: File, onProgress: OnProgress = () => {}): Promise<string> {
  const worker = await makeWorker(onProgress, () => 'Photo')
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '11' as never })
    const img = await loadImage(file)
    const c = toCanvas(img, img.naturalWidth, img.naturalHeight, 1800)
    const a = (await worker.recognize(c)).data.text
    return a
  } finally { await worker.terminate() }
}

/**
 * Texte d'une photo de boîte de médicament, pour remplir la fiche produit.
 * Léger pour les petits téléphones : image réduite (1 600 px max) en niveaux de gris, une seule langue,
 * deux lectures (texte épars puis bloc) et délai maximal : en cas d'échec, une erreur claire plutôt qu'un plantage.
 */
export async function readBoxPhoto(photo: Blob, onProgress: OnProgress = () => {}, timeoutMs = 120000): Promise<{ text: string; title: string }> {
  const [r] = await readBoxPhotos([photo], onProgress, timeoutMs)
  return r
}

/**
 * Plusieurs photos d'une même boîte (devant, côtés, rabat) lues l'une après l'autre avec un seul lecteur.
 * Pour chaque face : le texte, le plus gros texte (nom probable) et sa hauteur, pour choisir la face du nom.
 */
export async function readBoxPhotos(photos: Blob[], onProgress: OnProgress = () => {}, timeoutMs = 120000): Promise<{ text: string; title: string; h: number }[]> {
  let worker: TessWorker | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  const n = photos.length
  const work = (async () => {
    const { createWorker } = await import('tesseract.js')
    let label = ''
    worker = await createWorker('fra', 1, {
      logger: (m: { status: string; progress: number }) => {
        if (m.status === 'recognizing text') onProgress(`${label} ${Math.round(m.progress * 100)} %`, m.progress)
        else if (/load|init/i.test(m.status)) onProgress('Préparation du lecteur (1re fois : téléchargement)…', m.progress)
      },
    })
    const w = worker as TessWorker
    const out: { text: string; title: string; h: number }[] = []
    for (let p = 0; p < n; p++) {
      const bmp = await createImageBitmap(photos[p])
      const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
      const c = toCanvas(bmp, bmp.width, bmp.height, Math.round(bmp.width * k))
      bmp.close?.()
      const face = n > 1 ? `Photo ${p + 1}/${n} · ` : ''
      label = `${face}lecture 1/2…`
      await w.setParameters({ tessedit_pageseg_mode: '11' as never })
      const da = (await w.recognize(c, {}, { blocks: true, text: true })).data
      label = `${face}lecture 2/2…`
      await w.setParameters({ tessedit_pageseg_mode: '6' as never })
      const db = (await w.recognize(c, {}, { blocks: true, text: true })).data
      c.width = c.height = 0
      // nom commercial = le plus gros texte de la boîte (hauteur des lettres), hors mentions légales
      // lignes sûres seulement (un code QR ou un motif est parfois « lu » comme de très grosses lettres)
      const sure = (d: Data) => (d.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
        .filter((l) => l.confidence >= 55 && l.words.every((w) => w.confidence >= 40))
        .map((l) => ({ text: l.text.trim(), y0: l.bbox.y0, y1: l.bbox.y1 }))
      const lines = [...sure(da), ...sure(db)]
        .map((l) => ({ text: l.text.replace(/[^\p{L}\p{N} +\-/.,%]/gu, ' ').replace(/\s+/g, ' ').trim(), h: l.y1 - l.y0 }))
        .filter((l) => /\p{L}{4,}/u.test(l.text) && !/\b(EXP|LOT|FAB|MFG|DATE|PRIX|CODE|BATCH|MANUFACTURED|COMPOSITION|EACH|CHAQUE|TABLETS?|COMPRIM|USAGE|VOIE|STORE|CONSERVER)\b/i.test(l.text))
      const best = lines.sort((x, y) => y.h - x.h)[0]
      const title = best ? best.text.split(' ').filter((x) => /\p{L}{2,}|\d/u.test(x)).join(' ').slice(0, 48) : ''
      out.push({ text: `${da.text}\n${db.text}`, title, h: best?.h ?? 0 })
    }
    return out
  })()
  try {
    return await Promise.race([work, new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), timeoutMs * Math.max(1, n)) })])
  } finally {
    clearTimeout(timer)
    await (worker as TessWorker | null)?.terminate().catch(() => {})
  }
}
