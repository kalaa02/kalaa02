import { describe, expect, it } from 'vitest'
import { allocateFEFO, describeQty, toBase, restockSuggestion, DomainError } from '../domain/rules'
import type { Lot, Product, StockBalance } from '../domain/types'
import { createSeedState } from '../data/seed'
import * as S from '../data/services'

const product: Product = {
  id: 'p1', name: 'Test', dosage: '', form: '', categoryId: 'c', salePriceBase: 10, threshold: 5, controlled: false,
  barcodes: [], aliases: [], active: true, createdAt: '', updatedAt: '',
  units: [
    { unitType: 'box', factorToBaseUnit: 30, isDefaultSaleUnit: false },
    { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true },
    { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false },
  ],
}
const lot = (id: string, expiryDate: string, status: Lot['status'] = 'active'): Lot => ({ id, productId: 'p1', expiryDate, purchasePriceBase: 5, status, createdAt: '' })

describe('conversions (RG-003)', () => {
  it('convertit boîte/plaquette/unité', () => {
    expect(toBase(product, 'box', 2)).toBe(60)
    expect(toBase(product, 'blister', 3)).toBe(30)
    expect(toBase(product, 'unit', 7)).toBe(7)
  })
  it('refuse une quantité nulle ou négative', () => {
    expect(() => toBase(product, 'box', 0)).toThrow(DomainError)
    expect(() => toBase(product, 'box', -1)).toThrow(DomainError)
  })
  it('décrit une quantité canonique', () => {
    expect(describeQty(product, 47)).toBe('1 boîte + 1 plaquette + 7 unités')
  })
})

describe('FEFO (RG-001, RG-002)', () => {
  const lots = [lot('a', '2027-06-01'), lot('b', '2027-01-01'), lot('x', '2020-01-01'), lot('z', '2026-12-31', 'archived')]
  const bal: StockBalance[] = [
    { lotId: 'a', locationId: 'L', productId: 'p1', quantityBase: 50 },
    { lotId: 'b', locationId: 'L', productId: 'p1', quantityBase: 20 },
    { lotId: 'x', locationId: 'L', productId: 'p1', quantityBase: 100 },
    { lotId: 'z', locationId: 'L', productId: 'p1', quantityBase: 100 },
  ]
  it("prélève d'abord le lot à l'échéance la plus proche", () => {
    const r = allocateFEFO('p1', 30, 'L', bal, lots, '2026-12-03')
    expect(r.allocations.map((a) => [a.lotId, a.quantityBase])).toEqual([['b', 20], ['a', 10]])
    expect(r.missing).toBe(0)
  })
  it('exclut les lots périmés et archivés', () => {
    const r = allocateFEFO('p1', 100, 'L', bal, lots, '2026-12-03')
    expect(r.allocations.some((a) => a.lotId === 'x' || a.lotId === 'z')).toBe(false)
    expect(r.missing).toBe(30)
  })
})

describe('services', () => {
  const s = createSeedState()
  const op = s.users.find((u) => u.role === 'operator')!
  const mgr = s.users.find((u) => u.role === 'manager')!
  const ctx = (actor = op): S.Ctx => ({ actor, now: new Date().toISOString(), online: true })
  // Le jeu de démo dépend de la date du jour : on prend un produit réellement disponible au comptoir.
  const inStock = () => s.products.find((p) => S.previewSale(s, [{ productId: p.id, unit: 'unit', qty: 3 }], 'loc_comptoir')[0].missing === 0)!

  it('le jeu de démo est cohérent : aucun solde négatif', () => {
    expect(s.balances.every((b) => b.quantityBase >= 0)).toBe(true)
    expect(s.sales.length).toBeGreaterThan(100)
  })
  it('idempotence : un rejeu ne crée pas de doublon', () => {
    const p = inStock()
    const before = s.sales.length
    S.createSale(s, ctx(), { lines: [{ productId: p.id, unit: 'unit', qty: 1 }], locationId: 'loc_comptoir', operationId: 'op-x' })
    expect(() => S.createSale(s, ctx(), { lines: [{ productId: p.id, unit: 'unit', qty: 1 }], locationId: 'loc_comptoir', operationId: 'op-x' })).toThrow(/déjà/)
    expect(s.sales.length).toBe(before + 1)
  })
  it("l'opérateur ne peut pas vendre sans stock", () => {
    const p = s.products[0]
    expect(() => S.createSale(s, ctx(), { lines: [{ productId: p.id, unit: 'unit', qty: 999999 }], locationId: 'loc_comptoir', operationId: 'op-y' })).toThrow(/insuffisant/)
  })
  it('le responsable peut, avec justification', () => {
    const p = s.products[0]
    const sale = S.createSale(s, ctx(mgr), { lines: [{ productId: p.id, unit: 'unit', qty: 999999 }], locationId: 'loc_comptoir', operationId: 'op-z', exceptionJustification: 'Urgence' })
    expect(sale.exception?.justification).toBe('Urgence')
  })
  it('un transfert ne modifie pas le stock global (RG-007)', () => {
    const b = s.balances.find((x) => x.quantityBase > 10)!
    const total = () => s.balances.filter((x) => x.productId === b.productId).reduce((a, x) => a + x.quantityBase, 0)
    const t0 = total()
    const to = b.locationId === 'loc_depot' ? 'loc_reserve' : 'loc_depot'
    S.transferStock(s, ctx(), { lotId: b.lotId, from: b.locationId, to, quantityBase: 5 })
    expect(total()).toBe(t0)
  })
  it('un paiement ne peut dépasser le solde (RG-008)', () => {
    const inv = s.invoices.find((i) => S.invoiceBalance(i) > 0)!
    expect(() => S.registerPayment(s, ctx(mgr), inv.id, S.invoiceBalance(inv) + 1, 'Espèces')).toThrow(/dépasse/)
  })
  it('annulation par contre-opération (RG-005)', () => {
    const sale = s.sales.find((x) => x.status === 'validated' && !x.reversalOf && !x.exception)!
    S.reverseSale(s, ctx(mgr), sale.id, 'Erreur de saisie')
    expect(sale.status).toBe('reversed')
    expect(s.sales.find((x) => x.reversalOf === sale.id)?.total).toBe(-sale.total)
  })
  it('suggestion de réappro', () => {
    expect(restockSuggestion({ stock: 10, threshold: 20, soldLastPeriod: 60, periodDays: 30, coverDays: 30 }).suggested).toBeGreaterThan(0)
  })
})
