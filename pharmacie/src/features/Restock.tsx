import { stockLevel } from '../domain/urgency'
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { FileText, Printer, Share2, Sparkles, TrendingDown } from 'lucide-react'
import { Badge, Button, Card, Empty, Modal, PageHeader, Select, Table, UrgencyBadge, cx } from '../components/ui'
import { Sparkline } from '../components/charts'
import { useStore } from '../data/store'
import { productLabel, purchaseCost, soldQty, useStockMap } from '../data/selectors'
import { alertGroups, groupThreshold } from '../data/services'
import { describeQty, factorOf, restockSuggestion } from '../domain/rules'
import { dateFr, money } from '../domain/format'

export function Restock() {
  const s = useStore((x) => x)
  const stock = useStockMap()
  const [supplierId, setSupplierId] = useState(s.suppliers[0]?.id ?? '')
  const [qty, setQty] = useState<Record<string, number>>({})
  const [showAll, setShowAll] = useState(false)
  const [doc, setDoc] = useState(false)

  // Même molécule à plusieurs noms : besoin calculé sur le groupe, proposé sur le nom le plus vendu (puis le moins cher)
  const groupOf = useMemo(() => {
    const m = new Map<string, { label: string; st: number; th: number; main: boolean; sug: ReturnType<typeof restockSuggestion> }>()
    for (const g of alertGroups(s)) {
      const st = g.products.reduce((a, p) => a + (stock.get(p.id) ?? 0), 0)
      const sold = g.products.reduce((a, p) => a + soldQty(s, p.id, s.settings.forecastDays), 0)
      const th = groupThreshold(s, g.key)
      const sug = restockSuggestion({ stock: st, threshold: th, soldLastPeriod: sold, periodDays: s.settings.forecastDays, coverDays: 30 })
      const main = [...g.products].sort((a, b) => soldQty(s, b.id, s.settings.forecastDays) - soldQty(s, a.id, s.settings.forecastDays) || (purchaseCost(s, a) || 1e12) - (purchaseCost(s, b) || 1e12))[0]
      for (const p of g.products) m.set(p.id, { label: g.label, st, th, main: p.id === main.id, sug })
    }
    return m
  }, [s, stock])

  const rows = useMemo(() => s.products.filter((p) => p.active).map((p) => {
    const st = stock.get(p.id) ?? 0
    const sold = soldQty(s, p.id, s.settings.forecastDays)
    const grp = groupOf.get(p.id)
    const own = restockSuggestion({ stock: st, threshold: p.threshold, soldLastPeriod: sold, periodDays: s.settings.forecastDays, coverDays: 30 })
    const sug = grp ? { ...own, suggested: grp.main ? grp.sug.suggested : 0 } : own
    const box = p.units[0]
    const suggestedBoxes = Math.ceil(sug.suggested / box.factorToBaseUnit)
    // historique de prix d'achat par fournisseur (F-065)
    const offers = s.invoices.filter((i) => i.status === 'validated').flatMap((i) => i.lines.filter((l) => l.productId === p.id).map((l) => ({ supplierId: i.supplierId, cost: l.purchasePriceBase, date: i.invoiceDate })))
    const bySup = new Map<string, number>()
    for (const o of offers.sort((a, b) => a.date.localeCompare(b.date))) bySup.set(o.supplierId, o.cost)
    const best = [...bySup.entries()].sort((a, b) => a[1] - b[1])[0]
    const weekly = Array.from({ length: 6 }, (_, w) => s.sales.filter((x) => { const age = (Date.now() - Date.parse(x.createdAt)) / 86400000; return age >= (5 - w) * 5 && age < (6 - w) * 5 }).reduce((a, x) => a + x.items.filter((i) => i.productId === p.id).reduce((b, i) => b + i.baseQty, 0), 0))
    const refCost = purchaseCost(s, p)
    return { p, st, sold, ...sug, box, suggestedBoxes, bySup, best, weekly, refCost, grp }
  }).sort((a, b) => b.suggested - a.suggested || (a.daysLeft ?? 999) - (b.daysLeft ?? 999)), [s, stock, groupOf])

  const list = showAll ? rows : rows.filter((r) => r.suggested > 0)
  const chosen = rows.filter((r) => (qty[r.p.id] ?? r.suggestedBoxes) > 0 && (showAll ? qty[r.p.id] !== undefined || r.suggested > 0 : r.suggested > 0))
  const linesFor = chosen.map((r) => ({ r, boxes: qty[r.p.id] ?? r.suggestedBoxes, cost: r.bySup.get(supplierId) ?? r.best?.[1] ?? r.refCost }))
  const total = linesFor.reduce((a, l) => a + l.boxes * factorOf(l.r.p, l.r.box.unitType) * l.cost, 0)
  const sup = s.suppliers.find((x) => x.id === supplierId)

  const text = [`*Réquisition — ${s.settings.pharmacyName}*`, `Date : ${dateFr(new Date().toISOString())}`, `Fournisseur : ${sup?.name}`, '',
    ...linesFor.map((l) => `• ${productLabel(l.r.p)} — ${l.boxes} ${l.r.box.unitType === 'box' ? 'boîte(s)' : 'unité(s)'}${l.r.box.factorToBaseUnit > 1 ? ` de ${l.r.box.factorToBaseUnit}` : ''}`),
    '', 'Merci de confirmer disponibilité et prix.'].join('\n')

  return (
    <div>
      <PageHeader title="Réapprovisionnement" subtitle={`Suggestions basées sur le seuil et la consommation des ${s.settings.forecastDays} derniers jours — modifiables, jamais commandées automatiquement`} icon={Sparkles}
        actions={<>
          <Select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="!w-auto">{s.suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          <Button icon={FileText} disabled={!linesFor.length} onClick={() => setDoc(true)}>Réquisition ({linesFor.length})</Button>
        </>} />
      <Card>
        <div className="flex items-center justify-between p-4 border-b border-slate-100">
          <p className="text-sm text-slate-600"><b className="text-navy">{rows.filter((r) => r.suggested > 0).length}</b> produits à réapprovisionner · estimation <b className="text-navy">{money(total)}</b></p>
          <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} className="accent-primary" /> Afficher tout le catalogue</label>
        </div>
        {list.length === 0 ? <Empty icon={Sparkles} title="Aucun besoin détecté" text="Tous les produits sont au-dessus de leur seuil." /> : (
          <Table head={['Produit', 'Stock', 'Tendance', 'Conso./jour', 'Couverture', 'Prix d’achat', 'À commander', 'Coût']}>
            {list.map((r) => {
              const val = qty[r.p.id] ?? r.suggestedBoxes
              return (
                <tr key={r.p.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3"><Link to={`/produits/${r.p.id}`} className="font-medium text-navy hover:text-primary">{productLabel(r.p)}</Link><p className="text-xs text-slate-500">seuil {r.p.threshold} u.</p>
                    {r.grp && <p className="mt-0.5 text-xs text-violet-700" title="Besoin calculé sur toute la molécule">Molécule {r.grp.label} : {r.grp.st} u. au total, seuil {r.grp.th}{r.grp.main ? '' : ' — commandé sous un autre nom'}</p>}</td>
                  <td className="px-4 py-3"><UrgencyBadge kind={stockLevel(r.st, r.p.threshold)}>{r.st} u.</UrgencyBadge></td>
                  <td className="px-4 py-3"><Sparkline values={r.weekly} /></td>
                  <td className="px-4 py-3 tabular text-slate-600">{r.dailyAvg.toFixed(1)}</td>
                  <td className="px-4 py-3">{r.daysLeft === null ? <span className="text-slate-400">—</span> : <span className={cx('font-medium tabular', r.daysLeft < 7 ? 'text-danger' : r.daysLeft < 15 ? 'text-warning' : 'text-slate-600')}>{r.daysLeft} j</span>}</td>
                  <td className="px-4 py-3 text-xs">{r.best ? <><p className="font-semibold text-navy tabular">{money(r.best[1])}/u.</p><p className="text-slate-500 truncate max-w-40">{s.suppliers.find((x) => x.id === r.best![0])?.name}</p>{r.bySup.size > 1 && <Badge tone="primary" className="mt-1">{r.bySup.size} fournisseurs</Badge>}</> : r.refCost > 0 ? <><p className="font-semibold text-navy tabular">{money(r.refCost)}/u.</p><p className="text-slate-500">prix d'achat connu</p></> : <span className="text-slate-400">Prix d'achat inconnu</span>}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <input type="number" min={0} value={val} onChange={(e) => setQty((q) => ({ ...q, [r.p.id]: Math.max(0, parseInt(e.target.value) || 0) }))}
                        className={cx('w-20 h-9 rounded-lg px-2 text-right tabular font-semibold ring-1 focus:outline-none focus:ring-2 focus:ring-primary', qty[r.p.id] !== undefined ? 'ring-primary bg-primary-50/50' : 'ring-slate-200')} />
                      <span className="text-xs text-slate-500">{r.box.unitType === 'box' ? `bte ×${r.box.factorToBaseUnit}` : 'u.'}</span>
                    </div>
                    {val > 0 && <p className="text-[10px] text-slate-400 mt-0.5">= {describeQty(r.p, val * r.box.factorToBaseUnit)}</p>}
                  </td>
                  <td className="px-4 py-3 tabular text-sm text-navy whitespace-nowrap">{(() => { const c = r.bySup.get(supplierId) ?? r.best?.[1] ?? r.refCost; return val > 0 && c > 0 ? money(val * r.box.factorToBaseUnit * c) : '—' })()}</td>
                </tr>
              )
            })}
          </Table>
        )}
        <p className="flex items-center gap-1.5 text-xs text-slate-400 p-4"><TrendingDown className="size-3.5" /> Quantité suggérée = couverture de 30 jours de consommation + seuil, moins le stock vendable.</p>
      </Card>

      <Modal open={doc} onClose={() => setDoc(false)} size="lg" title="Réquisition fournisseur"
        footer={<><Button variant="secondary" icon={Share2} onClick={() => window.open(`https://wa.me/${(sup?.phone ?? '').replace(/\D/g, '')}?text=${encodeURIComponent(text)}`, '_blank')}>Envoyer par WhatsApp</Button><Button icon={Printer} onClick={() => window.print()}>Imprimer / PDF</Button></>}>
        <div className="print-area rounded-2xl ring-1 ring-slate-200 p-6">
          <div className="flex justify-between items-start">
            <div><p className="text-xl font-bold text-navy">{s.settings.pharmacyName}</p><p className="text-sm text-slate-500">{s.settings.address} · {s.settings.phone}</p></div>
            <div className="text-right"><p className="text-xs uppercase tracking-wider text-slate-400">Réquisition</p><p className="font-semibold">{dateFr(new Date().toISOString())}</p></div>
          </div>
          <div className="mt-5 rounded-xl bg-slate-50 p-3 text-sm"><span className="text-slate-500">Fournisseur : </span><b>{sup?.name}</b> · {sup?.phone}</div>
          <table className="mt-5 w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-slate-500 border-b"><th className="py-2">Produit</th><th>Conditionnement</th><th className="text-right">Qté</th><th className="text-right">Prix réf.</th></tr></thead>
            <tbody>{linesFor.map((l) => (
              <tr key={l.r.p.id} className="border-b border-slate-100"><td className="py-2">{productLabel(l.r.p)}</td><td className="text-slate-500">{l.r.box.unitType === 'box' ? `Boîte de ${l.r.box.factorToBaseUnit}` : 'Unité'}</td><td className="text-right font-semibold">{l.boxes}</td><td className="text-right text-slate-500">{l.cost ? money(l.cost * l.r.box.factorToBaseUnit) : '—'}</td></tr>
            ))}</tbody>
          </table>
          <p className="mt-4 text-right text-sm">Estimation : <b>{money(total)}</b></p>
          <p className="mt-8 text-sm text-slate-500">Établi par : {s.users.find((u) => u.id === s.currentUserId)?.displayName}</p>
        </div>
      </Modal>
    </div>
  )
}
