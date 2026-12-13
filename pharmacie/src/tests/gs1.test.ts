import { describe, expect, it } from 'vitest'
import { codeKey, findByCode, parseExpiryText, parseGs1, productCode } from '../domain/gs1'

const GS = '\x1d'
describe('codes GS1 des boîtes', () => {
  it('DataMatrix avec séparateurs', () => {
    expect(parseGs1(`0103400930000120172703311012AB34${GS}21XYZ987654`)).toMatchObject({ gtin: '03400930000120', expiry: '2027-03-31', batch: '12AB34', serial: 'XYZ987654' })
    expect(parseGs1(`]d201034009300001202112345678901${GS}17280600${GS}10LOT-9`)).toMatchObject({ gtin: '03400930000120', expiry: '2028-06-30', batch: 'LOT-9', serial: '12345678901' })
  })
  it('sans séparateur final et forme lisible', () => {
    expect(parseGs1('010612345678901217290131' + '10B2207')).toMatchObject({ gtin: '06123456789012', expiry: '2029-01-31', batch: 'B2207' })
    expect(parseGs1('(01)06123456789012(17)270415(10)K33')).toMatchObject({ expiry: '2027-04-15', batch: 'K33' })
  })
  it('un EAN simple n’est pas GS1', () => {
    expect(parseGs1('6001234567890')).toBeNull()
    expect(parseGs1('https://exemple.cd')).toBeNull()
  })
  it('retrouve le produit par EAN ou par DataMatrix', () => {
    const products = [{ id: 'a', barcodes: ['6123456789012'] }, { id: 'b', barcodes: ['3400930000120'] }]
    expect(findByCode(products, `0103400930000120172703311012AB34${GS}21X1`)?.id).toBe('b')
    expect(findByCode(products, '06123456789012')?.id).toBe('a')
    expect(findByCode(products, '999')).toBeUndefined()
    expect(productCode(`0103400930000120172703311012AB34`)).toBe('03400930000120')
    expect(codeKey('03400930000120')).toBe(codeKey('3400930000120'))
  })
  it('lit une date imprimée', () => {
    expect(parseExpiryText('EXP 03/2027')).toBe('2027-03-31')
    expect(parseExpiryText('Exp.: 2028-02')).toBe('2028-02-29')
    expect(parseExpiryText('EXP: 15.06.27')).toBe('2027-06-15')
    expect(parseExpiryText('EXP NOV 2027')).toBe('2027-11-30')
    expect(parseExpiryText('12/26')).toBe('2026-12-31')
  })
})
