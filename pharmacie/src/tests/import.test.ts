import { describe, expect, it } from 'vitest'
import { createEmptyState } from '../data/seed'
import { importInvoices, parseImportFile, planImport, type ImportFile } from '../data/importInvoices'
import * as S from '../data/services'
import { DomainError } from '../domain/rules'

const file: ImportFile = {
  format: 'pharmaflow-invoices/1', source: 'test',
  invoices: [
    { supplier: 'GROSSISTE A', number: 'A-0007', date: '2026-10-27', discountPct: 5, declaredTotal: 22264, paid: 22264,
      lines: [{ name: 'C-XONE 1 G INJ B/1 AMP', qty: 3, unitPrice: 3150 }, { name: 'C-XONE-S 1500 MG INJ B/1 AMP', qty: 3, unitPrice: 4662 }] },
    { supplier: 'GROSSISTE B', number: 'B-12', date: '2026-10-17', declaredTotal: 92305, paid: 50000,
      lines: [{ name: 'ARTEMETHER SUSP', qty: 20, unitPrice: 1977 }, { name: 'CEFIXIME SUSP', qty: 10, unitPrice: 1767 }, { name: 'CYPLA-4 SP', qty: 5, unitPrice: 1087 },
        { name: 'NYSTATIN GTTE', qty: 5, unitPrice: 1137 }, { name: 'NOR PLUS METRO SP', qty: 5, unitPrice: 1087 }, { name: 'QUININE GOUTTES', qty: 10, unitPrice: 1854, flag: 'à vérifier' }] },
  ],
}

function setup() {
  const s = createEmptyState({ pharmacyName: 'Test', managerName: 'Gérant', email: 'g@t.cd' })
  const ctx: S.Ctx = { actor: s.users[0], now: '2026-12-04T10:00:00.000Z', online: true }
  return { s, ctx }
}

describe('import de factures transcrites', () => {
  it('refuse un fichier au mauvais format', () => {
    expect(() => parseImportFile('{"invoices":[]}')).toThrow(DomainError)
  })
  it('crée fournisseurs, produits sans prix et brouillons, sans toucher au stock', () => {
    const { s, ctx } = setup()
    expect(planImport(s, file)).toMatchObject({ newSuppliers: ['GROSSISTE A', 'GROSSISTE B'], flaggedLines: 1 })
    const r = importInvoices(s, ctx, file, 'loc_reserve')
    expect(r).toMatchObject({ created: 2, skipped: 0, products: 8, suppliers: 2 })
    expect(s.invoices.every((i) => i.status === 'draft')).toBe(true)
    expect(s.products.every((p) => p.salePriceBase === 0)).toBe(true)
    expect(s.lots).toHaveLength(0)
    S.refreshAlerts(s, ctx)
    expect(s.notifications).toHaveLength(0) // produits jamais reçus : pas d'alerte de rupture
    // ré-import : rien n'est dupliqué
    expect(importInvoices(s, ctx, file, 'loc_reserve')).toMatchObject({ created: 0, skipped: 2, products: 0 })
  })
  it('remise répartie sur les coûts et paiement à la réception', () => {
    const { s, ctx } = setup()
    importInvoices(s, ctx, file, 'loc_reserve')
    const prince = s.invoices.find((i) => i.invoiceNumber === 'A-0007')!
    expect(prince.discount).toBe(1172)
    prince.lines.forEach((l) => (l.expiryDate = '2028-01-31'))
    S.validateInvoice(s, ctx, prince.id)
    expect(prince.total).toBe(22264)
    expect(S.invoiceBalance(prince)).toBe(0)
    const lotCost = s.lots.find((l) => l.invoiceId === prince.id)!.purchasePriceBase
    expect(lotCost).toBeCloseTo(3150 * 22264 / 23436, 1)
    const artas = s.invoices.find((i) => i.invoiceNumber === 'B-12')!
    expect(() => S.validateInvoice(s, ctx, artas.id)).toThrow(/péremption/)
    artas.lines.forEach((l) => (l.expiryDate = '2028-06-30'))
    S.validateInvoice(s, ctx, artas.id)
    expect(S.invoiceBalance(artas)).toBe(42305)
  })
  it('bloque la vente tant que le prix de vente n’est pas défini', () => {
    const { s, ctx } = setup()
    importInvoices(s, ctx, file, 'loc_comptoir')
    const inv = s.invoices[0]
    inv.lines.forEach((l) => (l.expiryDate = '2028-01-31'))
    S.validateInvoice(s, ctx, inv.id)
    const pid = inv.lines[0].productId
    const sell = () => S.createSale(s, ctx, { lines: [{ productId: pid, unit: 'box', qty: 1 }], locationId: 'loc_comptoir', operationId: 'op' + Math.random() })
    expect(sell).toThrow(/Prix de vente à définir/)
    S.setSalePrice(s, ctx, pid, 4000)
    expect(sell().total).toBe(4000)
  })
})
