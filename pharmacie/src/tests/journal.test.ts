import { describe, expect, it } from 'vitest'
import { matchProduct, parseJournal, parseJournalLine } from '../domain/journalText'
import { createSeedState } from '../data/seed'
import * as S from '../data/services'
import { salesByDay } from '../data/selectors'

describe('lecture du cahier de caisse', () => {
  it('comprend les formats courants', () => {
    expect(parseJournalLine('Paracetamol 500 2 plq 1000')).toMatchObject({ name: 'Paracetamol 500', qty: 2, amount: 1000, unitHint: 'blister' })
    expect(parseJournalLine('2 Amoxi 3000')).toMatchObject({ name: 'Amoxi', qty: 2, amount: 3000 })
    expect(parseJournalLine('Doliprane x2 = 2 500 F')).toMatchObject({ name: 'Doliprane', qty: 2, amount: 2500 })
    expect(parseJournalLine('Coartem 1bte 6.000')).toMatchObject({ name: 'Coartem', qty: 1, amount: 6000, unitHint: 'box' })
    expect(parseJournalLine('Vitamine C 1500')).toMatchObject({ name: 'Vitamine C', qty: 1, amount: 1500 })
    expect(parseJournalLine('Vitamine C 1500')!.confidence).toBeLessThan(0.75) // quantité supposée
    // confusions de lecture : « plg » pour plq, « ! » pour 1, « I1700 » pour 11700
    expect(parseJournalLine('Paracetamol 2 plg 1000')).toMatchObject({ qty: 2, unitHint: 'blister' })
    expect(parseJournalLine('Metronidazole ! bte 3000')).toMatchObject({ name: 'Metronidazole', qty: 1, amount: 3000, unitHint: 'box' })
    expect(parseJournal('Total I1700').declaredTotal).toBe(11700)
    expect(parseJournal('Total} 1 1700').declaredTotal).toBe(11700)
    expect(parseJournal('TOTAL : 45 500 F').declaredTotal).toBe(45500)
    expect(parseJournalLine('Quinine-4 pla 2000')).toMatchObject({ name: 'Quinine', qty: 4, unitHint: 'blister' })
    expect(parseJournalLine('Metronidazole-! bte 3000')).toMatchObject({ name: 'Metronidazole', qty: 1 })
  })
  it('repère la date et le total de la page', () => {
    const r = parseJournal('Lundi 07/12/2026\nParacetamol 2 plq 1000\n3 Amoxi 4500\nTotal : 5 500')
    expect(r.date).toBe('2026-12-07')
    expect(r.declaredTotal).toBe(5500)
    expect(r.lines).toHaveLength(2)
  })
  it('rapproche les abréviations du catalogue', () => {
    const s = createSeedState()
    const amox = s.products.find((p) => /amoxicilline/i.test(p.name))!
    expect(matchProduct(s.products, 'Amoxi').product?.id).toBe(amox.id)
  })
})

describe('enregistrement du cahier', () => {
  const setup = () => {
    const s = createSeedState()
    const ctx: S.Ctx = { actor: s.users[0], now: new Date().toISOString(), online: true }
    return { s, ctx }
  }
  it('crée une vente datée du jour du cahier, au montant écrit, et sort le stock', () => {
    const { s, ctx } = setup()
    const d = new Date(Date.now() - 2 * 86400000)
    const date = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
    s.cashClosures = s.cashClosures.filter((c) => c.date !== date)
    const p = s.products.find((x) => S.previewSale(s, [{ productId: x.id, unit: 'unit', qty: 3 }], 'loc_comptoir')[0].missing === 0)!
    const before = s.balances.filter((b) => b.productId === p.id && b.locationId === 'loc_comptoir').reduce((a, b) => a + b.quantityBase, 0)
    const dayBefore = salesByDay(s, 5).find((x) => x.date === date)!.total
    const sale = S.createJournalSale(s, ctx, { date, locationId: 'loc_comptoir', operationId: 'j1', declaredTotal: 1234,
      lines: [{ productId: p.id, unit: 'unit', qty: 3, amount: 1234, rawText: 'Para 3 1234' }] })
    expect(sale).toMatchObject({ source: 'journal', total: 1234 })
    expect(s.balances.filter((b) => b.productId === p.id && b.locationId === 'loc_comptoir').reduce((a, b) => a + b.quantityBase, 0)).toBe(before - 3)
    expect(salesByDay(s, 5).find((x) => x.date === date)!.total).toBe(dayBefore + 1234)
    expect(() => S.createJournalSale(s, ctx, { date, locationId: 'loc_comptoir', operationId: 'j1', lines: [{ productId: p.id, unit: 'unit', qty: 1, amount: 100 }] })).toThrow(/déjà/)
  })
  it('refuse un jour déjà clôturé et une ligne sans produit', () => {
    const { s, ctx } = setup()
    const closed = s.cashClosures[0]
    expect(() => S.createJournalSale(s, ctx, { date: closed.date, locationId: 'loc_comptoir', operationId: 'j2', lines: [{ productId: s.products[0].id, unit: 'unit', qty: 1, amount: 100 }] })).toThrow(/clôturée/)
    expect(() => S.createJournalSale(s, ctx, { date: closed.date.slice(0, 8) + '01', locationId: 'loc_comptoir', operationId: 'j3', lines: [{ productId: '', unit: 'unit', qty: 1, amount: 100, rawText: 'illisible' }] })).toThrow()
  })
})
