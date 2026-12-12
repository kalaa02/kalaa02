import { describe, expect, it } from 'vitest'
import { parseSaleQuery } from '../domain/journalText'

describe('parseSaleQuery (recherche avec quantité à la caisse)', () => {
  it.each([
    ['2 paracétamol', { text: 'paracétamol', qty: 2 }],
    ['paracetamol x3', { text: 'paracetamol', qty: 3 }],
    ["deux plaquettes d'amoxi", { text: 'amoxi', qty: 2, unit: 'blister' }],
    ['3 bte doliprane', { text: 'doliprane', qty: 3, unit: 'box' }],
    ['paracetamol 500 mg', { text: 'paracetamol 500 mg', qty: 1 }],
    ['amoxicilline 500', { text: 'amoxicilline 500', qty: 1 }],
    ['doliprane', { text: 'doliprane', qty: 1 }],
    ['2 plq para 500', { text: 'para 500', qty: 2, unit: 'blister' }],
    ['6001234567890', { text: '6001234567890', qty: 1 }],
  ])('%s', (q, want) => {
    const r = parseSaleQuery(q)
    expect({ text: r.text, qty: r.qty, ...(r.unit ? { unit: r.unit } : {}) }).toEqual(want)
  })
})
