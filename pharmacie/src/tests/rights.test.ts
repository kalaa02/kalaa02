import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/seed'
import * as S from '../data/services'
import { describeQty, sellableQty, unitWord } from '../domain/rules'
import type { User } from '../domain/types'

const setup = () => {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Resp', email: 'r@t.cd' })
  const now = new Date().toISOString()
  const ctx: S.Ctx = { actor: s.users[0], now, online: true }
  const op: User = { id: 'u_op', displayName: 'Op', email: 'op@t.cd', role: 'operator', active: true, authProvider: 'password', createdAt: now }
  s.users.push(op)
  const opCtx: S.Ctx = { actor: op, now, online: true }
  const loc = s.settings.defaultSaleLocationId
  const mk = (name: string) => S.saveProduct(s, ctx, { name, dosage: '', form: 'Injectable', categoryId: s.categories[0].id, salePriceBase: 500, threshold: 0, controlled: false, barcodes: [], aliases: [],
    units: [{ unitType: 'box', factorToBaseUnit: 10, isDefaultSaleUnit: false }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
  const a = mk('Ceftriaxone'), b = mk('Ampicilline')
  const sup = s.suppliers[0]?.id ?? (s.suppliers.push({ id: 'sup1', name: 'Sifa', phone: '', active: true, createdAt: now }), 'sup1')
  const inv = S.saveInvoiceDraft(s, ctx, { supplierId: sup, invoiceNumber: 'F1', invoiceDate: '2026-12-01', locationId: loc, declaredTotal: 0,
    lines: [{ productId: a.id, quantityBase: 30, purchasePriceBase: 475, expiryDate: '2028-01-31' }, { productId: b.id, quantityBase: 20, purchasePriceBase: 290, expiryDate: '2028-03-31' }] })
  S.validateInvoice(s, ctx, inv.id)
  const draft = (): S.InvoiceDraft => ({ supplierId: inv.supplierId, invoiceNumber: inv.invoiceNumber, invoiceDate: inv.invoiceDate, locationId: loc, declaredTotal: 0, discount: 0,
    lines: inv.lines.map((l) => ({ ...l })) })
  return { s, ctx, op, opCtx, loc, a, b, inv, draft }
}

describe('correction d’une facture validée', () => {
  it('quantité, coût, péremption et n° de lot : stock et lots suivent', () => {
    const { s, ctx, a, inv, draft } = setup()
    const d = draft()
    d.lines[0] = { ...d.lines[0], quantityBase: 25, purchasePriceBase: 500, expiryDate: '2029-05-31', batchNumber: 'L77' }
    S.editValidatedInvoice(s, ctx, inv.id, d)
    expect(sellableQty(a.id, s.balances, s.lots)).toBe(25)
    const lot = s.lots.find((l) => l.productId === a.id)!
    expect(lot).toMatchObject({ expiryDate: '2029-05-31', batchNumber: 'L77', purchasePriceBase: 500 })
    expect(inv.total).toBe(25 * 500 + 20 * 290)
    expect(s.movements[0]).toMatchObject({ type: 'adjustment', quantityDeltaBase: -5 })
  })
  it('changement de produit, ligne supprimée, ligne ajoutée', () => {
    const { s, ctx, a, b, inv, draft } = setup()
    const { id: _i, active: _a, createdAt: _c, updatedAt: _u, ...rest } = a; void _i; void _a; void _c; void _u
    const c = S.saveProduct(s, ctx, { ...rest, name: 'Gentamicine' })
    const d = draft()
    d.lines = [{ ...d.lines[0], productId: c.id }, { productId: b.id, quantityBase: 5, purchasePriceBase: 290, expiryDate: '2028-03-31' }]
    S.editValidatedInvoice(s, ctx, inv.id, d)
    expect(sellableQty(a.id, s.balances, s.lots)).toBe(0)
    expect(sellableQty(c.id, s.balances, s.lots)).toBe(30)
    expect(sellableQty(b.id, s.balances, s.lots)).toBe(5) // ancienne ligne de 20 retirée, nouvelle de 5
    expect(inv.lines).toHaveLength(2)
  })
  it('refuse de retirer ce qui est déjà vendu', () => {
    const { s, ctx, a, inv, draft, loc } = setup()
    S.createSale(s, ctx, { lines: [{ productId: a.id, unit: 'unit', qty: 28 }], locationId: loc, operationId: 'op1' })
    const d = draft(); d.lines[0] = { ...d.lines[0], quantityBase: 1 }
    expect(() => S.editValidatedInvoice(s, ctx, inv.id, d)).toThrow(/déjà vendu|reste/)
  })
  it('réservé au Responsable sauf droit accordé', () => {
    const { s, ctx, opCtx, op, inv, draft } = setup()
    expect(() => S.editValidatedInvoice(s, opCtx, inv.id, draft())).toThrow(/droits/)
    S.setUserGrants(s, ctx, op.id, ['invoice.edit'])
    expect(() => S.editValidatedInvoice(s, opCtx, inv.id, draft())).not.toThrow()
  })
})

describe('droits temporaires', () => {
  it('activer, expirer, retirer ; droits non délégables ignorés', () => {
    const { s, ctx, op, opCtx, a } = setup()
    expect(S.can(s, op, 'catalog.edit')).toBe(false)
    S.setUserGrants(s, ctx, op.id, ['catalog.edit', 'users.manage'])
    expect(op.grants).toEqual(['catalog.edit'])
    expect(() => S.saveProduct(s, opCtx, { ...a, salePriceBase: 600 }, a.id)).not.toThrow()
    S.setUserGrants(s, ctx, op.id, ['catalog.edit'], new Date(Date.now() - 1000).toISOString())
    expect(S.can(s, op, 'catalog.edit')).toBe(false)
    S.setUserGrants(s, ctx, op.id, [])
    expect(op.grants).toEqual([])
    expect(() => S.setUserGrants(s, opCtx, op.id, ['catalog.edit'])).toThrow()
  })
})

describe('péremption modifiable par les opérateurs', () => {
  it('met à jour le lot et la ligne de facture', () => {
    const { s, opCtx, a, inv } = setup()
    const lot = s.lots.find((l) => l.productId === a.id)!
    S.updateLotInfo(s, opCtx, lot.id, { expiryDate: '2027-11-30', batchNumber: 'AB12' })
    expect(lot.expiryDate).toBe('2027-11-30')
    expect(inv.lines.find((l) => l.productId === a.id)).toMatchObject({ expiryDate: '2027-11-30', batchNumber: 'AB12' })
    expect(() => S.updateLotInfo(s, opCtx, lot.id, { expiryDate: '30/11/2027' })).toThrow()
  })
})

describe("nom de l'unité de vente", () => {
  it('ampoules, flacons…', () => {
    const { s, ctx, a } = setup()
    S.saveProduct(s, ctx, { ...a, unitName: 'ampoule' }, a.id)
    expect(describeQty(s.products[0], 23)).toBe('2 boîtes + 3 ampoules')
    expect(unitWord({ unitName: 'flacon' }, 'unit', 1)).toBe('flacon')
    expect(unitWord({ unitName: 'tube' }, 'box', 2)).toBe('boîtes')
    expect(unitWord(undefined, 'unit', 2)).toBe('unités')
  })
})

describe('deux péremptions pour un même produit', () => {
  it("l'opérateur sépare une partie d'un lot ; la vente prend d'abord la plus proche", () => {
    const { s, opCtx, ctx, a, loc } = setup()
    const lot = s.lots.find((l) => l.productId === a.id)!
    const total = () => s.balances.filter((b) => b.productId === a.id).reduce((x, b) => x + b.quantityBase, 0)
    const nl = S.splitLot(s, opCtx, { lotId: lot.id, locationId: loc, quantityBase: 12, expiryDate: '2027-03-31' })
    expect(total()).toBe(30)
    expect(s.balances.find((b) => b.lotId === nl.id)!.quantityBase).toBe(12)
    expect(nl.purchasePriceBase).toBe(lot.purchasePriceBase)
    // même date une 2e fois : regroupé dans le même lot
    expect(S.splitLot(s, opCtx, { lotId: lot.id, locationId: loc, quantityBase: 3, expiryDate: '2027-03-31' }).id).toBe(nl.id)
    expect(() => S.splitLot(s, opCtx, { lotId: lot.id, locationId: loc, quantityBase: 99, expiryDate: '2027-04-30' })).toThrow(/que 15/)
    expect(() => S.splitLot(s, opCtx, { lotId: lot.id, locationId: loc, quantityBase: 1, expiryDate: lot.expiryDate })).toThrow(/autre date/)
    const sale = S.createSale(s, ctx, { lines: [{ productId: a.id, unit: 'unit', qty: 5 }], locationId: loc, operationId: 'z' })
    expect(sale.items[0].allocations[0].lotId).toBe(nl.id) // mars 2027 avant janvier 2028
  })
})

describe('remise à zéro des quantités sélectionnées', () => {
  it('ne touche que les produits ou les lignes choisis', () => {
    const { s, ctx, opCtx, a, b, loc } = setup()
    S.addOpeningStock(s, ctx, { productId: b.id, locationId: loc, quantityBase: 7, expiryDate: '2027-02-28', purchasePriceBase: 290 })
    expect(() => S.resetStock(s, opCtx, { productIds: [a.id], reason: 'Erreur import' })).toThrow()
    expect(() => S.resetStock(s, ctx, { productIds: [a.id], reason: '' })).toThrow()
    expect(S.resetStock(s, ctx, { productIds: [a.id], reason: 'Erreur import' })).toBe(30)
    expect(sellableQty(a.id, s.balances, s.lots)).toBe(0)
    expect(sellableQty(b.id, s.balances, s.lots)).toBe(27)
    const lotB = s.lots.find((l) => l.productId === b.id && l.expiryDate === '2027-02-28')!
    expect(S.resetStock(s, ctx, { lines: [{ lotId: lotB.id, locationId: loc }], reason: 'Lot cassé' })).toBe(7)
    expect(sellableQty(b.id, s.balances, s.lots)).toBe(20)
    expect(s.movements[0]).toMatchObject({ type: 'adjustment', sourceType: 'stock_reset', quantityDeltaBase: -7, reason: 'Lot cassé' })
  })
})

describe('péremptions scannées', () => {
  const lotsOf = (s: ReturnType<typeof setup>['s'], pid: string) => s.lots.filter((l) => l.productId === pid && l.status === 'active')
    .map((l) => `${l.expiryDate}${l.batchNumber ? '/' + l.batchNumber : ''}:${s.balances.filter((b) => b.lotId === l.id).reduce((x, b) => x + b.quantityBase, 0)}`).sort()
  it('répartit le stock existant sur les dates lues (opérateur)', () => {
    const { s, opCtx, a, loc } = setup()
    const r = S.applyExpiryScan(s, opCtx, { productId: a.id, locationId: loc, entries: [
      { expiryDate: '2027-06-30', batchNumber: 'X1', quantityBase: 6 }, { expiryDate: '2027-06-30', batchNumber: 'X1', quantityBase: 4 }, { expiryDate: '2028-01-31', quantityBase: 15 }] })
    expect(r).toMatchObject({ moved: 10, unscanned: 5, shortfall: 0 })
    expect(lotsOf(s, a.id)).toEqual(['2027-06-30/X1:10', '2028-01-31:20'])
    expect(sellableQty(a.id, s.balances, s.lots)).toBe(30)
    expect(() => S.applyExpiryScan(s, opCtx, { productId: a.id, locationId: loc, entries: [{ expiryDate: '2029-01-31', quantityBase: 50 }], addMissing: true })).toThrow()
  })
  it('options du Responsable : ajouter le manque, retirer le non-scanné', () => {
    const { s, ctx, a, loc } = setup()
    const r = S.applyExpiryScan(s, ctx, { productId: a.id, locationId: loc, entries: [{ expiryDate: '2029-01-31', quantityBase: 40 }], addMissing: true, removeUnscanned: true })
    expect(r).toMatchObject({ moved: 30, added: 10, removed: 0 })
    expect(lotsOf(s, a.id)).toEqual(['2028-01-31:0', '2029-01-31:40'])
    const r2 = S.applyExpiryScan(s, ctx, { productId: a.id, locationId: loc, entries: [{ expiryDate: '2029-01-31', quantityBase: 25 }], removeUnscanned: true })
    expect(r2).toMatchObject({ removed: 15 })
    expect(sellableQty(a.id, s.balances, s.lots)).toBe(25)
  })
})
