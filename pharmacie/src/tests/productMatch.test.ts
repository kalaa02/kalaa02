import { describe, expect, it } from 'vitest'
import * as S from '../data/services'
import { createEmptyState } from '../data/seed'
import { analyzeName, compareNames, priceWithMargin, searchProducts } from '../domain/productMatch'
import { applyImport, autoMap, buildPreview, type Cell } from '../data/tableImport'
import { sellableQty } from '../domain/rules'

const setup = () => {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Resp', email: 'r@t.cd' })
  const ctx: S.Ctx = { actor: s.users[0], now: new Date().toISOString(), online: true }
  return { s, ctx, loc: s.settings.defaultSaleLocationId }
}
const cmp = (a: string, b: string) => compareNames(analyzeName(a), analyzeName(b))

describe('reconnaissance des noms de produits', () => {
  it('même produit écrit autrement par deux grossistes', () => {
    expect(cmp('ANAFLAM 60ML SIROP', 'ANAFLAM SIROP 60M.L')).toBe('sure')
    expect(cmp('GENTAMYCIN 80MG 10AMPS INJ', 'GENTAMYCINE 80 MG INJECTABLE B/10 AMP')).toBe('sure')
    expect(cmp('C-XON 1GR INJECTION', 'C-XONE 1000 MG INJ')).toBe('sure')
    expect(cmp('PENI V 250MG 10*10 CES', 'PENI-V 250MG 10x10 CES')).toBe('sure')
    expect(cmp('MALADOX (B/3 CES)', 'MALADOX 3 CES')).toBe('sure')
    expect(cmp('AMOXY 500MG 10 X 10 CAPS', 'AMOXICILLINE 500MG 10*10 CAPS')).toBe('maybe')
  })
  it('produits différents jamais regroupés', () => {
    expect(cmp('ABBOCATH G22 1 PCE', 'ABBOCATH G24 1 PCE')).toBeNull()
    expect(cmp('VITAMINE B12 10AMP INJ', 'VITAMINE K1 10AMP INJ')).toBeNull()
    expect(cmp('AMOXICILLINE 1GR INJ', 'AMPICILLINE 1GR INJ')).toBeNull()
    expect(cmp('QUININE 250MG B/10 CES', 'QUININE 500MG B/10 CES')).toBeNull()
    expect(cmp('PROMETHAZIN 10X10 CES', 'PROMETHAZINE INJECTABLE B/10 AMP')).toBeNull()
  })
  it('lit dosage, forme, conditionnement et principe actif', () => {
    expect(analyzeName('ERYTHROMICIN 250MG 10*10 CES')).toMatchObject({ specs: ['250MG'], form: 'cp', perBox: 100, perBlister: 10, dosage: '250 mg' })
    expect(analyzeName('C-XONE (CEFTRIAXON) 1GR INJ')).toMatchObject({ specs: ['1000MG'], form: 'inj', ingredient: 'Ceftriaxon' })
    expect(analyzeName('TRIOSIF (VIT B1+VIT B6+VIT B12) B*30 CES')).toMatchObject({ perBox: 30, form: 'cp' })
  })
  it('prix de vente avec marge arrondi', () => {
    expect(priceWithMargin(4823, 30)).toBe(6300)
    expect(priceWithMargin(48.23, 30)).toBe(70)
  })
})

describe('recherche intelligente', () => {
  it('abréviations, fautes, dosage écrit autrement, alias et principe actif', () => {
    const { s, ctx } = setup()
    const units = [{ unitType: 'box' as const, factorToBaseUnit: 1, isDefaultSaleUnit: true }]
    const mk = (name: string, extra: Partial<S.ProductInput> = {}) => S.saveProduct(s, ctx, { name, dosage: '', form: '', categoryId: s.categories[0].id, salePriceBase: 100, threshold: 0, controlled: false, barcodes: [], aliases: [], units, ...extra })
    const ery = mk('ERYTHROMYCINE 250MG B/10 CES')
    const cx = mk('C-XONE 1G INJ', { activeIngredient: 'Ceftriaxone', aliases: ['CEFTRIAXON 1GR INJ'] })
    const amox = mk('Amoxicilline', { dosage: '500 mg', form: 'Gélule' })
    const ids = (q: string) => searchProducts(s.products, q).map((p) => p.id)
    expect(ids('erythromicin')).toEqual([ery.id])
    expect(ids('erytromycine 250')).toEqual([ery.id])
    expect(ids('ceftriaxone')).toEqual([cx.id])
    expect(ids('cxone 1000mg')).toEqual([cx.id])
    expect(ids('amox 500 mg')).toEqual([amox.id])
    expect(ids('amoxiciline')).toEqual([amox.id])
    expect(ids('amox 250')).toEqual([])
  })
})

