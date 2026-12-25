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

describe('modification rapide depuis la liste', () => {
  it('catégorie : change, trace, refuse une catégorie inconnue ou un opérateur', () => {
    const { s, ctx, p } = setup()
    const other = S.saveCategory(s, ctx, { name: 'Catégorie test rapide', color: '#000' })
    S.setProductCategory(s, ctx, p.id, other.id)
    expect(s.products.find((x) => x.id === p.id)!.categoryId).toBe(other.id)
    expect(s.auditLogs.some((a) => a.action === 'product.category')).toBe(true)
    expect(() => S.setProductCategory(s, ctx, p.id, 'inconnue')).toThrow()
    S.saveUser(s, ctx, { displayName: 'Op', email: 'op@t.cd', role: 'operator' })
    const op = s.users.find((u) => u.email === 'op@t.cd')!
    expect(() => S.setProductCategory(s, { ...ctx, actor: op }, p.id, s.categories[0].id)).toThrow()
  })
})

describe('fusion et suppression de produits', () => {
  const box = (n: number) => [{ unitType: 'box' as const, factorToBaseUnit: n, isDefaultSaleUnit: true }, { unitType: 'unit' as const, factorToBaseUnit: 1, isDefaultSaleUnit: false }]
  it('fusionne stock, ventes, codes et noms ; le doublon disparaît', () => {
    const { s, ctx, loc, p } = setup()
    const dup = S.saveProduct(s, ctx, { name: 'Paracetamol 500', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 0, threshold: 0, controlled: false, barcodes: ['3400930000001'], aliases: [],
      units: [{ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 20, expiryDate: y(1), purchasePriceBase: 20, locationId: loc })
    S.addOpeningStock(s, ctx, { productId: dup.id, quantityBase: 7, expiryDate: y(2), purchasePriceBase: 20, locationId: loc })
    S.mergeProducts(s, ctx, p.id, dup.id)
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(27)
    expect(sellableQty(dup.id, s.balances, s.lots, loc)).toBe(0)
    const kept = s.products.find((x) => x.id === p.id)!
    expect(kept.barcodes).toContain('3400930000001')
    expect(kept.aliases).toContain('Paracetamol 500')
    const d = s.products.find((x) => x.id === dup.id)!
    expect(d.deletedAt && d.mergedInto === p.id && !d.active && d.barcodes.length === 0).toBeTruthy()
    expect(() => S.toggleProduct(s, ctx, dup.id)).toThrow()
  })
  it('convertit les quantités quand le doublon est compté à la boîte', () => {
    const { s, ctx, loc, p } = setup() // p : boîte de 100 unités
    const dup = S.saveProduct(s, ctx, { name: 'Para boîte', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 5000, threshold: 1, controlled: false, barcodes: [], aliases: [],
      units: [{ unitType: 'box', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
    S.addOpeningStock(s, ctx, { productId: dup.id, quantityBase: 2, expiryDate: y(1), purchasePriceBase: 3000, locationId: loc })
    S.mergeProducts(s, ctx, p.id, dup.id)
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(200)
    expect(s.lots.find((l) => l.productId === p.id)!.purchasePriceBase).toBe(30)
  })
  it('refuse des conditionnements incompatibles', () => {
    const { s, ctx } = setup()
    const keep = S.saveProduct(s, ctx, { name: 'Gants', dosage: '', form: 'Article', categoryId: s.categories[0].id, salePriceBase: 0, threshold: 0, controlled: false, barcodes: [], aliases: [], units: box(10) })
    const dup = S.saveProduct(s, ctx, { name: 'Gants plaquette', dosage: '', form: 'Article', categoryId: s.categories[0].id, salePriceBase: 0, threshold: 0, controlled: false, barcodes: [], aliases: [],
      units: [{ unitType: 'blister', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
    expect(() => S.mergeProducts(s, ctx, keep.id, dup.id)).toThrow(/incompatibles/)
  })
  it('supprime seulement une fiche jamais utilisée', () => {
    const { s, ctx, loc, p } = setup()
    const blank = S.saveProduct(s, ctx, { name: 'Erreur', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 0, threshold: 0, controlled: false, barcodes: [], aliases: [], units: box(10) })
    S.deleteProduct(s, ctx, blank.id)
    expect(s.products.find((x) => x.id === blank.id)!.deletedAt).toBeTruthy()
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 5, expiryDate: y(1), purchasePriceBase: 20, locationId: loc })
    expect(() => S.deleteProduct(s, ctx, p.id)).toThrow(/fusionnez/)
  })
  it('changer le conditionnement depuis la liste garde le prix par unité', () => {
    const { s, ctx, loc, p } = setup() // base = unité, 50 FC/unité
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 100, expiryDate: y(1), purchasePriceBase: 20, locationId: loc })
    S.patchProduct(s, ctx, p.id, { units: box(100).map((u) => ({ ...u })) })
    const kept = s.products.find((x) => x.id === p.id)!
    expect(kept.salePriceBase).toBe(50)
    S.patchProduct(s, ctx, p.id, { form: 'Gélule' })
    expect(kept.form).toBe('Gélule')
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(100)
  })
})

describe('prix au rabais', () => {
  it('le vendeur choisit prix normal ou rabais ; la vente garde le prix normal pour comparaison', () => {
    const { s, ctx, loc, p } = setup() // 50 FC/unité, plaquette de 10
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 100, expiryDate: y(1), purchasePriceBase: 20, locationId: loc })
    expect(() => S.setDiscountPrice(s, ctx, p.id, 60)).toThrow(/inférieur/)
    S.setDiscountPrice(s, ctx, p.id, 40)
    const sale = S.createSale(s, ctx, { lines: [{ productId: p.id, unit: 'blister', qty: 1 }, { productId: p.id, unit: 'blister', qty: 2, discount: true }], locationId: loc, operationId: 'op-rabais' })
    expect(sale.items[0]).toMatchObject({ unitPrice: 500, lineTotal: 500 })
    expect(sale.items[0].discounted).toBeUndefined()
    expect(sale.items[1]).toMatchObject({ unitPrice: 400, lineTotal: 800, discounted: true, catalogPrice: 500 })
    expect(sale.total).toBe(1300)
    S.setSalePrice(s, ctx, p.id, 35) // nouveau prix sous le rabais : rabais retiré
    expect(s.products.find((x) => x.id === p.id)!.discountPriceBase).toBeUndefined()
  })
})

describe('Responsable : correction des ventes', () => {
  it('remplace la vente au même jour et au même vendeur ; stock et total justes', () => {
    const { s, ctx, loc, p } = setup()
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 100, expiryDate: y(1), purchasePriceBase: 20, locationId: loc })
    S.saveUser(s, ctx, { displayName: 'Vendeur', email: 'v@t.cd', role: 'operator' })
    const seller = s.users.find((u) => u.email === 'v@t.cd')!
    const sold = S.createSale(s, { ...ctx, actor: seller }, { lines: [{ productId: p.id, unit: 'blister', qty: 3 }], locationId: loc, operationId: 'op-v1' })
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(70)
    // un vendeur ne peut pas corriger, ni imposer un prix
    expect(() => S.correctSale(s, { ...ctx, actor: seller }, { saleId: sold.id, reason: 'x', lines: [] })).toThrow()
    expect(() => S.createSale(s, { ...ctx, actor: seller }, { lines: [{ productId: p.id, unit: 'blister', qty: 1, price: 1 }], locationId: loc, operationId: 'op-v2' })).toThrow()
    const fixed = S.correctSale(s, ctx, { saleId: sold.id, reason: 'une seule plaquette, prix négocié', lines: [{ productId: p.id, unit: 'blister', qty: 1, price: 450 }] })
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(90)
    expect(fixed).toMatchObject({ total: 450, createdAt: sold.createdAt, createdBy: seller.id, correctionOf: sold.id })
    const orig = s.sales.find((x) => x.id === sold.id)!
    expect(orig.status).toBe('reversed'); expect(orig.correctedBy).toBe(fixed.id)
    const dayTotal = s.sales.filter((x) => x.createdAt === sold.createdAt).reduce((a, x) => a + x.total, 0)
    expect(dayTotal).toBe(450)
    expect(() => S.correctSale(s, ctx, { saleId: sold.id, reason: 'encore', lines: [{ productId: p.id, unit: 'blister', qty: 1 }] })).toThrow()
  })
})

describe('notifications et réquisition', () => {
  it('garde 15 notifications traitées au plus ; une réquisition par jour à l’heure réglée', () => {
    const { s, ctx } = setup()
    for (let i = 0; i < 30; i++) s.notifications.push({ id: `n${i}`, key: `k${i}`, type: 'low_stock', severity: 'warning', entityType: 'product', entityId: 'x', title: 't', body: 'b', status: 'processed', createdAt: new Date(2026, 0, 1, 0, i).toISOString() })
    s.notifications.push({ id: 'u', key: 'ku', type: 'expired', severity: 'danger', entityType: 'lot', entityId: 'l', title: 't', body: 'b', status: 'unread', createdAt: ctx.now })
    S.pruneNotifications(s)
    expect(s.notifications.filter((n) => n.status === 'processed')).toHaveLength(15)
    expect(s.notifications.some((n) => n.id === 'n29') && !s.notifications.some((n) => n.id === 'n0')).toBe(true)
    expect(s.notifications.some((n) => n.id === 'u')).toBe(true)
    s.settings.requisitionTime = '17:00'
    const at = (h: number) => new Date(2026, 5, 10, h, 5)
    expect(S.requisitionDue(s, at(16))).toBe(false)
    expect(S.requisitionDue(s, at(17))).toBe(true)
    S.createRequisitionNotice(s, { ...ctx, now: at(17).toISOString() })
    expect(S.requisitionDue(s, at(18))).toBe(false)
    s.settings.requisitionTime = ''
    expect(S.requisitionDue(s, at(18))).toBe(false)
  })
  it('prix d’achat de référence : utilisé quand aucun lot, historisé', () => {
    const { s, ctx, p } = setup()
    S.setPurchasePrice(s, ctx, p.id, 30)
    expect(s.products.find((x) => x.id === p.id)!.purchasePriceBase).toBe(30)
    expect(s.priceHistory[0]).toMatchObject({ priceType: 'purchase', newValue: 30 })
  })
})

describe('fournisseurs : paiements = dépenses, totaux par mois', () => {
  it('acompte à la réception, paiement réparti, annulation et correction', () => {
    const { s, ctx, loc, p } = setup()
    const sup = S.saveSupplier(s, ctx, { name: 'Nouveau Fournisseur', phone: '' })
    expect(() => S.saveSupplier(s, ctx, { name: 'nouveau fournisseur', phone: '' })).toThrow()
    const mk = (n: string, qty: number, paid = 0) => { const d = S.saveInvoiceDraft(s, ctx, { supplierId: sup.id, invoiceNumber: n, invoiceDate: ctx.now.slice(0, 10), locationId: loc, declaredTotal: 0, discount: 0, discountPct: 5, paidOnReceipt: paid, paidMethod: 'Espèces',
      lines: [{ productId: p.id, quantityBase: qty, purchasePriceBase: 10, expiryDate: y(1) }] }); return S.validateInvoice(s, ctx, d.id) }
    const a = mk('A1', 100, 400) // 1000 FC, acompte 400
    const b = mk('B1', 50)       // 500 FC à crédit
    expect(a.discountPct).toBe(5)
    expect(s.expenses.filter((e) => e.paymentId)).toHaveLength(1)
    expect(S.cashSummary(s, ctx.now.slice(0, 10))).toMatchObject({ expenses: 400, supplierPaid: 400, cashOut: 400 })
    S.paySupplierAccount(s, ctx, sup.id, 800, 'Virement') // 600 sur A1, 200 sur B1
    expect(S.invoiceBalance(a)).toBe(0); expect(S.invoiceBalance(b)).toBe(300)
    expect(S.cashSummary(s, ctx.now.slice(0, 10))).toMatchObject({ expenses: 1200, cashOut: 400 })
    expect(S.supplierPaymentsByMonth(s).get(sup.id)!.get(ctx.now.slice(0, 7))).toBe(1200)
    expect(() => S.paySupplierAccount(s, ctx, sup.id, 1000, 'Espèces')).toThrow()
    const last = s.expenses.find((e) => e.invoiceId === b.id)!
    S.editExpense(s, ctx, last.id, { category: 'Divers', amount: 250, date: last.date, note: last.note })
    expect(S.invoiceBalance(b)).toBe(250); expect(last.category).toBe('Paiement fournisseur')
    S.cancelExpense(s, ctx, last.id)
    expect(S.invoiceBalance(b)).toBe(500)
  })
})
