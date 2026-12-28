import { describe, expect, it } from 'vitest'
import * as S from '../data/services'
import { createEmptyState } from '../data/seed'
import { parseBoxText, sameIngredient, suggestCategory } from '../domain/productAssist'
import { applyImport, autoMap, buildPreview, invoiceChecks, readInvoiceHeader, type Cell } from '../data/tableImport'

const setup = () => {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Resp', email: 'r@t.cd' })
  const ctx: S.Ctx = { actor: s.users[0], now: new Date().toISOString(), online: true }
  return { s, ctx, loc: s.settings.defaultSaleLocationId }
}
const units = [{ unitType: 'box' as const, factorToBaseUnit: 1, isDefaultSaleUnit: true }]

describe('aides à la saisie produit', () => {
  it('lit le texte d’une boîte', () => {
    const r = parseBoxText('AMOXICILLINE\nCapsules 500 mg\nLOT: AMX123\nEXP 08/2028\n')
    expect(r).toEqual({ name: 'AMOXICILLINE', dosage: '500 mg', expiry: '2028-08-31', batch: 'AMX123' })
    expect(parseBoxText('Paracetamol 500mg\n02-27').expiry).toBe('')
  })
  it('propose la catégorie et repère le même principe actif', () => {
    const { s, ctx } = setup()
    const anti = s.categories.find((c) => c.name === 'Antibiotiques') ?? S.saveCategory(s, ctx, { name: 'Antibiotiques', color: '#000' })
    expect(suggestCategory(s, 'Amoxicilline 500')).toBe(anti.id)
    const other = S.saveCategory(s, ctx, { name: 'Pénicillines', color: '#111' })
    const p = S.saveProduct(s, ctx, { name: 'Clamoxyl', dosage: '', form: 'Gélule', categoryId: other.id, salePriceBase: 1, threshold: 0, controlled: false, barcodes: [], aliases: [], units, activeIngredient: 'Amoxicilline' })
    expect(suggestCategory(s, 'Hiconcil', 'amoxicilline')).toBe(other.id)
    expect(sameIngredient(s, 'Amoxicilline').map((x) => x.id)).toEqual([p.id])
  })
})

describe('import Excel des factures', () => {
  const rows: Cell[][] = [
    ['Fournisseur', 'N° facture', 'Date facture', 'Produit', 'Quantité', "Prix d'achat unitaire", 'Péremption', 'Remise %', 'TVA %', 'Total facture'],
    ['Grossiste A', 'FA-1', '09/12/2026', 'Paracétamol', 10, 100, '12/2027', 5, '', 950],
    ['Grossiste A', 'FA-1', '09/12/2026', 'Ibuprofène', 10, 100, '12/2027', '', '', ''],
    ['Grossiste B', 'B-2', '10/12/2026', 'Amoxicilline', 4, 1000, '09/2027', '', 16, 4640],
  ]
  it('reconnaît les colonnes, contrôle les totaux et crée une facture par n°', () => {
    const { s, ctx, loc } = setup()
    const map = autoMap(rows[0], 'invoices')
    expect(map).toMatchObject({ discountPct: 7, vat: 8, total: 9 })
    const prev = buildPreview(s, 'invoices', rows, 0, map, { locationId: loc, overrides: {}, excluded: new Set() })
    const checks = invoiceChecks(prev)
    expect(checks.map((c) => [c.number, c.total, c.diff])).toEqual([['FA-1', 1900, -950], ['B-2', 4640, 0]])
    applyImport(s, ctx, 'invoices', prev, { locationId: loc })
    const a = s.invoices.find((i) => i.invoiceNumber === 'FA-1')!, b = s.invoices.find((i) => i.invoiceNumber === 'B-2')!
    expect(a.lines).toHaveLength(2); expect(a.discount).toBe(100); expect(a.total).toBe(1900)
    expect(b.total).toBe(4640); expect(b.lines[0].purchasePriceBase).toBe(1160)
  })
})

