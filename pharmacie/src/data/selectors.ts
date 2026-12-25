import { useMemo } from 'react'
import type { AppState, Product } from '../domain/types'
import { dayOf, isExpired, sellableQty, todayISO } from '../domain/rules'
import { useStore } from './store'
import { can as canFn } from './services'

export function useMe() {
  return useStore((s) => s.users.find((u) => u.id === s.currentUserId))
}

export function useCan() {
  const s = useStore((x) => x)
  const me = useMe()
  return (cap: Parameters<typeof canFn>[2]) => canFn(s, me, cap)
}

export function productLabel(p: Product) {
  return `${p.name}${p.dosage && p.dosage !== '—' ? ' ' + p.dosage : ''}`
}

export function stockOf(s: AppState, productId: string) {
  const today = todayISO()
  const lots = new Map(s.lots.map((l) => [l.id, l]))
  let total = 0, sellable = 0, expired = 0
  for (const b of s.balances) {
    if (b.productId !== productId || b.quantityBase <= 0) continue
    const l = lots.get(b.lotId)
    if (!l || l.status !== 'active') continue
    total += b.quantityBase
    if (isExpired(l, today)) expired += b.quantityBase
    else sellable += b.quantityBase
  }
  return { total, sellable, expired }
}

export function useStockMap() {
  const balances = useStore((s) => s.balances)
  const lots = useStore((s) => s.lots)
  const products = useStore((s) => s.products)
  return useMemo(() => {
    const m = new Map<string, number>()
    for (const p of products) m.set(p.id, sellableQty(p.id, balances, lots))
    return m
  }, [balances, lots, products])
}

export function stockValue(s: AppState) {
  const lots = new Map(s.lots.map((l) => [l.id, l]))
  const prods = new Map(s.products.map((p) => [p.id, p]))
  let cost = 0, retail = 0
  for (const b of s.balances) {
    const l = lots.get(b.lotId)
    if (!l || l.status !== 'active' || b.quantityBase <= 0 || isExpired(l)) continue
    cost += b.quantityBase * l.purchasePriceBase
    retail += b.quantityBase * (prods.get(b.productId)?.salePriceBase ?? 0)
  }
  return { cost, retail }
}

export function salesByDay(s: AppState, days: number, endISO = todayISO()) {
  const end = new Date(endISO + 'T12:00:00')
  const out: { date: string; total: number; count: number; margin: number }[] = []
  const idx = new Map<string, number>()
  for (let i = days - 1; i >= 0; i--) {
    const d = todayISO(new Date(end.getTime() - i * 86400000))
    idx.set(d, out.length)
    out.push({ date: d, total: 0, count: 0, margin: 0 })
  }
  for (const sale of s.sales) {
    const k = idx.get(dayOf(sale.createdAt))
    if (k === undefined) continue
    out[k].total += sale.total
    if (!sale.reversalOf) out[k].count++
    for (const it of sale.items) {
      const cost = it.allocations.reduce((a, x) => a + x.quantityBase * x.purchasePriceSnapshot, 0)
      out[k].margin += it.lineTotal - Math.sign(it.lineTotal) * cost
    }
  }
  for (const r of s.customerReturns) {
    const k = idx.get(dayOf(r.createdAt))
    if (k !== undefined) out[k].total -= r.amount
  }
  return out
}

/** Prix d'achat par unité de base : prix de référence de la fiche, sinon celui du lot reçu le plus récent. */
export function purchaseCost(s: Pick<AppState, 'lots'>, p: Pick<Product, 'id' | 'purchasePriceBase'>): number {
  if (p.purchasePriceBase && p.purchasePriceBase > 0) return p.purchasePriceBase
  let best: { at: string; cost: number } | undefined
  for (const l of s.lots) if (l.productId === p.id && l.purchasePriceBase > 0 && (!best || l.createdAt > best.at)) best = { at: l.createdAt, cost: l.purchasePriceBase }
  return best?.cost ?? 0
}

export function usePurchaseCosts() {
  const lots = useStore((s) => s.lots)
  const products = useStore((s) => s.products)
  return useMemo(() => new Map(products.map((p) => [p.id, purchaseCost({ lots }, p)])), [lots, products])
}

export function soldQty(s: AppState, productId: string, days: number) {
  const from = Date.now() - days * 86400000
  let q = 0
  for (const sale of s.sales) {
    if (Date.parse(sale.createdAt) < from) continue
    for (const it of sale.items) if (it.productId === productId) q += it.baseQty
  }
  return Math.max(0, q)
}
