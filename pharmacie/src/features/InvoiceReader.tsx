// Lecture de factures depuis le téléphone (PDF, photos de la galerie, appareil photo)
// et import d'un fichier de factures transcrites. Tout arrive en BROUILLON (RG-014).
import { useMemo, useState } from 'react'
import { AlertTriangle, Camera, Check, ChevronDown, FileUp, FolderOpen, Loader2, ScanText, Sparkles, Upload, Wand2 } from 'lucide-react'
import { Badge, Button, Empty, Field, Modal, Progress, Textarea, cx } from '../components/ui'
import { act, getState, toast, useStore } from '../data/store'
import { importInvoices, parseImportFile, planImport, type ImportFile } from '../data/importInvoices'
import { pageComplete, textToInvoices, type ParsedLine } from '../domain/invoiceText'
import { readInvoiceFiles, type PageText } from '../utils/ocr'
import { dateFr, money } from '../domain/format'
import { DomainError } from '../domain/rules'

export type DetectedInvoice = ReturnType<typeof textToInvoices>[number]

const sumLines = (ls: { qty: number; unitPrice: number }[]) => Math.round(ls.reduce((a, l) => a + l.qty * l.unitPrice, 0) * 100) / 100

function defaultLocation() {
  const s = getState()
  return s.locations.find((l) => l.type === 'storage' && l.active)?.id ?? s.settings.defaultSaleLocationId
}

