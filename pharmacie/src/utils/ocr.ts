// Lecture locale et gratuite de factures : PDF (texte ou scanné) et photos.
// Tout est exécuté sur l'appareil (pdf.js + Tesseract) : aucune donnée n'est envoyée à un service payant.
// Les bibliothèques sont chargées à la demande pour ne pas alourdir l'application.
import { parsePage } from '../domain/invoiceText'

export interface PageText { page: number; text: string; thumb: string; ocr: boolean; confidence?: number }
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

/** `score` mesure ce qu'on a pu exploiter d'un texte (nombre de lignes reconnues) : sert à choisir le meilleur essai. */
export async function readInvoiceFiles(files: File[], onProgress: OnProgress, score: (text: string) => number = (t) => parsePage(t).length): Promise<PageText[]> {
  const out: PageText[] = []
  let worker: TessWorker | null = null
  let label = ''
  const ocr = async (c: HTMLCanvasElement) => {
    worker ??= await makeWorker(onProgress, () => label)
    const { data } = await worker.recognize(c)
    let best = { text: data.text, confidence: data.confidence / 100 }
    // Page sans ligne exploitable : second essai en « bloc uniforme » (PSM 6), on garde le meilleur.
    if (score(data.text) < 2) {
      label += ' (2e essai)'
      await worker.setParameters({ tessedit_pageseg_mode: '6' as never })
      const r2 = (await worker.recognize(c)).data
      await worker.setParameters({ tessedit_pageseg_mode: '4' as never })
      if (score(r2.text) > score(best.text)) best = { text: r2.text, confidence: r2.confidence / 100 }
    }
    return best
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
          const scale = Math.min(4, 2500 / vp.width)
          const v2 = page.getViewport({ scale })
          raw.width = Math.round(v2.width); raw.height = Math.round(v2.height)
          await page.render({ canvas: raw, canvasContext: raw.getContext('2d')!, viewport: v2 }).promise
          const tc = await page.getTextContent()
          const text = linesFromTextContent(tc.items as { str: string; transform: number[] }[])
          if (text.replace(/[^A-Za-z0-9]/g, '').length > 80) {
            out.push({ page: out.length + 1, text, thumb: thumbOf(raw), ocr: false })
          } else {
            const c = toCanvas(raw, raw.width, raw.height)
            const r = await ocr(c)
            out.push({ page: out.length + 1, text: r.text, thumb: thumbOf(c), ocr: true, confidence: r.confidence })
          }
        }
      } else if (file.type.startsWith('image/')) {
        label = file.name
        onProgress(label, 0)
        const img = await loadImage(file)
        const c = toCanvas(img, img.naturalWidth, img.naturalHeight)
        const r = await ocr(c)
        out.push({ page: out.length + 1, text: r.text, thumb: thumbOf(c), ocr: true, confidence: r.confidence })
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
