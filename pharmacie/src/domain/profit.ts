// Bénéfices : coût d'achat réel des lots vendus (FEFO), estimé pour les ventes hors stock.
import type { AppState, Sale, SaleItem } from './types'
import { dayOf } from './rules'

export interface Money3 { ca: number; cost: number; profit: number }
export interface SaleProfit extends Money3 { sale: Sale; estimated: boolean; unknown: boolean }
export interface DayProfit extends Money3 { date: string; count: number; sales: SaleProfit[]; returns: number }
export interface ProductProfit extends Money3 { productId: string; qty: number; estimated: boolean; unknown: boolean }
export interface ProfitReport extends Money3 {
  days: DayProfit[]; products: ProductProfit[]; count: number; returns: number
  /** lignes dont le coût est estimé (vendues hors stock) ou inconnu (aucun prix d'achat) */
  estimatedLines: number; unknownLines: number
}

/** Dernier coût d'achat connu d'un produit, par unité de base. */
export function lastCost(s: AppState, productId: string): number | undefined {
  const lots = s.lots.filter((l) => l.productId === productId && l.purchasePriceBase > 0).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (lots[0]) return lots[0].purchasePriceBase
  return s.priceHistory.find((h) => h.productId === productId && h.priceType === 'purchase')?.newValue
}

export function itemCost(s: AppState, it: SaleItem, cache = new Map<string, number | undefined>()) {
  let cost = it.allocations.reduce((a, x) => a + x.quantityBase * x.purchasePriceSnapshot, 0)
  let estimated = false, unknown = false
  const uncovered = Math.abs(it.uncoveredBase ?? 0)
  if (uncovered > 0) {
    if (!cache.has(it.productId)) cache.set(it.productId, lastCost(s, it.productId))
    const c = cache.get(it.productId)
    if (c === undefined) unknown = true
    else { cost += uncovered * c; estimated = true }
  }
  // une annulation porte des quantités négatives : le coût suit le signe de la ligne
  return { cost: Math.sign(it.lineTotal || it.baseQty) * cost, estimated, unknown }
}

const r2 = (n: number) => Math.round(n * 100) / 100

export function profitReport(s: AppState, from: string, to: string): ProfitReport {
  const cache = new Map<string, number | undefined>()
  const days = new Map<string, DayProfit>()
  for (let d = new Date(from + 'T12:00:00'); dayOf(d.toISOString()) <= to; d = new Date(d.getTime() + 86400000)) {
    const k = d.toISOString().slice(0, 10)
    days.set(k, { date: k, ca: 0, cost: 0, profit: 0, count: 0, sales: [], returns: 0 })
  }
  const prods = new Map<string, ProductProfit>()
  const itemCostOf = new Map<string, number>() // saleId|productId → coût par unité de base
  let estimatedLines = 0, unknownLines = 0
  for (const sale of s.sales) {
    const day = days.get(dayOf(sale.createdAt))
    if (!day) continue
    const sp: SaleProfit = { sale, ca: 0, cost: 0, profit: 0, estimated: false, unknown: false }
    for (const it of sale.items) {
      const c = itemCost(s, it, cache)
      if (c.estimated) estimatedLines++
      if (c.unknown) unknownLines++
      sp.ca += it.lineTotal; sp.cost += c.cost
      sp.estimated ||= c.estimated; sp.unknown ||= c.unknown
      if (it.baseQty > 0) itemCostOf.set(sale.id + '|' + it.productId, c.cost / it.baseQty)
      const p = prods.get(it.productId) ?? { productId: it.productId, qty: 0, ca: 0, cost: 0, profit: 0, estimated: false, unknown: false }
      p.qty += it.baseQty; p.ca += it.lineTotal; p.cost += c.cost
      p.estimated ||= c.estimated; p.unknown ||= c.unknown
      prods.set(it.productId, p)
    }
    sp.profit = sp.ca - sp.cost
    day.sales.push(sp)
    day.ca += sp.ca; day.cost += sp.cost
    if (!sale.reversalOf) day.count++
  }
  // Retours clients : le montant remboursé sort du CA ; si l'article revient en stock, son coût aussi.
  const restocked = new Set(s.movements.filter((m) => m.sourceType === 'customer_return').map((m) => m.sourceId))
  for (const r of s.customerReturns) {
    const day = days.get(dayOf(r.createdAt))
    if (!day) continue
    const unit = itemCostOf.get(r.saleId + '|' + r.productId) ?? (() => { const sale = s.sales.find((x) => x.id === r.saleId); const it = sale?.items.find((i) => i.productId === r.productId); return it && it.baseQty ? itemCost(s, it, cache).cost / it.baseQty : 0 })()
    const back = restocked.has(r.id) ? unit * r.quantityBase : 0
    day.ca -= r.amount; day.cost -= back; day.returns += r.amount
    const p = prods.get(r.productId) ?? { productId: r.productId, qty: 0, ca: 0, cost: 0, profit: 0, estimated: false, unknown: false }
    p.qty -= r.quantityBase; p.ca -= r.amount; p.cost -= back
    prods.set(r.productId, p)
  }
  const dayList = [...days.values()].map((d) => ({ ...d, ca: r2(d.ca), cost: r2(d.cost), profit: r2(d.ca - d.cost), sales: d.sales.sort((a, b) => b.sale.createdAt.localeCompare(a.sale.createdAt)) }))
  const products = [...prods.values()].map((p) => ({ ...p, ca: r2(p.ca), cost: r2(p.cost), profit: r2(p.ca - p.cost) })).filter((p) => p.qty !== 0 || p.ca !== 0)
  const ca = r2(dayList.reduce((a, d) => a + d.ca, 0)), cost = r2(dayList.reduce((a, d) => a + d.cost, 0))
  return {
    days: dayList, products, ca, cost, profit: r2(ca - cost), count: dayList.reduce((a, d) => a + d.count, 0),
    returns: dayList.reduce((a, d) => a + d.returns, 0), estimatedLines, unknownLines,
  }
}

export type Grain = 'day' | 'week' | 'month'
/** Regroupe les jours par semaine (lundi) ou par mois. */
export function groupDays(days: DayProfit[], grain: Grain): { key: string; label: string; ca: number; cost: number; profit: number; count: number }[] {
  const out = new Map<string, { key: string; label: string; ca: number; cost: number; profit: number; count: number }>()
  const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
  for (const d of days) {
    let key = d.date, label = `${d.date.slice(8)}/${d.date.slice(5, 7)}`
    if (grain === 'week') {
      const dt = new Date(d.date + 'T12:00:00'); const wd = (dt.getDay() + 6) % 7
      key = new Date(dt.getTime() - wd * 86400000).toISOString().slice(0, 10); label = `sem. ${key.slice(8)}/${key.slice(5, 7)}`
    } else if (grain === 'month') { key = d.date.slice(0, 7); label = `${MONTHS[Number(key.slice(5)) - 1]} ${key.slice(2, 4)}` }
    const g = out.get(key) ?? { key, label, ca: 0, cost: 0, profit: 0, count: 0 }
    g.ca += d.ca; g.cost += d.cost; g.profit += d.profit; g.count += d.count
    out.set(key, g)
  }
  return [...out.values()].map((g) => ({ ...g, ca: r2(g.ca), cost: r2(g.cost), profit: r2(g.profit) }))
}
