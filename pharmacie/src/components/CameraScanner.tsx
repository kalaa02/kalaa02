import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Camera, Check, ImageUp, Keyboard } from 'lucide-react'
import { Button, Input, Modal } from './ui'

interface Detector { detect(src: ImageBitmapSource | HTMLVideoElement): Promise<{ rawValue: string }[]> }
type DetectorCtor = new (o?: { formats: string[] }) => Detector
declare global { interface Window { BarcodeDetector?: DetectorCtor & { getSupportedFormats?: () => Promise<string[]> } } }

const FORMATS = ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'itf', 'qr_code', 'data_matrix']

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
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } } })
        if (stop || !video.current) return
        video.current.srcObject = stream
        await video.current.play()
        const loop = async () => {
          if (stop || !video.current) return
          try {
            const r = await det.detect(video.current)
            const code = r[0]?.rawValue
            if (code && !(code === lastCode && Date.now() - lastAt < 2000)) {
              lastCode = code; lastAt = Date.now()
              emit(code)
              if (!cb.current.continuous) return
            }
          } catch { /* image pas prête */ }
          setTimeout(loop, 200)
        }
        loop()
      } catch {
        if (!stop) setError("La caméra n'est pas disponible (accès refusé ou appareil sans caméra). Vous pouvez prendre une photo du code ou le taper.")
      }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const fromPhoto = async (file?: File) => {
    if (!file) return
    setBusy(true)
    try {
      const det = await getDetector()
      const r = await det.detect(await createImageBitmap(file))
      if (r[0]?.rawValue) emit(r[0].rawValue)
      else setError('Aucun code trouvé sur la photo. Rapprochez-vous et évitez les reflets.')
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
