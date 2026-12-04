import { useEffect, useRef, useState } from 'react'
import { Camera } from 'lucide-react'
import { Modal } from './ui'

interface Detector { detect(src: CanvasImageSource): Promise<{ rawValue: string }[]> }
declare global { interface Window { BarcodeDetector?: new (o?: { formats: string[] }) => Detector } }

/** Scan caméra (F-031) via l'API BarcodeDetector lorsque le navigateur la propose. */
export function CameraScanner({ open, onClose, onCode }: { open: boolean; onClose: () => void; onCode: (code: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open) return
    let stream: MediaStream | undefined
    let stop = false
    setError('')
    ;(async () => {
      if (!window.BarcodeDetector) { setError("Ce navigateur ne prend pas en charge la lecture de codes-barres par caméra. Utilisez une douchette USB ou Chrome sur Android."); return }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (!video.current) return
        video.current.srcObject = stream
        await video.current.play()
        const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'code_128', 'upc_a', 'qr_code'] })
        const loop = async () => {
          if (stop || !video.current) return
          try {
            const r = await det.detect(video.current)
            if (r[0]?.rawValue) { onCode(r[0].rawValue); onClose(); return }
          } catch { /* image pas prête */ }
          setTimeout(loop, 250)
        }
        loop()
      } catch {
        setError("Accès à la caméra refusé ou indisponible.")
      }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [open, onClose, onCode])

  return (
    <Modal open={open} onClose={onClose} title="Scanner un code-barres" subtitle="Placez le code dans le cadre">
      {error ? (
        <div className="flex flex-col items-center text-center py-8 gap-3">
          <span className="grid size-14 place-items-center rounded-2xl bg-amber-50 text-warning"><Camera className="size-7" /></span>
          <p className="text-sm text-slate-600 max-w-sm">{error}</p>
        </div>
      ) : (
        <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3]">
          <video ref={video} className="w-full h-full object-cover" muted playsInline />
          <div className="absolute inset-x-10 top-1/2 -translate-y-1/2 h-28 rounded-2xl ring-2 ring-white/80 shadow-[0_0_0_999px_rgba(0,0,0,.35)]" />
          <div className="absolute inset-x-12 top-1/2 h-0.5 bg-red-500/80 animate-pulse" />
        </div>
      )}
    </Modal>
  )
}
