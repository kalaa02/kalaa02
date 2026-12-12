import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/seed'
import * as S from '../data/services'
import { groupDays, profitReport } from '../domain/profit'
import { todayISO } from '../domain/rules'

const setup = () => {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Resp', email: 'r@t.cd' })
  const ctx: S.Ctx = { actor: s.users[0], now: new Date().toISOString(), online: true }
  const loc = s.settings.defaultSaleLocationId
  const p = S.saveProduct(s, ctx, { name: 'Amoxicilline', dosage: '', form: 'Gélule', categoryId: s.categories[0].id, salePriceBase: 100, threshold: 0, controlled: false, barcodes: [], aliases: [],
    units: [{ unitType: 'box', factorToBaseUnit: 10, isDefaultSaleUnit: false }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
  S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 10, expiryDate: '2030-01-31', purchasePriceBase: 60, locationId: loc })
  return { s, ctx, loc, p }
}

describe('bénéfices', () => {
  it('par vente, par jour, par produit ; annulation et retour', () => {
    const { s, ctx, loc, p } = setup()
    const today = todayISO()
    const a = S.createSale(s, ctx, { lines: [{ productId: p.id, unit: 'unit', qty: 4 }], locationId: loc, operationId: 'a' })
    S.createSale(s, ctx, { lines: [{ productId: p.id, unit: 'unit', qty: 2 }], locationId: loc, operationId: 'b' })
    let r = profitReport(s, today, today)
    expect(r).toMatchObject({ ca: 600, cost: 360, profit: 240, count: 2 })
    expect(r.days[0].sales.map((x) => x.profit).sort()).toEqual([160, 80])
    expect(r.products[0]).toMatchObject({ qty: 6, profit: 240 })
    S.reverseSale(s, ctx, a.id, 'erreur')
    r = profitReport(s, today, today)
    expect(r).toMatchObject({ ca: 200, cost: 120, profit: 80 })
  })
  it('retour client remis en stock : CA et coût diminuent', () => {
    const { s, ctx, loc, p } = setup()
    const sale = S.createSale(s, ctx, { lines: [{ productId: p.id, unit: 'unit', qty: 3 }], locationId: loc, operationId: 'a' })
    S.customerReturn(s, ctx, { saleId: sale.id, productId: p.id, quantityBase: 1, reason: 'erreur', restock: true })
    const r = profitReport(s, todayISO(), todayISO())
    expect(r).toMatchObject({ ca: 200, cost: 120, profit: 80, returns: 100 })
  })
  it('vente hors stock : coût estimé au dernier prix d’achat', () => {
    const { s, ctx, loc, p } = setup()
    s.settings.defaultSaleLocationId = loc
    S.createSale(s, ctx, { lines: [{ productId: p.id, unit: 'unit', qty: 12 }], locationId: loc, operationId: 'a', exceptionJustification: 'urgence' })
    const r = profitReport(s, todayISO(), todayISO())
    expect(r.cost).toBe(720)
    expect(r.estimatedLines).toBe(1)
  })
  it('regroupement par mois', () => {
    const days = [{ date: '2026-11-30', ca: 100, cost: 50, profit: 50, count: 1, sales: [], returns: 0 }, { date: '2026-12-01', ca: 300, cost: 100, profit: 200, count: 2, sales: [], returns: 0 }, { date: '2026-12-02', ca: 100, cost: 0, profit: 100, count: 1, sales: [], returns: 0 }]
    expect(groupDays(days, 'month').map((g) => [g.key, g.ca, g.profit])).toEqual([['2026-11', 100, 50], ['2026-12', 400, 300]])
    expect(groupDays(days, 'week').map((g) => g.key)).toEqual(['2026-11-30']) // le 30/11/2026 est un lundi : une seule semaine
  })
})

describe('suppression d’inventaire', () => {
  it('en cours : masqué ; clôturé : corrections annulées si demandé', () => {
    const { s, ctx, loc, p } = setup()
    const inv = S.startInventory(s, ctx, { name: 'Inv', scope: 'location', locationId: loc, blind: false })
    inv.items.forEach((_, i) => S.countInventory(s, ctx, inv.id, i, 7, 'casse'))
    S.closeInventory(s, ctx, inv.id)
    const stock = () => s.balances.filter((b) => b.productId === p.id).reduce((a, b) => a + b.quantityBase, 0)
    expect(stock()).toBe(7)
    S.deleteInventory(s, ctx, inv.id, { revert: true })
    expect(stock()).toBe(10)
    expect(inv.deletedAt).toBeTruthy()
    expect(() => S.deleteInventory(s, ctx, inv.id, { revert: false })).toThrow()
    const inv2 = S.startInventory(s, ctx, { name: 'Inv2', scope: 'full', blind: false })
    S.deleteInventory(s, ctx, inv2.id, { revert: false })
    expect(s.inventories.filter((x) => !x.deletedAt)).toHaveLength(0)
  })
  it("refuse d'annuler une correction déjà vendue", () => {
    const { s, ctx, loc, p } = setup()
    const inv = S.startInventory(s, ctx, { name: 'Inv', scope: 'location', locationId: loc, blind: false })
    inv.items.forEach((_, i) => S.countInventory(s, ctx, inv.id, i, 15, 'trouvé'))
    S.closeInventory(s, ctx, inv.id)
    S.createSale(s, ctx, { lines: [{ productId: p.id, unit: 'unit', qty: 12 }], locationId: loc, operationId: 'x' })
    expect(() => S.deleteInventory(s, ctx, inv.id, { revert: true })).toThrow(/déjà été vendu/)
    expect(() => S.deleteInventory(s, ctx, inv.id, { revert: false })).not.toThrow()
  })
})
