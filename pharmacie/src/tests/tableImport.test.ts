import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/seed'
import * as S from '../data/services'
import { applyImport, autoMap, buildPreview, findHeaderRow, guessKind, parseAmount, parseDate, parseUnit, type Cell, type TableKind } from '../data/tableImport'
import { parseDelimited } from '../utils/sheet'
import { sellableQty, todayISO } from '../domain/rules'

const setup = () => {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Resp', email: 'r@t.cd' })
  const ctx: S.Ctx = { actor: s.users[0], now: new Date().toISOString(), online: true }
  return { s, ctx, loc: s.settings.defaultSaleLocationId }
}
const run = (s: ReturnType<typeof setup>['s'], ctx: S.Ctx, kind: TableKind, rows: Cell[][], loc: string, extra: { autoValidate?: boolean } = {}) => {
  const h = findHeaderRow(rows, kind)
  const map = autoMap(rows[h], kind)
  const pv = buildPreview(s, kind, rows, h, map, { locationId: loc, overrides: {}, excluded: new Set() })
  return { pv, res: () => applyImport(s, ctx, kind, pv, { locationId: loc, ...extra }) }
}

describe('lecture des cellules', () => {
  it('montants', () => {
    expect(parseAmount('1 234,50 FC')).toBe(1234.5)
    expect(parseAmount('1.234.567')).toBe(1234567)
    expect(parseAmount('1,234.50')).toBe(1234.5)
    expect(parseAmount('12,5')).toBe(12.5)
    expect(parseAmount(1500)).toBe(1500)
    expect(parseAmount('abc')).toBeNaN()
  })
  it('dates', () => {
    expect(parseDate('25/12/2026')).toBe('2026-12-25')
    expect(parseDate('25-12-26')).toBe('2026-12-25')
    expect(parseDate('2026-12-25')).toBe('2026-12-25')
    expect(parseDate('06/2027')).toBe('2027-06-30')
    expect(parseDate(46381)).toBe('2026-12-25') // numéro de série Excel
    expect(parseDate(new Date(2026, 11, 25))).toBe('2026-12-25')
    expect(parseDate('31/02/2026')).toBeUndefined()
  })
  it('unités', () => {
    expect(parseUnit('Bte')).toBe('box'); expect(parseUnit('plq')).toBe('blister'); expect(parseUnit('comprimés')).toBe('unit')
  })
  it('copier-coller depuis Excel et CSV français', () => {
    expect(parseDelimited('Produit\tPrix\nDoliprane\t1 500\n')).toEqual([['Produit', 'Prix'], ['Doliprane', '1 500']])
    expect(parseDelimited('Date;Montant;Motif\n10/12/2026;"15 000";"Carburant; groupe"')).toEqual([['Date', 'Montant', 'Motif'], ['10/12/2026', '15 000', 'Carburant; groupe']])
  })
  it('reconnaît les colonnes et le type de tableau, même sous un titre', () => {
    const rows: Cell[][] = [['Pharmacie Test — ventes'], [], ['Date', 'Désignation', 'Qté', 'Montant (FC)']]
    expect(findHeaderRow(rows, 'sales')).toBe(2)
    expect(autoMap(rows[2], 'sales')).toMatchObject({ date: 0, name: 1, qty: 2, amount: 3 })
    expect(guessKind(rows[2])).toBe('sales')
    expect(guessKind(['Fournisseur', 'N° facture', 'Produit', 'Qté', 'PU'])).toBe('invoices')
    expect(guessKind(['Date', 'Montant', 'Motif'])).toBe('expenses')
    const prod = ['Désignation', 'Dosage', 'PV', 'Vendu à la', 'Unités par boîte', 'Unités par plaquette', 'Code barre', 'Stock', 'Date de péremption', 'PA']
    expect(guessKind(prod)).toBe('products')
    expect(guessKind(prod, 'sales')).toBe('products') // « Date de péremption » n'est pas une date de vente
    expect(autoMap(prod, 'products')).toMatchObject({ name: 0, dosage: 1, price: 2, saleUnit: 3, perBox: 4, perBlister: 5, barcode: 6, stockQty: 7, expiry: 8, cost: 9 })
  })
})

