import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/seed'
import * as S from '../data/services'
import { sellableQty } from '../domain/rules'

const setup = () => {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Resp', email: 'r@t.cd' })
  const ctx: S.Ctx = { actor: s.users[0], now: new Date().toISOString(), online: true }
  const loc = s.settings.defaultSaleLocationId
  const p = S.saveProduct(s, ctx, { name: 'Paracétamol', dosage: '500 mg', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 50, threshold: 0, controlled: false, barcodes: [], aliases: [],
    units: [{ unitType: 'box', factorToBaseUnit: 100, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }] })
  return { s, ctx, loc, p }
}
const y = (n: number) => `${new Date().getFullYear() + n}-06-30`

describe('correction du stock vendable', () => {
  it('baisse : retire des lots qui périment en premier', () => {
    const { s, ctx, loc, p } = setup()
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 30, expiryDate: y(1), purchasePriceBase: 20, locationId: loc })
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 50, expiryDate: y(2), purchasePriceBase: 20, locationId: loc })
    expect(S.setSellableStock(s, ctx, { productId: p.id, locationId: loc, targetBase: 45, reason: 'comptage' })).toBe(-35)
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(45)
    const near = s.lots.find((l) => l.expiryDate === y(1))!
    expect(s.balances.find((b) => b.lotId === near.id)!.quantityBase).toBe(0)
    expect(s.movements[0].type).toBe('adjustment')
  })
  it('hausse : lot le plus tardif, ou nouveau lot avec sa péremption', () => {
    const { s, ctx, loc, p } = setup()
    expect(() => S.setSellableStock(s, ctx, { productId: p.id, locationId: loc, targetBase: 20, reason: '' })).toThrow(/péremption/)
    S.setSellableStock(s, ctx, { productId: p.id, locationId: loc, targetBase: 20, reason: '', expiryDate: y(1) })
    expect(s.lots).toHaveLength(1)
    S.setSellableStock(s, ctx, { productId: p.id, locationId: loc, targetBase: 25, reason: '' })
    expect(s.lots).toHaveLength(1)
    S.setSellableStock(s, ctx, { productId: p.id, locationId: loc, targetBase: 40, reason: '', expiryDate: y(3) })
    expect(s.lots).toHaveLength(2)
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(40)
    expect(S.setSellableStock(s, ctx, { productId: p.id, locationId: loc, targetBase: 40, reason: '' })).toBe(0)
  })
  it("réservé à qui peut ajuster le stock", () => {
    const { s, ctx, loc, p } = setup()
    const opCtx = { ...ctx, actor: { ...ctx.actor, role: 'operator' as const } }
    expect(() => S.setSellableStock(s, opCtx, { productId: p.id, locationId: loc, targetBase: 5, reason: '', expiryDate: y(1) })).toThrow()
  })
})

describe('catégories, formes, conditionnements', () => {
  it('ajout, renommage, doublon refusé, suppression avec déplacement des produits', () => {
    const { s, ctx, p } = setup()
    const c = S.saveCategory(s, ctx, { name: 'Antidiabétiques', color: '#0284C7' })
    expect(() => S.saveCategory(s, ctx, { name: 'antidiabetiques', color: '#000' })).toThrow(/existe déjà/)
    S.saveCategory(s, ctx, { name: 'Diabète', color: '#0284C7' }, c.id)
    expect(s.categories.find((x) => x.id === c.id)!.name).toBe('Diabète')
    S.saveProduct(s, ctx, { ...p, categoryId: c.id }, p.id)
    const other = s.categories.find((x) => x.id !== c.id)!
    S.removeCategory(s, ctx, c.id, other.id)
    expect(s.products[0].categoryId).toBe(other.id)
    expect(s.categories.find((x) => x.id === c.id)!.archived).toBe(true)
    expect(S.saveCategory(s, ctx, { name: 'Diabète', color: '#000' }).id).toBe(c.id) // restaurée
  })
  it('formes : liste dédoublonnée, renommage appliqué aux produits', () => {
    const { s, ctx } = setup()
    S.saveCatalogLists(s, ctx, { forms: ['Cachet', 'Sirop', 'sirop', ' '], renameForms: { 'Comprimé': 'Cachet' } })
    expect(s.settings.forms).toEqual(['Cachet', 'Sirop'])
    expect(s.products[0].form).toBe('Cachet')
    expect(() => S.saveCatalogLists(s, ctx, { forms: [] })).toThrow()
  })
  it('conditionnements : quantités entières obligatoires', () => {
    const { s, ctx } = setup()
    S.saveCatalogLists(s, ctx, { packagings: [{ id: 'k1', name: 'Boîte 10 ampoules', kind: 'boxUnits', perBox: 10 }] })
    expect(s.settings.packagings).toHaveLength(1)
    expect(() => S.saveCatalogLists(s, ctx, { packagings: [{ id: 'k2', name: 'X', kind: 'boxBlister', blisters: 2, perBlister: 0 }] })).toThrow()
  })
})
