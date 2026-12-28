import { stockLevel } from '../domain/urgency'
import { useMemo, useState } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowLeftRight, Boxes, CheckCircle2, Plus, CalendarClock, History, ImagePlus, Lock, Pencil, Power, SlidersHorizontal, TrendingUp, Undo2 } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Empty, Table, Tabs, cx } from '../components/ui'
import { AreaChart } from '../components/charts'
import { act, toast, useStore } from '../data/store'
import { PhotoCapture } from '../components/PhotoCapture'
import { shrinkPhoto } from '../domain/productAssist'
import { MOVEMENT_LABEL, setProductPhoto, toggleProduct } from '../data/services'
import { productLabel, soldQty, stockOf, useCan } from '../data/selectors'
import { profitReport } from '../domain/profit'
import { todayISO } from '../domain/rules'
import { unitTitle, daysUntil, describeQty, isExpired, unitPrice } from '../domain/rules'
import { dateFr, dateTimeFr, money, relativeDays } from '../domain/format'
import { ProductForm } from './Products'

import { ExpiryListModal, LotInfoModal, StockActionModal, type Action } from './LotModals'

export function ProductDetail() {
  const { id } = useParams()
  const s = useStore((x) => x)
  const can = useCan()
  const [photo, setPhoto] = useState(false)
  const [params] = useSearchParams()
  const nav = useNavigate()
  const justCreated = params.get('cree') === '1'
  const [tab, setTab] = useState<'lots' | 'moves' | 'prices'>('lots')
  const [edit, setEdit] = useState(false)
  const [action, setAction] = useState<Action>(null)
  const [lotEdit, setLotEdit] = useState<string | null>(null)
  const [expiries, setExpiries] = useState(false)
  const p = s.products.find((x) => x.id === id)

  const daily = useMemo(() => {
    if (!p) return []
    const out: { label: string; value: number }[] = []
    for (let i = 29; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10)
      out.push({ label: d.slice(8) + '/' + d.slice(5, 7), value: 0 })
    }
    const idx = new Map(out.map((o, i) => [o.label, i]))
    for (const sale of s.sales) for (const it of sale.items) if (it.productId === p.id) {
      const d = sale.createdAt.slice(0, 10)
      const k = idx.get(d.slice(8) + '/' + d.slice(5, 7))
      if (k !== undefined) out[k].value += it.baseQty
    }
    return out
  }, [s.sales, p])

  const profit30 = useMemo(() => (p ? profitReport(s, todayISO(new Date(Date.now() - 29 * 86400000)), todayISO()).products.find((x) => x.productId === p.id) : undefined), [s, p])
  if (p?.mergedInto) return <Navigate to={`/produits/${p.mergedInto}`} replace />
  if (!p || p.deletedAt) return <Empty icon={Boxes} title="Produit introuvable" action={<Link to="/produits"><Button variant="secondary">Retour</Button></Link>} />
  const st = stockOf(s, p.id)
  const cat = s.categories.find((c) => c.id === p.categoryId)
  const lots = s.lots.filter((l) => l.productId === p.id).sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))
  const moves = s.movements.filter((m) => m.productId === p.id).slice(0, 200)
  const prices = s.priceHistory.filter((h) => h.productId === p.id)
  const sold30 = soldQty(s, p.id, 30)
  const lastCost = prices.find((h) => h.priceType === 'purchase')?.newValue
  const margin = lastCost ? ((p.salePriceBase - lastCost) / p.salePriceBase) * 100 : null
  const loc = (lid: string) => s.locations.find((l) => l.id === lid)?.name ?? '—'

  return (
    <div className="space-y-6">
      <Link to="/produits" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary"><ArrowLeft className="size-4" /> Produits</Link>

      {justCreated && can('catalog.edit') && <div className="anim-fade-up flex flex-wrap items-center gap-3 rounded-2xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800 ring-1 ring-emerald-200">
        <CheckCircle2 className="size-5 shrink-0" /><span className="flex-1">Produit enregistré.</span>
        <Button size="sm" icon={Plus} onClick={() => nav('/produits?nouveau=')}>Ajouter un autre produit</Button>
      </div>}
      <Card className="overflow-hidden anim-fade-up">
        <div className="relative p-6 sm:p-8" style={{ background: `linear-gradient(135deg, ${cat?.color ?? '#16697A'}14, transparent 60%)` }}>
          <div className="flex flex-col md:flex-row md:items-start gap-6">
            {p.photo ? <button type="button" disabled={!can('catalog.edit')} onClick={() => setPhoto(true)} title={can('catalog.edit') ? 'Changer la photo' : undefined} className="shrink-0">
                <img src={p.photo} alt={`Photo de ${p.name}`} className="size-20 rounded-3xl object-cover shadow-lift ring-1 ring-slate-200" /></button>
              : can('catalog.edit') ? <button type="button" onClick={() => setPhoto(true)}
                className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-3xl border-2 border-dashed border-primary/40 bg-white text-[11px] font-medium leading-tight text-primary hover:bg-primary-50"><ImagePlus className="size-5" />Ajouter une photo</button>
              : <span className="grid size-20 place-items-center rounded-3xl text-white text-3xl font-bold shadow-lift shrink-0" style={{ background: `linear-gradient(135deg, ${cat?.color ?? '#16697A'}, #12344D)` }}>{p.name[0]}</span>}
            <PhotoCapture open={photo} title={`Photo : ${productLabel(p)}`} onClose={() => setPhoto(false)}
              onPhoto={async (b) => { try { const ph = await shrinkPhoto(b); act((d, c) => setProductPhoto(d, c, p.id, ph), { success: 'Photo enregistrée.' }) } catch { toast('Photo illisible.', 'danger') } }} />
            <div className="flex-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="neutral"><span className="size-1.5 rounded-full" style={{ background: cat?.color }} />{cat?.name}</Badge>
                {p.controlled && <Badge tone="violet"><Lock className="size-3" /> Contrôlé</Badge>}
                {!p.active && <Badge>Inactif</Badge>}
              </div>
              <h1 className="mt-2 text-3xl font-bold tracking-tight text-navy">{productLabel(p)}</h1>
              <p className="text-slate-500">{p.form} · {p.units.map((u) => `${unitTitle(p, u.unitType)} ${u.factorToBaseUnit > 1 ? '×' + u.factorToBaseUnit : ''}`).join(' / ')}</p>
              {(() => { const mv = s.movements.find((m) => m.productId === p.id); const at = [p.updatedAt, mv?.createdAt].filter(Boolean).sort().pop(); return at ? <p className="mt-1 text-xs text-slate-500">Dernière mise à jour : {dateTimeFr(at)}{mv && mv.createdAt === at ? ` (${MOVEMENT_LABEL[mv.type] ?? 'mouvement de stock'})` : ' (fiche)'}</p> : null })()}
              {p.activeIngredient && <p className="mt-1 text-xs text-violet-700">Principe actif : {p.activeIngredient}{p.specialty ? ' · spécialité' : ''} · <Link to="/molecules" className="underline">seuil de la molécule</Link></p>}
              <p className="mt-1 text-xs text-slate-400 font-mono">{p.barcodes.join(' · ')}{p.aliases.length > 0 && <span className="font-sans"> · alias : {p.aliases.join(', ')}</span>}</p>
            </div>
            {can('lot.edit') && !can('catalog.edit') && <Button variant="secondary" icon={CalendarClock} onClick={() => setExpiries(true)}>Péremptions</Button>}
            {can('catalog.edit') && (
              <div className="flex flex-wrap gap-2">
                {can('lot.edit') && <Button variant="secondary" icon={CalendarClock} onClick={() => setExpiries(true)}>Péremptions</Button>}
                <Button variant="secondary" icon={Power} onClick={() => act((d, c) => toggleProduct(d, c, p.id), { success: p.active ? 'Produit désactivé.' : 'Produit réactivé.' })}>{p.active ? 'Désactiver' : 'Activer'}</Button>
                <Button icon={Pencil} onClick={() => setEdit(true)}>Modifier</Button>
              </div>
            )}
          </div>
          <div className="mt-6 grid grid-cols-2 md:grid-cols-5 gap-3">
            {[
              ['Stock vendable', `${st.sellable} u.`, describeQty(p, st.sellable), ({ out_of_stock: 'text-violet-700', low_stock: 'text-yellow-700', near_low: 'text-lime-700', overstock: 'text-indigo-700' } as Record<string, string>)[stockLevel(st.sellable, p.threshold)] ?? 'text-success'],
              ['Seuil', `${p.threshold} u.`, describeQty(p, p.threshold), 'text-navy'],
              ['Prix de vente', money(unitPrice(p, (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).unitType)), p.units.map((u) => `${unitTitle(p, u.unitType)} ${money(unitPrice(p, u.unitType))}`).join(' · '), 'text-navy'],
              ['Vendu 30 j', `${sold30} u.`, `${(sold30 / 30).toFixed(1)} u./jour`, 'text-primary'],
              ['Bénéfice 30 j', money(profit30?.profit ?? 0), `${margin === null ? '' : `marge ${margin.toFixed(0)} % · `}${lastCost ? `coût ${money(lastCost)}/u.` : 'coût inconnu'}`, (profit30?.profit ?? 0) < 0 ? 'text-danger' : 'text-success'],
            ].map(([l, v, sub, c]) => (
              <div key={l} className="rounded-2xl bg-white/80 ring-1 ring-slate-900/5 p-4">
                <p className="text-xs text-slate-500">{l}</p>
                <p className={cx('mt-1 text-xl font-bold tabular', c)}>{v}</p>
                <p className="text-[11px] text-slate-400 truncate">{sub}</p>
              </div>
            ))}
          </div>
          {st.expired > 0 && <p className="mt-3 text-sm text-danger">⚠ {st.expired} unités périmées encore en stock — à archiver (non vendables).</p>}
        </div>
      </Card>

      <div className="grid xl:grid-cols-3 gap-6">
        <Card className="xl:col-span-2">
          <div className="p-4 border-b border-slate-100">
            <Tabs value={tab} onChange={setTab} items={[
              { value: 'lots', label: 'Lots & emplacements', count: lots.filter((l) => l.status === 'active').length },
              { value: 'moves', label: 'Mouvements', count: moves.length },
              { value: 'prices', label: 'Historique prix', count: prices.length },
            ]} />
          </div>
          {tab === 'lots' && (lots.length === 0 ? <Empty icon={Boxes} title="Aucun lot" text="Les lots sont créés à la validation d'une facture." /> : (
            <Table head={['Lot', 'Péremption', 'Emplacement', 'Quantité', 'Coût', '']}>
              {lots.flatMap((l) => {
                const bals = s.balances.filter((b) => b.lotId === l.id && (b.quantityBase > 0 || l.status === 'archived'))
                const rows = bals.length ? bals : [{ lotId: l.id, locationId: '', productId: p.id, quantityBase: 0 }]
                const d = daysUntil(l.expiryDate)
                return rows.map((b, k) => (
                  <tr key={l.id + b.locationId} className={cx(l.status === 'archived' && 'opacity-50')}>
                    <td className="px-4 py-3">{k === 0 && <><p className="font-mono text-sm font-medium text-navy">{l.batchNumber ?? '—'}</p>{l.invoiceId && <Link to={`/achats/${l.invoiceId}`} className="text-xs text-primary hover:underline">facture</Link>}</>}</td>
                    <td className="px-4 py-3 whitespace-nowrap">{k === 0 && <>{can('lot.edit') && l.status === 'active' ? <button type="button" title="Modifier la péremption / le n° de lot" onClick={() => setLotEdit(l.id)} className="flex items-center gap-1 rounded-lg px-1.5 -mx-1.5 py-0.5 font-medium text-primary ring-1 ring-primary/30 hover:bg-primary-50">{dateFr(l.expiryDate)} <Pencil className="size-3.5" /></button> : <p>{dateFr(l.expiryDate)}</p>}<Badge tone={l.status === 'archived' ? 'neutral' : isExpired(l) ? 'danger' : d <= s.settings.expiryAlertDays ? 'warning' : 'success'}>{l.status === 'archived' ? 'archivé' : relativeDays(d)}</Badge></>}</td>
                    <td className="px-4 py-3 text-slate-600">{b.locationId ? loc(b.locationId) : '—'}</td>
                    <td className="px-4 py-3 tabular"><span className="font-semibold text-navy">{b.quantityBase}</span> <span className="text-xs text-slate-400">{describeQty(p, b.quantityBase)}</span></td>
                    <td className="px-4 py-3 tabular text-slate-600">{money(l.purchasePriceBase)}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-right">
                      {l.status === 'active' && b.quantityBase > 0 && (
                        <div className="inline-flex gap-1">
                          {can('stock.transfer') && <Button size="sm" variant="ghost" title="Transférer" onClick={() => setAction({ kind: 'transfer', lotId: l.id, locationId: b.locationId })}><ArrowLeftRight className="size-4" /></Button>}
                          {can('stock.adjust') && <Button size="sm" variant="ghost" title="Ajuster" onClick={() => setAction({ kind: 'adjust', lotId: l.id, locationId: b.locationId })}><SlidersHorizontal className="size-4" /></Button>}
                          {can('stock.adjust') && <Button size="sm" variant="ghost" title="Retour fournisseur" onClick={() => setAction({ kind: 'return', lotId: l.id, locationId: b.locationId })}><Undo2 className="size-4" /></Button>}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              })}
            </Table>
          ))}
          {tab === 'moves' && (moves.length === 0 ? <Empty icon={History} title="Aucun mouvement" /> : (
            <Table head={['Date', 'Type', 'Lot', 'Emplacement', 'Δ Quantité', 'Par']}>
              {moves.map((m) => (
                <tr key={m.id}>
                  <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{dateTimeFr(m.createdAt)}</td>
                  <td className="px-4 py-2.5"><span className="font-medium text-navy">{MOVEMENT_LABEL[m.type]}</span>{m.reason && <p className="text-xs text-slate-400">{m.reason}</p>}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{s.lots.find((l) => l.id === m.lotId)?.batchNumber}</td>
                  <td className="px-4 py-2.5 text-slate-600">{loc(m.locationId)}</td>
                  <td className={cx('px-4 py-2.5 font-semibold tabular', m.quantityDeltaBase > 0 ? 'text-success' : 'text-danger')}>{m.quantityDeltaBase > 0 ? '+' : ''}{m.quantityDeltaBase}</td>
                  <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{s.users.find((u) => u.id === m.actorId)?.displayName}</td>
                </tr>
              ))}
            </Table>
          ))}
          {tab === 'prices' && (
            <Table head={['Date', 'Type', 'Ancien', 'Nouveau', 'Par']}>
              {prices.map((h) => (
                <tr key={h.id}>
                  <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{dateTimeFr(h.changedAt)}</td>
                  <td className="px-4 py-2.5"><Badge tone={h.priceType === 'sale' ? 'primary' : 'neutral'}>{h.priceType === 'sale' ? 'Vente' : 'Achat'}</Badge></td>
                  <td className="px-4 py-2.5 tabular text-slate-500">{h.oldValue === null ? '—' : money(h.oldValue)}</td>
                  <td className="px-4 py-2.5 tabular font-semibold text-navy">{money(h.newValue)}{h.oldValue !== null && <span className={cx('ml-2 text-xs', h.newValue > h.oldValue ? 'text-danger' : 'text-success')}>{h.newValue > h.oldValue ? '▲' : '▼'} {Math.abs(((h.newValue - h.oldValue) / h.oldValue) * 100).toFixed(0)} %</span>}</td>
                  <td className="px-4 py-2.5 text-slate-500">{s.users.find((u) => u.id === h.changedBy)?.displayName}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <Card className="h-fit">
          <CardHeader title="Consommation — 30 jours" subtitle="Unités vendues par jour" icon={TrendingUp} />
          <div className="px-3 pb-3"><AreaChart data={daily} height={180} format={(n) => `${n} u.`} /></div>
        </Card>
      </div>

      {edit && <ProductForm product={p} onClose={() => setEdit(false)} />}
      {action && <StockActionModal action={action} onClose={() => setAction(null)} />}
      {lotEdit && <LotInfoModal lotId={lotEdit} onClose={() => setLotEdit(null)} />}
      {expiries && <ExpiryListModal productId={p.id} onClose={() => setExpiries(false)} />}
    </div>
  )
}

/** Modifier la date de péremption et le n° de lot, ou séparer une partie avec une autre date (Responsable et opérateurs). */