describe('import de tableaux', () => {
  it('produits : création avec conditionnement, prix et stock initial, puis mise à jour du prix', () => {
    const { s, ctx, loc } = setup()
    const { pv, res } = run(s, ctx, 'products', [
      ['Produit', 'Dosage', 'Prix de vente', 'Vendu à la', 'Unités par boîte', 'Unités par plaquette', 'Code-barres', 'Stock actuel', 'Péremption', "Prix d'achat"],
      ['Paracétamol', '500 mg', 500, 'plaquette', 100, 10, '6001', 5, '31/12/2030', 3500],
      ['Sirop toux', '', '4 500', 'unité', '', '', '', '', '', ''],
      ['TOTAL', '', '', '', '', '', '', '', '', ''],
    ], loc)
    expect(pv).toHaveLength(2)
    expect(pv.every((r) => r.status !== 'error')).toBe(true)
    res()
    const para = s.products.find((p) => p.name === 'Paracétamol')!
    expect(para.units.map((u) => [u.unitType, u.factorToBaseUnit])).toEqual([['box', 100], ['blister', 10], ['unit', 1]])
    expect(para.salePriceBase).toBe(50)
    expect(para.barcodes).toEqual(['6001'])
    expect(sellableQty(para.id, s.balances, s.lots)).toBe(500)
    expect(s.lots[0].purchasePriceBase).toBe(35)
    // Deuxième import : même produit (par code-barres) → mise à jour du prix seulement
    const again = run(s, ctx, 'products', [['Code-barres', 'Produit', 'Prix de vente'], ['6001', 'Paracetamol 500', 600]], loc)
    expect(again.pv[0].productId).toBe(para.id)
    again.res()
    expect(s.products.filter((p) => /parac/i.test(p.name))).toHaveLength(1)
    expect(s.products.find((p) => p.id === para.id)!.salePriceBase).toBe(60)
  })

  it('factures : brouillons groupés par fournisseur et numéro, validation automatique si complètes', () => {
    const { s, ctx, loc } = setup()
    const { pv, res } = run(s, ctx, 'invoices', [
      ['Fournisseur', 'N° facture', 'Date', 'Désignation', 'Qté', 'PU', 'Montant', 'Péremption'],
      ['Grossiste A', 'FA-1', '09/12/2026', 'Amoxicilline 500', 10, 2000, 20000, '12/2028'],
      ['Grossiste A', 'FA-1', '09/12/2026', 'Ibuprofène 400', 5, 1000, 5000, '30/06/2029'],
      ['Grossiste B', '77', '08/12/2026', 'Vitamine C', 3, 500, '', ''],
    ], loc, { autoValidate: true })
    expect(pv.filter((r) => r.isNew)).toHaveLength(3)
    const r = res()
    expect(r.created).toBe(2)
    const fa1 = s.invoices.find((i) => i.invoiceNumber === 'FA-1')!
    expect(fa1.status).toBe('validated')
    expect(fa1.total).toBe(25000)
    expect(s.invoices.find((i) => i.invoiceNumber === '77')!.status).toBe('draft') // péremption manquante
    expect(s.suppliers).toHaveLength(2)
  })

  it('factures : ligne gratuite (prix 0) acceptée, prix vide refusé', () => {
    const { s, ctx, loc } = setup()
    const { pv, res } = run(s, ctx, 'invoices', [
      ['Fournisseur', 'N° facture', 'Date', 'Produit', 'Quantité', "Prix d'achat unitaire", 'Montant ligne'],
      ['Sifa', '1', '09/12/2026', 'Cadimol', 3, 0, 0],
      ['Sifa', '1', '09/12/2026', 'Panal', 1, 3335, 3335],
      ['Sifa', '1', '09/12/2026', 'Sans prix', 1, '', ''],
    ], loc)
    expect(pv.map((r) => r.status)).toEqual(['warn', 'warn', 'error'])
    res()
    const inv = s.invoices[0]
    expect(inv.lines).toHaveLength(2)
    expect(inv.total).toBe(3335)
  })

  it('ventes : une vente par jour, stock sorti, jours clôturés refusés', () => {
    const { s, ctx, loc } = setup()
    run(s, ctx, 'products', [['Produit', 'Prix de vente', 'Stock actuel', 'Péremption'], ['Doliprane', 1500, 20, '31/12/2030']], loc).res()
    const today = todayISO()
    const y = todayISO(new Date(Date.now() - 864e5))
    const { pv, res } = run(s, ctx, 'sales', [
      ['Date', 'Produit', 'Quantité', 'Montant'],
      [y, 'doliprane', 2, 3000],
      [y, 'Doliprane', 1, ''],
      [today, 'Dolipran', 3, 4500],
      [today, 'Produit inconnu xyz', 1, 1000],
    ], loc)
    expect(pv[1].amount).toBe(1500) // prix catalogue
    expect(pv[3].status).toBe('error')
    expect(pv[3].include).toBe(false)
    const r = res()
    expect(r.created).toBe(2)
    expect(s.sales.filter((x) => x.source === 'import').map((x) => x.total).sort()).toEqual([4500, 4500])
    const dol = s.products[0]
    expect(sellableQty(dol.id, s.balances, s.lots)).toBe(14)
    S.closeCash(s, ctx, today, S.cashSummary(s, today).theoretical, '')
    const again = run(s, ctx, 'sales', [['Date', 'Produit', 'Quantité', 'Montant'], [today, 'Doliprane', 1, 1500]], loc)
    expect(again.pv[0].status).toBe('error')
  })

  it('dépenses : catégorie reconnue, doublons ignorés', () => {
    const { s, ctx, loc } = setup()
    const rows: Cell[][] = [['Date', 'Montant', 'Motif', 'Catégorie'], ['10/12/2026', '15 000', 'Carburant générateur', 'électricité'], ['10/12/2026', 3000, 'Taxi livraison', '']]
    run(s, ctx, 'expenses', rows, loc).res()
    expect(s.expenses.map((e) => e.category)).toEqual(['Divers', 'Électricité / générateur'])
    const again = run(s, ctx, 'expenses', rows, loc)
    expect(again.pv.every((r) => !r.include)).toBe(true)
  })
})