describe('import des factures fournisseurs (fichier global)', () => {
  const rows: Cell[][] = [
    ['Code', 'Fournisseur', 'Date', 'N° Facture', 'Produit / Désignation', 'Qté', 'Prix Unitaire (CDF)', 'Total Ligne (CDF)'],
    ['L1', 'MEDICO PLUS 3', '10/10/2026', 'INV-1', 'GENTAMYCIN 80MG 10AMPS INJ', 2, 5000, 10000],
    ['L2', 'MEDICO PLUS 3', '10/10/2026', 'INV-1', 'ERYTHROMICIN 250MG 10*10 CES', 1, 10000, 10000],
    ['L3', 'Ste Sifa S.A.R.L', '20/11/2026', '2611', 'GENTAMYCINE 80 MG INJECTABLE B/10 AMP', 1, 5200, 5200],
    ['L4', 'Ste Sifa S.A.R.L', '20/11/2026', '2611', 'AMOXY 500MG 10 X 10 CAPS', 3, 4800, 14400],
  ]
  it('historique sans stock, payé, doublons regroupés, conditionnement et prix de vente', () => {
    const { s, ctx, loc } = setup()
    const map = autoMap(rows[0], 'invoices')
    expect(map).toMatchObject({ supplier: 1, date: 2, number: 3, name: 4, qty: 5, unitPrice: 6, amount: 7 })
    const pv = buildPreview(s, 'invoices', rows, 0, map, { locationId: loc, overrides: {}, excluded: new Set() })
    expect(pv.every((r) => r.status !== 'error')).toBe(true)
    expect(pv[2].messages.join()).toMatch(/Même produit que la ligne 2/)
    const res = applyImport(s, ctx, 'invoices', pv, { locationId: loc, mode: 'history', paid: true, marginPct: 30 })
    expect(res.created).toBe(2)
    // 3 produits : les deux Gentamycine regroupées (l'autre nom devient un alias)
    const live = s.products.filter((p) => !p.deletedAt)
    expect(live).toHaveLength(3)
    const genta = live.find((p) => p.name.startsWith('GENTAMYCIN '))!
    expect(genta.aliases).toEqual(['GENTAMYCINE 80 MG INJECTABLE B/10 AMP'])
    expect(genta.units.find((u) => u.unitType === 'box')!.factorToBaseUnit).toBe(10)
    expect(genta.unitName).toBe('ampoule')
    expect(genta.purchasePriceBase).toBe(520) // dernière facture : 5200 / 10 ampoules
    expect(genta.salePriceBase).toBe(650) // 500 × 1,3 = 650 par ampoule (prix fixé à la première facture)
    const ery = live.find((p) => p.name.startsWith('ERYTHROMICIN'))!
    expect(ery.units).toEqual([{ unitType: 'box', factorToBaseUnit: 100, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }])
    expect(ery.salePriceBase * 10).toBe(1300) // plaquette : 1000 × 1,3
    expect(ery.form).toBe('Comprimé')
    // historique : validées, aucun stock, payées sans dépense, plus de dette
    expect(s.invoices.every((i) => i.status === 'validated' && i.historical)).toBe(true)
    expect(s.lots).toHaveLength(0)
    expect(sellableQty(genta.id, s.balances, s.lots)).toBe(0)
    expect(s.invoices.map((i) => S.invoiceBalance(i))).toEqual([0, 0])
    expect(s.expenses).toHaveLength(0)
    expect(s.invoices.find((i) => i.invoiceNumber === 'INV-1')!.lines[0]).toMatchObject({ quantityBase: 20, purchasePriceBase: 500 })
    // réimport du même fichier : rien en double
    const again = applyImport(s, ctx, 'invoices', buildPreview(s, 'invoices', rows, 0, map, { locationId: loc, overrides: {}, excluded: new Set() }), { locationId: loc, mode: 'history', paid: true })
    expect(again.skipped).toBe(2)
    expect(s.products.filter((p) => !p.deletedAt)).toHaveLength(3)
    // la facture suivante d'un nom approchant est proposée comme doublon probable
    const pv2 = buildPreview(s, 'invoices', [rows[0], ['L9', 'PRINCE', '01/12/2026', 'P-1', 'AMOXICILLINE 500MG 10*10 CAPS', 1, 5000, 5000]], 0, map, { locationId: loc, overrides: {}, excluded: new Set() })
    expect(pv2[0].isNew).toBe(true)
    expect(pv2[0].suggestId).toBe(live.find((p) => p.name.startsWith('AMOXY'))!.id)
  })
})

