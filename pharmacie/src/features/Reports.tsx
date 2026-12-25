import { useMemo, useState } from 'react'
import { BarChart3, Download, Lock, Printer } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Input, PageHeader, Select, Stat, Table, Tabs } from '../components/ui'
import { AreaChart, BarList, Donut } from '../components/charts'
import { useStore } from '../data/store'
import { MOVEMENT_LABEL, invoiceBalance } from '../data/services'
import { productLabel, salesByDay, stockOf, stockValue, useCan } from '../data/selectors'
import { dayOf, todayISO, daysUntil } from '../domain/rules'
import { compactMoney, dateFr, dateTimeFr, money } from '../domain/format'
import { downloadCsv } from '../utils/export'
import { ProfitReport } from './ProfitReport'
import { Banknote, Package, Percent, Receipt, TrendingDown, Wallet } from 'lucide-react'

const ago = (n: number) => todayISO(new Date(Date.now() - n * 86400000))
const PRESETS: { label: string; range: () => [string, string] }[] = [
  { label: "Aujourd'hui", range: () => [todayISO(), todayISO()] },
  { label: '7 derniers jours', range: () => [ago(6), todayISO()] },
  { label: '30 derniers jours', range: () => [ago(29), todayISO()] },
  { label: 'Ce mois-ci', range: () => [todayISO().slice(0, 8) + '01', todayISO()] },
  { label: 'Mois dernier', range: () => { const d = new Date(); const a = new Date(d.getFullYear(), d.getMonth() - 1, 1, 12); const b = new Date(d.getFullYear(), d.getMonth(), 0, 12); return [todayISO(a), todayISO(b)] } },
  { label: '3 derniers mois', range: () => [ago(89), todayISO()] },
  { label: 'Cette année', range: () => [todayISO().slice(0, 4) + '-01-01', todayISO()] },
]

type R = 'activite' | 'benefices' | 'ca' | 'stock' | 'depenses' | 'achats' | 'controles'

