// Lecture d'une boîte en plusieurs photos : une par face (nom devant, composition sur le côté,
// péremption et lot sur le rabat, code-barres). Les cases de la fiche se remplissent avec ce qui a été lu.
import { useEffect, useRef, useState } from 'react'
import { Camera, Check, ImageUp, Loader2, ScanText, X } from 'lucide-react'
import { Button, Input, Modal, cx } from '../components/ui'
import { shrinkBlob } from '../components/PhotoCapture'
import { mergeBoxReadings, type BoxFill } from '../domain/productAssist'
import { dateFr } from '../domain/format'
import { expiryError } from '../domain/rules'

const MAX = 6
export type BoxField = 'name' | 'dosage' | 'ingredient' | 'form' | 'expiry' | 'batch' | 'barcode' | 'pack'
const LABELS: Record<BoxField, string> = { name: 'Nom', dosage: 'Dosage', ingredient: 'Principe actif', form: 'Forme', barcode: 'Code-barres', expiry: 'Péremption', batch: 'Lot', pack: 'Conditionnement' }
const packText = (p: BoxFill['pack']) => !p ? '' : 'perBox' in p ? `Boîte de ${p.perBox}` : `${p.blisters} plaquette(s) × ${p.perBlister}`

export function BoxReader({ open, onClose, onApply, forms, filled, withStock, withPack }: {
  open: boolean; onClose: () => void
  /** valeurs retenues, et la photo de la face du nom (pour la fiche) */
  onApply: (fill: BoxFill, fields: BoxField[], front?: Blob) => void
  forms: string[]; filled: Partial<Record<BoxField, boolean>>; withStock: boolean; withPack: boolean
}) {
  const video = useRef<HTMLVideoElement>(null)
  const [photos, setPhotos] = useState<{ blob: Blob; url: string }[]>([])
  const [camError, setCamError] = useState('')
  const [ready, setReady] = useState(false)
  const [step, setStep] = useState<'shoot' | 'reading' | 'result'>('shoot')
  const [progress, setProgress] = useState('')
  const [fill, setFill] = useState<BoxFill | null>(null)
  const [front, setFront] = useState(0)
  const [pick, setPick] = useState<Set<BoxField>>(new Set())

  // remise à zéro à chaque ouverture
  useEffect(() => { if (open) { setStep('shoot'); setFill(null); setPhotos((p) => { p.forEach((x) => URL.revokeObjectURL(x.url)); return [] }) } }, [open])
  useEffect(() => {
    if (!open || step !== 'shoot') return
    let stream: MediaStream | undefined, stop = false
    setCamError(''); setReady(false)
    ;(async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('nocam')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1440 } } })
        if (stop || !video.current) { stream.getTracks().forEach((t) => t.stop()); return }
        const tr = stream.getVideoTracks()[0]
        const caps = (tr?.getCapabilities?.() ?? {}) as { focusMode?: string[] }
        if (caps.focusMode?.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' } as never] }).catch(() => {})
        video.current.srcObject = stream
        await video.current.play()
        setReady(true)
      } catch { if (!stop) setCamError("Caméra indisponible : choisissez des photos déjà prises.") }
    })()
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()) }
  }, [open, step])

  const add = (blob: Blob) => setPhotos((p) => (p.length >= MAX ? p : [...p, { blob, url: URL.createObjectURL(blob) }]))
  const shoot = () => {
    const v = video.current
    if (!v || !v.videoWidth || photos.length >= MAX) return
    const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight))
    const c = document.createElement('canvas')
    c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k)
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height)
    navigator.vibrate?.(40)
    c.toBlob((b) => { if (b) add(b) }, 'image/jpeg', 0.88)
  }
  const fromFiles = async (files: FileList | null) => {
    for (const f of [...(files ?? [])].slice(0, MAX - photos.length)) { try { add(await shrinkBlob(f, 1600)) } catch { /* image illisible */ } }
  }

  const read = async () => {
    setStep('reading'); setProgress('Recherche des codes-barres…')
    try {
      const { detectCodes } = await import('../components/CameraScanner')
      const codes: string[] = []
      for (const p of photos) codes.push(...(await detectCodes(p.blob).catch(() => [])))
      let faces: { text: string; title: string; h: number }[] = []
      if (!navigator.onLine && !localStorage.getItem('pharmaflow.ocrReady')) {
        if (!codes.length) throw new Error('offline')
      } else {
        const { readBoxPhotos } = await import('../utils/ocr')
        faces = await readBoxPhotos(photos.map((p) => p.blob), (m) => setProgress(m))
        localStorage.setItem('pharmaflow.ocrReady', '1')
      }
      const r = mergeBoxReadings(faces, codes, forms)
      if (r.expiry && expiryError(r.expiry)) r.expiry = '' // date lue impossible (passée ou trop lointaine) : à saisir
      const frontIdx = faces.length ? faces.reduce((b, x, i) => (x.h > faces[b].h ? i : b), 0) : 0
      const has = (k: BoxField) => (k === 'pack' ? !!r.pack : !!r[k])
      const ok = (k: BoxField) => has(k) && (k === 'expiry' || k === 'batch' ? withStock : k === 'pack' ? withPack : true)
      setFill(r); setFront(frontIdx)
      setPick(new Set((Object.keys(LABELS) as BoxField[]).filter((k) => ok(k) && !filled[k])))
      setStep('result')
    } catch (e) {
      const m = String((e as Error)?.message)
      setProgress(m === 'offline' ? 'Connexion nécessaire la première fois (téléchargement du lecteur).' : m === 'timeout' ? 'Lecture trop longue : reprenez des photos plus nettes, de plus près.' : 'Lecture impossible. Réessayez avec d’autres photos.')
      setStep('shoot')
    }
  }

  const fields = (Object.keys(LABELS) as BoxField[]).filter((k) => fill && (k === 'pack' ? fill.pack : fill[k]) && (k === 'expiry' || k === 'batch' ? withStock : k === 'pack' ? withPack : true))
  const set = (k: Exclude<BoxField, 'pack'>, v: string) => setFill((x) => (x ? { ...x, [k]: v } : x))

  return (
    <Modal open={open} onClose={onClose} title="Lire la boîte"
      subtitle={step === 'result' ? 'Vérifiez, corrigez si besoin, puis remplissez la fiche.' : `Photographiez chaque face utile (jusqu'à ${MAX}) : le nom, la composition, la date et le lot, le code-barres.`}
      footer={step === 'result' ? <>
        <Button variant="secondary" onClick={() => setStep('shoot')}>Reprendre des photos</Button>
        <Button icon={Check} disabled={!pick.size} onClick={() => { onApply(fill!, [...pick], photos[front]?.blob); onClose() }}>Remplir la fiche ({pick.size})</Button>
      </> : step === 'shoot' ? <>
        <label className="mr-auto flex h-10 cursor-pointer items-center gap-2 rounded-xl px-3 text-sm font-medium text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50">
          <ImageUp className="size-4" /> Choisir des images
          <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void fromFiles(e.target.files); e.target.value = '' }} />
        </label>
        <Button icon={ScanText} disabled={!photos.length} onClick={() => void read()}>Lire {photos.length > 1 ? `les ${photos.length} photos` : 'la photo'}</Button>
      </> : undefined}>
      {step === 'reading' && <div className="flex flex-col items-center gap-3 py-10 text-center"><Loader2 className="size-8 animate-spin text-primary" /><p className="text-sm text-slate-600">{progress}</p></div>}
      {step === 'shoot' && <div className="space-y-3">
        {progress && <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">{progress}</p>}
        {camError ? <p className="py-4 text-center text-sm text-slate-600">{camError}</p> : (
          <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-black">
            <video ref={video} className="h-full w-full object-cover" muted playsInline onClick={shoot} />
            {!ready && <p className="absolute inset-0 grid place-items-center text-sm text-white/80">Ouverture de la caméra…</p>}
            <div className="absolute inset-x-0 bottom-3 flex justify-center">
              <button type="button" onClick={shoot} disabled={!ready || photos.length >= MAX} aria-label="Prendre cette face"
                className="flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-semibold text-navy shadow-lg disabled:opacity-50"><Camera className="size-4" /> Prendre cette face ({photos.length}/{MAX})</button>
            </div>
          </div>
        )}
        {photos.length > 0 && <div className="flex flex-wrap gap-2">{photos.map((p, i) => (
          <span key={p.url} className="relative">
            <img src={p.url} alt={`Face ${i + 1}`} className="size-16 rounded-xl object-cover ring-1 ring-slate-200" />
            <button type="button" aria-label={`Retirer la photo ${i + 1}`} onClick={() => setPhotos((x) => { URL.revokeObjectURL(p.url); return x.filter((y) => y !== p) })}
              className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-white text-danger shadow ring-1 ring-slate-200"><X className="size-3" /></button>
          </span>))}</div>}
        <p className="text-xs text-slate-500">Conseils : boîte à plat, de près, bonne lumière, sans reflet. Le code carré (DataMatrix) donne la date et le lot à coup sûr.</p>
      </div>}
      {step === 'result' && fill && (fields.length === 0
        ? <p className="py-6 text-center text-sm text-slate-600">Rien de lisible n'a été trouvé. Reprenez des photos plus nettes, de plus près.</p>
        : <div className="space-y-2">
          {fields.map((k) => (
            <label key={k} className={cx('grid grid-cols-[auto_7.5rem_1fr] items-center gap-2 rounded-xl px-3 py-2 ring-1', pick.has(k) ? 'ring-primary/40 bg-primary-50/40' : 'ring-slate-200')}>
              <input type="checkbox" checked={pick.has(k)} onChange={(e) => setPick((s) => { const n = new Set(s); if (e.target.checked) n.add(k); else n.delete(k); return n })} className="size-4 accent-primary" />
              <span className="text-sm text-slate-600">{LABELS[k]}{filled[k] && <span className="block text-[11px] text-amber-700">déjà rempli</span>}</span>
              {k === 'pack' ? <span className="text-sm font-medium text-navy">{packText(fill.pack)}</span>
                : k === 'expiry' ? <span className="text-sm font-medium text-navy">{dateFr(fill.expiry)}</span>
                : <Input value={fill[k]} onChange={(e) => set(k, e.target.value)} className="h-9 text-sm" aria-label={LABELS[k]} />}
            </label>
          ))}
        </div>)}
    </Modal>
  )
}
