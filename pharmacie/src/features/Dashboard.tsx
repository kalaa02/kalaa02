import { stockLevel } from '../domain/urgency'
import { useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertOctagon, ArrowRight, Banknote, CalendarClock, CalendarX, FileText, PackageX, Plus, ShoppingCart,
  TrendingDown, TrendingUp, Wallet, Receipt, Sparkles, NotebookPen, ChevronLeft, ChevronRight, CalendarDays,
} from 'lucide-react'
import { Badge, Button, Card, CardHeader, Empty, Stat, UrgencyBadge, cx } from '../components/ui'
import { URGENCY } from '../domain/urgency'
import { AreaChart, BarList } from '../components/charts'
import { useStore } from '../data/store'
import { cashSummary } from '../data/services'
import { productLabel, salesByDay, stockValue, useCan, useMe, useStockMap } from '../data/selectors'
import { compactMoney, dateTimeFr, money, timeFr } from '../domain/format'
import { dayOf, todayISO } from '../domain/rules'
import type { AppState } from '../domain/types'

export function Dashboard() {
  const s = useStore((x) => x)
  const me = useMe()!
  const fin = useCan()('reports.view')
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
    const near = s.products.filter((p) => p.active && !p.deletedAt && stockLevel(stock.get(p.id) ?? 0, p.threshold) === 'near_low').length
    const expiring = s.notifications.filter((n) => n.type === 'expiry' && n.status !== 'processed')
    const expired = s.notifications.filter((n) => n.type === 'expired' && n.status !== 'processed')
    const debt = s.invoices.filter((i) => i.status === 'validated').reduce((a, i) => a + Math.max(0, i.total - i.payments.reduce((b, p) => b + p.amount, 0)), 0)
    const top = new Map<string, number>()
    for (const sale of s.sales) {
      if (Date.parse(sale.createdAt) < Date.now() - 7 * 86400000) continue
      for (const it of sale.items) top.set(it.productId, (top.get(it.productId) ?? 0) + (fin ? it.lineTotal : it.baseQty))
    }
    const topList = [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, v]) => { const p = s.products.find((x) => x.id === id)!; return { label: productLabel(p), value: v, color: s.categories.find((c) => c.id === p.categoryId)?.color } })
    const week = days.slice(-7).reduce((a, d) => a + d.total, 0)
    const prevWeek = days.slice(-14, -7).reduce((a, d) => a + d.total, 0)
    return { days, t, y, cash, out, low, near, expiring, expired, debt, topList, week, prevWeek, value: stockValue(s) }
  }, [s, stock, today, fin])

  const alerts = s.notifications.filter((n) => n.status !== 'processed').sort((a, b) => URGENCY[a.type].rank - URGENCY[b.type].rank || b.createdAt.localeCompare(a.createdAt)).slice(0, 6)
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
              { to: '/cahier', icon: NotebookPen, label: 'Cahier' },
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
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-7 gap-3 sm:gap-4">
        <Stat label="Ventes du jour" value={compactMoney(data.t.total)} icon={TrendingUp} trend={fin && data.y.total ? ((data.t.total - data.y.total) / data.y.total) * 100 : undefined} hint={fin ? 'vs hier' : undefined} onClick={() => nav('/ventes')} />
        <Stat label="Dépenses du jour" value={compactMoney(data.cash.expenses)} icon={TrendingDown} tone="navy" onClick={() => nav('/caisse')} />
        <Stat label="Caisse théorique" value={compactMoney(data.cash.theoretical)} icon={Banknote} tone="success" onClick={() => nav('/caisse')} />
        <Stat label="Périmés en stock" value={data.expired.length} icon={CalendarX} tone="red" hint="lots à retirer" onClick={() => nav('/produits?filtre=perime')} />
        <Stat label="Ruptures" value={data.out.length} icon={PackageX} tone="purple" hint="produits" onClick={() => nav('/produits?filtre=rupture')} />
        <Stat label="Péremption proche" value={data.expiring.length} icon={CalendarClock} tone="orange" hint={`lots ≤ ${s.settings.expiryAlertDays} j`} onClick={() => nav('/produits?filtre=peremption')} />
        <Stat label="Sous le seuil" value={data.low.length} icon={AlertOctagon} tone="yellow" hint={data.near ? <button type="button" className="rounded-full bg-lime-100 px-1.5 text-lime-800 ring-1 ring-lime-300" onClick={(e) => { e.stopPropagation(); nav('/produits?filtre=bientot') }}>+ {data.near} bientôt au seuil</button> : 'produits'} onClick={() => nav('/produits?filtre=seuil')} />
      </div>

      <DailyRevenue s={s} />

      <div className="grid xl:grid-cols-3 gap-4 sm:gap-6">
        {fin && <Card className="xl:col-span-2">
          <CardHeader title="Chiffre d'affaires — 30 jours" subtitle={<>7 derniers jours : <b className="text-navy">{money(data.week)}</b> {data.prevWeek > 0 && <span className={data.week >= data.prevWeek ? 'text-success' : 'text-danger'}>({data.week >= data.prevWeek ? '+' : ''}{(((data.week - data.prevWeek) / data.prevWeek) * 100).toFixed(0)} %)</span>}</>} icon={TrendingUp}
            action={<Link to="/rapports" className="text-sm font-medium text-primary hover:underline">Rapports</Link>} />
          <div className="px-3 pb-3">
            <AreaChart data={data.days.map((d) => ({ label: d.date.slice(8, 10) + '/' + d.date.slice(5, 7), value: d.total, sub: `${d.count} ventes · ${new Date(d.date).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'short' })}` }))} />
          </div>
        </Card>}

        <Card className={fin ? '' : 'xl:col-span-3'}>
          <CardHeader title="Alertes prioritaires" subtitle="Liste actionnable" icon={AlertOctagon} action={<Link to="/notifications" className="text-sm font-medium text-primary hover:underline">Tout voir</Link>} />
          <div className="px-3 pb-3 space-y-1">
            {alerts.length === 0 && <Empty icon={Sparkles} title="Tout est en ordre" text="Aucune alerte active." />}
            {alerts.map((a) => (
              <button key={a.id} onClick={() => nav(a.entityType === 'product' ? `/produits/${a.entityId}` : a.entityType === 'lot' ? `/produits/${s.lots.find((l) => l.id === a.entityId)?.productId}` : a.entityType === 'invoice' ? `/achats/${a.entityId}` : '/notifications')}
                className="w-full flex items-start gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-slate-50 transition group">
                <span className={cx('mt-1 size-2.5 rounded-full shrink-0 ring-4', URGENCY[a.type].dot)} />
                <span className="flex-1 min-w-0">
                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-navy">{a.title} <UrgencyBadge kind={a.type} /></span>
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
          <CardHeader title={fin ? 'Top produits — 7 jours' : 'Produits les plus vendus — 7 jours'} subtitle={fin ? undefined : 'En quantités'} icon={Sparkles} />
          <div className="px-5 pb-5">{data.topList.length ? <BarList items={data.topList} format={fin ? compactMoney : (v) => `${v} u.`} /> : <Empty icon={ShoppingCart} title="Pas encore de ventes" />}</div>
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
        {fin && <Card className="lg:col-span-2 xl:col-span-1">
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
        </Card>}
      </div>
    </div>
  )
}

const shift = (iso: string, days: number) => todayISO(new Date(new Date(iso + 'T12:00:00').getTime() + days * 86400000))

/** Chiffre d'affaires jour par jour : un jour choisi en détail + les 14 derniers jours. */
function DailyRevenue({ s }: { s: AppState }) {
  const can = useCan()
  const fin = can('reports.view')
  const today = todayISO()
  const [picked, setDay] = useState(today)
  // sans le droit « chiffre d'affaires » : la journée en cours seulement (utile pour la caisse), pas l'historique
  const day = fin ? picked : today
  const d = useMemo(() => {
    const days = salesByDay(s, 60)
    const byDay = new Map(days.map((x) => [x.date, x]))
    const sales = s.sales.filter((x) => dayOf(x.createdAt) === day)
    const journal = sales.filter((x) => x.source === 'journal').reduce((a, x) => a + x.total, 0)
    const sel = byDay.get(day) ?? salesByDay(s, 1, day)[0]
    const cash = cashSummary(s, day)
    const last = days.slice(-14).reverse()
    const max = Math.max(1, ...last.map((x) => x.total))
    const closure = s.cashClosures.find((c) => c.date === day)
    return { sel, journal, pos: sel.total - journal, cash, last, max, closure }
  }, [s, day])
  const label = (iso: string) => iso === today ? "Aujourd'hui" : iso === shift(today, -1) ? 'Hier' : new Date(iso + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <Card>
      <CardHeader title={fin ? "Chiffre d'affaires par jour" : 'Ventes du jour'} subtitle="Ventes au téléphone + ventes reprises du cahier de caisse" icon={CalendarDays}
        action={<Link to="/cahier" className="text-sm font-medium text-primary hover:underline">Ajouter un cahier</Link>} />
      <div className={cx('px-5 pb-5 grid gap-6', fin && 'lg:grid-cols-[1fr_1.1fr]')}>
        <div>
          {fin && <div className="flex items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setDay(shift(day, -1))} aria-label="Jour précédent"><ChevronLeft className="size-4" /></Button>
            <input type="date" max={today} value={day} onChange={(e) => e.target.value && setDay(e.target.value)} className="h-9 flex-1 min-w-0 rounded-xl ring-1 ring-slate-200 px-3 text-sm" />
            <Button size="sm" variant="secondary" disabled={day >= today} onClick={() => setDay(shift(day, 1))} aria-label="Jour suivant"><ChevronRight className="size-4" /></Button>
          </div>}
          <p className="mt-4 text-sm text-slate-500 first-letter:uppercase">{label(day)}</p>
          <p className="text-4xl font-bold text-navy tabular tracking-tight">{money(d.sel.total)}</p>
          <p className="text-sm text-slate-500 mt-1">{d.sel.count} vente(s){d.closure && <> · <Badge tone="success">caisse clôturée</Badge></>}</p>
          <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
            {([
              ['Au téléphone', money(d.pos), 'text-navy'],
              ['Depuis le cahier', money(d.journal), 'text-primary'],
              ['Dépenses', money(d.cash.expenses), 'text-violet-700'],
              ['Caisse théorique', money(d.cash.theoretical), 'text-success'],
              ...(can('reports.view') ? [['Marge brute', money(d.sel.margin), 'text-navy']] : []),
              ...(d.closure ? [['Écart de caisse', money(d.closure.difference), d.closure.difference ? 'text-danger' : 'text-success']] : []),
            ] as [string, string, string][]).map(([l, v, c]) => (
              <div key={l} className="rounded-xl bg-slate-50 px-3 py-2"><p className="text-xs text-slate-500">{l}</p><p className={cx('font-semibold tabular', c)}>{v}</p></div>
            ))}
          </div>
        </div>
        {fin && <div>
          <p className="text-xs font-medium text-slate-500 mb-2">14 derniers jours</p>
          <ul className="space-y-1">
            {d.last.map((x) => (
              <li key={x.date}>
                <button onClick={() => setDay(x.date)} className={cx('w-full flex items-center gap-3 rounded-lg px-2 py-1 text-left text-sm hover:bg-slate-50', x.date === day && 'bg-primary-50 ring-1 ring-primary/30')}>
                  <span className="w-20 shrink-0 text-slate-500 capitalize">{new Date(x.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })}</span>
                  <span className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden"><span className="block h-full rounded-full bg-gradient-to-r from-primary to-[#1B8A9E]" style={{ width: `${(x.total / d.max) * 100}%` }} /></span>
                  <span className="w-28 shrink-0 text-right font-semibold tabular text-navy">{money(x.total)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>}
      </div>
    </Card>
  )
}