describe('Achat ville', () => {
  it('compare chaque jour les sorties aux factures payées par Achat ville, sans double dépense', () => {
    const { s, ctx, loc } = setup()
    const day = ctx.now.slice(0, 10)
    S.addExpense(s, ctx, { category: 'Achat ville', amount: 5000, date: day, note: 'Achat grossiste ville' })
    const p = S.saveProduct(s, ctx, { name: 'X', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 100, threshold: 0, controlled: false, barcodes: [], aliases: [], units })
    const sup = S.saveSupplier(s, ctx, { name: 'Ville', phone: '' })
    const d = S.saveInvoiceDraft(s, ctx, { supplierId: sup.id, invoiceNumber: 'V1', invoiceDate: day, locationId: loc, declaredTotal: 0, lines: [{ productId: p.id, quantityBase: 45, purchasePriceBase: 100, expiryDate: '2030-01-31' }], paidOnReceipt: 4500, paidMethod: 'Achat ville' })
    S.validateInvoice(s, ctx, d.id)
    expect(S.invoiceBalance(d)).toBe(0)
    expect(s.expenses.filter((e) => e.status === 'active')).toHaveLength(1)
    const [r] = S.cityPurchaseReport(s, day.slice(0, 7))
    expect(r).toMatchObject({ outflows: 5000, invoices: 4500, diff: -500 })
  })
})

describe('facture de grossiste (en-tête au-dessus du tableau)', () => {
  it('lit fournisseur, n°, date et net à payer, et importe en brouillon sans péremption', () => {
    const { s, ctx, loc } = setup()
    const rows: Cell[][] = [
      ['SIFA SARL'], ['Av. Kasavubu, Lubumbashi'], ['FACTURE N° 26111046164'], ['Date : 20/12/2026'], [],
      ['No.', 'LIBELLE', 'QTE', 'PU', 'PT'],
      [1, 'ABBOCATH G24 1 PCE', 2, 500, 1000],
      [2, 'AMOXICILLINE 500MG 10*10 CAPS', 2, 4000, 8000],
      ['', '', '', 'NET A PAYER', 9000],
    ]
    const h = 5
    const map = autoMap(rows[h], 'invoices')
    expect(map).toMatchObject({ name: 1, qty: 2, unitPrice: 3, amount: 4 })
    const head = readInvoiceHeader(s, rows, h, 'Facture_Sifa_26111046164.xlsx')
    expect(head).toMatchObject({ supplier: 'SIFA SARL', number: '26111046164', date: '2026-12-20', total: '9000' })
    const prev = buildPreview(s, 'invoices', rows, h, map, { locationId: loc, overrides: {}, excluded: new Set(), header: head })
    expect(prev).toHaveLength(2)
    expect(prev.every((r) => r.status !== 'error')).toBe(true)
    expect(invoiceChecks(prev)[0]).toMatchObject({ total: 9000, diff: 0 })
    const res = applyImport(s, ctx, 'invoices', prev, { locationId: loc })
    const inv = s.invoices.find((i) => i.id === res.invoiceIds![0])!
    expect(inv).toMatchObject({ status: 'draft', invoiceNumber: '26111046164', invoiceDate: '2026-12-20', declaredTotal: 9000, total: 9000 })
  })
})

describe('lecture de plusieurs faces de la boîte', () => {
  it('nom de la face principale, composition du côté, date et lot du code carré', async () => {
    const { mergeBoxReadings } = await import('../domain/productAssist')
    const faces = [
      { text: 'DOLIPRANE\n500 mg\n16 comprimés', title: 'DOLIPRANE', h: 80 },
      { text: 'Composition : Paracétamol 500 mg\nExcipients : amidon\nBoîte de 2 x 8', title: 'Excipients amidon', h: 12 },
      { text: 'LOT AB123\nEXP 05/2029', title: 'LOT', h: 10 },
    ]
    const r = mergeBoxReadings(faces, ['3400930000120', '010340093000012017290430' + '10K77'], ['Comprimé', 'Gélule', 'Sirop'])
    expect(r).toMatchObject({ name: 'DOLIPRANE', dosage: '500 mg', ingredient: 'Paracétamol', form: 'Comprimé', barcode: '3400930000120', expiry: '2029-04-30', batch: 'K77', pack: { blisters: 2, perBlister: 8 } })
    const t = mergeBoxReadings(faces.slice(0, 1).concat(faces[2]), [], [])
    expect(t).toMatchObject({ expiry: '2029-05-31', batch: 'AB123', pack: { perBox: 16 } })
  })
})
