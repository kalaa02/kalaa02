import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Banknote, Check, FileText, ImagePlus, Phone, Plus, Sparkles, Trash2, Truck, Wand2, AlertTriangle, Mail, MapPin } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Modal, PageHeader, Progress, Select, Table, Tabs, Textarea, cx } from '../components/ui'
import { act, setRaw, useStore } from '../data/store'
import { invoiceBalance, invoicePaid, invoicePayStatus, registerPayment, saveInvoiceDraft, validateInvoice, type InvoiceDraft } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { UNIT_LABEL, describeQty, factorOf, similarity, todayISO } from '../domain/rules'
import { dateFr, money, uid } from '../domain/format'
import type { AppState, Invoice, UnitType } from '../domain/types'

const PAY: Record<'unpaid' | 'partial' | 'paid', [string, 'danger' | 'warning' | 'success']> = { unpaid: ['Impayée', 'danger'], partial: ['Partielle', 'warning'], paid: ['Payée', 'success'] }

export function Purchasing() {
  const s = useStore((x) => x)
  const can = useCan()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [tab, setTab] = useState<'factures' | 'fournisseurs' | 'dettes'>(params.get('fournisseur') ? 'fournisseurs' : 'factures')
  const [supModal, setSupModal] = useState(false)
  const supName = (id: string) => s.suppliers.find((x) => x.id === id)?.name ?? '—'
  const debts = s.invoices.filter((i) => i.status === 'validated' && invoiceBalance(i) > 0)
  const totalDebt = debts.reduce((a, i) => a + invoiceBalance(i), 0)

  return (
    <div>
      <PageHeader title="Achats & fournisseurs" subtitle="Factures, lots, paiements et dettes" icon={Truck}
        actions={<>
          {can('users.manage') && <Button variant="secondary" icon={Plus} onClick={() => setSupModal(true)}>Fournisseur</Button>}
          <Button icon={FileText} onClick={() => nav('/achats/nouvelle')}>Nouvelle facture</Button>
        </>} />
      <div className="grid sm:grid-cols-3 gap-4 mb-6">
        <Card className="p-5"><p className="text-sm text-slate-500">Achats du mois</p><p className="text-2xl font-bold text-navy tabular mt-1">{money(s.invoices.filter((i) => i.status === 'validated' && i.invoiceDate.slice(0, 7) === todayISO().slice(0, 7)).reduce((a, i) => a + i.total, 0))}</p></Card>
        <Card className="p-5"><p className="text-sm text-slate-500">Dettes fournisseurs</p><p className="text-2xl font-bold text-danger tabular mt-1">{money(totalDebt)}</p><p className="text-xs text-slate-500">{debts.length} facture(s)</p></Card>
        <Card className="p-5"><p className="text-sm text-slate-500">Brouillons à valider</p><p className="text-2xl font-bold text-warning tabular mt-1">{s.invoices.filter((i) => i.status === 'draft').length}</p></Card>
      </div>
      <Card>
        <div className="p-4 border-b border-slate-100">
          <Tabs value={tab} onChange={setTab} items={[{ value: 'factures', label: 'Factures', count: s.invoices.length }, { value: 'fournisseurs', label: 'Fournisseurs', count: s.suppliers.length }, { value: 'dettes', label: 'Dettes', count: debts.length }]} />
        </div>
        {(tab === 'factures' || tab === 'dettes') && ((tab === 'dettes' ? debts : s.invoices).length === 0 ? <Empty icon={FileText} title="Aucune facture" /> : (
          <Table head={['N° facture', 'Fournisseur', 'Date', 'Lignes', 'Total', 'Réglé', 'Statut']}>
            {(tab === 'dettes' ? debts : s.invoices).map((i) => {
              const ps = invoicePayStatus(i)
              return (
                <tr key={i.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => nav(`/achats/${i.id}`)}>
                  <td className="px-4 py-3 font-medium text-navy">{i.invoiceNumber || '—'} {i.fromOcr && <Sparkles className="inline size-3.5 text-violet-500" />}</td>
                  <td className="px-4 py-3 text-slate-600">{supName(i.supplierId)}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{dateFr(i.invoiceDate)}</td>
                  <td className="px-4 py-3 text-slate-500">{i.lines.length}</td>
                  <td className="px-4 py-3 font-semibold tabular text-navy whitespace-nowrap">{money(i.total)}</td>
                  <td className="px-4 py-3 w-40">{i.status === 'validated' && <><Progress value={(invoicePaid(i) / Math.max(1, i.total)) * 100} tone={PAY[ps][1] === 'danger' ? 'danger' : PAY[ps][1] === 'warning' ? 'warning' : 'success'} /><p className="text-[11px] text-slate-400 mt-1 tabular">{money(invoicePaid(i))}</p></>}</td>
                  <td className="px-4 py-3">{i.status === 'draft' ? <Badge tone="violet">Brouillon</Badge> : <Badge tone={PAY[ps][1]} dot>{PAY[ps][0]}</Badge>}</td>
                </tr>
              )
            })}
          </Table>
        ))}
        {tab === 'fournisseurs' && (
          <div className="p-4 grid md:grid-cols-2 xl:grid-cols-3 gap-4">
            {s.suppliers.map((sup) => {
              const invs = s.invoices.filter((i) => i.supplierId === sup.id && i.status === 'validated')
              const debt = invs.reduce((a, i) => a + invoiceBalance(i), 0)
              return (
                <div key={sup.id} className={cx('rounded-2xl p-5 ring-1', params.get('fournisseur') === sup.id ? 'ring-2 ring-primary' : 'ring-slate-200')}>
                  <div className="flex items-start gap-3">
                    <span className="grid size-11 place-items-center rounded-xl bg-gradient-to-br from-primary to-navy text-white"><Truck className="size-5" /></span>
                    <div className="min-w-0"><p className="font-semibold text-navy">{sup.name}</p>{sup.contactName && <p className="text-xs text-slate-500">{sup.contactName}</p>}</div>
                  </div>
                  <div className="mt-4 space-y-1.5 text-sm text-slate-600">
                    <p className="flex items-center gap-2"><Phone className="size-3.5 text-slate-400" /> {sup.phone}</p>
                    {sup.email && <p className="flex items-center gap-2"><Mail className="size-3.5 text-slate-400" /> {sup.email}</p>}
                    {sup.address && <p className="flex items-center gap-2"><MapPin className="size-3.5 text-slate-400" /> {sup.address}</p>}
                  </div>
                  <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-2 gap-2 text-sm">
                    <div><p className="text-xs text-slate-500">Achats</p><p className="font-semibold tabular">{money(invs.reduce((a, i) => a + i.total, 0))}</p></div>
                    <div><p className="text-xs text-slate-500">Solde dû</p><p className={cx('font-semibold tabular', debt > 0 ? 'text-danger' : 'text-success')}>{money(debt)}</p></div>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </Card>
      {supModal && <SupplierModal onClose={() => setSupModal(false)} />}
    </div>
  )
}

function SupplierModal({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', contactName: '' })
  return (
    <Modal open onClose={onClose} title="Nouveau fournisseur"
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button disabled={!f.name.trim() || !f.phone.trim()} onClick={() => {
        setRaw((s) => { s.suppliers.push({ id: uid('sup_'), ...f, active: true, createdAt: new Date().toISOString() }); s.auditLogs.unshift({ id: uid('aud_'), actorId: s.currentUserId!, action: 'supplier.create', entityType: 'supplier', entityId: f.name, metadata: {}, createdAt: new Date().toISOString() }) })
        onClose()
      }}>Créer</Button></>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Raison sociale" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Téléphone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Contact"><Input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label="E-mail"><Input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Adresse"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

// ---------- Éditeur de facture ----------
interface EditLine { key: string; productId: string; unit: UnitType; qty: number; unitCost: number; expiryDate: string; batchNumber: string; rawName?: string; confidence?: number }

export function InvoicePage() {
  const { id } = useParams()
  const s = useStore((x) => x)
  const inv = id && id !== 'nouvelle' ? s.invoices.find((x) => x.id === id) : undefined
  if (id && id !== 'nouvelle' && !inv) return <Empty icon={FileText} title="Facture introuvable" />
  if (inv && inv.status === 'validated') return <InvoiceView inv={inv} />
  return <InvoiceEditor key={inv?.id ?? 'new'} inv={inv} />
}

function InvoiceEditor({ inv }: { inv?: Invoice }) {
  const s = useStore((x) => x)
  const can = useCan()
  const nav = useNavigate()
  const [head, setHead] = useState({
    supplierId: inv?.supplierId ?? s.suppliers[0]?.id ?? '', invoiceNumber: inv?.invoiceNumber ?? '', invoiceDate: inv?.invoiceDate ?? todayISO(),
    locationId: inv?.locationId ?? 'loc_reserve', declaredTotal: inv?.declaredTotal ? String(inv.declaredTotal) : '',
  })
  const [fromOcr, setFromOcr] = useState(!!inv?.fromOcr)
  const [lines, setLines] = useState<EditLine[]>(() => inv?.lines.map((l) => ({ key: l.id, productId: l.productId, unit: 'unit', qty: l.quantityBase, unitCost: l.purchasePriceBase, expiryDate: l.expiryDate, batchNumber: l.batchNumber ?? '', rawName: l.rawName, confidence: l.confidence })) ?? [])
  const [ocr, setOcr] = useState(false)
  const [image, setImage] = useState<string | null>(null)

  const prod = (pid: string) => s.products.find((p) => p.id === pid)
  const baseOf = (l: EditLine) => { const p = prod(l.productId); return p ? Math.round(l.qty * factorOf(p, l.unit)) : 0 }
  const costBase = (l: EditLine) => { const p = prod(l.productId); return p ? l.unitCost / factorOf(p, l.unit) : 0 }
  const total = lines.reduce((a, l) => a + l.qty * l.unitCost, 0)
  const declared = Number(head.declaredTotal) || 0
  const mismatch = declared > 0 && Math.abs(declared - total) > 1

  const draft = (): InvoiceDraft => ({
    ...head, declaredTotal: declared, fromOcr,
    lines: lines.map((l) => ({ productId: l.productId, quantityBase: baseOf(l), purchasePriceBase: Math.round(costBase(l) * 100) / 100, expiryDate: l.expiryDate, batchNumber: l.batchNumber || undefined, rawName: l.rawName, confidence: l.confidence })),
  })
  const up = (k: string, patch: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)))
  const addLine = () => setLines((ls) => [...ls, { key: uid(), productId: '', unit: 'box', qty: 1, unitCost: 0, expiryDate: '', batchNumber: '' }])

  const save = (validate: boolean) => {
    const res = act((d, c) => {
      const saved = saveInvoiceDraft(d, c, draft(), inv?.id)
      if (validate) validateInvoice(d, c, saved.id)
      return saved.id
    }, { success: validate ? 'Facture validée : lots et entrées de stock créés.' : 'Brouillon enregistré.' })
    if (res) nav(`/achats/${res}`)
  }

  return (
    <div>
      <Link to="/achats" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Achats</Link>
      <PageHeader title={inv ? `Brouillon ${inv.invoiceNumber}` : 'Nouvelle facture fournisseur'} subtitle="Les lots et mouvements d'entrée sont créés uniquement à la validation" icon={FileText}
        actions={<Button variant="secondary" icon={Wand2} onClick={() => setOcr(true)} className="ring-violet-200 text-violet-700">Lecture IA de facture</Button>} />

      <div className="grid xl:grid-cols-[1fr_320px] gap-6">
        <div className="space-y-6">
          <Card className="p-5">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Field label="Fournisseur"><Select value={head.supplierId} onChange={(e) => setHead({ ...head, supplierId: e.target.value })}>{s.suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>
              <Field label="N° de facture"><Input value={head.invoiceNumber} onChange={(e) => setHead({ ...head, invoiceNumber: e.target.value })} placeholder="FD-2026-001" /></Field>
              <Field label="Date"><Input type="date" value={head.invoiceDate} onChange={(e) => setHead({ ...head, invoiceDate: e.target.value })} /></Field>
              <Field label="Réception dans"><Select value={head.locationId} onChange={(e) => setHead({ ...head, locationId: e.target.value })}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
            </div>
          </Card>
          <Card>
            <CardHeader title="Lignes" subtitle="Quantité, coût, lot et péremption" action={<Button size="sm" icon={Plus} onClick={addLine}>Ligne</Button>} />
            {lines.length === 0 ? <Empty icon={FileText} title="Aucune ligne" text="Ajoutez des lignes ou utilisez la lecture IA." action={<Button icon={Plus} onClick={addLine}>Ajouter une ligne</Button>} /> : (
              <div className="px-4 pb-4 space-y-3">
                {lines.map((l) => {
                  const p = prod(l.productId)
                  const low = l.confidence !== undefined && l.confidence < 0.7
                  return (
                    <div key={l.key} className={cx('rounded-2xl p-4 ring-1', low ? 'bg-amber-50/50 ring-amber-300' : !l.productId ? 'ring-red-200' : 'ring-slate-200')}>
                      {l.rawName && <p className="mb-2 text-xs text-violet-700 flex items-center gap-1.5"><Sparkles className="size-3.5" /> Lu : « {l.rawName} » <Badge tone={low ? 'warning' : 'success'}>confiance {Math.round((l.confidence ?? 0) * 100)} %</Badge></p>}
                      <div className="grid grid-cols-2 md:grid-cols-12 gap-2 items-end">
                        <Field label="Produit" className="col-span-2 md:col-span-4"><Select value={l.productId} onChange={(e) => up(l.key, { productId: e.target.value })}><option value="">— Choisir —</option>{s.products.map((x) => <option key={x.id} value={x.id}>{productLabel(x)}</option>)}</Select></Field>
                        <Field label="Unité" className="md:col-span-2"><Select value={l.unit} onChange={(e) => up(l.key, { unit: e.target.value as UnitType })}>{(p?.units ?? [{ unitType: 'box' as UnitType }]).map((u) => <option key={u.unitType} value={u.unitType}>{UNIT_LABEL[u.unitType]}</option>)}</Select></Field>
                        <Field label="Qté" className="md:col-span-1"><Input type="number" min={1} value={l.qty} onChange={(e) => up(l.key, { qty: Number(e.target.value) })} /></Field>
                        <Field label="Coût / unité achat" className="md:col-span-2"><Input type="number" min={0} value={l.unitCost || ''} onChange={(e) => up(l.key, { unitCost: Number(e.target.value) })} /></Field>
                        <Field label="Péremption" className="md:col-span-2"><Input type="date" value={l.expiryDate} onChange={(e) => up(l.key, { expiryDate: e.target.value })} className={cx(!l.expiryDate && 'ring-red-300')} /></Field>
                        <div className="md:col-span-1 flex justify-end"><Button variant="ghost" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Supprimer"><Trash2 className="size-4" /></Button></div>
                        <Field label="N° de lot" className="md:col-span-3"><Input value={l.batchNumber} onChange={(e) => up(l.key, { batchNumber: e.target.value })} className="font-mono" /></Field>
                        <div className="col-span-2 md:col-span-9 text-xs text-slate-500 md:text-right pb-2">
                          {p && <>= {baseOf(l)} u. ({describeQty(p, baseOf(l))}) · {money(costBase(l))}/u. · prix de vente {money(p.salePriceBase)}/u. · <b className="text-navy">{money(l.qty * l.unitCost)}</b>
                            {costBase(l) > 0 && costBase(l) >= p.salePriceBase && <span className="text-danger font-medium"> · coût ≥ prix de vente !</span>}</>}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-24 h-fit">
          <Card className="p-5 space-y-4">
            <div className="flex justify-between text-sm"><span className="text-slate-500">Lignes</span><span className="font-medium">{lines.length}</span></div>
            <div className="flex justify-between items-end"><span className="text-sm text-slate-500">Total calculé</span><span className="text-2xl font-bold text-navy tabular">{money(total)}</span></div>
            <Field label="Total déclaré sur la facture" hint="Contrôle de cohérence avant validation"><Input type="number" value={head.declaredTotal} onChange={(e) => setHead({ ...head, declaredTotal: e.target.value })} /></Field>
            {mismatch && <p className="flex gap-2 text-sm text-danger bg-red-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> Écart de {money(declared - total)} entre le total déclaré et les lignes.</p>}
            {declared > 0 && !mismatch && <p className="flex gap-2 text-sm text-success bg-emerald-50 rounded-xl p-3"><Check className="size-4" /> Totaux cohérents</p>}
            {image && <img src={image} alt="Photo de la facture" className="rounded-xl ring-1 ring-slate-200 max-h-60 w-full object-contain bg-slate-50" />}
            <div className="grid gap-2 pt-2">
              <Button variant="secondary" onClick={() => save(false)}>Enregistrer le brouillon</Button>
              <Button icon={Check} onClick={() => save(true)} disabled={!can('invoice.validate') || lines.length === 0 || mismatch}>Valider la facture</Button>
              {!can('invoice.validate') && <p className="text-xs text-slate-500 text-center">La validation est réservée au responsable.</p>}
              {fromOcr && <p className="text-xs text-violet-700 text-center">Pré-rempli par lecture IA — vérifiez chaque ligne avant validation.</p>}
            </div>
          </Card>
        </div>
      </div>
      {ocr && <OcrModal s={s} onClose={() => setOcr(false)} onResult={(r) => {
        setFromOcr(true)
        if (r.image) setImage(r.image)
        if (r.invoiceNumber) setHead((h) => ({ ...h, invoiceNumber: r.invoiceNumber!, declaredTotal: r.total ? String(r.total) : h.declaredTotal, supplierId: r.supplierId ?? h.supplierId }))
        setLines((ls) => [...ls, ...r.lines])
      }} />}
    </div>
  )
}

// ---------- Lecture IA / OCR (F-012, section 24) ----------
interface OcrResult { invoiceNumber?: string; total?: number; supplierId?: string; image?: string; lines: EditLine[] }

const SAMPLE = `FOURNISSEUR DEMO 1 - GROSSISTE
Facture N° FD-2026-219   Date: 03/12/2026
Paracetamol 500mg bte/100   x 5   3200   lot PA2611  exp 08/2028
Amoxiciline 500 mg gel. bte 24   x 4   2700  lot AM771 exp 03/2028
Artemether Lumefantrine 20/120  x 6  6000  lot AL55  exp 11/2027
Vitamine C 500  x 3   2500   exp 01/2028
Produit inconnu XYZ  x 2  1000
TOTAL : 75800`

function parseInvoiceText(text: string, s: AppState): OcrResult {
  const res: OcrResult = { lines: [] }
  const num = text.match(/factur\w*\s*n[°o]?\s*[:\s]*([A-Z0-9][\w-]+)/i)
  if (num) res.invoiceNumber = num[1]
  const tot = text.match(/total\s*[:\s]*([\d\s.,]+)/i)
  if (tot) res.total = Number(tot[1].replace(/[\s.,]/g, ''))
  const supLine = text.split('\n')[0]
  const sup = s.suppliers.map((x) => ({ x, sc: similarity(x.name, supLine) })).sort((a, b) => b.sc - a.sc)[0]
  if (sup && sup.sc > 0.4) res.supplierId = sup.x.id
  for (const raw of text.split('\n')) {
    const m = raw.match(/^(.+?)\s+x\s*(\d+)\s+([\d.,]+)(.*)$/i)
    if (!m) continue
    const name = m[1].trim()
    const rest = m[4]
    const exp = rest.match(/exp\w*\s*(\d{1,2})[/-](\d{2,4})/i)
    const lot = rest.match(/lot\s*([A-Z0-9-]+)/i)
    const best = s.products.map((p) => ({ p, sc: Math.max(similarity(`${p.name} ${p.dosage}`, name), similarity(p.name, name.split(/\s+\d/)[0])) })).sort((a, b) => b.sc - a.sc)[0]
    const confident = best && best.sc > 0.45
    let expiryDate = ''
    if (exp) { const y = exp[2].length === 2 ? '20' + exp[2] : exp[2]; const mm = exp[1].padStart(2, '0'); expiryDate = `${y}-${mm}-28` }
    res.lines.push({
      key: uid(), rawName: name, confidence: confident ? Math.min(0.98, best.sc + 0.15) : best?.sc ?? 0,
      productId: confident ? best.p.id : '', unit: confident ? best.p.units[0].unitType : 'box',
      qty: Number(m[2]), unitCost: Number(m[3].replace(/[.,]/g, '')), expiryDate, batchNumber: lot?.[1] ?? '',
    })
  }
  return res
}

function OcrModal({ s, onClose, onResult }: { s: AppState; onClose: () => void; onResult: (r: OcrResult) => void }) {
  const [text, setText] = useState('')
  const [image, setImage] = useState<string | null>(null)
  const [keepImage, setKeepImage] = useState(false)
  const preview = useMemo(() => (text.trim() ? parseInvoiceText(text, s) : null), [text, s])
  return (
    <Modal open onClose={onClose} size="xl" title={<span className="flex items-center gap-2"><Wand2 className="size-5 text-violet-600" /> Lecture IA de facture</span>}
      subtitle="L'IA accélère la saisie : rien n'est validé sans votre contrôle (RG-014)."
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button disabled={!preview?.lines.length} onClick={() => { onResult({ ...preview!, image: keepImage ? image ?? undefined : undefined }); onClose() }}>Pré-remplir le brouillon ({preview?.lines.length ?? 0} lignes)</Button></>}>
      <div className="grid lg:grid-cols-2 gap-5">
        <div className="space-y-3">
          <label className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-300 p-6 text-center cursor-pointer hover:border-primary hover:bg-primary-50/40 transition">
            {image ? <img src={image} alt="" className="max-h-48 rounded-lg" /> : <><ImagePlus className="size-8 text-slate-400" /><span className="text-sm text-slate-600">Photo de la facture (facultative)</span></>}
            <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) { const r = new FileReader(); r.onload = () => setImage(r.result as string); r.readAsDataURL(f) } }} />
          </label>
          {image && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={keepImage} onChange={(e) => setKeepImage(e.target.checked)} className="accent-primary" /> Associer la photo à la facture</label>}
          <Field label="Texte de la facture" hint={<>Collez le texte extrait (OCR du téléphone, PDF…). <button type="button" className="text-primary underline" onClick={() => setText(SAMPLE)}>Essayer un exemple</button></>}>
            <Textarea value={text} onChange={(e) => setText(e.target.value)} className="min-h-56 font-mono text-xs" placeholder={'Nom produit  x qté  prix  lot XXX  exp MM/AAAA'} />
          </Field>
          <p className="text-[11px] text-slate-400">Dans cette version, l'analyse est effectuée localement sur le texte. Le branchement d'un service OCR/IA côté serveur (Cloud Function) est prévu par l'architecture.</p>
        </div>
        <div>
          <p className="text-sm font-medium text-slate-700 mb-2">Champs détectés</p>
          {!preview ? <Empty icon={Sparkles} title="En attente du texte" /> : (
            <div className="space-y-2">
              <div className="grid grid-cols-3 gap-2 text-sm">
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">N°</p><p className="font-medium">{preview.invoiceNumber ?? '—'}</p></div>
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Fournisseur</p><p className="font-medium truncate">{s.suppliers.find((x) => x.id === preview.supplierId)?.name ?? '—'}</p></div>
                <div className="rounded-xl bg-slate-50 p-3"><p className="text-xs text-slate-500">Total</p><p className="font-medium">{preview.total ? money(preview.total) : '—'}</p></div>
              </div>
              {preview.lines.map((l) => {
                const p = s.products.find((x) => x.id === l.productId)
                const low = (l.confidence ?? 0) < 0.7
                return (
                  <div key={l.key} className={cx('rounded-xl p-3 ring-1 text-sm', low ? 'ring-amber-300 bg-amber-50/60' : 'ring-slate-200')}>
                    <div className="flex justify-between gap-2"><span className="text-slate-500 truncate">« {l.rawName} »</span><Badge tone={low ? 'warning' : 'success'}>{Math.round((l.confidence ?? 0) * 100)} %</Badge></div>
                    <p className="mt-1 font-medium text-navy">→ {p ? productLabel(p) : <span className="text-danger">produit à associer manuellement</span>}</p>
                    <p className="text-xs text-slate-500">{l.qty} × {money(l.unitCost)} {l.batchNumber && `· lot ${l.batchNumber}`} {l.expiryDate && `· exp. ${l.expiryDate.slice(0, 7)}`}</p>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}

function InvoiceView({ inv }: { inv: Invoice }) {
  const s = useStore((x) => x)
  const can = useCan()
  const [pay, setPay] = useState({ open: false, amount: '', method: 'Espèces' })
  const sup = s.suppliers.find((x) => x.id === inv.supplierId)
  const ps = invoicePayStatus(inv)
  const bal = invoiceBalance(inv)
  const lots = s.lots.filter((l) => l.invoiceId === inv.id)
  return (
    <div>
      <Link to="/achats" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Achats</Link>
      <PageHeader title={`Facture ${inv.invoiceNumber}`} subtitle={`${sup?.name} · ${dateFr(inv.invoiceDate)} · validée par ${s.users.find((u) => u.id === inv.validatedBy)?.displayName}`} icon={FileText}
        actions={bal > 0 && can('invoice.validate') ? <Button icon={Banknote} onClick={() => setPay({ open: true, amount: String(bal), method: 'Espèces' })}>Enregistrer un paiement</Button> : undefined} />
      <div className="grid xl:grid-cols-[1fr_340px] gap-6">
        <Card>
          <CardHeader title="Lignes & lots créés" subtitle={`${lots.length} lots · réception ${s.locations.find((l) => l.id === inv.locationId)?.name}`} />
          <Table head={['Produit', 'Lot', 'Péremption', 'Quantité', 'Coût/u.', 'Montant']}>
            {inv.lines.map((l) => {
              const p = s.products.find((x) => x.id === l.productId)!
              return (
                <tr key={l.id}>
                  <td className="px-4 py-3"><Link to={`/produits/${p.id}`} className="font-medium text-navy hover:text-primary">{productLabel(p)}</Link>{l.rawName && <p className="text-xs text-violet-600">IA : « {l.rawName} »</p>}</td>
                  <td className="px-4 py-3 font-mono text-xs">{l.batchNumber ?? '—'}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{dateFr(l.expiryDate)}</td>
                  <td className="px-4 py-3 tabular">{l.quantityBase} <span className="text-xs text-slate-400">{describeQty(p, l.quantityBase)}</span></td>
                  <td className="px-4 py-3 tabular">{money(l.purchasePriceBase)}</td>
                  <td className="px-4 py-3 tabular font-semibold">{money(l.quantityBase * l.purchasePriceBase)}</td>
                </tr>
              )
            })}
          </Table>
        </Card>
        <Card className="p-5 h-fit space-y-4">
          <div className="flex justify-between items-center"><span className="text-sm text-slate-500">Statut</span><Badge tone={PAY[ps][1]} dot>{PAY[ps][0]}</Badge></div>
          <div className="flex justify-between"><span className="text-sm text-slate-500">Total</span><span className="font-bold text-navy tabular">{money(inv.total)}</span></div>
          <div className="flex justify-between"><span className="text-sm text-slate-500">Réglé</span><span className="font-semibold text-success tabular">{money(invoicePaid(inv))}</span></div>
          <Progress value={(invoicePaid(inv) / Math.max(1, inv.total)) * 100} tone="success" />
          <div className="flex justify-between"><span className="text-sm text-slate-500">Solde dû</span><span className={cx('text-xl font-bold tabular', bal > 0 ? 'text-danger' : 'text-success')}>{money(bal)}</span></div>
          <div className="pt-3 border-t border-slate-100">
            <p className="text-sm font-medium text-slate-700 mb-2">Paiements</p>
            {inv.payments.length === 0 ? <p className="text-sm text-slate-400">Aucun paiement</p> : inv.payments.map((p) => (
              <div key={p.id} className="flex justify-between text-sm py-1.5"><span className="text-slate-500">{dateFr(p.paidAt)} · {p.method}</span><span className="font-medium tabular">{money(p.amount)}</span></div>
            ))}
          </div>
        </Card>
      </div>
      <Modal open={pay.open} onClose={() => setPay({ ...pay, open: false })} title="Paiement fournisseur" subtitle={`Solde dû : ${money(bal)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setPay({ ...pay, open: false })}>Annuler</Button><Button onClick={() => { if (act((d, c) => registerPayment(d, c, inv.id, Number(pay.amount), pay.method), { success: 'Paiement enregistré.' }) !== undefined) setPay({ ...pay, open: false }) }}>Enregistrer</Button></>}>
        <div className="space-y-4">
          <Field label="Montant (FC)" hint="Ne peut dépasser le solde dû"><Input type="number" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
          <Field label="Mode"><Select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{['Espèces', 'Virement', 'Chèque'].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        </div>
      </Modal>
    </div>
  )
}
