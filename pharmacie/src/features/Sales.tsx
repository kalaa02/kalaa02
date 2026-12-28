import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { FileSpreadsheet, NotebookPen, PencilLine, Receipt, RotateCcw, Undo2, Printer, ShieldAlert, WifiOff } from 'lucide-react'
import { CorrectSaleModal } from './CorrectSale'
import { TableImport } from './TableImport'
import { Badge, Button, Card, Confirm, Empty, Field, Input, Modal, PageHeader, Select, Table, Textarea, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { customerReturn, reverseSale } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { unitWord, dayOf, todayISO } from '../domain/rules'
import { dateTimeFr, money } from '../domain/format'
import { ReceiptModal } from './Pos'

export function Sales() {
  const s = useStore((x) => x)
  const can = useCan()
  const [params, setParams] = useSearchParams()
  const [date, setDate] = useState(params.get('id') ? '' : todayISO())
  const [user, setUser] = useState('')
  const selected = s.sales.find((x) => x.id === params.get('id'))
  const [receipt, setReceipt] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const [importing, setImporting] = useState(false)
  const [reverse, setReverse] = useState({ open: false, reason: '' })
  const [ret, setRet] = useState({ open: false, productId: '', qty: '1', reason: '', restock: true })

  const list = useMemo(() => s.sales.filter((x) => (!date || dayOf(x.createdAt) === date) && (!user || x.createdBy === user)), [s.sales, date, user])
  const total = list.reduce((a, x) => a + x.total, 0)
  const name = (id: string) => s.users.find((u) => u.id === id)?.displayName ?? '—'
  const select = (id?: string) => setParams(id ? { id } : {})

  return (
    <div>
      <PageHeader title="Historique des ventes" subtitle="Ventes verrouillées après validation — correction par contre-opération" icon={Receipt}
        actions={<>
          {can('sale.create') && <Link to="/cahier"><Button variant="secondary" icon={NotebookPen}>Cahier de caisse</Button></Link>}
          <Button variant="secondary" icon={FileSpreadsheet} onClick={() => setImporting(true)}>Importer Excel</Button>
        </>} />
      {importing && <TableImport kind="sales" onClose={() => setImporting(false)} />}
      <div className="grid xl:grid-cols-[1fr_420px] gap-6">
        <Card>
          <div className="flex flex-wrap items-center gap-2 p-4 border-b border-slate-100">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="!w-auto" />
            <Select value={user} onChange={(e) => setUser(e.target.value)} className="!w-auto">
              <option value="">Tous les vendeurs</option>
              {s.users.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}
            </Select>
            {date && <Button size="sm" variant="ghost" onClick={() => setDate('')}>Toutes les dates</Button>}
            <div className="ml-auto text-sm text-slate-500">{list.length} opérations · <b className="text-navy tabular">{money(total)}</b></div>
          </div>
          {list.length === 0 ? <Empty icon={Receipt} title="Aucune vente sur cette période" /> : (
            <Table head={['N°', 'Date', 'Articles', 'Vendeur', 'Total', '']}>
              {list.slice(0, 300).map((x) => (
                <tr key={x.id} onClick={() => select(x.id)} className={cx('cursor-pointer hover:bg-slate-50', selected?.id === x.id && 'bg-primary-50/60')}>
                  <td className="px-4 py-3 font-medium text-navy whitespace-nowrap">{x.number}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{dateTimeFr(x.createdAt)}</td>
                  <td className="px-4 py-3 text-slate-600 max-w-64 truncate">{x.items.map((i) => s.products.find((p) => p.id === i.productId)?.name).join(', ')}</td>
                  <td className="px-4 py-3 text-slate-500 whitespace-nowrap">{name(x.createdBy)}</td>
                  <td className={cx('px-4 py-3 font-semibold tabular whitespace-nowrap', x.total < 0 ? 'text-danger' : 'text-navy')}>{money(x.total)}</td>
                  <td className="px-4 py-3 space-x-1 whitespace-nowrap">
                    {x.status === 'reversed' && <Badge>annulée</Badge>}
                    {x.reversalOf && <Badge tone="danger">contre-op.</Badge>}
                    {x.correctedBy && <Badge tone="warning">corrigée</Badge>}
                    {x.correctionOf && <Badge tone="primary">correction</Badge>}
                    {x.exception && <Badge tone="violet">exception</Badge>}
                    {x.offline && <Badge tone="warning">hors ligne</Badge>}
                    {x.source === 'journal' && <Badge tone="primary">cahier</Badge>}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card className="h-fit xl:sticky xl:top-24">
          {!selected ? <Empty icon={Receipt} title="Sélectionnez une vente" text="Le détail, les lots prélevés et les actions apparaîtront ici." /> : (
            <div className="p-5 anim-fade-up">
              <div className="flex items-start justify-between">
                <div>
                  <p className="text-xs text-slate-500">{dateTimeFr(selected.createdAt)} · {name(selected.createdBy)}</p>
                  <h3 className="text-xl font-bold text-navy">{selected.number}</h3>
                </div>
                <p className={cx('text-xl font-bold tabular', selected.total < 0 ? 'text-danger' : 'text-navy')}>{money(selected.total)}</p>
              </div>
              {selected.exception && (
                <div className="mt-3 flex gap-2 rounded-xl bg-violet-50 ring-1 ring-violet-100 p-3 text-sm text-violet-800">
                  <ShieldAlert className="size-4 shrink-0 mt-0.5" /><div><b>Vente sans stock autorisée</b> par {name(selected.exception.approvedBy)} : {selected.exception.justification}</div>
                </div>
              )}
              {selected.offline && <p className="mt-3 flex items-center gap-1.5 text-xs text-amber-700"><WifiOff className="size-3.5" /> Enregistrée hors ligne — en attente de synchronisation</p>}
              <ul className="mt-4 divide-y divide-slate-100">
                {selected.items.map((i, k) => {
                  const p = s.products.find((x) => x.id === i.productId)!
                  const returned = s.customerReturns.filter((r) => r.saleId === selected.id && r.productId === i.productId).reduce((a, r) => a + r.quantityBase, 0)
                  return (
                    <li key={k} className="py-3">
                      <div className="flex justify-between gap-2 text-sm">
                        <span className="font-medium text-navy">{productLabel(p)}</span>
                        <span className="font-semibold tabular">{money(i.lineTotal)}</span>
                      </div>
                      <p className="text-xs text-slate-500">{Math.abs(i.saleQty)} {unitWord(p, i.saleUnit, Math.abs(i.saleQty))} × {money(i.unitPrice)} = {Math.abs(i.baseQty)} u.</p>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {i.allocations.map((a) => <span key={a.lotId} className="text-[11px] rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">Lot {s.lots.find((l) => l.id === a.lotId)?.batchNumber} · {a.quantityBase} u.</span>)}
                        {returned > 0 && <Badge tone="warning">{returned} u. retournées</Badge>}
                      </div>
                    </li>
                  )
                })}
              </ul>
              <div className="mt-4 flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" icon={Printer} onClick={() => setReceipt(true)}>Reçu</Button>
                {selected.status === 'validated' && !selected.reversalOf && can('return.validate') && (
                  <Button variant="secondary" size="sm" icon={Undo2} onClick={() => setRet({ open: true, productId: selected.items[0].productId, qty: '1', reason: '', restock: true })}>Retour client</Button>
                )}
 {selected.status === 'validated' && !selected.reversalOf && can('sale.edit') && (
                  <Button size="sm" icon={PencilLine} onClick={() => setCorrecting(true)}>Corriger la vente</Button>
                )}
                {selected.status === 'validated' && !selected.reversalOf && can('sale.reverse') && (
                  <Button variant="danger" size="sm" icon={RotateCcw} onClick={() => setReverse({ open: true, reason: '' })}>Annuler la vente</Button>
                )}
              </div>
              {!can('sale.reverse') && selected.status === 'validated' && <p className="mt-3 text-xs text-slate-500">Annulation et retour client : validation responsable requise.</p>}
            </div>
          )}
        </Card>
      </div>

      {correcting && selected && <CorrectSaleModal sale={selected} onClose={() => setCorrecting(false)} onDone={(id) => { setCorrecting(false); setParams({ id }) }} />}
      {receipt && selected && <ReceiptModal sale={selected} onClose={() => setReceipt(false)} />}

      <Confirm open={reverse.open} onClose={() => setReverse({ open: false, reason: '' })} title="Annuler cette vente ?" danger confirmLabel="Créer la contre-opération" disabled={!reverse.reason.trim()}
        text="La vente reste dans l'historique. Une contre-opération liée réintègre les quantités dans les lots d'origine."
        onConfirm={() => { if (act((d, c) => reverseSale(d, c, selected!.id, reverse.reason), { success: 'Vente annulée par contre-opération.' }) !== undefined) setReverse({ open: false, reason: '' }) }}>
        <Field label="Motif" className="mt-4"><Textarea value={reverse.reason} onChange={(e) => setReverse({ open: true, reason: e.target.value })} placeholder="Ex. : erreur de produit" /></Field>
      </Confirm>

      <Modal open={ret.open} onClose={() => setRet((r) => ({ ...r, open: false }))} title="Retour client" subtitle={`Référence vente ${selected?.number ?? ''}`}
        footer={<><Button variant="secondary" onClick={() => setRet((r) => ({ ...r, open: false }))}>Annuler</Button><Button disabled={!ret.reason.trim()} onClick={() => {
          if (act((d, c) => customerReturn(d, c, { saleId: selected!.id, productId: ret.productId, quantityBase: parseInt(ret.qty) || 0, reason: ret.reason, restock: ret.restock }), { success: 'Retour client validé.' }) !== undefined) setRet((r) => ({ ...r, open: false }))
        }}>Valider le retour</Button></>}>
        <div className="space-y-4">
          <Field label="Produit"><Select value={ret.productId} onChange={(e) => setRet((r) => ({ ...r, productId: e.target.value }))}>
            {selected?.items.map((i) => <option key={i.productId} value={i.productId}>{productLabel(s.products.find((p) => p.id === i.productId)!)} — {i.baseQty} u.</option>)}
          </Select></Field>
          <Field label="Quantité retournée (unités)"><Input type="number" min={1} value={ret.qty} onChange={(e) => setRet((r) => ({ ...r, qty: e.target.value }))} /></Field>
          <Field label="Motif"><Textarea value={ret.reason} onChange={(e) => setRet((r) => ({ ...r, reason: e.target.value }))} /></Field>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={ret.restock} onChange={(e) => setRet((r) => ({ ...r, restock: e.target.checked }))} className="size-4 accent-primary" /> Réintégrer en stock (produit intact)</label>
        </div>
      </Modal>
    </div>
  )
}