/** Lecture locale de PDF / photos. `onUse` (éditeur) pré-remplit un brouillon ; sinon on crée tous les brouillons. */
export function ReaderModal({ onClose, onUse }: { onClose: () => void; onUse?: (inv: DetectedInvoice, thumb?: string) => void }) {
  const suppliers = useStore((s) => s.suppliers)
  const isManager = useStore((s) => s.users.find((u) => u.id === s.currentUserId)?.role === 'manager')
  const [pages, setPages] = useState<PageText[]>([])
  const [busy, setBusy] = useState<{ msg: string; ratio: number } | null>(null)
  const [error, setError] = useState('')
  const [paste, setPaste] = useState('')
  const [showPaste, setShowPaste] = useState(false)
  const [open, setOpen] = useState<number | null>(0)

  const invoices = useMemo(() => {
    const input = pages.length ? pages : paste.trim() ? [paste] : []
    return textToInvoices(input, suppliers.map((x) => x.name))
  }, [pages, paste, suppliers])

  const read = async (list: FileList | null) => {
    if (!list?.length) return
    setError('')
    setBusy({ msg: 'Ouverture des fichiers…', ratio: 0 })
    try {
      const res = await readInvoiceFiles([...list], (msg, ratio) => setBusy({ msg, ratio }), undefined, { done: pageComplete })
      setPages((p) => [...p, ...res.map((r, i) => ({ ...r, page: p.length + i + 1 }))])
      setOpen(0)
    } catch (e) {
      console.error(e)
      setError("Lecture impossible. Vérifiez la connexion (le lecteur se télécharge la première fois) ou essayez une photo plus nette.")
    } finally { setBusy(null) }
  }

  const createAll = () => {
    const file: ImportFile = {
      format: 'pharmaflow-invoices/1', source: 'Lecture locale (OCR)',
      invoices: invoices.filter((i) => i.lines.length).map((i, k) => ({
        ...i, number: i.number || `A-PRECISER-${Date.now().toString(36)}-${k + 1}`, date: i.date || new Date().toISOString().slice(0, 10),
        lines: i.lines.map((l) => ({ ...l, flag: l.confidence < 0.75 ? 'à vérifier' : undefined, note: l.confidence < 0.75 ? 'Lecture automatique incertaine.' : undefined })),
        notes: [`Lu automatiquement (pages ${i.pages.join(', ')}) : vérifier chaque ligne avant validation.`],
      })),
    }
    const r = act((d, c) => importInvoices(d, c, file, defaultLocation()))
    if (r) { onClose(); toast(`${r.created} brouillon(s) créé(s), ${r.products} produit(s) ajouté(s) — prix de vente à définir.`, 'success') }
  }

  const fileBtn = 'flex flex-col items-center justify-center gap-1.5 rounded-2xl ring-1 ring-slate-200 bg-white p-4 text-center cursor-pointer hover:ring-primary hover:bg-primary-50/40 transition text-sm font-medium text-slate-700'
  return (
    <Modal open onClose={onClose} size="xl"
      title={<span className="flex items-center gap-2"><Wand2 className="size-5 text-violet-600" /> Lecture de factures</span>}
      subtitle="PDF ou photos du téléphone · lecture gratuite sur l'appareil · rien n'entre en stock sans votre validation"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Fermer</Button>
        {!onUse && invoices.some((i) => i.lines.length) && <Button icon={Check} disabled={!isManager} onClick={createAll}>Créer {invoices.filter((i) => i.lines.length).length} brouillon(s)</Button>}
      </>}>
      <div className="grid sm:grid-cols-3 gap-3">
        <label className={fileBtn}><FolderOpen className="size-6 text-primary" /> PDF ou photos du téléphone
          <span className="text-[11px] font-normal text-slate-500">Fichiers, galerie, WhatsApp…</span>
          <input type="file" multiple accept="application/pdf,image/*" className="hidden" onChange={(e) => { read(e.target.files); e.target.value = '' }} />
        </label>
        <label className={fileBtn}><Camera className="size-6 text-primary" /> Prendre une photo
          <span className="text-[11px] font-normal text-slate-500">Facture bien à plat, bonne lumière</span>
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { read(e.target.files); e.target.value = '' }} />
        </label>
        <button type="button" className={fileBtn} onClick={() => setShowPaste((v) => !v)}><ScanText className="size-6 text-primary" /> Coller du texte
          <span className="text-[11px] font-normal text-slate-500">Texte copié d'un PDF ou d'une autre appli</span>
        </button>
      </div>
      {showPaste && <Field label="Texte de la facture" className="mt-3"><Textarea value={paste} onChange={(e) => setPaste(e.target.value)} className="min-h-40 font-mono text-xs" placeholder="Collez ici le texte de la facture" /></Field>}

      {busy && (
        <div className="mt-4 rounded-2xl bg-violet-50 p-4 ring-1 ring-violet-200">
          <p className="flex items-center gap-2 text-sm text-violet-800"><Loader2 className="size-4 animate-spin" /> {busy.msg}</p>
          <div className="mt-2"><Progress value={busy.ratio * 100} /></div>
        </div>
      )}
      {error && <p className="mt-4 flex gap-2 text-sm text-danger bg-red-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> {error}</p>}

      <div className="mt-5">
        {invoices.length === 0 ? (!busy && <Empty icon={Sparkles} title="Aucune facture lue pour l'instant" text="Choisissez un PDF (même de plusieurs pages et plusieurs factures) ou des photos." />) : (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">{invoices.length} facture(s) détectée(s) sur {pages.length || 1} page(s). Les lignes surlignées sont à vérifier.</p>
            {invoices.map((inv, k) => {
              const sum = sumLines(inv.lines)
              const net = inv.declaredTotal ?? 0
              const ok = net > 0 && (Math.abs(sum - net) <= 1 || (inv.discountPct && Math.abs(sum * (1 - inv.discountPct / 100) - net) <= 2))
              const thumb = pages.find((p) => p.page === inv.pages[0])?.thumb
              return (
                <div key={k} className="rounded-2xl ring-1 ring-slate-200 overflow-hidden">
                  <button type="button" className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 p-4 text-left hover:bg-slate-50" onClick={() => setOpen(open === k ? null : k)}>
                    <span className="font-semibold text-navy">{inv.supplier}</span>
                    <span className="text-sm text-slate-500">{inv.number || 'N° ?'} · {inv.date ? dateFr(inv.date) : 'date ?'} · p. {inv.pages.join(', ')}</span>
                    <span className="ml-auto flex items-center gap-2">
                      <Badge tone="neutral">{inv.lines.length} ligne(s)</Badge>
                      {net > 0 ? <Badge tone={ok ? 'success' : 'warning'}>{ok ? 'Total cohérent' : `Lu ${money(sum)} / facture ${money(net)}`}</Badge> : <Badge tone="warning">Total non lu</Badge>}
                      <ChevronDown className={cx('size-4 text-slate-400 transition', open === k && 'rotate-180')} />
                    </span>
                  </button>
                  {open === k && (
                    <div className="border-t border-slate-100 p-4 grid md:grid-cols-[180px_1fr] gap-4">
                      {thumb ? <img src={thumb} alt={`Page ${inv.pages[0]}`} className="rounded-xl ring-1 ring-slate-200 w-full object-contain bg-slate-50 max-h-72" /> : <div />}
                      <div className="space-y-1.5">
                        {inv.lines.length === 0 && <p className="text-sm text-slate-500">Aucune ligne lisible sur cette page.</p>}
                        {inv.lines.map((l: ParsedLine, j) => (
                          <div key={j} className={cx('flex items-center gap-3 rounded-lg px-3 py-1.5 text-sm', l.confidence < 0.75 ? 'bg-amber-50 ring-1 ring-amber-200' : 'bg-slate-50')}>
                            <span className="flex-1 min-w-0 truncate text-slate-700">{l.name || '— nom illisible —'}</span>
                            <span className="tabular text-slate-500 whitespace-nowrap">{l.qty} × {money(l.unitPrice)}</span>
                            <span className="tabular font-medium text-navy whitespace-nowrap w-28 text-right">{money(l.qty * l.unitPrice)}</span>
                          </div>
                        ))}
                        {onUse && <Button className="mt-3" icon={Check} disabled={!inv.lines.length} onClick={() => { onUse(inv, thumb); onClose() }}>Utiliser cette facture</Button>}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
            {!onUse && !isManager && <p className="text-xs text-slate-500">La création des brouillons (et des nouveaux produits) est réservée au Responsable.</p>}
          </div>
        )}
      </div>
      <p className="mt-4 text-[11px] text-slate-400">La lecture se fait sur votre appareil (gratuit, sans abonnement). Sur des photos froissées ou annotées, certaines lignes peuvent être mal lues : le contrôle « quantité × prix = total » les signale.</p>
    </Modal>
  )
}

/** Import d'un fichier de factures transcrites (JSON PharmaFlow). */
export function ImportModal({ onClose }: { onClose: () => void }) {
  const s = useStore((x) => x)
  const [file, setFile] = useState<ImportFile | null>(null)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ created: number; skipped: number; products: number; suppliers: number } | null>(null)
  const plan = useMemo(() => (file ? planImport(s, file) : null), [file, s])

  const pick = async (f?: File) => {
    if (!f) return
    setError(''); setDone(null); setName(f.name)
    try { setFile(parseImportFile(await f.text())) } catch (e) { setFile(null); setError(e instanceof DomainError ? e.message : 'Fichier illisible.') }
  }

  return (
    <Modal open onClose={onClose} size="lg" title={<span className="flex items-center gap-2"><FileUp className="size-5 text-primary" /> Importer des factures</span>}
      subtitle="Fichier de factures transcrites (.json) · tout arrive en brouillon à vérifier"
      footer={<>
        <Button variant="secondary" onClick={onClose}>{done ? 'Fermer' : 'Annuler'}</Button>
        {!done && <Button icon={Check} disabled={!plan || plan.invoices.every((i) => i.duplicate)} onClick={() => { const r = act((d, c) => importInvoices(d, c, file!, defaultLocation())); if (r) setDone(r) }}>Importer en brouillons</Button>}
      </>}>
      {done ? (
        <div className="text-center py-6">
          <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-success"><Check className="size-7" /></span>
          <p className="mt-4 text-lg font-semibold text-navy">{done.created} facture(s) importée(s) en brouillon</p>
          <p className="text-sm text-slate-500 mt-1">{done.suppliers} fournisseur(s) et {done.products} produit(s) créés{done.skipped ? ` · ${done.skipped} déjà présente(s), ignorée(s)` : ''}.</p>
          <p className="text-sm text-slate-600 mt-4 max-w-md mx-auto">Prochaine étape : ouvrez chaque brouillon, saisissez les <b>dates de péremption</b> (et lots), les <b>prix de vente</b>, puis validez.</p>
        </div>
      ) : (
        <>
          <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 p-6 text-center cursor-pointer hover:border-primary hover:bg-primary-50/40 transition">
            <Upload className="size-7 text-slate-400" />
            <span className="text-sm text-slate-600">{name || 'Choisir le fichier (.json)'}</span>
            <input type="file" accept="application/json,.json" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
          </label>
          {error && <p className="mt-4 flex gap-2 text-sm text-danger bg-red-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> {error}</p>}
          {plan && (
            <div className="mt-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                {[['Factures', plan.invoices.filter((i) => !i.duplicate).length], ['Nouveaux fournisseurs', plan.newSuppliers.length], ['Nouveaux produits', plan.newProducts.length], ['Lignes à vérifier', plan.flaggedLines]].map(([l, v]) => (
                  <div key={l} className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">{l}</p><p className="text-xl font-bold text-navy tabular">{v}</p></div>
                ))}
              </div>
              <div className="max-h-72 overflow-y-auto rounded-xl ring-1 ring-slate-200 divide-y divide-slate-100">
                {plan.invoices.map(({ inv, duplicate, flagged }) => (
                  <div key={inv.supplier + inv.number} className={cx('flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm', duplicate && 'opacity-50')}>
                    <span className="font-medium text-navy">{inv.supplier}</span>
                    <span className="text-slate-500">{inv.number} · {dateFr(inv.date)}</span>
                    <span className="ml-auto flex items-center gap-2">
                      {duplicate && <Badge tone="neutral">déjà importée</Badge>}
                      {inv.incomplete && <Badge tone="danger">page manquante</Badge>}
                      {flagged > 0 && <Badge tone="warning">{flagged} à vérifier</Badge>}
                      <span className="tabular font-semibold text-navy">{inv.declaredTotal ? money(inv.declaredTotal) : '—'}</span>
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-500">Les nouveaux produits sont créés dans la catégorie « À classer », à l'unité d'achat (boîte, flacon…) et <b>sans prix de vente</b> : ils ne peuvent pas être vendus tant que vous n'avez pas saisi leur prix.</p>
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
