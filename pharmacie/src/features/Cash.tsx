import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { TableImport } from './TableImport'
import { Ban, Pencil, CheckCircle2, FileSpreadsheet, Lock, Plus, Wallet, TrendingDown, TrendingUp, Truck, Scale } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Confirm, Empty, Field, Input, Modal, PageHeader, Select, Table, Tabs, Textarea, cx } from '../components/ui'
import { Donut } from '../components/charts'
import { act, useStore } from '../data/store'
import { addExpense, cancelExpense, cashSummary, closeCash, editExpense, invoiceBalance, paySupplierAccount } from '../data/services'
import type { Expense } from '../domain/types'
import { useCan } from '../data/selectors'
import { EXPENSE_CATEGORIES, SUPPLIER_PAYMENT_CATEGORY, todayISO } from '../domain/rules'
import { dateFr, dateTimeFr, money } from '../domain/format'

const CATS = EXPENSE_CATEGORIES
const COLORS = ['#16697A', '#D97706', '#12344D', '#2D6A4F', '#7C3AED', '#DB2777', '#0284C7', '#B91C1C', '#64748B']

export function Cash() {
  const s = useStore((x) => x)
  const can = useCan()
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<'caisse' | 'depenses'>(params.get('depense') ? 'depenses' : 'caisse')
  const [date, setDate] = useState(todayISO())
  const [importing, setImporting] = useState(false)
  const [newExp, setNewExp] = useState(!!params.get('depense'))
  const [cancel, setCancel] = useState<string | null>(null)
  const [editing, setEditing] = useState<Expense | null>(null)
  const [closing, setClosing] = useState({ physical: '', note: '' })
  const [confirmClose, setConfirmClose] = useState(false)

  const sum = cashSummary(s, date)
  const closure = s.cashClosures.find((c) => c.date === date)
  const physical = Number(closing.physical)
  const diff = closing.physical ? physical - sum.theoretical : 0

  const month = todayISO().slice(0, 7)
  const monthExp = s.expenses.filter((e) => e.status === 'active' && e.date.slice(0, 7) === month)
  const byCat = CATS.map((c, i) => ({ label: c, value: monthExp.filter((e) => e.category === c).reduce((a, e) => a + e.amount, 0), color: COLORS[i] })).filter((x) => x.value > 0)

  return (
    <div>
      <PageHeader title="Dépenses & caisse" subtitle="Solde théorique, comptage physique et écarts tracés" icon={Wallet}
        actions={<><Button variant="secondary" icon={FileSpreadsheet} onClick={() => setImporting(true)}>Importer Excel</Button><Button icon={Plus} onClick={() => setNewExp(true)}>Nouvelle dépense</Button></>} />
      {importing && <TableImport kind="expenses" onClose={() => setImporting(false)} />}
      <div className="mb-5"><Tabs value={tab} onChange={setTab} items={[{ value: 'caisse', label: 'Caisse du jour' }, { value: 'depenses', label: 'Dépenses', count: s.expenses.filter((e) => e.status === 'active').length }]} /></div>

      {tab === 'caisse' && (
        <div className="grid xl:grid-cols-[1fr_380px] gap-6">
          <div className="space-y-6">
            <Card className="p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} className="!w-auto" />
                {closure ? <Badge tone="success"><Lock className="size-3" /> Clôturée le {dateTimeFr(closure.closedAt)}</Badge> : <Badge tone="warning" dot>Ouverte</Badge>}
              </div>
              <div className="mt-5 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  ['Ventes nettes', sum.sales, TrendingUp, 'text-success', '+'],
                  [sum.supplierPaid ? `Dépenses (dont fournisseurs ${money(sum.supplierPaid)})` : 'Dépenses', sum.expenses, TrendingDown, 'text-danger', ''],
                  ['Sorties de caisse (espèces)', sum.cashOut, Truck, 'text-danger', '−'],
                  ['Solde théorique', sum.theoretical, Scale, 'text-navy', '='],
                ].map(([l, v, I, c, sign]) => {
                  const Icon = I as typeof Scale
                  return (
                    <div key={l as string} className={cx('rounded-2xl p-4 ring-1', sign === '=' ? 'bg-navy text-white ring-navy' : 'bg-slate-50 ring-slate-200')}>
                      <div className="flex items-center justify-between"><p className={cx('text-xs', sign === '=' ? 'text-white/70' : 'text-slate-500')}>{l as string}</p><Icon className={cx('size-4', sign === '=' ? 'text-white/70' : c as string)} /></div>
                      <p className={cx('mt-2 text-xl font-bold tabular', sign === '=' ? 'text-white' : c as string)}>{sign as string} {money(v as number)}</p>
                    </div>
                  )
                })}
              </div>
            </Card>
            <Card>
              <CardHeader title="Historique des clôtures" icon={Lock} />
              {s.cashClosures.length === 0 ? <Empty icon={Lock} title="Aucune clôture" /> : (
                <Table head={['Date', 'Théorique', 'Physique', 'Écart', 'Par', 'Note']}>
                  {s.cashClosures.map((c) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 whitespace-nowrap">{dateFr(c.date)}</td>
                      <td className="px-4 py-2.5 tabular">{money(c.theoretical)}</td>
                      <td className="px-4 py-2.5 tabular">{money(c.physical)}</td>
                      <td className="px-4 py-2.5"><Badge tone={c.difference === 0 ? 'success' : 'danger'}>{c.difference > 0 ? '+' : ''}{money(c.difference)}</Badge></td>
                      <td className="px-4 py-2.5 text-slate-500">{s.users.find((u) => u.id === c.closedBy)?.displayName}</td>
                      <td className="px-4 py-2.5 text-slate-500 text-xs">{c.note}</td>
                    </tr>
                  ))}
                </Table>
              )}
            </Card>
          </div>
          <Card className="p-5 h-fit xl:sticky xl:top-24">
            <h3 className="font-semibold text-navy flex items-center gap-2"><Scale className="size-4 text-primary" /> Clôture de caisse</h3>
            {closure ? (
              <div className="mt-4 text-center py-6">
                <CheckCircle2 className="size-12 text-success mx-auto" />
                <p className="mt-2 font-medium text-navy">Journée clôturée</p>
                <p className="text-sm text-slate-500">Écart : {money(closure.difference)}</p>
              </div>
            ) : !can('cash.close') ? (
              <p className="mt-3 text-sm text-slate-500">La clôture de caisse est réservée au responsable.</p>
            ) : (
              <div className="mt-4 space-y-4">
                <Field label="Solde physique compté (FC)"><Input type="number" inputMode="numeric" value={closing.physical} onChange={(e) => setClosing({ ...closing, physical: e.target.value })} className="h-12 text-lg font-semibold tabular" /></Field>
                {closing.physical && (
                  <div className={cx('rounded-2xl p-4 text-center', diff === 0 ? 'bg-emerald-50 text-success' : 'bg-red-50 text-danger')}>
                    <p className="text-xs uppercase tracking-wider font-medium">Écart</p>
                    <p className="text-2xl font-bold tabular">{diff > 0 ? '+' : ''}{money(diff)}</p>
                  </div>
                )}
                <Field label={diff !== 0 ? 'Explication de l’écart (obligatoire)' : 'Note'}><Textarea value={closing.note} onChange={(e) => setClosing({ ...closing, note: e.target.value })} /></Field>
                <Button className="w-full" size="lg" icon={Lock} disabled={!closing.physical || (diff !== 0 && !closing.note.trim())} onClick={() => setConfirmClose(true)}>Clôturer la journée</Button>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'depenses' && (
        <div className="grid xl:grid-cols-[1fr_360px] gap-6">
          <Card>
            {s.expenses.length === 0 ? <Empty icon={Wallet} title="Aucune dépense" /> : (
              <Table head={['Date', 'Catégorie', 'Motif', 'Montant', 'Par', '']}>
                {s.expenses.slice(0, 300).map((e) => (
                  <tr key={e.id} className={cx(e.status === 'cancelled' && 'opacity-40 line-through')}>
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{dateFr(e.date)}</td>
                    <td className="px-4 py-2.5"><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: COLORS[CATS.indexOf(e.category)] ?? '#64748B' }} />{e.category}</span></td>
                    <td className="px-4 py-2.5 text-slate-600">{e.note}{e.method && <span className="ml-1.5 text-xs text-slate-400">· {e.method}</span>}{e.editedAt && <Badge tone="warning" className="ml-1.5">corrigée</Badge>}</td>
                    <td className="px-4 py-2.5 font-semibold tabular text-navy whitespace-nowrap">{money(e.amount)}</td>
                    <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{s.users.find((u) => u.id === e.createdBy)?.displayName}</td>
                    <td className="px-4 py-2.5 whitespace-nowrap">{e.status === 'active' && can('cash.close') && !s.cashClosures.some((c) => c.date === e.date) && <><Button size="sm" variant="ghost" title="Modifier" aria-label="Modifier la dépense" onClick={() => setEditing(e)}><Pencil className="size-4" /></Button><Button size="sm" variant="ghost" title="Annuler" onClick={() => setCancel(e.id)}><Ban className="size-4" /></Button></>}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
          <Card className="h-fit">
            <CardHeader title="Ce mois-ci" subtitle={money(monthExp.reduce((a, e) => a + e.amount, 0))} />
            <div className="px-5 pb-5">{byCat.length ? <Donut items={byCat} center={<div><p className="text-xs text-slate-500">{monthExp.length}</p><p className="text-[10px] text-slate-400">dépenses</p></div>} /> : <Empty icon={Wallet} title="Aucune dépense ce mois" />}</div>
          </Card>
        </div>
      )}

      {editing && <ExpenseModal expense={editing} onClose={() => setEditing(null)} />}
      {newExp && <ExpenseModal onClose={() => { setNewExp(false); if (params.get('depense')) setParams({}) }} />}
      <Confirm open={!!cancel} onClose={() => setCancel(null)} danger title="Annuler cette dépense ?" text="La dépense est conservée avec le statut « annulée » (pas de suppression). Un paiement fournisseur annulé est retiré de la facture : la dette revient." confirmLabel="Annuler la dépense"
        onConfirm={() => { act((d, c) => cancelExpense(d, c, cancel!), { success: 'Dépense annulée.' }); setCancel(null) }} />
      <Confirm open={confirmClose} onClose={() => setConfirmClose(false)} title={`Clôturer la caisse du ${dateFr(date)} ?`}
        text={<>Solde théorique {money(sum.theoretical)} · physique {money(physical)} · écart <b>{money(diff)}</b>. Cette opération est définitive et tracée.</>}
        onConfirm={() => { if (act((d, c) => closeCash(d, c, date, physical, closing.note), { success: 'Caisse clôturée.' }) !== undefined) setClosing({ physical: '', note: '' }); setConfirmClose(false) }} />
    </div>
  )
}

function ExpenseModal({ onClose, expense }: { onClose: () => void; expense?: Expense }) {
  const s = useStore((x) => x)
  const can = useCan()
  const [f, setF] = useState({ category: expense?.category ?? CATS[1], amount: expense ? String(expense.amount) : '', date: expense?.date ?? todayISO(), note: expense?.note ?? '', supplierId: '', method: 'Espèces' })
  const supplierPay = !expense && f.category === SUPPLIER_PAYMENT_CATEGORY
  const due = (id: string) => s.invoices.filter((i) => i.supplierId === id && i.status === 'validated').reduce((a, i) => a + invoiceBalance(i), 0)
  const withDebt = s.suppliers.filter((x) => due(x.id) > 0)
  const ok = supplierPay ? !!f.supplierId && Number(f.amount) > 0 && can('invoice.validate') : !!f.amount && !!f.note.trim()
  return (
    <Modal open onClose={onClose} title={expense ? 'Modifier la dépense' : 'Nouvelle dépense'}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button disabled={!ok} onClick={() => {
        const r = expense ? act((d, c) => editExpense(d, c, expense.id, { category: f.category, amount: Number(f.amount), date: f.date, note: f.note }), { success: 'Dépense corrigée.' })
          : supplierPay ? act((d, c) => paySupplierAccount(d, c, f.supplierId, Number(f.amount), f.method), { success: 'Paiement fournisseur enregistré : dette mise à jour.' })
          : act((d, c) => addExpense(d, c, { category: f.category, amount: Number(f.amount), date: f.date, note: f.note }), { success: 'Dépense enregistrée.' })
        if (r !== undefined) onClose()
      }}>Enregistrer</Button></>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Catégorie"><Select value={f.category} disabled={!!expense?.paymentId} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATS.map((c) => <option key={c}>{c}</option>)}</Select></Field>
        {supplierPay ? <>
          <Field label="Fournisseur"><Select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value })}><option value="">— Choisir —</option>{withDebt.map((x) => <option key={x.id} value={x.id}>{x.name} · dû {money(due(x.id))}</option>)}</Select></Field>
          <Field label="Montant (FC)" hint={f.supplierId ? `Solde dû : ${money(due(f.supplierId))} — réparti sur les factures impayées` : undefined}><Input type="number" inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className="h-12 text-lg font-semibold" /></Field>
          <Field label="Payé par"><Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>{['Espèces', 'Virement', 'Chèque', 'Mobile money'].map((m) => <option key={m}>{m}</option>)}</Select></Field>
          {!can('invoice.validate') && <p className="sm:col-span-2 text-sm text-warning">Le paiement des fournisseurs est réservé au responsable.</p>}
          {!withDebt.length && <p className="sm:col-span-2 text-sm text-slate-500">Aucun fournisseur n'a de facture impayée.</p>}
        </> : <>
          <Field label="Date"><Input type="date" value={f.date} max={todayISO()} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="Montant (FC)" className="sm:col-span-2"><Input type="number" inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className="h-12 text-lg font-semibold" /></Field>
          <Field label="Motif" className="sm:col-span-2"><Textarea value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        </>}
      </div>
    </Modal>
  )
}
