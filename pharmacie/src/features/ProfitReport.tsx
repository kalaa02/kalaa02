import { Fragment, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Banknote, ChevronDown, Coins, Download, Package, Search, TrendingUp, Wallet } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Input, Select, Stat, Table, Tabs, cx } from '../components/ui'
import { ComboChart } from '../components/charts'
import { useStore } from '../data/store'
import { productLabel } from '../data/selectors'
import { groupDays, profitReport, type Grain } from '../domain/profit'
import { describeQty, normalize, unitWord } from '../domain/rules'
import { compactMoney, dateFr, money } from '../domain/format'
import { downloadCsv } from '../utils/export'

const pct = (profit: number, ca: number) => (ca > 0 ? `${((profit / ca) * 100).toFixed(0)} %` : '—')
const tone = (n: number) => (n < 0 ? 'text-danger' : 'text-success')

export function ProfitReport({ from, to, meta }: { from: string; to: string; meta: string[] }) {
  const s = useStore((x) => x)
  const r = useMemo(() => profitReport(s, from, to), [s, from, to])
  const expenses = useMemo(() => s.expenses.filter((e) => e.status === 'active' && !e.paymentId && e.date >= from && e.date <= to).reduce((a, e) => a + e.amount, 0), [s.expenses, from, to])
  const days = r.days.length
  const [grain, setGrain] = useState<Grain>(days > 120 ? 'month' : days > 45 ? 'week' : 'day')
  const g = useMemo(() => groupDays(r.days, grain), [r.days, grain])
  const [view, setView] = useState<'produits' | 'jours'>('produits')
  const [sort, setSort] = useState<'profit' | 'ca' | 'marge' | 'qty' | 'nom'>('profit')
  const [q, setQ] = useState('')
  const [openDay, setOpenDay] = useState<string | null>(null)
  const prod = (id: string) => s.products.find((p) => p.id === id)

  const products = useMemo(() => {
    const words = normalize(q).split(/\s+/).filter(Boolean)
    const list = r.products.filter((x) => { const p = prod(x.productId); return p && words.every((w) => normalize(productLabel(p)).includes(w)) })
    const key = { profit: (x: typeof list[0]) => -x.profit, ca: (x: typeof list[0]) => -x.ca, marge: (x: typeof list[0]) => (x.ca > 0 ? -x.profit / x.ca : 1), qty: (x: typeof list[0]) => -x.qty, nom: () => 0 }[sort]
    return sort === 'nom' ? list.sort((a, b) => productLabel(prod(a.productId)!).localeCompare(productLabel(prod(b.productId)!))) : list.sort((a, b) => key(a) - key(b))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.products, sort, q, s.products])

  const exportCsv = () => {
    if (view === 'produits') downloadCsv('benefices_par_produit', ['Produit', 'Quantité vendue (u.)', 'CA (FC)', 'Coût d\'achat (FC)', 'Bénéfice (FC)', 'Marge %'],
      products.map((x) => [productLabel(prod(x.productId)!), x.qty, x.ca, x.cost, x.profit, x.ca > 0 ? Math.round((x.profit / x.ca) * 100) : '']), meta)
    else downloadCsv('benefices_par_jour', ['Date', 'Ventes', 'CA (FC)', 'Coût d\'achat (FC)', 'Bénéfice (FC)', 'Marge %'],
      r.days.map((d) => [d.date, d.count, d.ca, d.cost, d.profit, d.ca > 0 ? Math.round((d.profit / d.ca) * 100) : '']), meta)
  }

  const best = [...r.days].sort((a, b) => b.ca - a.ca)[0]
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <Stat label="Chiffre d'affaires" value={compactMoney(r.ca)} icon={Banknote} hint={`${r.count} ventes${r.returns ? ` · retours ${compactMoney(r.returns)}` : ''}`} />
        <Stat label="Coût d'achat des ventes" value={compactMoney(r.cost)} icon={Package} tone="navy" />
        <Stat label="Bénéfice brut" value={compactMoney(r.profit)} icon={TrendingUp} tone={r.profit < 0 ? 'danger' : 'success'} hint={`marge ${pct(r.profit, r.ca)}`} />
        <Stat label="Dépenses" value={compactMoney(expenses)} icon={Wallet} tone="warning" />
        <Stat label="Bénéfice net" value={compactMoney(r.profit - expenses)} icon={Coins} tone={r.profit - expenses < 0 ? 'danger' : 'violet'} hint="bénéfice brut − dépenses" />
      </div>
      {(r.estimatedLines > 0 || r.unknownLines > 0) && (
        <p className="flex gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200"><AlertTriangle className="size-4 shrink-0 mt-0.5" />
          <span>{r.estimatedLines > 0 && `${r.estimatedLines} ligne(s) vendue(s) hors stock : coût estimé avec le dernier prix d'achat. `}
            {r.unknownLines > 0 && `${r.unknownLines} ligne(s) sans aucun prix d'achat connu : comptées sans coût (bénéfice surestimé). Validez les factures correspondantes pour corriger.`}</span></p>
      )}

      <Card>
        <CardHeader title="Évolution du chiffre d'affaires et du bénéfice" subtitle={best && best.ca > 0 ? `Meilleur jour : ${dateFr(best.date)} (${compactMoney(best.ca)})` : undefined} icon={TrendingUp}
          action={<Tabs value={grain} onChange={setGrain} items={[{ value: 'day', label: 'Jour' }, { value: 'week', label: 'Semaine' }, { value: 'month', label: 'Mois' }]} />} />
        <div className="px-3 pb-4"><ComboChart data={g.map((x) => ({ label: x.label, bar: x.ca, line: x.profit, sub: `${x.count} ventes · marge ${pct(x.profit, x.ca)}` }))} /></div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-100">
          <Tabs value={view} onChange={setView} items={[{ value: 'produits', label: 'Par produit', count: r.products.length }, { value: 'jours', label: 'Par jour et par vente' }]} />
          <div className="ml-auto flex flex-wrap gap-2">
            {view === 'produits' && <>
              <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Produit…" className="pl-9 !w-44" /></div>
              <Select value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="!w-auto" aria-label="Trier">
                <option value="profit">Plus gros bénéfice</option><option value="ca">Plus gros CA</option><option value="marge">Plus faible marge</option><option value="qty">Plus vendus</option><option value="nom">Nom</option>
              </Select>
            </>}
            <Button variant="secondary" icon={Download} onClick={exportCsv}>Exporter</Button>
          </div>
        </div>

        {view === 'produits' && (
          <Table head={['Produit', 'Vendu', 'CA', 'Coût d’achat', 'Bénéfice', 'Marge']}>
            {products.map((x) => {
              const p = prod(x.productId)!
              return (
                <tr key={x.productId} className="hover:bg-slate-50">
                  <td className="px-4 py-2.5"><Link to={`/produits/${p.id}`} className="font-medium text-navy hover:text-primary">{productLabel(p)}</Link>
                    {(x.estimated || x.unknown) && <Badge tone="warning">{x.unknown ? 'coût inconnu' : 'coût estimé'}</Badge>}</td>
                  <td className="px-4 py-2.5 tabular whitespace-nowrap">{x.qty} <span className="text-xs text-slate-400">{describeQty(p, x.qty)}</span></td>
                  <td className="px-4 py-2.5 tabular whitespace-nowrap">{money(x.ca)}</td>
                  <td className="px-4 py-2.5 tabular whitespace-nowrap text-slate-500">{money(x.cost)}</td>
                  <td className={cx('px-4 py-2.5 tabular whitespace-nowrap font-semibold', tone(x.profit))}>{money(x.profit)}</td>
                  <td className="px-4 py-2.5 tabular">{pct(x.profit, x.ca)}</td>
                </tr>
              )
            })}
            <tr className="bg-slate-50 font-semibold"><td className="px-4 py-2.5">Total</td><td /><td className="px-4 py-2.5 tabular">{money(r.ca)}</td><td className="px-4 py-2.5 tabular">{money(r.cost)}</td><td className={cx('px-4 py-2.5 tabular', tone(r.profit))}>{money(r.profit)}</td><td className="px-4 py-2.5 tabular">{pct(r.profit, r.ca)}</td></tr>
          </Table>
        )}

        {view === 'jours' && (
          <Table head={['Date', 'Ventes', 'CA', 'Coût d’achat', 'Bénéfice', 'Marge', '']}>
            {[...r.days].reverse().filter((d) => d.count || d.ca).map((d) => (
              <Fragment key={d.date}>
                <tr className="hover:bg-slate-50 cursor-pointer" onClick={() => setOpenDay(openDay === d.date ? null : d.date)}>
                  <td className="px-4 py-2.5 font-medium text-navy whitespace-nowrap">{dateFr(d.date)}</td>
                  <td className="px-4 py-2.5 tabular">{d.count}</td>
                  <td className="px-4 py-2.5 tabular whitespace-nowrap">{money(d.ca)}</td>
                  <td className="px-4 py-2.5 tabular whitespace-nowrap text-slate-500">{money(d.cost)}</td>
                  <td className={cx('px-4 py-2.5 tabular whitespace-nowrap font-semibold', tone(d.profit))}>{money(d.profit)}</td>
                  <td className="px-4 py-2.5 tabular">{pct(d.profit, d.ca)}</td>
                  <td className="px-4 py-2.5 text-right"><ChevronDown className={cx('inline size-4 text-slate-400 transition', openDay === d.date && 'rotate-180')} /></td>
                </tr>
                {openDay === d.date && (
                  <tr><td colSpan={7} className="bg-slate-50/70 px-2 sm:px-4 py-3">
                    <div className="space-y-2 sticky left-2 w-[calc(100vw-3rem)] md:w-auto">
                      {d.sales.map(({ sale, ca, cost, profit, estimated, unknown }) => (
                        <div key={sale.id} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                            <span className="font-mono text-xs text-slate-500">{sale.createdAt.slice(11, 16)}</span>
                            <span className="font-medium text-navy">{sale.number}</span>
                            {sale.reversalOf && <Badge tone="danger">annulation</Badge>}
                            {sale.source === 'journal' && <Badge tone="neutral">cahier</Badge>}
                            {(estimated || unknown) && <Badge tone="warning">{unknown ? 'coût inconnu' : 'coût estimé'}</Badge>}
                            <span className="w-full sm:w-auto sm:ml-auto tabular text-xs sm:text-sm">CA <b>{money(ca)}</b> · coût {money(cost)} · <b className={tone(profit)}>bénéfice {money(profit)}</b></span>
                          </div>
                          <ul className="mt-1.5 text-xs text-slate-600 space-y-0.5">
                            {sale.items.map((it, k) => {
                              const p = prod(it.productId)
                              const c = it.allocations.reduce((a, x) => a + x.quantityBase * x.purchasePriceSnapshot, 0) * Math.sign(it.lineTotal || 1)
                              return <li key={k} className="flex justify-between gap-2"><span>{it.saleQty} {unitWord(p, it.saleUnit, Math.abs(it.saleQty))} {p ? productLabel(p) : '?'}</span><span className="tabular whitespace-nowrap">{money(it.lineTotal)}{!it.uncoveredBase && <span className={cx('ml-2', tone(it.lineTotal - c))}>({money(it.lineTotal - c)})</span>}</span></li>
                            })}
                          </ul>
                        </div>
                      ))}
                      {d.returns > 0 && <p className="text-xs text-danger">Retours clients ce jour : − {money(d.returns)}</p>}
                    </div>
                  </td></tr>
                )}
              </Fragment>
            ))}
          </Table>
        )}
      </Card>
    </div>
  )
}
