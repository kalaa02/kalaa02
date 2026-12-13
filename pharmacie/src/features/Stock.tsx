import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Archive, ArrowLeftRight, Boxes, Eraser, ScanLine, CalendarClock, Download, History, MapPin, Pencil, Warehouse, Store } from 'lucide-react'
import { Badge, Button, Card, Confirm, Empty, PageHeader, Select, Table, Tabs, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { MOVEMENT_LABEL, archiveExpiredLots } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { daysUntil, describeQty, isExpired } from '../domain/rules'
import { compactMoney, dateFr, dateTimeFr, money, relativeDays } from '../domain/format'
import { downloadCsv } from '../utils/export'
import { LotInfoModal, StockActionModal } from './ProductDetail'
import { ResetStockModal, SelectionBar } from './ResetStock'
import { ExpiryScan } from './ExpiryScan'

type View = 'emplacements' | 'peremption' | 'mouvements'

export function Stock() {
  const s = useStore((x) => x)
  const can = useCan()
  const [params] = useSearchParams()
  const [view, setView] = useState<View>((params.get('vue') as View) ?? 'emplacements')
  const [loc, setLoc] = useState('')
  const [moveType, setMoveType] = useState('')
  const [archive, setArchive] = useState(false)
  const [transfer, setTransfer] = useState<{ lotId: string; locationId: string } | null>(null)
  const [lotEdit, setLotEdit] = useState<string | null>(null)
  const [expScan, setExpScan] = useState(params.get('scan') === '1')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [resetting, setResetting] = useState<false | 'sel' | 'all'>(false)
  const canReset = can('stock.adjust')
  const key = (b: { lotId: string; locationId: string }) => b.lotId + '|' + b.locationId
  const toggle = (k: string) => { const n = new Set(sel); if (n.has(k)) n.delete(k); else n.add(k); setSel(n) }

  const prod = useMemo(() => new Map(s.products.map((p) => [p.id, p])), [s.products])
  const lotMap = useMemo(() => new Map(s.lots.map((l) => [l.id, l])), [s.lots])

  const perLoc = s.locations.map((l) => {
    let qty = 0, value = 0, lines = 0
    for (const b of s.balances) {
      if (b.locationId !== l.id || b.quantityBase <= 0) continue
      const lot = lotMap.get(b.lotId)
      if (!lot || lot.status !== 'active') continue
      qty += b.quantityBase; value += b.quantityBase * lot.purchasePriceBase; lines++
    }
    return { ...l, qty, value, lines }
  })

  const rows = s.balances
    .filter((b) => b.quantityBase > 0 && (!loc || b.locationId === loc) && lotMap.get(b.lotId)?.status === 'active')
    .map((b) => ({ b, lot: lotMap.get(b.lotId)!, p: prod.get(b.productId)! }))
    .sort((a, z) => a.p.name.localeCompare(z.p.name) || a.lot.expiryDate.localeCompare(z.lot.expiryDate))

  const expiring = s.lots
    .filter((l) => l.status === 'active')
    .map((l) => ({ l, qty: s.balances.filter((b) => b.lotId === l.id).reduce((a, b) => a + b.quantityBase, 0), d: daysUntil(l.expiryDate) }))
    .filter((x) => x.qty > 0 && x.d <= Math.max(180, s.settings.expiryAlertDays))
    .sort((a, b) => a.d - b.d)
  const expiredCount = expiring.filter((x) => x.d < 0).length

  const moves = s.movements.filter((m) => (!loc || m.locationId === loc) && (!moveType || m.type === moveType)).slice(0, 300)
  const icon = { counter: Store, storage: Warehouse, depot: Boxes }

  return (
    <div>
      <PageHeader title="Stock & lots" subtitle="Le détail physique : chaque lot (péremption, n° de lot) à chaque emplacement, périmés compris tant qu'ils ne sont pas archivés. La page Produits n'affiche que le total vendable." icon={Boxes}
        actions={<>{can('lot.edit') && <Button icon={ScanLine} onClick={() => setExpScan(true)}>Scanner les péremptions</Button>}{canReset && <Button variant="secondary" icon={Eraser} onClick={() => setResetting('all')}>Tout le stock à zéro</Button>}<Button variant="secondary" icon={Download} onClick={() => downloadCsv('stock', ['Produit', 'Lot', 'Péremption', 'Emplacement', 'Quantité (u.)', 'Coût unitaire', 'Valeur'],
          rows.map(({ b, lot, p }) => [productLabel(p), lot.batchNumber ?? '', lot.expiryDate, s.locations.find((l) => l.id === b.locationId)?.name ?? '', b.quantityBase, lot.purchasePriceBase, b.quantityBase * lot.purchasePriceBase]))}>Exporter</Button></>} />

      <div className="grid sm:grid-cols-3 gap-4 mb-6">
        {perLoc.map((l) => {
          const I = icon[l.type]
          return (
            <button key={l.id} onClick={() => { setLoc(loc === l.id ? '' : l.id); setView('emplacements') }}
              className={cx('text-left rounded-2xl bg-white p-5 shadow-card ring-1 transition hover:shadow-lift', loc === l.id ? 'ring-2 ring-primary' : 'ring-slate-900/5')}>
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-primary-50 text-primary"><I className="size-5" /></span>
                <div><p className="font-semibold text-navy">{l.name}</p><p className="text-xs text-slate-500">{l.lines} lignes de stock</p></div>
              </div>
              <div className="mt-4 flex items-end justify-between">
                <div><p className="text-xs text-slate-500">Valeur (coût)</p><p className="text-xl font-bold text-navy tabular">{compactMoney(l.value)}</p></div>
                <p className="text-sm text-slate-500 tabular">{l.qty.toLocaleString('fr-FR')} u.</p>
              </div>
            </button>
          )
        })}
      </div>

      <Card>
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-100">
          <Tabs value={view} onChange={setView} items={[
            { value: 'emplacements', label: <><MapPin className="size-3.5" /> Par emplacement</> },
            { value: 'peremption', label: <><CalendarClock className="size-3.5" /> Péremptions</>, count: expiring.filter((x) => x.d <= s.settings.expiryAlertDays).length },
            { value: 'mouvements', label: <><History className="size-3.5" /> Journal</> },
          ]} />
          <div className="ml-auto flex gap-2">
            {view !== 'peremption' && <Select value={loc} onChange={(e) => setLoc(e.target.value)} className="!w-auto"><option value="">Tous emplacements</option>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>}
            {view === 'mouvements' && <Select value={moveType} onChange={(e) => setMoveType(e.target.value)} className="!w-auto"><option value="">Tous types</option>{Object.entries(MOVEMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>}
            {view === 'peremption' && can('stock.adjust') && <Button variant="danger" icon={Archive} disabled={!expiredCount} onClick={() => setArchive(true)}>Archiver les périmés ({expiredCount})</Button>}
          </div>
        </div>

        {view === 'emplacements' && (rows.length === 0 ? <Empty icon={Boxes} title="Aucun stock" /> : (<>
          {canReset && <SelectionBar count={sel.size} onReset={() => setResetting('sel')} onClear={() => setSel(new Set())} />}
          <Table head={[...(canReset ? [<input key="all" type="checkbox" className="size-4 accent-primary align-middle" aria-label="Tout sélectionner"
            checked={rows.every(({ b }) => sel.has(key(b)))}
            onChange={(e) => setSel(e.target.checked ? new Set([...sel, ...rows.map(({ b }) => key(b))]) : new Set([...sel].filter((k) => !rows.some(({ b }) => key(b) === k))))} />] : []), 'Produit', 'Lot', 'Péremption', 'Emplacement', 'Quantité', 'Valeur', '']}>
            {rows.map(({ b, lot, p }) => (
              <tr key={b.lotId + b.locationId} className={cx('hover:bg-slate-50', sel.has(key(b)) && 'bg-red-50/40')}>
                {canReset && <td className="pl-4 pr-0 py-2.5 w-8"><input type="checkbox" className="size-4 accent-primary" aria-label={`Sélectionner ${productLabel(p)} ${dateFr(lot.expiryDate)}`} checked={sel.has(key(b))} onChange={() => toggle(key(b))} /></td>}
                <td className="px-4 py-2.5"><Link to={`/produits/${p.id}`} className="font-medium text-navy hover:text-primary">{productLabel(p)}</Link></td>
                <td className="px-4 py-2.5 font-mono text-xs">{lot.batchNumber}</td>
                <td className="px-4 py-2.5 whitespace-nowrap">{can('lot.edit')
                  ? <button type="button" title="Modifier la péremption" onClick={() => setLotEdit(lot.id)} className={cx('inline-flex items-center gap-1 rounded-lg px-1.5 -mx-1.5 py-0.5 ring-1 ring-primary/30 hover:bg-primary-50', isExpired(lot) ? 'text-danger font-medium' : daysUntil(lot.expiryDate) <= s.settings.expiryAlertDays ? 'text-warning font-medium' : 'text-primary')}>{dateFr(lot.expiryDate)} <Pencil className="size-3.5" /></button>
                  : <span className={cx(isExpired(lot) ? 'text-danger font-medium' : daysUntil(lot.expiryDate) <= s.settings.expiryAlertDays && 'text-warning font-medium')}>{dateFr(lot.expiryDate)}</span>}{isExpired(lot) && <Badge tone="danger">non vendable</Badge>}</td>
                <td className="px-4 py-2.5 text-slate-600">{s.locations.find((l) => l.id === b.locationId)?.name}</td>
                <td className="px-4 py-2.5 tabular"><b className="text-navy">{b.quantityBase}</b> <span className="text-xs text-slate-400">{describeQty(p, b.quantityBase)}</span></td>
                <td className="px-4 py-2.5 tabular text-slate-600">{money(b.quantityBase * lot.purchasePriceBase)}</td>
                <td className="px-4 py-2.5 text-right whitespace-nowrap">{can('stock.transfer') && <Button size="sm" variant="ghost" title="Transférer" onClick={() => setTransfer({ lotId: lot.id, locationId: b.locationId })}><ArrowLeftRight className="size-4" /></Button>}</td>
              </tr>
            ))}
          </Table>
        </>))}

        {view === 'peremption' && (expiring.length === 0 ? <Empty icon={CalendarClock} title="Aucune péremption dans les 6 prochains mois" /> : (
          <div className="p-4 grid md:grid-cols-2 xl:grid-cols-3 gap-3">
            {expiring.map(({ l, qty, d }) => {
              const p = prod.get(l.productId)!
              const tone = d < 0 ? 'danger' : d <= s.settings.expiryAlertDays ? 'warning' : 'neutral'
              return (
                <Link key={l.id} to={`/produits/${p.id}`} className={cx('rounded-2xl p-4 ring-1 transition hover:shadow-lift',
                  tone === 'danger' ? 'bg-red-50/60 ring-red-200' : tone === 'warning' ? 'bg-amber-50/60 ring-amber-200' : 'bg-white ring-slate-200')}>
                  <div className="flex items-start justify-between gap-2">
                    <div><p className="font-semibold text-navy">{productLabel(p)}</p><p className="text-xs text-slate-500 font-mono">Lot {l.batchNumber}</p></div>
                    <Badge tone={tone}>{relativeDays(d)}</Badge>
                  </div>
                  <div className="mt-3 flex justify-between text-sm"><span className="text-slate-500 flex items-center gap-1">{dateFr(l.expiryDate)}{can('lot.edit') && <button type="button" title="Modifier la péremption" onClick={(e) => { e.preventDefault(); setLotEdit(l.id) }} className="text-primary"><Pencil className="size-3.5" /></button>}</span><span className="font-semibold tabular">{qty} u. · {money(qty * l.purchasePriceBase)}</span></div>
                </Link>
              )
            })}
          </div>
        ))}

        {view === 'mouvements' && (
          <Table head={['Date', 'Type', 'Produit', 'Lot', 'Emplacement', 'Δ', 'Par']}>
            {moves.map((m) => (
              <tr key={m.id}>
                <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{dateTimeFr(m.createdAt)}</td>
                <td className="px-4 py-2.5 whitespace-nowrap"><Badge tone={m.quantityDeltaBase > 0 ? 'success' : m.type === 'sale_out' ? 'primary' : 'warning'}>{MOVEMENT_LABEL[m.type]}</Badge>{m.reason && <p className="text-xs text-slate-400 mt-0.5">{m.reason}</p>}</td>
                <td className="px-4 py-2.5"><Link className="text-navy hover:text-primary" to={`/produits/${m.productId}`}>{productLabel(prod.get(m.productId)!)}</Link></td>
                <td className="px-4 py-2.5 font-mono text-xs">{lotMap.get(m.lotId)?.batchNumber}</td>
                <td className="px-4 py-2.5 text-slate-600">{s.locations.find((l) => l.id === m.locationId)?.name}</td>
                <td className={cx('px-4 py-2.5 font-semibold tabular', m.quantityDeltaBase > 0 ? 'text-success' : 'text-danger')}>{m.quantityDeltaBase > 0 ? '+' : ''}{m.quantityDeltaBase}</td>
                <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{s.users.find((u) => u.id === m.actorId)?.displayName}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Confirm open={archive} onClose={() => setArchive(false)} danger title="Archiver les lots périmés ?" confirmLabel="Archiver"
        text="Les quantités périmées sortent du stock par un mouvement « Archivage périmé ». L'historique des lots est conservé."
        onConfirm={() => { act((d, c) => archiveExpiredLots(d, c), { success: 'Lots périmés archivés.' }); setArchive(false) }} />
      {resetting && <ResetStockModal target={resetting === 'all' ? { all: true } : { lines: [...sel].map((k) => { const [lotId, locationId] = k.split('|'); return { lotId, locationId } }) }}
        onClose={() => setResetting(false)} onDone={() => { setResetting(false); setSel(new Set()) }} />}
      {expScan && <ExpiryScan onClose={() => setExpScan(false)} />}
      {lotEdit && <LotInfoModal lotId={lotEdit} onClose={() => setLotEdit(null)} />}
      {transfer && <StockActionModal action={{ kind: 'transfer', ...transfer }} onClose={() => setTransfer(null)} />}
    </div>
  )
}
