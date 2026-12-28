import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Camera, Check, Flashlight, ImageUp, Keyboard } from 'lucide-react'
import { validGtin } from '../domain/gs1'
import { Button, Input, Modal } from './ui'

interface Detector { detect(src: ImageBitmapSource | HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorCtor = new (o?: { formats: string[] }) => Detector
declare global { interface Window { BarcodeDetector?: DetectorCtor & { getSupportedFormats?: () => Promise<string[]> } } }

const FORMATS = ['ean_13', 'ean_8', 'code_128', 'code_39', 'code_93', 'upc_a', 'upc_e', 'itf', 'qr_code', 'data_matrix', 'pdf417', 'aztec']

/** Lecture acceptée : assez longue, et clé de contrôle juste pour les EAN / UPC (évite les chiffres mal lus). */
export const acceptCode = (c?: string) => !!c && c.trim().length >= 4 && validGtin(c.trim())

/** Zone centrale agrandie ×2 : les petits codes (DataMatrix des boîtes) sont mieux lus. */
function centerCrop(src: HTMLVideoElement | ImageBitmap, w: number, h: number, frac = 0.5): HTMLCanvasElement {
  const c = document.createElement('canvas')
  const cw = Math.round(w * frac), ch = Math.round(h * frac)
  c.width = cw * 2; c.height = ch * 2
  const g = c.getContext('2d')!
  g.imageSmoothingEnabled = false
  g.drawImage(src, (w - cw) / 2, (h - ch) / 2, cw, ch, 0, 0, c.width, c.height)
  return c
}

/** Variantes d'une photo : telle quelle, contrastée en gris, tournée d'un quart, zone centrale. */
function photoVariants(bmp: ImageBitmap): HTMLCanvasElement[] {
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height))
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k)
  const base = document.createElement('canvas'); base.width = w; base.height = h
  base.getContext('2d')!.drawImage(bmp, 0, 0, w, h)
  const gray = document.createElement('canvas'); gray.width = w; gray.height = h
  const gg = gray.getContext('2d')!; gg.filter = 'grayscale(1) contrast(1.8)'; gg.drawImage(base, 0, 0)
  const rot = document.createElement('canvas'); rot.width = h; rot.height = w
  const rg = rot.getContext('2d')!; rg.translate(h, 0); rg.rotate(Math.PI / 2); rg.drawImage(base, 0, 0)
  return [base, gray, rot, centerCrop(bmp, bmp.width, bmp.height, 0.4)]
}

/**
 * Détecteur de codes-barres : celui du navigateur (Chrome Android) s'il existe,
 * sinon le lecteur ZXing embarqué dans l'application (fonctionne hors ligne, iPhone compris).
 */
let detectorP: Promise<Detector> | null = null
export function getDetector(): Promise<Detector> {
  detectorP ??= (async () => {
    const native = window.BarcodeDetector
    if (native) {
      try {
        const supported = (await native.getSupportedFormats?.()) ?? FORMATS
        const formats = FORMATS.filter((f) => supported.includes(f))
        if (formats.length) return new native({ formats })
      } catch { /* repli ZXing */ }
    }
    const [{ BarcodeDetector, prepareZXingModule }, { default: wasmUrl }] = await Promise.all([
      import('barcode-detector/ponyfill'),
      import('zxing-wasm/reader/zxing_reader.wasm?url'),
    ])
    prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? wasmUrl : prefix + path) } })
    return new BarcodeDetector({ formats: FORMATS as never }) as unknown as Detector
  })()
  detectorP.catch(() => { detectorP = null })
  return detectorP
}

/** Tous les codes lisibles sur une photo (code-barres, QR, DataMatrix), en essayant plusieurs variantes. */
export async function detectCodes(photo: Blob): Promise<string[]> {
  const det = await getDetector()
  const bmp = await createImageBitmap(photo)
  const found = new Set<string>()
  for (const img of photoVariants(bmp)) {
    for (const r of await det.detect(img as never).catch(() => [])) if (acceptCode(r.rawValue)) found.add(r.rawValue.trim())
    img.width = img.height = 0
  }
  bmp.close?.()
  return [...found]
}

/**
 * Scan caméra (F-031). En mode « continu », la caméra reste ouverte : chaque code lu est transmis,
 * avec une vibration, et le même code n'est pas relu pendant 2 secondes.
 * onCode peut renvoyer un message à afficher (ex. « Paracétamol ajouté »).
 */
