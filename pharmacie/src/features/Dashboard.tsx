import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertOctagon, ArrowRight, Banknote, CalendarClock, ClipboardCheck, FileText, PackageX, Plus, ShoppingCart,
  TrendingDown, TrendingUp, Wallet, Receipt, Sparkles,
} from 'lucide-react'
import { Badge, Button, Card, CardHeader, Empty, Stat, cx } from '../components/ui'
import { AreaChart, BarList } from '../components/charts'
import { useStore } from '../data/store'
import { cashSummary } from '../data/services'
import { productLabel, salesByDay, stockValue, useMe, useStockMap } from '../data/selectors'
import { compactMoney, dateTimeFr, money, timeFr } from '../domain/format'
import { todayISO } from '../domain/rules'

export function Dashboard() {
  const s = useStore((x) => x)
  const me = useMe()!
  const nav = useNavigate()
  const stock = useStockMap()
  const today = todayISO()

  const data = useMemo(() => {
    const days = salesByDay(s, 30)
    const t = days[days.length - 1]
    const y = days[days.length - 2]
    const cash = cashSummary(s, today)
    const out = s.products.filter((p) => p.active && (stock.get(p.id) ?? 0) <= 0)
    const low = s.products.filter((p) => p.active && (stock.get(p.id) ?? 0) > 0 && (stock.get(p.id) ?? 0) <= p.threshold)
    const expiring = s.notifications.filter((n) => (n.type === 'expiry' || n.type === 'expired') && n.status !== 'processed')
    const debt = s.invoices.filter((i) => i.status === 'validated').reduce((a, i) => a + Math.max(0, i.total - i.payments.reduce((b, p) => b + p.amount, 0)), 0)
    const top = new Map<string, number>()
    for (const sale of s.sales) {
      if (Date.parse(sale.createdAt) < Date.now() - 7 * 86400000) continue
      for (const it of sale.items) top.set(it.productId, (top.get(it.productId) ?? 0) + it.lineTotal)
    }
    const topList = [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, v]) => { const p = s.products.find((x) => x.id === id)!; return { label: productLabel(p), value: v, color: s.categories.find((c) => c.id === p.categoryId)?.color } })
    const week = days.slice(-7).reduce((a, d) => a + d.total, 0)
    const prevWeek = days.slice(-14, -7).reduce((a, d) => a + d.total, 0)
    return { days, t, y, cash, out, low, expiring, debt, topList, week, prevWeek, value: stockValue(s) }
  }, [s, stock, today])

  const alerts = s.notifications.filter((n) => n.status !== 'processed').sort((a, b) => (a.severity === 'danger' ? -1 : 1) - (b.severity === 'danger' ? -1 : 1)).slice(0, 6)
  const lastSales = s.sales.slice(0, 6)
  const hour = new Date().getHours()

  return (
    <div className="space-y-6">
      {/* Hero */}
      <div className="relative overflow-hidden rounded-3xl bg-hero text-white p-6 sm:p-8 anim-fade-up">
        <div className="absolute -right-16 -top-16 size-72 rounded-full bg-white/5" />
        <div className="absolute right-24 -bottom-24 size-60 rounded-full bg-emerald-300/10 blur-2xl" />
        <div className="relative flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6">
          <div>
            <p className="text-white/60 text-sm">{new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
            <h1 className="mt-1 text-2xl sm:text-3xl font-bold tracking-tight">{hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon après-midi' : 'Bonsoir'}, {me.displayName.split(' ')[0]} 👋</h1>
            <p className="mt-2 text-white/70 max-w-xl">
              {data.t.count} ventes aujourd'hui pour <span className="font-semibold text-white">{money(data.t.total)}</span>
              {data.out.length + data.low.length > 0 && <> · <span className="text-amber-200">{data.out.length + data.low.length} produits à surveiller</span></>}
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {[
              { to: '/vente', icon: ShoppingCart, label: 'Vendre', main: true },
              { to: '/achats/nouvelle', icon: FileText, label: 'Facture' },
              { to: '/inventaires', icon: ClipboardCheck, label: 'Inventaire' },
              { to: '/caisse?depense=1', icon: Wallet, label: 'Dépense' },
            ].map((a) => (
              <Link key={a.to} to={a.to} className={cx('flex flex-col items-center justify-center gap-1.5 rounded-2xl px-4 py-3 text-sm font-medium transition hover:-translate-y-0.5',
                a.main ? 'bg-white text-navy shadow-xl' : 'bg-white/10 ring-1 ring-white/20 hover:bg-white/15')}>
                <a.icon className={cx('size-5', a.main && 'text-primary')} />{a.label}
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* KPI */}
      <div className="grid grid-cols-2 xl:grid-cols-6 gap-3 sm:gap-4">
        <Stat label="Ventes du jour" value={compactMoney(data.t.total)} icon={TrendingUp} trend={data.y.total ? ((data.t.total - data.y.total) / data.y.total) * 100 : undefined} hint="vs hier" onClick={() => nav('/ventes')} />
        <Stat label="Dépenses du jour" value={compactMoney(data.cash.expenses)} icon={TrendingDown} tone="violet" onClick={() => nav('/caisse')} />
        <Stat label="Caisse théorique" value={compactMoney(data.cash.theoretical)} icon={Banknote} tone="success" onClick={() => nav('/caisse')} />
        <Stat label="Ruptures" value={data.out.length} icon={PackageX} tone="danger" hint="produits" onClick={() => nav('/produits?filtre=rupture')} />
        <Stat label="Sous le seuil" value={data.low.length} icon={AlertOctagon} tone="warning" hint="produits" onClick={() => nav('/reappro')} />
        <Stat label="Péremptions" value={data.expiring.length} icon={CalendarClock} tone="warning" hint={`lots ≤ ${s.settings.expiryAlertDays} j`} onClick={() => nav('/stock?vue=peremption')} />
      </div>

      <div className="grid xl:grid-cols-3 gap-4 sm:gap-6">
        <Card className="xl:col-span-2">
          <CardHeader title="Chiffre d'affaires — 30 jours" subtitle={<>7 derniers jours : <b className="text-navy">{money(data.week)}</b> {data.prevWeek > 0 && <span className={data.week >= data.prevWeek ? 'text-success' : 'text-danger'}>({data.week >= data.prevWeek ? '+' : ''}{(((data.week - data.prevWeek) / data.prevWeek) * 100).toFixed(0)} %)</span>}</>} icon={TrendingUp}
            action={<Link to="/rapports" className="text-sm font-medium text-primary hover:underline">Rapports</Link>} />
          <div className="px-3 pb-3">
            <AreaChart data={data.days.map((d) => ({ label: d.date.slice(8, 10) + '/' + d.date.slice(5, 7), value: d.total, sub: `${d.count} ventes · ${new Date(d.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' })}` }))} />
          </div>
        </Card>

        <Card>
          <CardHeader title="Alertes prioritaires" subtitle="Liste actionnable" icon={AlertOctagon} action={<Link to="/notifications" className="text-sm font-medium text-primary hover:underline">Tout voir</Link>} />
          <div className="px-3 pb-3 space-y-1">
            {alerts.length === 0 && <Empty icon={Sparkles} title="Tout est en ordre" text="Aucune alerte active." />}
            {alerts.map((a) => (
              <button key={a.id} onClick={() => nav(a.entityType === 'product' ? `/produits/${a.entityId}` : a.entityType === 'lot' ? `/produits/${s.lots.find((l) => l.id === a.entityId)?.productId}` : a.entityType === 'invoice' ? `/achats/${a.entityId}` : '/notifications')}
                className="w-full flex items-start gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-slate-50 transition group">
                <span className={cx('mt-1 size-2 rounded-full shrink-0', a.severity === 'danger' ? 'bg-danger ring-4 ring-red-100' : 'bg-warning ring-4 ring-amber-100')} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-navy">{a.title}</span>
                  <span className="block text-xs text-slate-500 line-clamp-2">{a.body}</span>
                </span>
                <ArrowRight className="size-4 text-slate-300 group-hover:text-primary mt-1" />
              </button>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 xl:grid-cols-3 gap-4 sm:gap-6">
        <Card>
          <CardHeader title="Top produits — 7 jours" icon={Sparkles} />
          <div className="px-5 pb-5">{data.topList.length ? <BarList items={data.topList} format={compactMoney} /> : <Empty icon={ShoppingCart} title="Pas encore de ventes" />}</div>
        </Card>
        <Card>
          <CardHeader title="Dernières ventes" icon={Receipt} action={<Button size="sm" variant="ghost" onClick={() => nav('/vente')} icon={Plus}>Nouvelle</Button>} />
          <ul className="px-3 pb-3">
            {lastSales.map((sale) => (
              <li key={sale.id}>
                <Link to={`/ventes?id=${sale.id}`} className="flex items-center gap-3 rounded-xl px-3 py-2 hover:bg-slate-50">
                  <span className="grid size-9 place-items-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-600 tabular">{timeFr(sale.createdAt)}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-navy">{sale.number}</span>
                    <span className="block text-xs text-slate-500 truncate">{sale.items.map((i) => s.products.find((p) => p.id === i.productId)?.name).join(', ')}</span>
                  </span>
                  <span className={cx('text-sm font-semibold tabular', sale.total < 0 ? 'text-danger' : 'text-navy')}>{money(sale.total)}</span>
                  {sale.offline && <Badge tone="warning">hors ligne</Badge>}
                  {sale.status === 'reversed' && <Badge tone="neutral">annulée</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card className="lg:col-span-2 xl:col-span-1">
          <CardHeader title="Situation financière" icon={Banknote} />
          <div className="px-5 pb-5 space-y-4">
            {[
              ['Valeur du stock (coût)', money(data.value.cost), 'text-navy'],
              ['Valeur du stock (vente)', money(data.value.retail), 'text-success'],
              ['Marge potentielle', money(data.value.retail - data.value.cost), 'text-primary'],
              ['Dettes fournisseurs', money(data.debt), 'text-danger'],
            ].map(([l, v, c]) => (
              <div key={l} className="flex items-center justify-between border-b border-dashed border-slate-200 pb-3 last:border-0 last:pb-0">
                <span className="text-sm text-slate-600">{l}</span>
                <span className={cx('font-semibold tabular', c)}>{v}</span>
              </div>
            ))}
            <p className="text-[11px] text-slate-400">Mis à jour {dateTimeFr(new Date().toISOString())}</p>
          </div>
        </Card>
      </div>
    </div>
  )
}