describe('changement de conditionnement', () => {
  it('produit reçu « à la boîte » vendu ensuite à la plaquette : stock et prix convertis', () => {
    const { s, ctx, loc } = setup()
    run(s, ctx, 'invoices', [['Fournisseur', 'N° facture', 'Produit', 'Qté', 'PU', 'Péremption'], ['G', '1', 'Amoxicilline 500 B/30', 2, 6000, '12/2030']], loc, { autoValidate: true }).res()
    const p = s.products[0]
    expect(p.units).toEqual([{ unitType: 'box', factorToBaseUnit: 1, isDefaultSaleUnit: true }])
    expect(sellableQty(p.id, s.balances, s.lots)).toBe(2)
    S.saveProduct(s, ctx, { ...p, salePriceBase: 300, units: [
      { unitType: 'box', factorToBaseUnit: 30, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false },
    ] }, p.id)
    expect(sellableQty(p.id, s.balances, s.lots)).toBe(60) // 2 boîtes = 60 comprimés
    expect(s.lots[0].purchasePriceBase).toBe(200) // 6000 / 30
    expect(s.invoices[0].lines[0]).toMatchObject({ quantityBase: 60, purchasePriceBase: 200 })
    expect(() => S.saveProduct(s, ctx, { ...s.products[0], units: [{ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] }, p.id)).not.toThrow()
  })
  it('sirop reçu « à la boîte » passé en « une seule unité » : accepté, stock inchangé', () => {
    const { s, ctx, loc } = setup()
    run(s, ctx, 'invoices', [['Fournisseur', 'N° facture', 'Produit', 'Qté', 'PU', 'Péremption'], ['Sifa', '1', 'Anaflam 60ml sirop', 4, 1201, '12/2030']], loc, { autoValidate: true }).res()
    const p = s.products[0]
    S.saveProduct(s, ctx, { ...p, salePriceBase: 2500, units: [{ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] }, p.id)
    expect(s.products[0].units[0].unitType).toBe('unit')
    expect(sellableQty(p.id, s.balances, s.lots)).toBe(4)
    expect(s.lots[0].purchasePriceBase).toBe(1201)
  })
  it("sans stock ni historique, tout changement est permis ; avec stock, l'ambiguïté est refusée", () => {
    const { s, ctx, loc } = setup()
    const units = [{ unitType: 'box' as const, factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit' as const, factorToBaseUnit: 1, isDefaultSaleUnit: false }]
    const p = S.saveProduct(s, ctx, { name: 'Ampoule', dosage: '', form: 'Injectable', categoryId: s.categories[0].id, salePriceBase: 100, threshold: 0, controlled: false, barcodes: [], aliases: [], units })
    expect(() => S.saveProduct(s, ctx, { ...p, units: [{ unitType: 'box', factorToBaseUnit: 1, isDefaultSaleUnit: true }] }, p.id)).not.toThrow()
    S.saveProduct(s, ctx, { ...p, units }, p.id)
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 15, expiryDate: '2030-01-31', purchasePriceBase: 50, locationId: loc })
    expect(() => S.saveProduct(s, ctx, { ...p, units: [{ unitType: 'box', factorToBaseUnit: 1, isDefaultSaleUnit: true }] }, p.id)).toThrow(/déjà du stock/)
  })
})