export function CameraScanner({ open, onClose, onCode, continuous = false, title = 'Scanner un code-barres' }: {
  open: boolean; onClose: () => void; onCode: (code: string) => string | void; continuous?: boolean; title?: string
}) {
  const video = useRef<HTMLVideoElement>(null)
  const cb = useRef({ onCode, onClose, continuous })
  useLayoutEffect(() => { cb.current = { onCode, onClose, continuous } })
  const [error, setError] = useState('')
  const [last, setLast] = useState<{ text: string; n: number } | null>(null)
  const [manual, setManual] = useState('')
  const [busy, setBusy] = useState(false)
  const track = useRef<MediaStreamTrack | null>(null)
  const [torch, setTorch] = useState<boolean | null>(null) // null = lampe non disponible

  const emit = (code: string) => {
    const msg = cb.current.onCode(code.trim())
    navigator.vibrate?.(80)
    if (cb.current.continuous) setLast((l) => ({ text: msg || `Code ${code}`, n: (l?.n ?? 0) + 1 }))
    else cb.current.onClose()
  }

  useEffect(() => {
    if (!open) return
    let stream: MediaStream | undefined
    let stop = false
    let lastCode = '', lastAt = 0
    setError(''); setLast(null)
    ;(async () => {
      try {
        const det = await getDetector()
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } })
        if (stop || !video.current) return
        const tr = stream.getVideoTracks()[0]
        track.current = tr ?? null
        // mise au point continue et lampe, si le téléphone le permet
        const caps = (tr?.getCapabilities?.() ?? {}) as { focusMode?: string[]; torch?: boolean }
        if (caps.focusMode?.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' } as never] }).catch(() => {})
        setTorch(caps.torch ? false : null)
        video.current.srcObject = stream
        await video.current.play()
        let turn = 0
        const loop = async () => {
          if (stop || !video.current) return
          try {
            const v = video.current
            // une image sur deux : zone centrale agrandie (petits codes, téléphone tenu loin)
            const r = turn++ % 2 === 0 || !v.videoWidth ? await det.detect(v) : await det.detect(centerCrop(v, v.videoWidth, v.videoHeight) as never)
            const code = r.map((x) => x.rawValue).find(acceptCode)
            if (code && !(code === lastCode && Date.now() - lastAt < 2000)) {
              lastCode = code; lastAt = Date.now()
              emit(code)
              if (!cb.current.continuous) return
            }
          } catch { /* image pas prête */ }
          setTimeout(loop, 120)
        }
        loop()
      } catch {
        if (!stop) setError("La caméra n'est pas disponible (accès refusé ou appareil sans caméra). Vous pouvez prendre une photo du code ou le taper.")
      }
    })()
    return () => { stop = true; track.current = null; setTorch(null); stream?.getTracks().forEach((t) => t.stop()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const fromPhoto = async (file?: File) => {
    if (!file) return
    setBusy(true)
    try {
      const det = await getDetector()
      const bmp = await createImageBitmap(file)
      let code: string | undefined
      for (const img of photoVariants(bmp)) {
        code = (await det.detect(img as never).catch(() => [])).map((x) => x.rawValue).find(acceptCode)
        img.width = img.height = 0
        if (code) break
      }
      bmp.close?.()
      if (code) emit(code)
      else setError('Aucun code trouvé sur la photo. Rapprochez-vous, tenez le téléphone droit et évitez les reflets.')
    } catch { setError('Lecture de la photo impossible.') }
    setBusy(false)
  }

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={continuous ? 'Scannez les articles les uns après les autres' : 'Placez le code dans le cadre'}
      footer={continuous ? <Button onClick={onClose} icon={Check}>Terminé{last ? ` (${last.n})` : ''}</Button> : undefined}>
      {error ? (
        <div className="flex flex-col items-center text-center py-6 gap-3">
          <span className="grid size-14 place-items-center rounded-2xl bg-amber-50 text-warning"><Camera className="size-7" /></span>
          <p className="text-sm text-slate-600 max-w-sm">{error}</p>
        </div>
      ) : (
        <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3]">
          <video ref={video} className="w-full h-full object-cover" muted playsInline />
          <div className="absolute inset-x-10 top-1/2 -translate-y-1/2 h-28 rounded-2xl ring-2 ring-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.35)]" />
          <div className="absolute inset-x-12 top-1/2 h-0.5 bg-red-500/80 animate-pulse" />
          {torch !== null && <button type="button" aria-label={torch ? 'Éteindre la lampe' : 'Allumer la lampe'} onClick={() => { const on = !torch; track.current?.applyConstraints({ advanced: [{ torch: on } as never] }).then(() => setTorch(on)).catch(() => setTorch(null)) }}
            className={'absolute right-3 top-3 grid size-10 place-items-center rounded-full ' + (torch ? 'bg-amber-300 text-navy' : 'bg-black/40 text-white')}><Flashlight className="size-4" /></button>}
          <p className="absolute inset-x-0 top-3 text-center text-xs text-white/80">Code-barres, QR ou code carré</p>
          {last && <div key={last.n} className="anim-pop absolute inset-x-3 bottom-3 rounded-xl bg-white/95 px-3 py-2 text-sm font-medium text-navy flex items-center gap-2"><Check className="size-4 text-success" />{last.text}</div>}
        </div>
      )}
      <div className="mt-4 grid gap-2 sm:grid-cols-2">
        <label className="flex h-10 items-center justify-center gap-2 rounded-xl ring-1 ring-slate-200 text-sm font-medium cursor-pointer hover:bg-slate-50">
          <ImageUp className="size-4" /> {busy ? 'Lecture…' : 'Photo du code'}
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (manual.trim()) { emit(manual); setManual('') } }}>
          <div className="relative flex-1">
            <Keyboard className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
            <Input value={manual} onChange={(e) => setManual(e.target.value)} inputMode="numeric" placeholder="Taper le code" className="pl-9 font-mono" />
          </div>
          <Button type="submit" variant="secondary">OK</Button>
        </form>
      </div>
    </Modal>
  )
}
