import { Fragment, useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { TableImport } from './TableImport'
import { ArrowLeft, Banknote, CalendarClock, Camera, Check, Pencil, Split, FileSpreadsheet, FileText, FileUp, Phone, Plus, Sparkles, Trash2, Truck, Wand2, AlertTriangle, Mail, MapPin, StickyNote } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Empty, Field, Input, Modal, PageHeader, Progress, Select, Table, Tabs, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { addBarcode, editValidatedInvoice, invoiceBalance, invoiceGross, invoicePaid, invoicePayStatus, cityPurchaseReport, paySupplierAccount, registerPayment, saveInvoiceDraft, saveSupplier, supplierPaymentsByMonth, setSalePrice, validateInvoice, type Ctx, type InvoiceDraft } from '../data/services'
import { ProductForm } from './ProductForm'
import { CameraScanner } from '../components/CameraScanner'
import { findByCode, parseGs1 } from '../domain/gs1'
import { getState } from '../data/store'
import { LotInfoModal } from './ProductDetail'
import { findProductByName } from '../data/importInvoices'
import { ImportModal, ReaderModal, type DetectedInvoice } from './InvoiceReader'
import { productLabel, useCan } from '../data/selectors'
import { CITY_PURCHASE_METHOD, describeQty, factorOf, similarity, todayISO, unitTitle, maxExpiryISO } from '../domain/rules'
import { dateFr, money, uid } from '../domain/format'
import type { AppState, Invoice, Supplier, UnitType } from '../domain/types'

const PAY: Record<'unpaid' | 'partial' | 'paid', [string, 'danger' | 'warning' | 'success']> = { unpaid: ['Impayée', 'danger'], partial: ['Partielle', 'warning'], paid: ['Payée', 'success'] }

export function Purchasing() {
  const s = useStore((x) => x)
  const can = useCan()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const [tab, setTab] = useState<'factures' | 'fournisseurs' | 'dettes' | 'paiements' | 'ville'>(params.get('fournisseur') ? 'fournisseurs' : (['paiements', 'ville'] as const).find((x) => x === params.get('onglet')) ?? 'factures')
  const [cityMonth, setCityMonth] = useState(todayISO().slice(0, 7))
  const city = useMemo(() => cityPurchaseReport(s, cityMonth), [s, cityMonth])
  const cityGaps = city.filter((d) => Math.abs(d.diff) > 1).length
  const [editSup, setEditSup] = useState<Supplier | null>(null)
  const [paying, setPaying] = useState<Supplier | null>(null)
  const paid = useMemo(() => supplierPaymentsByMonth(s), [s])
  const months = useMemo(() => { const out: string[] = []; const d = new Date(); d.setDate(1); for (let i = 0; i < 6; i++) { out.unshift(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); d.setMonth(d.getMonth() - 1) } return out }, [])
  const thisMonth = months[months.length - 1]
  const paidThisMonth = [...paid.values()].reduce((a, m) => a + (m.get(thisMonth) ?? 0), 0)
  const [supModal, setSupModal] = useState(false)
  const [reader, setReader] = useState(false)
  const [importing, setImporting] = useState(false)
  const [tableImport, setTableImport] = useState(false)
  const supName = (id: string) => s.suppliers.find((x) => x.id === id)?.name ?? '—'
  const debts = s.invoices.filter((i) => i.status === 'validated' && invoiceBalance(i) > 0)
  const totalDebt = debts.reduce((a, i) => a + invoiceBalance(i), 0)

  return (
    <div>
      <PageHeader title="Achats & fournisseurs" subtitle="Factures, lots, paiements et dettes" icon={Truck}
        actions={<>
          {can('invoice.create') && <Button variant="secondary" icon={Plus} onClick={() => setSupModal(true)}>Fournisseur</Button>}
          {can('users.manage') && <Button variant="secondary" icon={FileSpreadsheet} onClick={() => setTableImport(true)}>Importer Excel</Button>}
          {can('catalog.edit') && <Button variant="secondary" icon={FileUp} onClick={() => setImporting(true)}>Importer JSON</Button>}
          <Button variant="secondary" icon={Wand2} className="ring-violet-200 text-violet-700" onClick={() => setReader(true)}>Lire des factures</Button>
          <Button icon={FileText} onClick={() => nav('/achats/nouvelle')}>Nouvelle facture</Button>
        </>} />
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        <Card className="p-5"><p className="text-sm text-slate-500">Achats du mois</p><p className="text-2xl font-bold text-navy tabular mt-1">{money(s.invoices.filter((i) => i.status === 'validated' && i.invoiceDate.slice(0, 7) === todayISO().slice(0, 7)).reduce((a, i) => a + i.total, 0))}</p></Card>
        <Card className="p-5 cursor-pointer hover:ring-primary/40" onClick={() => setTab('paiements')}><p className="text-sm text-slate-500">Payé aux fournisseurs ce mois</p><p className="text-2xl font-bold text-success tabular mt-1">{money(paidThisMonth)}</p><p className="text-xs text-slate-500">détail par fournisseur et par mois</p></Card>
        <Card className="p-5"><p className="text-sm text-slate-500">Dettes fournisseurs</p><p className="text-2xl font-bold text-danger tabular mt-1">{money(totalDebt)}</p><p className="text-xs text-slate-500">{debts.length} facture(s)</p></Card>
        <Card className="p-5"><p className="text-sm text-slate-500">Brouillons à valider</p><p className="text-2xl font-bold text-warning tabular mt-1">{s.invoices.filter((i) => i.status === 'draft').length}</p></Card>
      </div>
      <Card>
        <div className="p-4 border-b border-slate-100">
          <Tabs value={tab} onChange={setTab} items={[{ value: 'factures', label: 'Factures', count: s.invoices.length }, { value: 'fournisseurs', label: 'Fournisseurs', count: s.suppliers.length }, { value: 'dettes', label: 'Dettes', count: debts.length }, { value: 'paiements', label: 'Payé par mois' }, { value: 'ville', label: 'Achat ville', count: cityGaps || undefined }]} />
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
                  <td className="px-4 py-3">{i.status === 'draft' ? <span className="flex gap-1.5"><Badge tone="violet">Brouillon</Badge>{i.lines.some((l) => l.flag) && <Badge tone="warning">{i.lines.filter((l) => l.flag).length} à vérifier</Badge>}</span> : <span className="flex gap-1.5"><Badge tone={PAY[ps][1]} dot>{PAY[ps][0]}</Badge>{i.historical && <Badge>Historique</Badge>}</span>}</td>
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
                  <div className="mt-4 pt-4 border-t border-slate-100 grid grid-cols-3 gap-2 text-sm">
                    <div><p className="text-xs text-slate-500">Achats</p><p className="font-semibold tabular">{money(invs.reduce((a, i) => a + i.total, 0))}</p></div>
                    <div><p className="text-xs text-slate-500">Payé ce mois</p><p className="font-semibold tabular text-success">{money(paid.get(sup.id)?.get(thisMonth) ?? 0)}</p></div>
                    <div><p className="text-xs text-slate-500">Solde dû</p><p className={cx('font-semibold tabular', debt > 0 ? 'text-danger' : 'text-success')}>{money(debt)}</p></div>
                  </div>
                  <div className="mt-3 flex gap-2">
                    {debt > 0 && can('invoice.validate') && <Button size="sm" icon={Banknote} onClick={() => setPaying(sup)}>Payer</Button>}
                    {can('catalog.edit') && <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEditSup(sup)}>Modifier</Button>}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {tab === 'ville' && (
          <div>
            <div className="flex flex-wrap items-center gap-3 px-4 py-3">
              <Input type="month" value={cityMonth} onChange={(e) => setCityMonth(e.target.value)} className="!w-44" aria-label="Mois" />
              <p className="flex-1 min-w-60 text-xs text-slate-500">Chaque jour : argent sorti en « Achat ville » (Dépenses) comparé aux factures du même jour marquées « Payée par Achat ville ». Écart négatif = argent sorti sans facture ; positif = factures au-delà de la sortie.</p>
            </div>
            {city.length === 0 ? <Empty icon={Banknote} title="Aucune sortie Achat ville ce mois" text="Enregistrez la sortie dans Dépenses (catégorie « Achat ville »), puis la facture avec « Payée par Achat ville »." /> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr>
                    {['Date', 'Sorties Achat ville', 'Factures Achat ville', 'Écart', 'Contrôle'].map((h, i) => <th key={h} className={cx('px-4 py-2.5 font-medium', i > 0 && i < 4 ? 'text-right' : 'text-left')}>{h}</th>)}
                  </tr></thead>
                  <tbody>
                    {city.map((d) => {
                      const ok = Math.abs(d.diff) <= 1
                      return (
                        <tr key={d.date} className={cx('border-t border-slate-100 align-top', !ok && 'bg-red-50/40')}>
                          <td className="px-4 py-2.5 whitespace-nowrap font-medium text-navy">{dateFr(d.date)}</td>
                          <td className="px-4 py-2.5 text-right tabular">{d.outCount ? <>{money(d.outflows)}<span className="block text-xs text-slate-400">{d.outCount} sortie(s)</span></> : <span className="text-slate-300">—</span>}</td>
                          <td className="px-4 py-2.5 text-right tabular">{d.invoiceList.length ? <>{money(d.invoices)}{d.invoiceList.map((i) => <Link key={i.id} to={`/achats/${i.id}`} className="block text-xs text-primary hover:underline">{supName(i.supplierId)} · {i.number || '—'}{i.status === 'draft' ? ' (brouillon)' : ''}</Link>)}</> : <span className="text-slate-300">—</span>}</td>
                          <td className={cx('px-4 py-2.5 text-right tabular font-semibold', ok ? 'text-success' : 'text-danger')}>{ok ? 'OK' : `${d.diff > 0 ? '+' : ''}${money(d.diff)}`}</td>
                          <td className="px-4 py-2.5 text-xs">{ok ? <span className="text-success">Factures = sorties</span>
                            : d.outflows > 0 && !d.invoices ? <span className="text-danger">Argent sorti, aucune facture reçue</span>
                            : d.outflows === 0 ? <span className="text-danger">Facture sans sortie Achat ville</span>
                            : d.diff < 0 ? <span className="text-danger">Il manque {money(-d.diff)} de factures (ou la monnaie à rendre)</span>
                            : <span className="text-danger">Factures supérieures de {money(d.diff)} à la sortie</span>}
                            {d.others > 0 && !ok && <span className="block text-amber-700">Autre(s) facture(s) non payée(s) ce jour : {money(d.others)}. Si elle(s) vien(nen)t de l'Achat ville, payez-la avec le mode « Achat ville ».</span>}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot><tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-navy">
                    <td className="px-4 py-2.5">Total du mois</td>
                    <td className="px-4 py-2.5 text-right tabular">{money(city.reduce((a, d) => a + d.outflows, 0))}</td>
                    <td className="px-4 py-2.5 text-right tabular">{money(city.reduce((a, d) => a + d.invoices, 0))}</td>
                    <td className="px-4 py-2.5 text-right tabular">{money(city.reduce((a, d) => a + d.diff, 0))}</td>
                    <td className="px-4 py-2.5 text-xs font-normal text-slate-500">{cityGaps ? `${cityGaps} jour(s) avec écart` : 'Aucun écart'}</td>
                  </tr></tfoot>
                </table>
              </div>
            )}
          </div>
        )}
        {tab === 'paiements' && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500"><tr>
                <th className="px-4 py-2.5 text-left font-medium">Fournisseur</th>
                {months.map((m) => <th key={m} className="px-3 py-2.5 text-right font-medium whitespace-nowrap">{new Date(`${m}-01T12:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' })}</th>)}
                <th className="px-3 py-2.5 text-right font-medium">Total 6 mois</th><th className="px-4 py-2.5 text-right font-medium">Solde dû</th>
              </tr></thead>
              <tbody>
                {s.suppliers.map((sup) => {
                  const row = paid.get(sup.id)
                  const debt = s.invoices.filter((i) => i.supplierId === sup.id && i.status === 'validated').reduce((a, i) => a + invoiceBalance(i), 0)
                  return (
                    <tr key={sup.id} className="border-t border-slate-100">
                      <td className="px-4 py-2.5 font-medium text-navy">{sup.name}</td>
                      {months.map((m) => <td key={m} className={cx('px-3 py-2.5 text-right tabular', row?.get(m) ? 'text-navy' : 'text-slate-300')}>{row?.get(m) ? money(row.get(m)!) : '—'}</td>)}
                      <td className="px-3 py-2.5 text-right tabular font-semibold text-success">{money(months.reduce((a, m) => a + (row?.get(m) ?? 0), 0))}</td>
                      <td className={cx('px-4 py-2.5 text-right tabular font-semibold', debt > 0 ? 'text-danger' : 'text-slate-400')}>{money(debt)}</td>
                    </tr>
                  )
                })}
              </tbody>
              <tfoot><tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold text-navy">
                <td className="px-4 py-2.5">Total</td>
                {months.map((m) => <td key={m} className="px-3 py-2.5 text-right tabular">{money([...paid.values()].reduce((a, r) => a + (r.get(m) ?? 0), 0))}</td>)}
                <td className="px-3 py-2.5 text-right tabular">{money(months.reduce((a, m) => a + [...paid.values()].reduce((b, r) => b + (r.get(m) ?? 0), 0), 0))}</td>
                <td className="px-4 py-2.5 text-right tabular text-danger">{money(totalDebt)}</td>
              </tr></tfoot>
            </table>
            <p className="px-4 py-3 text-xs text-slate-500">Chaque paiement (à la réception, depuis une facture ou « Payer » un fournisseur) est aussi enregistré dans Dépenses, catégorie « Paiement fournisseur ».</p>
          </div>
        )}
      </Card>
      {supModal && <SupplierModal onClose={() => setSupModal(false)} />}
      {editSup && <SupplierModal supplier={editSup} onClose={() => setEditSup(null)} />}
      {paying && <PaySupplierModal supplier={paying} onClose={() => setPaying(null)} />}
      {reader && <ReaderModal onClose={() => setReader(false)} />}
      {importing && <ImportModal onClose={() => setImporting(false)} />}
      {tableImport && <TableImport kind="invoices" onClose={() => setTableImport(false)} />}
    </div>
  )
}

function PaySupplierModal({ supplier, onClose }: { supplier: Supplier; onClose: () => void }) {
  const s = useStore((x) => x)
  const open = s.invoices.filter((i) => i.supplierId === supplier.id && i.status === 'validated' && invoiceBalance(i) > 0).sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate))
  const due = open.reduce((a, i) => a + invoiceBalance(i), 0)
  const [f, setF] = useState({ amount: '', method: 'Espèces' })
  return (
    <Modal open onClose={onClose} size="sm" title={`Payer ${supplier.name}`} subtitle={`Solde dû : ${money(due)} sur ${open.length} facture(s)`}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button disabled={!(Number(f.amount) > 0)} onClick={() => {
        if (act((d, c) => paySupplierAccount(d, c, supplier.id, Number(f.amount), f.method), { success: 'Paiement enregistré (aussi dans Dépenses).' }) !== undefined) onClose()
      }}>Enregistrer le paiement</Button></>}>
      <div className="space-y-4">
        <Field label="Montant (FC)" hint="Réparti sur les factures impayées, de la plus ancienne à la plus récente"><div className="flex gap-2"><Input type="number" min={0} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className="h-12 text-lg font-semibold" autoFocus /><Button variant="secondary" onClick={() => setF({ ...f, amount: String(Math.round(due * 100) / 100) })}>Tout</Button></div></Field>
        <Field label="Payé par"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['Espèces', 'Virement', 'Chèque', 'Mobile money', CITY_PURCHASE_METHOD].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        <ul className="text-xs text-slate-500 space-y-1">{open.map((i) => <li key={i.id} className="flex justify-between"><span>Facture {i.invoiceNumber || '—'} · {dateFr(i.invoiceDate)}</span><span className="tabular">{money(invoiceBalance(i))}</span></li>)}</ul>
      </div>
    </Modal>
  )
}

export function SupplierModal({ onClose, supplier, onSaved }: { onClose: () => void; supplier?: Supplier; onSaved?: (id: string) => void }) {
  const [f, setF] = useState({ name: supplier?.name ?? '', phone: supplier?.phone ?? '', email: supplier?.email ?? '', address: supplier?.address ?? '', contactName: supplier?.contactName ?? '' })
  return (
    <Modal open onClose={onClose} title={supplier ? `Modifier ${supplier.name}` : 'Nouveau fournisseur'}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button disabled={!f.name.trim()} onClick={() => {
        const id = act((d, c) => saveSupplier(d, c, f, supplier?.id).id, { success: supplier ? 'Fournisseur modifié.' : 'Fournisseur ajouté.' })
        if (id) { onSaved?.(id); onClose() }
      }}>{supplier ? 'Enregistrer' : 'Créer'}</Button></>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Raison sociale" className="sm:col-span-2"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="Téléphone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Contact"><Input value={f.contactName} onChange={(e) => setF({ ...f, contactName: e.target.value })} /></Field>
        <Field label="E-mail"><Input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Adresse"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

// ---------- Éditeur de facture ----------
interface EditLine {
  key: string; lineId?: string; productId: string; unit: UnitType; qty: number; unitCost: number; expiryDate: string; batchNumber: string
  rawName?: string; confidence?: number; flag?: string; note?: string; salePrice?: string; scannedCode?: string
}

export function InvoicePage() {
  const { id } = useParams()
  const s = useStore((x) => x)
  const [params] = useSearchParams()
  const inv = id && id !== 'nouvelle' ? s.invoices.find((x) => x.id === id) : undefined
  if (id && id !== 'nouvelle' && !inv) return <Empty icon={FileText} title="Facture introuvable" />
  if (inv && inv.status === 'validated' && params.get('modifier') !== '1') return <InvoiceView inv={inv} />
  return <InvoiceEditor key={(inv?.id ?? 'new') + (inv?.status ?? '')} inv={inv} />
}

function InvoiceEditor({ inv }: { inv?: Invoice }) {
  const s = useStore((x) => x)
  const can = useCan()
  const nav = useNavigate()
  const fixing = inv?.status === 'validated'
  const [editProduct, setEditProduct] = useState<string | null>(null)
  const [head, setHead] = useState({
    supplierId: inv?.supplierId ?? s.suppliers[0]?.id ?? '', invoiceNumber: inv?.invoiceNumber ?? '', invoiceDate: inv?.invoiceDate ?? todayISO(),
    locationId: inv?.locationId ?? s.locations.find((l) => l.type === 'storage')?.id ?? s.locations[0]?.id ?? '',
    declaredTotal: inv?.declaredTotal ? String(inv.declaredTotal) : '',
    discount: inv?.discount ? String(inv.discount) : '', discountPct: inv?.discountPct ? String(inv.discountPct) : '', paidOnReceipt: inv?.paidOnReceipt ? String(inv.paidOnReceipt) : '',
    payMode: (inv?.paidMethod === CITY_PURCHASE_METHOD ? 'city' : !inv?.paidOnReceipt ? 'credit' : inv.paidOnReceipt >= inv.total - 1 ? 'full' : 'partial') as 'credit' | 'full' | 'partial' | 'city',
    paidMethod: inv?.paidMethod ?? 'Espèces',
  })
  const [newSupplier, setNewSupplier] = useState(false)
  const [fromOcr, setFromOcr] = useState(!!inv?.fromOcr)
  const baseUnit = (pid: string): UnitType => s.products.find((p) => p.id === pid)?.units.find((u) => u.factorToBaseUnit === 1)?.unitType ?? 'unit'
  // Ligne affichée dans le plus grand conditionnement qui tombe juste (ex. 200 comprimés = 2 boîtes de 100)
  const bestUnit = (pid: string, qb: number) => { const p = s.products.find((x) => x.id === pid); const u = p?.units.filter((x) => qb > 0 && qb % x.factorToBaseUnit === 0).sort((a, b) => b.factorToBaseUnit - a.factorToBaseUnit)[0]; return { unit: u?.unitType ?? baseUnit(pid), f: u?.factorToBaseUnit ?? 1 } }
  const [lines, setLines] = useState<EditLine[]>(() => inv?.lines.map((l) => ({ l, b: bestUnit(l.productId, l.quantityBase) })).map(({ l, b }) => ({
    key: l.id, lineId: l.id, productId: l.productId, unit: b.unit, qty: l.quantityBase / b.f, unitCost: Math.round(l.purchasePriceBase * b.f * 100) / 100, expiryDate: l.expiryDate,
    batchNumber: l.batchNumber ?? '', rawName: l.rawName, confidence: l.confidence, flag: l.flag, note: l.note,
  })) ?? [])
  const [ocr, setOcr] = useState(false)
  const [image, setImage] = useState<string | null>(null)
  const [bulkExpiry, setBulkExpiry] = useState('')
  const [scanning, setScanning] = useState(false)

  /** Boîte scannée : +1 sur la ligne du même produit / péremption / lot, sinon nouvelle ligne pré-remplie. */
  const onScan = (raw: string): string => {
    const st = getState()
    const p = findByCode(st.products, raw)
    const g = parseGs1(raw)
    if (!p) {
      setLines((ls) => [...ls, { key: uid(), productId: '', unit: 'box', qty: 1, unitCost: 0, expiryDate: g?.expiry ?? '', batchNumber: g?.batch ?? '', scannedCode: g?.gtin ?? raw.trim() }])
      return `Code inconnu ${g?.gtin ?? raw.trim()} : ligne ajoutée, choisissez le produit`
    }
    const big = p.units.reduce((a, u) => (u.factorToBaseUnit > a.factorToBaseUnit ? u : a), p.units[0])
    setLines((ls) => {
      const i = ls.findIndex((l) => l.productId === p.id && l.unit === big.unitType && (!g?.expiry || l.expiryDate === g.expiry || !l.expiryDate) && (!g?.batch || !l.batchNumber || l.batchNumber === g.batch))
      if (i >= 0) return ls.map((l, k) => (k === i ? { ...l, qty: l.qty + 1, expiryDate: l.expiryDate || g?.expiry || '', batchNumber: l.batchNumber || g?.batch || '' } : l))
      const prev = ls.find((l) => l.productId === p.id && l.unit === big.unitType)
      const lastLot = st.lots.filter((l) => l.productId === p.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
      return [...ls, { key: uid(), productId: p.id, unit: big.unitType, qty: 1, unitCost: prev?.unitCost ?? (lastLot ? Math.round(lastLot.purchasePriceBase * big.factorToBaseUnit) : 0), expiryDate: g?.expiry ?? '', batchNumber: g?.batch ?? '' }]
    })
    return `${productLabel(p)} +1${g?.expiry ? ` · exp. ${dateFr(g.expiry)}` : ''}`
  }

  const prod = (pid: string) => s.products.find((p) => p.id === pid)
  const baseOf = (l: EditLine) => { const p = prod(l.productId); return p ? Math.round(l.qty * factorOf(p, l.unit)) : 0 }
  const costBase = (l: EditLine) => { const p = prod(l.productId); return p ? l.unitCost / factorOf(p, l.unit) : 0 }
  const gross = invoiceGross(lines.map((l) => ({ quantityBase: l.qty, purchasePriceBase: l.unitCost })))
  const pct = Number(String(head.discountPct).replace(',', '.')) || 0
  const discount = pct > 0 ? Math.round(gross * pct) / 100 : Number(head.discount) || 0
  const total = Math.round((gross - discount) * 100) / 100
  const paidNow = head.payMode === 'full' || head.payMode === 'city' ? total : head.payMode === 'partial' ? Number(head.paidOnReceipt) || 0 : 0
  const declared = Number(head.declaredTotal) || 0
  const mismatch = declared > 0 && Math.abs(declared - total) > 1
  const missingExpiry = lines.filter((l) => !l.expiryDate).length
  const flagged = lines.filter((l) => l.flag).length
  const noPrice = lines.filter((l) => { const p = prod(l.productId); return p && !(p.salePriceBase > 0) && !(Number(l.salePrice) > 0) }).length

  const draft = (): InvoiceDraft => ({
    supplierId: head.supplierId, invoiceNumber: head.invoiceNumber, invoiceDate: head.invoiceDate, locationId: head.locationId,
    declaredTotal: declared, fromOcr, discount, discountPct: pct || undefined, paidOnReceipt: paidNow, paidMethod: paidNow > 0 ? (head.payMode === 'city' ? CITY_PURCHASE_METHOD : head.paidMethod) : undefined, notes: inv?.notes,
    lines: lines.map((l) => ({
      id: l.lineId, productId: l.productId, quantityBase: baseOf(l), purchasePriceBase: Math.round(costBase(l) * 100) / 100, expiryDate: l.expiryDate,
      batchNumber: l.batchNumber || undefined, rawName: l.rawName, confidence: l.confidence, flag: l.flag, note: l.note,
    })),
  })
  const up = (k: string, patch: Partial<EditLine>) => setLines((ls) => ls.map((l) => (l.key === k ? { ...l, ...patch } : l)))
  const addLine = () => setLines((ls) => [...ls, { key: uid(), productId: '', unit: 'box', qty: 1, unitCost: 0, expiryDate: '', batchNumber: '' }])

  // Codes scannés inconnus, rattachés à un produit choisi : enregistrés sur la fiche produit (scan suivant reconnu)
  const linkCodes = (d: AppState, c: Ctx) => {
    if (!can('catalog.edit')) return
    for (const l of lines) if (l.scannedCode && l.productId && !findByCode(d.products, l.scannedCode)) addBarcode(d, c, l.productId, l.scannedCode)
  }
  const save = (validate: boolean) => {
    if (fixing) {
      const ok = act((d, c) => {
        for (const l of lines) if (Number(l.salePrice) > 0 && l.productId) setSalePrice(d, c, l.productId, Number(l.salePrice))
        linkCodes(d, c)
        return editValidatedInvoice(d, c, inv!.id, draft()).id
      }, { success: 'Facture corrigée : stock et lots mis à jour.' })
      if (ok) nav(`/achats/${inv!.id}`)
      return
    }
    const res = act((d, c) => {
      for (const l of lines) if (Number(l.salePrice) > 0 && l.productId) setSalePrice(d, c, l.productId, Number(l.salePrice))
      linkCodes(d, c)
      const saved = saveInvoiceDraft(d, c, draft(), inv?.id)
      if (validate) validateInvoice(d, c, saved.id)
      return saved.id
    }, { success: validate ? 'Facture validée : lots et entrées de stock créés.' : 'Brouillon enregistré.' })
    if (res) nav(`/achats/${res}`)
  }

  const useDetected = (d: DetectedInvoice, thumb?: string) => {
    setFromOcr(true)
    if (thumb) setImage(thumb)
    const sup = s.suppliers.find((x) => x.name.toUpperCase() === d.supplier.toUpperCase())
    setHead((h) => ({
      ...h, invoiceNumber: d.number || h.invoiceNumber, invoiceDate: d.date || h.invoiceDate, supplierId: sup?.id ?? h.supplierId,
      declaredTotal: d.declaredTotal ? String(d.declaredTotal) : h.declaredTotal,
      discountPct: d.discountPct ? String(d.discountPct) : h.discountPct,
      discount: d.discountPct && d.declaredTotal ? String(Math.round((invoiceGross(d.lines.map((l) => ({ quantityBase: l.qty, purchasePriceBase: l.unitPrice }))) - d.declaredTotal) * 100) / 100) : h.discount,
    }))
    setLines((ls) => [...ls, ...d.lines.map((l) => {
      const exact = findProductByName(s, l.name)
      const best = exact ? { p: exact, sc: 1 } : s.products.filter((p) => !p.deletedAt).map((p) => ({ p, sc: similarity(p.name, l.name) })).sort((a, b) => b.sc - a.sc)[0]
      const confident = best && best.sc > 0.6
      return {
        key: uid(), productId: confident ? best.p.id : '', unit: confident ? baseUnit(best.p.id) : 'box' as UnitType, qty: l.qty, unitCost: l.unitPrice,
        expiryDate: '', batchNumber: '', rawName: l.name, confidence: Math.min(l.confidence, confident ? best.sc : 0.5),
      }
    })])
  }

  return (
    <div>
      <Link to="/achats" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Achats</Link>
      <PageHeader title={fixing ? `Corriger la facture ${inv!.invoiceNumber}` : inv ? `Brouillon ${inv.invoiceNumber}` : 'Nouvelle facture fournisseur'}
        subtitle={fixing ? 'Facture déjà validée : chaque changement de quantité corrige le stock (mouvement tracé), les péremptions et coûts mettent à jour les lots.' : "Les lots et mouvements d'entrée sont créés uniquement à la validation"} icon={FileText}
        actions={<Button variant="secondary" icon={Wand2} onClick={() => setOcr(true)} className="ring-violet-200 text-violet-700">Lire une facture (PDF / photo)</Button>} />

      <div className="grid xl:grid-cols-[1fr_320px] gap-6 min-w-0">
        <div className="space-y-6 min-w-0">
          {!!inv?.notes?.length && (
            <Card className="p-4 bg-amber-50/60 ring-amber-200">
              <p className="flex items-center gap-2 text-sm font-semibold text-amber-900"><StickyNote className="size-4" /> Remarques sur cette facture</p>
              <ul className="mt-2 space-y-1 text-sm text-amber-900/90 list-disc pl-5">{inv.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            </Card>
          )}
          <Card className="p-5">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Field label="Fournisseur"><div className="flex gap-1.5"><Select value={head.supplierId} onChange={(e) => setHead({ ...head, supplierId: e.target.value })}>{s.suppliers.filter((x) => x.active !== false || x.id === head.supplierId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
                {can('invoice.create') && <Button type="button" variant="secondary" title="Nouveau fournisseur" aria-label="Nouveau fournisseur" onClick={() => setNewSupplier(true)}><Plus className="size-4" /></Button>}</div></Field>
              <Field label="N° de facture"><Input value={head.invoiceNumber} onChange={(e) => setHead({ ...head, invoiceNumber: e.target.value })} placeholder="FD-2026-001" /></Field>
              <Field label="Date"><Input type="date" value={head.invoiceDate} onChange={(e) => setHead({ ...head, invoiceDate: e.target.value })} /></Field>
              <Field label="Réception dans" hint={fixing ? 'Pour déplacer le stock, utilisez un transfert.' : undefined}><Select disabled={fixing} value={head.locationId} onChange={(e) => setHead({ ...head, locationId: e.target.value })}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
            </div>
          </Card>
          <Card>
            <CardHeader title="Lignes" subtitle={`${lines.length} ligne(s) · quantité, coût, lot et péremption`} action={<div className="flex gap-2"><Button size="sm" variant="secondary" icon={Camera} onClick={() => setScanning(true)}>Scanner les boîtes</Button><Button size="sm" icon={Plus} onClick={addLine}>Ligne</Button></div>} />
            {missingExpiry > 0 && (
              <div className="mx-4 mb-3 flex flex-wrap items-end gap-2 rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200">
                <p className="flex-1 min-w-48 text-sm text-slate-600"><CalendarClock className="inline size-4 text-warning mr-1" /> {missingExpiry} ligne(s) sans date de péremption (obligatoire pour valider). Deux dates pour un même produit ? Touchez <Split className="inline size-3.5" /> pour diviser la ligne. Appliquer une même date :</p>
                <Input type="date" max={maxExpiryISO()} value={bulkExpiry} onChange={(e) => setBulkExpiry(e.target.value)} className="w-44" />
                <Button size="sm" variant="secondary" disabled={!bulkExpiry} onClick={() => setLines((ls) => ls.map((l) => (l.expiryDate ? l : { ...l, expiryDate: bulkExpiry })))}>Aux lignes vides</Button>
              </div>
            )}
            {lines.length === 0 ? <Empty icon={FileText} title="Aucune ligne" text="Ajoutez des lignes ou lisez une facture (PDF / photo)." action={<Button icon={Plus} onClick={addLine}>Ajouter une ligne</Button>} /> : (
              <div className="overflow-x-auto border-t border-slate-100">
                <table className="w-full min-w-[1180px] text-sm [&_input]:h-9 [&_input]:!px-2 [&_select]:h-9 [&_select]:!pl-2 [&_select]:!pr-7">
                  <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                    <tr>{['#', 'Produit', 'Unité', 'Qté', "Prix d'achat", 'Prix de vente', 'Marge', 'Péremption', 'N° de lot', 'Montant', ''].map((h, i) => <th key={i} className="px-2 py-2 text-left font-medium whitespace-nowrap">{h}</th>)}</tr>
                  </thead>
                  <tbody>
                {lines.map((l, idx) => {
                  const p = prod(l.productId)
                  const low = l.confidence !== undefined && l.confidence < 0.7
                  const priceMissing = p && !(p.salePriceBase > 0)
                  const sale = p ? (l.salePrice !== undefined && Number(l.salePrice) > 0 ? Number(l.salePrice) : p.salePriceBase) : 0
                  const cb = costBase(l)
                  const info = l.flag || l.scannedCode || (l.rawName && l.confidence !== undefined)
                  const tone = l.flag || low ? 'bg-amber-50/70' : !l.productId ? 'bg-red-50/60' : ''
                  return (
                    <Fragment key={l.key}>
                      {info && (
                        <tr className={tone}><td />
                          <td colSpan={10} className="px-2 pt-2 text-xs">
                            <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              {l.flag && <span className="flex items-center gap-1.5 text-amber-900"><AlertTriangle className="size-3.5" /> <Badge tone="warning">{l.flag}</Badge> {l.note}</span>}
                              {l.scannedCode && <span className="text-slate-600">Code scanné <span className="font-mono">{l.scannedCode}</span>{!l.productId ? ' inconnu : choisissez le produit, le code lui sera associé.' : can('catalog.edit') ? ' : sera associé à ce produit.' : ''}</span>}
                              {l.rawName && l.confidence !== undefined && <span className="flex items-center gap-1.5 text-violet-700"><Sparkles className="size-3.5" /> Lu : « {l.rawName} » <Badge tone={low ? 'warning' : 'success'}>{Math.round(l.confidence * 100)} %</Badge></span>}
                            </span>
                          </td>
                        </tr>
                      )}
                      <tr className={cx('border-b border-slate-100 align-middle', tone)}>
                        <td className="px-2 py-1.5 text-xs text-slate-400 tabular">{idx + 1}</td>
                        <td className="px-2 py-1.5 min-w-72">
                          <div className="flex gap-1">
                            <Select aria-label="Produit" value={l.productId} onChange={(e) => up(l.key, { productId: e.target.value, unit: baseUnit(e.target.value) })} className={cx(!l.productId && 'ring-red-300')}><option value="">— Choisir —</option>{s.products.filter((x) => !x.deletedAt || x.id === l.productId).map((x) => <option key={x.id} value={x.id}>{productLabel(x)}</option>)}</Select>
                            {p && can('catalog.edit') && <Button type="button" size="sm" variant="ghost" title="Modifier ce produit (catégorie, conditionnement, unité de vente…)" onClick={() => setEditProduct(p.id)}><Pencil className="size-3.5" /></Button>}
                          </div>
                        </td>
                        <td className="px-2 py-1.5 min-w-32"><Select aria-label="Unité" value={l.unit} onChange={(e) => up(l.key, { unit: e.target.value as UnitType })}>{(p?.units ?? [{ unitType: 'box' as UnitType }]).map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(p, u.unitType)}</option>)}</Select></td>
                        <td className="px-2 py-1.5 w-20"><Input aria-label="Quantité" type="number" min={1} value={l.qty} onChange={(e) => up(l.key, { qty: Number(e.target.value) })} className="tabular" /></td>
                        <td className="px-2 py-1.5 w-28"><Input aria-label="Prix d'achat" type="number" min={0} value={l.unitCost || ''} onChange={(e) => up(l.key, { unitCost: Number(e.target.value) })} className={cx('tabular', !(l.unitCost > 0) && 'ring-amber-300')} /></td>
                        <td className="px-2 py-1.5 w-28">
                          {p && can('catalog.edit')
                            ? <Input type="number" min={0} value={l.salePrice !== undefined ? (Number(l.salePrice) ? String(Math.round(Number(l.salePrice) * factorOf(p, l.unit))) : '') : p.salePriceBase > 0 ? String(Math.round(p.salePriceBase * factorOf(p, l.unit))) : ''}
                                placeholder="à fournir" aria-label="Prix de vente" className={cx('tabular', priceMissing && !(Number(l.salePrice) > 0) && 'ring-amber-300')}
                                onChange={(e) => { const v = e.target.value; const base = v === '' ? '' : String(Number(v) / factorOf(p, l.unit)); setLines((ls) => ls.map((x) => (x.productId === l.productId ? { ...x, salePrice: base } : x))) }} />
                            : <span className="text-sm tabular text-slate-600">{p && p.salePriceBase > 0 ? money(Math.round(p.salePriceBase * factorOf(p, l.unit))) : <span className="text-warning">à définir</span>}</span>}
                        </td>
                        <td className="px-2 py-1.5 w-20 text-xs tabular whitespace-nowrap">{sale > 0 && cb > 0 ? <span className={cx('font-semibold', cb >= sale ? 'text-danger' : sale / cb - 1 < 0.15 ? 'text-orange-600' : 'text-success')}>{Math.round((sale / cb - 1) * 100)} %</span> : <span className="text-slate-300">—</span>}</td>
                        <td className="px-2 py-1.5 w-36"><Input aria-label="Péremption" type="date" max={maxExpiryISO()} value={l.expiryDate} onChange={(e) => up(l.key, { expiryDate: e.target.value })} className={cx(!l.expiryDate && 'ring-red-300')} /></td>
                        <td className="px-2 py-1.5 w-28"><Input aria-label="N° de lot" value={l.batchNumber} onChange={(e) => up(l.key, { batchNumber: e.target.value })} className="font-mono" /></td>
                        <td className="px-2 py-1.5 w-28 text-right tabular font-semibold text-navy whitespace-nowrap" title={p ? `${baseOf(l)} u. (${describeQty(p, baseOf(l))}) · achat ${money(cb)}/u.` : undefined}>{money(l.qty * l.unitCost)}</td>
                        <td className="px-1 py-1.5 w-20 whitespace-nowrap text-right">
                          {l.qty > 1 && <Button size="sm" variant="ghost" title="Deux dates de péremption : diviser cette ligne en deux" aria-label="Diviser la ligne" onClick={() => setLines((ls) => ls.flatMap((x) => x.key !== l.key ? [x] : [{ ...x, qty: x.qty - Math.floor(x.qty / 2) }, { ...x, key: uid(), lineId: undefined, qty: Math.floor(x.qty / 2), expiryDate: '', batchNumber: '', flag: undefined, note: undefined }]))}><Split className="size-3.5" /></Button>}
                          <Button size="sm" variant="ghost" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} aria-label="Supprimer la ligne"><Trash2 className="size-3.5" /></Button>
                        </td>
                      </tr>
                    </Fragment>
                  )
                })}
                  </tbody>
                  <tfoot><tr className="bg-slate-50 font-semibold text-navy"><td colSpan={9} className="px-2 py-2 text-right text-xs uppercase tracking-wide text-slate-500">Total des lignes</td><td className="px-2 py-2 text-right tabular">{money(gross)}</td><td /></tr></tfoot>
                </table>
                <div className="p-3"><Button size="sm" variant="secondary" icon={Plus} onClick={addLine}>Ajouter une ligne</Button></div>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-24 h-fit">
          <Card className="p-5 space-y-4">
            <div className="flex justify-between text-sm"><span className="text-slate-500">Lignes</span><span className="font-medium">{lines.length}</span></div>
            <div className="flex justify-between text-sm"><span className="text-slate-500">Total des lignes</span><span className="font-medium tabular">{money(gross)}</span></div>
            <div className="grid grid-cols-[90px_1fr] gap-2">
              <Field label="Remise %"><Input inputMode="decimal" aria-label="Remise en pourcentage" placeholder="ex. 5" value={head.discountPct} onChange={(e) => setHead({ ...head, discountPct: e.target.value })} /></Field>
              <Field label="Remise (FC)" hint={pct > 0 ? `${pct} % de ${money(gross)}, calculé automatiquement` : 'Ou montant inscrit sur la facture'}>
                <Input type="number" min={0} aria-label="Remise en francs" value={pct > 0 ? String(discount) : head.discount} readOnly={pct > 0} className={cx(pct > 0 && 'bg-slate-50 text-slate-500')} onChange={(e) => setHead({ ...head, discount: e.target.value, discountPct: '' })} />
              </Field>
            </div>
            <div className="flex justify-between items-end"><span className="text-sm text-slate-500">Net à payer</span><span className="text-2xl font-bold text-navy tabular">{money(total)}</span></div>
            <Field label="Total déclaré sur la facture" hint="Contrôle de cohérence avant validation"><Input type="number" value={head.declaredTotal} onChange={(e) => setHead({ ...head, declaredTotal: e.target.value })} /></Field>
            {mismatch && <p className="flex gap-2 text-sm text-danger bg-red-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> Écart de {money(declared - total)} entre le total déclaré et les lignes.</p>}
            {declared > 0 && !mismatch && <p className="flex gap-2 text-sm text-success bg-emerald-50 rounded-xl p-3"><Check className="size-4" /> Totaux cohérents</p>}
            {!fixing && <div className="space-y-2">
              <p className="text-sm font-medium text-slate-700">Paiement</p>
              <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 text-xs font-medium">
                {([['full', 'Payée totalement'], ['partial', 'Acompte'], ['credit', 'À crédit'], ['city', 'Payée par Achat ville']] as const).map(([v, label]) => (
                  <button key={v} type="button" onClick={() => setHead({ ...head, payMode: v })} className={cx('rounded-lg px-1.5 py-2', head.payMode === v ? 'bg-white text-navy shadow-sm ring-1 ring-slate-200' : 'text-slate-500')}>{label}</button>
                ))}
              </div>
              {head.payMode === 'partial' && <Field label="Montant payé maintenant (FC)"><Input type="number" min={0} value={head.paidOnReceipt} onChange={(e) => setHead({ ...head, paidOnReceipt: e.target.value })} /></Field>}
              {head.payMode !== 'credit' && head.payMode !== 'city' && <Field label="Payé par"><Select value={head.paidMethod} onChange={(e) => setHead({ ...head, paidMethod: e.target.value })}>{['Espèces', 'Virement', 'Chèque', 'Mobile money'].map((m) => <option key={m}>{m}</option>)}</Select></Field>}
              <p className="text-xs text-slate-500">{head.payMode === 'city' ? `Achetée avec l'argent d'une sortie « Achat ville » : pas de dette, pas de nouvelle dépense. Comparée aux sorties Achat ville du ${dateFr(head.invoiceDate)}.` : head.payMode === 'credit' ? `Reste dû au fournisseur : ${money(total)}. Vous pourrez payer en plusieurs fois.` : `${money(paidNow)} enregistré à la validation comme dépense « Paiement fournisseur »${paidNow < total ? ` · reste dû ${money(total - paidNow)}` : ''}.`}</p>
            </div>}
            {image && <img src={image} alt="Facture lue" className="rounded-xl ring-1 ring-slate-200 max-h-60 w-full object-contain bg-slate-50" />}
            <div className="space-y-1.5 text-xs">
              {flagged > 0 && <p className="text-amber-800">• {flagged} ligne(s) signalée(s) à vérifier</p>}
              {missingExpiry > 0 && <p className="text-danger">• {missingExpiry} date(s) de péremption manquante(s)</p>}
              {noPrice > 0 && <p className="text-amber-800">• {noPrice} produit(s) sans prix de vente (vente bloquée)</p>}
            </div>
            <div className="grid gap-2 pt-1">
              {fixing ? <>
                <Button icon={Check} onClick={() => save(false)} disabled={lines.length === 0 || mismatch || missingExpiry > 0 || lines.some((l) => !l.productId)}>Enregistrer les corrections</Button>
                <Button variant="secondary" onClick={() => nav(`/achats/${inv!.id}`)}>Annuler</Button>
              </> : <>
              <Button variant="secondary" onClick={() => save(false)}>Enregistrer le brouillon</Button>
              <Button icon={Check} onClick={() => save(true)} disabled={!can('invoice.validate') || lines.length === 0 || mismatch || missingExpiry > 0}>Valider la facture</Button>
              {!can('invoice.validate') && <p className="text-xs text-slate-500 text-center">La validation est réservée au responsable.</p>}
              </>}
              {fromOcr && <p className="text-xs text-violet-700 text-center">Pré-rempli par lecture automatique — vérifiez chaque ligne avant validation.</p>}
            </div>
          </Card>
        </div>
      </div>
      <CameraScanner open={scanning} continuous title="Scanner les boîtes reçues" onClose={() => setScanning(false)} onCode={onScan} />
      {ocr && <ReaderModal onClose={() => setOcr(false)} onUse={useDetected} />}
      {newSupplier && <SupplierModal onClose={() => setNewSupplier(false)} onSaved={(id) => setHead((h) => ({ ...h, supplierId: id }))} />}
      {editProduct && <ProductForm product={s.products.find((x) => x.id === editProduct)} onClose={() => setEditProduct(null)} />}
    </div>
  )
}

function InvoiceView({ inv }: { inv: Invoice }) {
  const s = useStore((x) => x)
  const can = useCan()
  const [pay, setPay] = useState({ open: false, amount: '', method: 'Espèces' })
  const [lotEdit, setLotEdit] = useState<string | null>(null)
  const sup = s.suppliers.find((x) => x.id === inv.supplierId)
  const ps = invoicePayStatus(inv)
  const bal = invoiceBalance(inv)
  const lots = s.lots.filter((l) => l.invoiceId === inv.id)
  return (
    <div>
      <Link to="/achats" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Achats</Link>
      <PageHeader title={`Facture ${inv.invoiceNumber}`} subtitle={`${sup?.name} · ${dateFr(inv.invoiceDate)} · ${inv.historical ? "historique (sans entrée en stock), enregistrée par" : 'validée par'} ${s.users.find((u) => u.id === inv.validatedBy)?.displayName}`} icon={FileText}
        actions={<>
          {can('invoice.edit') && !inv.historical && <Link to={`/achats/${inv.id}?modifier=1`}><Button variant="secondary" icon={Pencil}>Modifier la facture</Button></Link>}
          {bal > 0 && can('invoice.validate') && <Button icon={Banknote} onClick={() => setPay({ open: true, amount: String(bal), method: 'Espèces' })}>Enregistrer un paiement</Button>}
        </>} />
      <div className="grid xl:grid-cols-[1fr_340px] gap-6">
        <Card>
          <CardHeader title={inv.historical ? 'Lignes (historique : aucun lot, aucun stock)' : 'Lignes & lots créés'} subtitle={`${lots.length} lots · réception ${s.locations.find((l) => l.id === inv.locationId)?.name}`} />
          <Table head={['Produit', 'Lot', 'Péremption', 'Quantité', 'Coût/u.', 'Montant']}>
            {inv.lines.map((l) => {
              const p = s.products.find((x) => x.id === l.productId)!
              return (
                <tr key={l.id}>
                  <td className="px-4 py-3"><Link to={`/produits/${p.id}`} className="font-medium text-navy hover:text-primary">{productLabel(p)}</Link>{l.rawName && l.rawName !== p.name && <p className="text-xs text-violet-600">Sur la facture : « {l.rawName} »</p>}{l.flag && <p className="text-xs text-amber-800">{l.flag}{l.note ? ` — ${l.note}` : ''}</p>}</td>
                  <td className="px-4 py-3 font-mono text-xs">{l.batchNumber ?? '—'}</td>
                  <td className="px-4 py-3 whitespace-nowrap">{(() => { const lot = lots.find((x) => x.invoiceLineId === l.id) ?? (lots.length === inv.lines.length ? lots[inv.lines.indexOf(l)] : undefined); return <span className="flex items-center gap-1">{dateFr(lot?.expiryDate ?? l.expiryDate)}{lot && can('lot.edit') && <button type="button" title="Modifier la péremption" onClick={() => setLotEdit(lot.id)} className="text-primary"><Pencil className="size-3.5" /></button>}</span> })()}</td>
                  <td className="px-4 py-3 tabular">{l.quantityBase} <span className="text-xs text-slate-400">{describeQty(p, l.quantityBase)}</span></td>
                  <td className="px-4 py-3 tabular">{money(l.purchasePriceBase)}</td>
                  <td className="px-4 py-3 tabular font-semibold">{money(l.quantityBase * l.purchasePriceBase)}</td>
                </tr>
              )
            })}
          </Table>
        </Card>
        <Card className="p-5 h-fit space-y-4">
          {!!inv.notes?.length && <ul className="rounded-xl bg-amber-50 p-3 text-xs text-amber-900 space-y-1 list-disc pl-6">{inv.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <div className="flex justify-between items-center"><span className="text-sm text-slate-500">Statut</span><Badge tone={PAY[ps][1]} dot>{PAY[ps][0]}</Badge></div>
          {!!inv.discount && <div className="flex justify-between text-sm"><span className="text-slate-500">Remise</span><span className="tabular">− {money(inv.discount)}</span></div>}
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
      {lotEdit && <LotInfoModal lotId={lotEdit} onClose={() => setLotEdit(null)} />}
      <Modal open={pay.open} onClose={() => setPay({ ...pay, open: false })} title="Paiement fournisseur" subtitle={`Solde dû : ${money(bal)}`} size="sm"
        footer={<><Button variant="secondary" onClick={() => setPay({ ...pay, open: false })}>Annuler</Button><Button onClick={() => { if (act((d, c) => registerPayment(d, c, inv.id, Number(pay.amount), pay.method), { success: 'Paiement enregistré.' }) !== undefined) setPay({ ...pay, open: false }) }}>Enregistrer</Button></>}>
        <div className="space-y-4">
          <Field label="Montant (FC)" hint="Ne peut dépasser le solde dû"><Input type="number" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field>
          <Field label="Mode"><Select value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value })}>{['Espèces', 'Virement', 'Chèque', 'Mobile money', CITY_PURCHASE_METHOD].map((m) => <option key={m}>{m}</option>)}</Select></Field>
        </div>
      </Modal>
    </div>
  )
}
