import { describe, expect, test } from 'vitest'
import { detectDate, detectNumber, detectTotal, parseLine, parseNumber, textToInvoices } from '../domain/invoiceText'

describe("Lecture du texte d'une facture", () => {
  test('nombres aux formats des factures', () => {
    expect(parseNumber('1,346.000')).toBe(1346)
    expect(parseNumber('6.894.000')).toBe(6894)
    expect(parseNumber('3,150.00')).toBe(3150)
    expect(parseNumber('1 581,12')).toBe(1581.12)
    expect(parseNumber('30,237.500')).toBe(30237.5)
  })
  test('ligne Sifa : n° | libellé | qté | PU | PT', () => {
    expect(parseLine('3 | BUSCOPAN 10AMPS INJ   3 | 1,438.000 | 4,314.000')).toMatchObject({ qty: 3, unitPrice: 1438, total: 4314, name: 'BUSCOPAN 10AMPS INJ' })
  })
  test('ligne Medico : qté en tête', () => {
    expect(parseLine('2 AMOXY 500MG 10 X 10 CAPS 4,823.000 9,646.000')).toMatchObject({ qty: 2, unitPrice: 4823, name: 'AMOXY 500MG 10 X 10 CAPS' })
  })
  test('quantité illisible déduite du total', () => {
    expect(parseLine('CIMETIDINE 200MG 10 AMP INJ  «| _1,085.000   1,085.000')).toMatchObject({ qty: 1, unitPrice: 1085, derived: true })
  })
  test('en-têtes : numéro, date, total', () => {
    expect(detectNumber('Facture: INV/C/LP9/26/000123 11/30/2026')).toBe('INV/C/LP9/26/000123')
    expect(detectNumber('Facture No. : 10000000042')).toBe('10000000042')
    expect(detectNumber('POS TRANSACTION\nAB12CD34')).toBe('AB12CD34')
    expect(detectDate('Ticket 11/30/2026 3:05:16 PM')).toBe('2026-11-30')
    expect(detectDate('Date : 01/12/2026 14:42:26')).toBe('2026-12-01')
    expect(detectDate('Issued Nov 26, 2026')).toBe('2026-11-26')
    expect(detectTotal('Net a payer CDF : 62,015.000')).toBe(62015)
  })
  test('ticket de caisse : nom puis chiffres, et page de suite rattachée', () => {
    const p1 = 'Bienvenue chez GROSSISTE A\nFacture: INV/C/LP9/26/000007 10/27/2026 4:37:50 PM\nC-XONE 1 G INJ B/1 AMP (I)\n3 3,000.00 9,000.00\nTotal A Payer Fc 19950.00'
    const p2 = 'C-XONE-S 1500 MG INJ B/1 AMP (I)\n3 4,000.00 12,000.00'
    const [inv, ...rest] = textToInvoices([p1, p2], ['Grossiste A'])
    expect(rest).toHaveLength(0)
    expect(inv).toMatchObject({ supplier: 'Grossiste A', number: 'INV/C/LP9/26/000007', date: '2026-10-27', declaredTotal: 19950, pages: [1, 2] })
    expect(inv.lines.map((l) => [l.name, l.qty])).toEqual([['C-XONE 1 G INJ B/1 AMP (I)', 3], ['C-XONE-S 1500 MG INJ B/1 AMP (I)', 3]])
  })
})