describe('doublons probables du catalogue', () => {
  it('regroupe les produits écrits autrement, pas les produits différents', async () => {
    const { duplicateGroups } = await import('../domain/productMatch')
    const { s, ctx } = setup()
    const units = [{ unitType: 'box' as const, factorToBaseUnit: 1, isDefaultSaleUnit: true }]
    const mk = (name: string) => S.saveProduct(s, ctx, { name, dosage: '', form: '', categoryId: s.categories[0].id, salePriceBase: 100, threshold: 0, controlled: false, barcodes: [], aliases: [], units })
    const a = mk('ERYTHROMICIN 500MG 10-10 CES'), b = mk('ERYTHROMYCINE 500MG B/10 CES'), c = mk('ERYTHROMYCINE 250MG B/10 CES'), d = mk('KETAMIN INJ'), e = mk('KETAMINE AMP INJ')
    const g = duplicateGroups([a, b, c, d, e])
    expect(g.get(a.id)).toBe(g.get(b.id))
    expect(g.get(d.id)).toBe(g.get(e.id))
    expect(g.get(a.id)).not.toBe(g.get(d.id))
    expect(g.has(c.id)).toBe(false)
  })
})

describe('inventaire guidé, seuils automatiques, marges', () => {
  const units = [{ unitType: 'box' as const, factorToBaseUnit: 100, isDefaultSaleUnit: false }, { unitType: 'blister' as const, factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit' as const, factorToBaseUnit: 1, isDefaultSaleUnit: false }]
  const mk = (s: ReturnType<typeof setup>['s'], ctx: S.Ctx, name: string, extra: Partial<S.ProductInput> = {}) =>
    S.saveProduct(s, ctx, { name, dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 0, threshold: 0, controlled: false, barcodes: [], aliases: [], units, ...extra })
  it('le comptage remplace le stock, une ligne par péremption ; « rien en rayon » remet à 0', () => {
    const { s, ctx, loc } = setup()
    const p = mk(s, ctx, 'Para')
    S.recordStockCount(s, ctx, { productId: p.id, locationId: loc, entries: [{ quantityBase: 230, expiryDate: '2028-06-30' }, { quantityBase: 100, expiryDate: '2027-01-31', batchNumber: 'L1' }] })
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(330)
    expect(s.products.find((x) => x.id === p.id)!.lastCountedAt).toBe(ctx.now)
    S.recordStockCount(s, ctx, { productId: p.id, locationId: loc, entries: [{ quantityBase: 50, expiryDate: '2028-06-30' }] })
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(50)
    S.recordStockCount(s, ctx, { productId: p.id, locationId: loc, entries: [] })
    expect(sellableQty(p.id, s.balances, s.lots, loc)).toBe(0)
    expect(() => S.recordStockCount(s, ctx, { productId: p.id, locationId: loc, entries: [{ quantityBase: 5, expiryDate: '' }] })).toThrow(/péremption/)
  })
  it('seuil = 10 jours de consommation (achats), arrondi à la plaquette', () => {
    const { s, ctx, loc } = setup()
    const p = mk(s, ctx, 'Amox')
    const today = new Date().toISOString().slice(0, 10)
    const d = S.saveInvoiceDraft(s, ctx, { supplierId: s.suppliers[0]?.id ?? S.saveSupplier(s, ctx, { name: 'G', phone: '' }).id, invoiceNumber: 'H1', invoiceDate: today, locationId: loc, declaredTotal: 0, lines: [{ productId: p.id, quantityBase: 600, purchasePriceBase: 50, expiryDate: '' }] })
    S.recordHistoricalInvoice(s, ctx, d.id, { paid: true })
    // 600 comprimés achetés sur 30 jours minimum → 20/jour → 10 jours = 200 = 20 plaquettes
    expect(S.applyAutoThresholds(s, ctx, { days: 10, onlyEmpty: true })).toBe(1)
    expect(s.products.find((x) => x.id === p.id)!.threshold).toBe(200)
  })
  it('marge : catégorie, sinon forme, sinon défaut', () => {
    const { s, ctx } = setup()
    S.updateSettings(s, ctx, { defaultMargin: 30, marginByForm: { Injectable: 25 }, marginByCategory: { [s.categories[1].id]: 40 } })
    expect(S.marginFor(s, { categoryId: s.categories[0].id, form: 'Comprimé' })).toBe(30)
    expect(S.marginFor(s, { categoryId: s.categories[0].id, form: 'Injectable' })).toBe(25)
    expect(S.marginFor(s, { categoryId: s.categories[1].id, form: 'Injectable' })).toBe(40)
    const p = mk(s, ctx, 'Genta', { form: 'Injectable', units: [{ unitType: 'box', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
    S.setPurchasePrice(s, ctx, p.id, 1000)
    expect(S.priceProductsWithoutPrice(s, ctx)).toBe(1)
    expect(s.products.find((x) => x.id === p.id)!.salePriceBase).toBe(1250)
  })
  it('« produits différents » : plus proposés comme doublons', async () => {
    const { duplicateGroups } = await import('../domain/productMatch')
    const { s, ctx } = setup()
    const a = mk(s, ctx, 'KETAMIN INJ'), b = mk(s, ctx, 'KETAMINE AMP INJ')
    expect(duplicateGroups(s.products.filter((p) => !p.deletedAt)).has(a.id)).toBe(true)
    S.markDistinct(s, ctx, [a.id, b.id])
    expect(duplicateGroups(s.products.filter((p) => !p.deletedAt)).has(a.id)).toBe(false)
  })
})

describe('seuil par molécule', () => {
  const units = [{ unitType: 'box' as const, factorToBaseUnit: 100, isDefaultSaleUnit: false }, { unitType: 'blister' as const, factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit' as const, factorToBaseUnit: 1, isDefaultSaleUnit: false }]
  const mk = (s: ReturnType<typeof setup>['s'], ctx: S.Ctx, name: string, extra: Partial<S.ProductInput> = {}) =>
    S.saveProduct(s, ctx, { name, dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 100, threshold: 0, controlled: false, barcodes: [], aliases: [], units, ...extra })
  it('principe actif proposé : marque connue, DCI mal écrite, entre parenthèses ; spécialité « (EUROP) »', async () => {
    const { guessIngredient, guessSpecialty } = await import('../domain/molecule')
    const g = (name: string) => guessIngredient({ name, dosage: '', form: '' })
    expect(g('C-XONE 1G INJ B/1 AMP')).toBe('Ceftriaxone')
    expect(g('ERYTHROMICIN 250MG 10*10 CES')).toBe('Érythromycine')
    expect(g('TANZOL (ALBENDAZOL) 400MG B/20 CES')).toBe('Albendazole')
    expect(g('PENI-V 250MG 10x10 CES')).toBe('Phénoxyméthylpénicilline')
    expect(g('VITAMINE SIROP (PHATKIN)')).toBeUndefined()
    expect(g('SERINGUE 5 CC B-100 PCE')).toBeUndefined()
    expect(guessSpecialty({ name: 'CLAMOXYL 500MG B/12CAPS (EUROP)' })).toBe(true)
    expect(guessSpecialty({ name: 'AMOXY 500MG 10 X 10 CAPS' })).toBe(false)
  })
  it('groupe = molécule + dosage + forme ; spécialité à part ; alerte sur le total du groupe seulement', async () => {
    const { moleculeGroups } = await import('../domain/molecule')
    const { s, ctx, loc } = setup()
    const a = mk(s, ctx, 'Amoxy 500mg', { activeIngredient: 'Amoxicilline', form: 'Gélule' })
    const b = mk(s, ctx, 'Amoxicilline 500 mg', { activeIngredient: 'Amoxicilline', form: 'Gélule' })
    const c = mk(s, ctx, 'Clamoxyl 500mg', { activeIngredient: 'Amoxicilline', form: 'Gélule', specialty: true })
    mk(s, ctx, 'Amoxy 250mg', { activeIngredient: 'Amoxicilline', form: 'Gélule' })
    const groups = moleculeGroups(s.products)
    const big = groups.find((g) => g.products.length === 2)!
    expect(big.products.map((p) => p.id).sort()).toEqual([a.id, b.id].sort())
    expect(groups.find((g) => g.products.some((p) => p.id === c.id))!.products).toHaveLength(1)
    // stock : 30 + 0 ; seuil individuel de b dépassé mais groupe suffisant
    S.addOpeningStock(s, ctx, { productId: a.id, quantityBase: 300, expiryDate: '2030-01-31', purchasePriceBase: 0, locationId: loc })
    S.addOpeningStock(s, ctx, { productId: b.id, quantityBase: 10, expiryDate: '2030-01-31', purchasePriceBase: 0, locationId: loc })
    s.products.find((p) => p.id === b.id)!.threshold = 50
    S.setGroupThreshold(s, ctx, big.key, 200)
    S.refreshAlerts(s, ctx)
    expect(s.notifications.some((n) => n.key === `low:${b.id}`)).toBe(false)
    expect(s.notifications.some((n) => n.key === `glow:${big.key}`)).toBe(false)
    S.setGroupThreshold(s, ctx, big.key, 400)
    S.refreshAlerts(s, ctx)
    expect(s.notifications.find((n) => n.key === `glow:${big.key}`)?.body).toMatch(/310 unités au total \(seuil 400\)/)
    // seuil manuel non écrasé par le calcul automatique ; retour à l'auto
    expect(S.applyGroupThresholds(s, ctx, 10)).toBe(0)
    expect(S.groupThreshold(s, big.key)).toBe(400)
    S.setGroupThreshold(s, ctx, big.key, null)
    expect(s.settings.groupManual).not.toContain(big.key)
  })
  it('catégorie : minimum de produits différents en stock', () => {
    const { s, ctx, loc } = setup()
    const cat = s.categories[0].id
    const a = mk(s, ctx, 'Quinine 500mg', { activeIngredient: 'Quinine' })
    mk(s, ctx, 'Quinine 500 mg cp', { activeIngredient: 'Quinine' })
    S.addOpeningStock(s, ctx, { productId: a.id, quantityBase: 10, expiryDate: '2030-01-31', purchasePriceBase: 0, locationId: loc })
    const before = S.categoryInStock(s, cat)
    S.setCategoryMin(s, ctx, cat, before + 1)
    S.refreshAlerts(s, ctx)
    expect(s.notifications.some((n) => n.key === `cat:${cat}`)).toBe(true)
  })
})

describe('état du stock (Excel)', () => {
  it('une ligne par lot : quantité en unité de vente, PAU/PAT/PVU/PVT, expiration, observation, dernière mise à jour', async () => {
    const { stockRows, STOCK_HEADERS } = await import('../data/stockExport')
    const { s, ctx, loc } = setup()
    const units = [{ unitType: 'box' as const, factorToBaseUnit: 100, isDefaultSaleUnit: false }, { unitType: 'blister' as const, factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit' as const, factorToBaseUnit: 1, isDefaultSaleUnit: false }]
    const p = S.saveProduct(s, ctx, { name: 'Paracétamol', dosage: '500 mg', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 20, threshold: 0, controlled: false, barcodes: [], aliases: [], units })
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 250, expiryDate: '2029-01-31', purchasePriceBase: 12, locationId: loc })
    s.lots.find((l) => l.productId === p.id && l.expiryDate === '2029-01-31')!.expiryDate = '2000-01-31' // lot devenu périmé depuis
    S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 100, expiryDate: '2030-01-31', purchasePriceBase: 15, locationId: loc })
    const rows = stockRows(s).rows.filter((r) => r[1] === 'Paracétamol 500 mg')
    const col = (h: string) => STOCK_HEADERS.indexOf(h)
    expect(rows).toHaveLength(2)
    const [old, fresh] = rows
    expect(old[col('Quantité')]).toBe(25)
    expect(old[col('Forme à la vente')]).toBe('plaquette de 10 comprimés')
    expect([old[col('PAU (FC)')], old[col('PAT (FC)')], old[col('PVU (FC)')], old[col('PVT (FC)')]]).toEqual([120, 3000, 200, 5000])
    expect(String(old[col('Observation')])).toMatch(/Périmé/)
    expect(fresh[col('PAU (FC)')]).toBe(150)
    expect(old[col('Dernière mise à jour')]).toBeInstanceOf(Date)
    expect(old[col('Catégorie')]).toBe(s.categories[0].name)
  })
})

describe('fiche produit par personne', () => {
  it('selon le rôle par défaut, puis selon le choix du Responsable', async () => {
    const { productFormStyle } = await import('../features/productDraft')
    expect(productFormStyle({ role: 'manager' })).toBe('classic')
    expect(productFormStyle({ role: 'operator' })).toBe('steps')
    const { s, ctx } = setup()
    S.saveUser(s, ctx, { displayName: 'Vendeur', email: 'v@example.org', role: 'operator', productForm: 'classic' })
    const u = s.users.find((x) => x.email === 'v@example.org')!
    expect(productFormStyle(u)).toBe('classic')
    S.saveUser(s, ctx, { displayName: 'Vendeur', email: 'v@example.org', role: 'operator' }, u.id)
    expect(u.productForm).toBeUndefined()
    expect(productFormStyle(u)).toBe('steps')
  })
})

describe('péremption au plus 7 ans', () => {
  it('refuse une date au-delà de aujourd’hui + 7 ans', async () => {
    const { expiryTooFar, maxExpiryISO } = await import('../domain/rules')
    expect(maxExpiryISO('2026-12-28')).toBe('2033-12-28')
    expect(maxExpiryISO('2028-02-29')).toBe('2035-02-28')
    expect(expiryTooFar('2033-12-28', '2026-12-28')).toBe('')
    expect(expiryTooFar('2033-12-29', '2026-12-28')).toMatch(/trop lointaine/)
    const { s, ctx, loc } = setup()
    const p = S.saveProduct(s, ctx, { name: 'Testine', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 10, threshold: 0, controlled: false, barcodes: [], aliases: [], units: [{ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
    const far = `${new Date().getFullYear() + 8}-01-31`
    expect(() => S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 5, expiryDate: far, purchasePriceBase: 1, locationId: loc })).toThrow(/trop lointaine/)
  })
})

describe('péremption déjà passée', () => {
  it('refusée à l’entrée du stock, acceptée le jour même', async () => {
    const { expiryPast } = await import('../domain/rules')
    expect(expiryPast('2026-12-27', '2026-12-28')).toMatch(/déjà passée/)
    expect(expiryPast('2026-12-28', '2026-12-28')).toBe('')
    const { s, ctx, loc } = setup()
    const p = S.saveProduct(s, ctx, { name: 'Passine', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 10, threshold: 0, controlled: false, barcodes: [], aliases: [], units: [{ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }] })
    expect(() => S.addOpeningStock(s, ctx, { productId: p.id, quantityBase: 5, expiryDate: '2020-01-31', purchasePriceBase: 1, locationId: loc })).toThrow(/déjà passée/)
  })
})

describe('codes QR et contrôle des codes-barres', () => {
  it('lit un QR GS1 Digital Link, un QR texte, et vérifie la clé EAN', async () => {
    const { parseGs1, productCode, validGtin, findByCode } = await import('../domain/gs1')
    const dl = parseGs1('https://id.gs1.org/01/03400930000120/10/AB12/21/XYZ?17=290331')!
    expect(dl).toMatchObject({ gtin: '03400930000120', batch: 'AB12', serial: 'XYZ', expiry: '2029-03-31' })
    expect(parseGs1('https://example.com/produit/42')).toBeNull()
    const qt = parseGs1('GTIN: 3400930000120 LOT: K7781 EXP: 03/2028')!
    expect(qt).toMatchObject({ gtin: '03400930000120', batch: 'K7781', expiry: '2028-03-31' })
    expect(productCode('https://id.gs1.org/01/03400930000120/10/AB12')).toBe('03400930000120')
    expect(findByCode([{ barcodes: ['3400930000120'] }], 'https://id.gs1.org/01/03400930000120/10/AB12')).toBeTruthy()
    expect(validGtin('3400930000120')).toBe(true)
    expect(validGtin('3400930000121')).toBe(false)
    expect(validGtin('ABC-12')).toBe(true)
  })
})