export function Reports() {
  const s = useStore((x) => x)
  const can = useCan()
  // chiffre d'affaires, marges, bénéfices, valeur du stock : Responsable (ou opérateur autorisé) seulement
  const fin = can('reports.view')
  const [tab, setTab] = useState<R>(fin ? 'benefices' : 'activite')
  const [from, setFrom] = useState(todayISO(new Date(Date.now() - 29 * 86400000)))
  const [to, setTo] = useState(todayISO())
  const days = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1)
  const meta = [`Rapport — ${s.settings.pharmacyName}`, `Période : ${dateFr(from)} → ${dateFr(to)}`]

  const d = useMemo(() => {
    const series = salesByDay(s, days, to)
    const inRange = (iso: string) => dayOf(iso) >= from && dayOf(iso) <= to
    const sales = s.sales.filter((x) => inRange(x.createdAt))
    const ca = series.reduce((a, x) => a + x.total, 0)
    const margin = series.reduce((a, x) => a + x.margin, 0)
    const count = sales.filter((x) => !x.reversalOf).length
    const exps = s.expenses.filter((e) => e.status === 'active' && !e.paymentId && e.date >= from && e.date <= to)
    const expTotal = exps.reduce((a, e) => a + e.amount, 0)
    const byCat = new Map<string, number>()
    for (const e of exps) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount)
    const byProd = new Map<string, { qty: number; ca: number }>()
    for (const sale of sales) for (const it of sale.items) { const x = byProd.get(it.productId) ?? { qty: 0, ca: 0 }; x.qty += it.baseQty; x.ca += it.lineTotal; byProd.set(it.productId, x) }
    const byCategory = new Map<string, number>()
    for (const [pid, v] of byProd) { const c = s.products.find((p) => p.id === pid)!.categoryId; byCategory.set(c, (byCategory.get(c) ?? 0) + v.ca) }
    const purchases = s.invoices.filter((i) => i.status === 'validated' && i.invoiceDate >= from && i.invoiceDate <= to)
    const units = [...byProd.values()].reduce((a, v) => a + v.qty, 0)
    return { series, ca, margin, count, exps, expTotal, byCat, byProd, byCategory, purchases, units }
  }, [s, from, to, days])

  const val = stockValue(s)
  const palette = ['#16697A', '#D97706', '#12344D', '#2D6A4F', '#7C3AED', '#DB2777', '#0284C7', '#B91C1C', '#64748B']

  const exportCurrent = () => {
    if (tab === 'activite') downloadCsv('rapport_activite', ['Produit', 'Quantité vendue', 'Stock vendable'], [...d.byProd.entries()].sort((a, b) => b[1].qty - a[1].qty).map(([id, v]) => [productLabel(s.products.find((p) => p.id === id)!), v.qty, stockOf(s, id).sellable]), meta)
    if (tab === 'ca' && fin) downloadCsv('rapport_ca', ['Date', 'Ventes', 'CA (FC)', 'Marge brute (FC)'], d.series.map((x) => [x.date, x.count, x.total, Math.round(x.margin)]), meta)
    if (tab === 'stock') downloadCsv('rapport_stock', ['Produit', 'Stock vendable', 'Périmé', 'Seuil', 'Statut'], s.products.filter((p) => !p.deletedAt).map((p) => { const st = stockOf(s, p.id); return [productLabel(p), st.sellable, st.expired, p.threshold, st.sellable <= 0 ? 'Rupture' : st.sellable <= p.threshold ? 'Sous seuil' : 'OK'] }), meta)
    if (tab === 'depenses') downloadCsv('rapport_depenses', ['Date', 'Catégorie', 'Motif', 'Montant'], d.exps.map((e) => [e.date, e.category, e.note, e.amount]), meta)
    if (tab === 'achats') downloadCsv('rapport_achats', ['Facture', 'Fournisseur', 'Date', 'Total', 'Solde dû'], d.purchases.map((i) => [i.invoiceNumber, s.suppliers.find((x) => x.id === i.supplierId)?.name ?? '', i.invoiceDate, i.total, invoiceBalance(i)]), meta)
    if (tab === 'controles' && can('controlled.view')) downloadCsv('rapport_produits_controles', ['Date', 'Produit', 'Mouvement', 'Quantité', 'Motif', 'Utilisateur'],
      s.movements.filter((m) => s.products.find((p) => p.id === m.productId)?.controlled && m.createdAt.slice(0, 10) >= from && m.createdAt.slice(0, 10) <= to)
        .map((m) => [m.createdAt, productLabel(s.products.find((p) => p.id === m.productId)!), MOVEMENT_LABEL[m.type], m.quantityDeltaBase, m.reason ?? '', s.users.find((u) => u.id === m.actorId)?.displayName ?? '']), meta)
  }

  return (
    <div>
      <PageHeader title="Rapports" subtitle={`Période du ${dateFr(from)} au ${dateFr(to)} · généré le ${dateTimeFr(new Date().toISOString())}`} icon={BarChart3}
        actions={<><Button variant="secondary" icon={Printer} onClick={() => window.print()}>Imprimer</Button>{tab !== 'benefices' && <Button icon={Download} onClick={exportCurrent}>Export Excel (CSV)</Button>}</>} />
      <div className="flex flex-wrap items-center gap-3 mb-6">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'activite' as R, label: 'Activité' },
          ...(fin ? [{ value: 'benefices' as R, label: 'Bénéfices' }, { value: 'ca' as R, label: "Chiffre d'affaires" }] : []),
          { value: 'stock', label: 'Stock' }, { value: 'depenses', label: 'Dépenses' }, { value: 'achats', label: 'Achats & dettes' },
          ...(can('controlled.view') ? [{ value: 'controles' as R, label: 'Produits contrôlés' }] : []),
        ]} />
        <div className="flex flex-wrap items-center gap-2 ml-auto">
          <Select aria-label="Période" value="" onChange={(e) => { const [f, t2] = PRESETS[Number(e.target.value)].range(); setFrom(f); setTo(t2) }} className="!w-auto">
            <option value="" disabled>Période…</option>
            {PRESETS.map((p, i) => <option key={p.label} value={i}>{p.label}</option>)}
          </Select>
          <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} className="!w-auto" />
          <span className="text-slate-400">→</span>
          <Input type="date" value={to} min={from} max={todayISO()} onChange={(e) => setTo(e.target.value)} className="!w-auto" />
        </div>
      </div>

      <div className="print-area space-y-6">
        {tab === 'activite' && <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label="Nombre de ventes" value={d.count} icon={Receipt} tone="navy" />
            <Stat label="Unités vendues" value={d.units} icon={Package} />
            <Stat label="Produits différents" value={d.byProd.size} icon={Package} tone="violet" />
            <Stat label="Ruptures" value={s.products.filter((p) => p.active && stockOf(s, p.id).sellable <= 0).length} icon={TrendingDown} tone="danger" />
          </div>
          <Card><CardHeader title="Nombre de ventes par jour" /><div className="px-3 pb-3"><AreaChart format={(v) => String(v)} data={d.series.map((x) => ({ label: x.date.slice(8) + '/' + x.date.slice(5, 7), value: x.count, sub: `${x.count} vente(s)` }))} /></div></Card>
          <Card>
            <CardHeader title="Produits vendus sur la période" subtitle="Quantités, pour préparer les commandes et vérifier le stock" />
            <Table head={['Produit', 'Quantité vendue', 'Stock vendable', 'Statut']}>
              {[...d.byProd.entries()].sort((a, b) => b[1].qty - a[1].qty).map(([id, v]) => {
                const p = s.products.find((x) => x.id === id)!, st = stockOf(s, id)
                return <tr key={id}><td className="px-4 py-2.5 font-medium text-navy">{productLabel(p)}</td><td className="px-4 py-2.5 tabular font-semibold">{v.qty}</td><td className="px-4 py-2.5 tabular">{st.sellable}</td>
                  <td className="px-4 py-2.5"><Badge tone={st.sellable <= 0 ? 'danger' : st.sellable <= p.threshold ? 'warning' : 'success'}>{st.sellable <= 0 ? 'Rupture' : st.sellable <= p.threshold ? 'Sous seuil' : 'OK'}</Badge></td></tr>
              })}
            </Table>
          </Card>
        </>}
        {tab === 'benefices' && fin && <ProfitReport from={from} to={to} meta={meta} />}
        {tab === 'ca' && fin && <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label="Chiffre d'affaires" value={compactMoney(d.ca)} icon={Banknote} />
            <Stat label="Marge brute" value={compactMoney(d.margin)} icon={Percent} tone="success" hint={d.ca ? `${((d.margin / d.ca) * 100).toFixed(0)} % du CA` : ''} />
            <Stat label="Nombre de ventes" value={d.count} icon={Receipt} tone="navy" />
            <Stat label="Panier moyen" value={compactMoney(d.count ? d.ca / d.count : 0)} icon={Wallet} tone="violet" />
          </div>
          <Card><CardHeader title="Évolution du CA" /><div className="px-3 pb-3"><AreaChart data={d.series.map((x) => ({ label: x.date.slice(8) + '/' + x.date.slice(5, 7), value: x.total, sub: `${x.count} ventes · marge ${compactMoney(x.margin)}` }))} /></div></Card>
          <div className="grid lg:grid-cols-2 gap-6">
            <Card><CardHeader title="Top 10 produits (CA)" /><div className="px-5 pb-5"><BarList format={compactMoney} items={[...d.byProd.entries()].sort((a, b) => b[1].ca - a[1].ca).slice(0, 10).map(([id, v]) => ({ label: productLabel(s.products.find((p) => p.id === id)!), value: v.ca, sub: `${v.qty} u.` }))} /></div></Card>
            <Card><CardHeader title="CA par catégorie" /><div className="px-5 pb-5"><Donut items={[...d.byCategory.entries()].map(([c, v]) => ({ label: s.categories.find((x) => x.id === c)?.name ?? c, value: v, color: s.categories.find((x) => x.id === c)?.color ?? '#64748B' }))} center={<div><p className="text-sm font-bold text-navy">{compactMoney(d.ca)}</p></div>} /></div></Card>
          </div>
        </>}

        {tab === 'stock' && <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {fin && <Stat label="Valorisation (coût)" value={compactMoney(val.cost)} icon={Package} />}
            {fin && <Stat label="Valorisation (vente)" value={compactMoney(val.retail)} icon={Banknote} tone="success" />}
            <Stat label="Ruptures" value={s.products.filter((p) => p.active && stockOf(s, p.id).sellable <= 0).length} icon={TrendingDown} tone="danger" />
            <Stat label="Lots ≤ seuil péremption" value={s.lots.filter((l) => l.status === 'active' && daysUntil(l.expiryDate) <= s.settings.expiryAlertDays && s.balances.some((b) => b.lotId === l.id && b.quantityBase > 0)).length} icon={TrendingDown} tone="warning" />
          </div>
          <Card>
            <Table head={['Produit', 'Vendable', 'Périmé', 'Seuil', ...(fin ? ['Valeur (coût)'] : []), 'Statut']}>
              {s.products.filter((p) => p.active).map((p) => {
                const st = stockOf(s, p.id)
                const v = s.balances.filter((b) => b.productId === p.id).reduce((a, b) => { const l = s.lots.find((x) => x.id === b.lotId); return a + (l && l.status === 'active' && daysUntil(l.expiryDate) >= 0 ? b.quantityBase * l.purchasePriceBase : 0) }, 0)
                return <tr key={p.id}><td className="px-4 py-2.5 font-medium text-navy">{productLabel(p)}</td><td className="px-4 py-2.5 tabular">{st.sellable}</td><td className="px-4 py-2.5 tabular text-danger">{st.expired || ''}</td><td className="px-4 py-2.5 tabular text-slate-500">{p.threshold}</td>{fin && <td className="px-4 py-2.5 tabular">{money(v)}</td>}
                  <td className="px-4 py-2.5"><Badge tone={st.sellable <= 0 ? 'danger' : st.sellable <= p.threshold ? 'warning' : 'success'}>{st.sellable <= 0 ? 'Rupture' : st.sellable <= p.threshold ? 'Sous seuil' : 'OK'}</Badge></td></tr>
              })}
            </Table>
          </Card>
        </>}

        {tab === 'depenses' && (
          <div className="grid lg:grid-cols-2 gap-6">
            <Card><CardHeader title="Par catégorie" subtitle={money(d.expTotal)} /><div className="px-5 pb-5"><Donut items={[...d.byCat.entries()].map(([k, v], i) => ({ label: k, value: v, color: palette[i % palette.length] }))} center={<p className="text-sm font-bold text-navy">{compactMoney(d.expTotal)}</p>} /></div></Card>
            <Card><CardHeader title="Montants" /><div className="px-5 pb-5"><BarList items={[...d.byCat.entries()].sort((a, b) => b[1] - a[1]).map(([k, v], i) => ({ label: k, value: v, color: palette[i % palette.length] }))} /></div></Card>
          </div>
        )}

        {tab === 'achats' && (
          <Card>
            <CardHeader title={`Achats de la période : ${money(d.purchases.reduce((a, i) => a + i.total, 0))}`} subtitle={`Dettes fournisseurs totales : ${money(s.invoices.filter((i) => i.status === 'validated').reduce((a, i) => a + invoiceBalance(i), 0))}`} />
            <Table head={['Facture', 'Fournisseur', 'Date', 'Total', 'Solde dû']}>
              {d.purchases.map((i) => <tr key={i.id}><td className="px-4 py-2.5 font-medium">{i.invoiceNumber}</td><td className="px-4 py-2.5">{s.suppliers.find((x) => x.id === i.supplierId)?.name}</td><td className="px-4 py-2.5">{dateFr(i.invoiceDate)}</td><td className="px-4 py-2.5 tabular">{money(i.total)}</td><td className="px-4 py-2.5 tabular text-danger">{money(invoiceBalance(i))}</td></tr>)}
            </Table>
          </Card>
        )}

        {tab === 'controles' && can('controlled.view') && (
          <Card>
            <CardHeader title="Registre des produits contrôlés" subtitle="Journal exhaustif des mouvements — accès restreint" icon={Lock} />
            <Table head={['Date', 'Produit', 'Mouvement', 'Δ', 'Motif', 'Utilisateur']}>
              {s.movements.filter((m) => s.products.find((p) => p.id === m.productId)?.controlled && m.createdAt.slice(0, 10) >= from && m.createdAt.slice(0, 10) <= to).slice(0, 400).map((m) => (
                <tr key={m.id}><td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{dateTimeFr(m.createdAt)}</td><td className="px-4 py-2.5 font-medium">{productLabel(s.products.find((p) => p.id === m.productId)!)}</td><td className="px-4 py-2.5">{MOVEMENT_LABEL[m.type]}</td><td className="px-4 py-2.5 tabular font-semibold">{m.quantityDeltaBase}</td><td className="px-4 py-2.5 text-slate-500">{m.reason}</td><td className="px-4 py-2.5">{s.users.find((u) => u.id === m.actorId)?.displayName}</td></tr>
              ))}
            </Table>
          </Card>
        )}
      </div>
    </div>
  )
}
