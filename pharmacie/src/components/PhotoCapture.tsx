import { useEffect, useRef, useState } from 'react'
import { Camera, ImageUp, RefreshCw } from 'lucide-react'
import { Button, Modal } from './ui'

/**
 * Photo prise DANS l'application (caméra du téléphone affichée dans la page).
 * On évite ainsi d'ouvrir l'appareil photo d'Android : sur les téléphones à peu de mémoire,
 * Android fermait PharmaFlow pendant la prise de vue, et l'application revenait à la page précédente.
 * La photo est réduite (max `maxSide` px) avant d'être rendue : lecture du texte plus rapide, sans saturer la mémoire.
 */
export function PhotoCapture({ open, onClose, onPhoto, title = 'Prendre une photo', hint, maxSide = 1600 }: {
  open: boolean; onClose: () => void; onPhoto: (photo: Blob) => void; title?: string; hint?: string; maxSide?: number
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')

  useEffect(() => {
    if (!open) return
    let stream: MediaStream | undefined
    let stop = false
    setError(''); setReady(false)
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1440 } } })
        if (stop || !video.current) { stream.getTracks().forEach((t) => t.stop()); return }
        video.current.srcObject = stream
        await video.current.play()
        setReady(true)
      } catch {
        if (!stop) setError("La caméra n'est pas disponible (accès refusé ou appareil sans caméra). Choisissez une photo déjà prise.")
      }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [open, facing])

  const give = (b: Blob | null) => { if (b) { onPhoto(b); onClose() } else setError('Photo impossible. Réessayez.') }
  const shoot = () => {
    const v = video.current
    if (!v || !v.videoWidth) return
    const k = Math.min(1, maxSide / Math.max(v.videoWidth, v.videoHeight))
    const c = document.createElement('canvas')
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k)
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
    navigator.vibrate?.(40)
    c.toBlob(give, 'image/jpeg', 0.88)
  }
  const fromFile = async (file?: File) => {
    if (!file) return
    try { give(await shrinkBlob(file, maxSide)) } catch { setError('Image illisible. Essayez une autre photo.') }
  }

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={hint}
      footer={<>
        <label className="mr-auto flex h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">
          <ImageUp className="size-4" /> Choisir une image
          <input type="file" accept="image/*" className="hidden" onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        {!error && <Button icon={Camera} disabled={!ready} onClick={shoot}>Prendre la photo</Button>}
      </>}>
      {error ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-amber-50 text-warning"><Camera className="size-7" /></span>
          <p className="max-w-sm text-sm text-slate-600">{error}</p>
        </div>
      ) : (
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-black">
          <video ref={video} className="h-full w-full object-cover" muted playsInline onClick={shoot} />
          <button type="button" onClick={() => setFacing(facing === 'environment' ? 'user' : 'environment')} aria-label="Changer de caméra"
            className="absolute right-3 top-3 grid size-10 place-items-center rounded-full bg-black/40 text-white"><RefreshCw className="size-4" /></button>
          {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-white/80">Ouverture de la caméra…</p>}
        </div>
      )}
    </Modal>
  )
}

/** Réduit une image (fichier) : évite de manipuler des photos de 12 millions de pixels. */
export async function shrinkBlob(file: Blob, maxSide = 1600): Promise<Blob> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  bmp.close?.()
  return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('blob'))), 'image/jpeg', 0.88))
}
