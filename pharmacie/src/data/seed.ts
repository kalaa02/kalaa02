// Données de démonstration FICTIVES : utilisées seulement par les tests automatiques, jamais par l'application.
// L'application démarre vide (createBlankState) et récupère les données de la pharmacie à la connexion.
import type { AppState, Product, UnitType, User } from '../domain/types'
import { todayISO } from '../domain/rules'
import * as S from './services'

export const STATE_VERSION = 3

function rng(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296 }
}

const iso = (d: Date) => d.toISOString()
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000)

type P = [name: string, dosage: string, form: string, cat: string, price: number, box: number, blister: number | null, threshold: number, controlled?: boolean]

const PRODUCTS: P[] = [
  ['Paracétamol', '500 mg', 'Comprimé', 'cat_analg', 50, 100, 10, 200],
  ['Ibuprofène', '400 mg', 'Comprimé', 'cat_analg', 90, 30, 10, 90],
  ['Diclofénac', '50 mg', 'Comprimé', 'cat_analg', 70, 30, 10, 60],
  ['Tramadol', '50 mg', 'Gélule', 'cat_analg', 350, 20, 10, 40, true],
  ['Amoxicilline', '500 mg', 'Gélule', 'cat_atb', 180, 24, 12, 96],
  ['Amoxicilline + Ac. clav.', '1 g', 'Comprimé', 'cat_atb', 900, 14, 7, 42],
  ['Ciprofloxacine', '500 mg', 'Comprimé', 'cat_atb', 250, 10, 10, 30],
  ['Métronidazole', '250 mg', 'Comprimé', 'cat_atb', 60, 20, 10, 60],
  ['Cotrimoxazole', '480 mg', 'Comprimé', 'cat_atb', 45, 100, 10, 100],
  ['Artéméther + Luméfantrine', '20/120 mg', 'Comprimé', 'cat_palu', 400, 24, null, 72],
  ['Quinine', '300 mg', 'Comprimé', 'cat_palu', 150, 20, 10, 40],
  ['Sulfadoxine-Pyriméthamine', '500/25 mg', 'Comprimé', 'cat_palu', 500, 3, null, 15],
  ['Vitamine C', '500 mg', 'Comprimé', 'cat_vit', 40, 100, 10, 100],
  ['Complexe vitamine B', '—', 'Comprimé', 'cat_vit', 35, 100, 10, 100],
  ['Fer + Acide folique', '200/0,4 mg', 'Comprimé', 'cat_vit', 30, 100, 10, 100],
  ['Zinc', '20 mg', 'Comprimé dispersible', 'cat_vit', 80, 10, null, 30],
  ['SRO (sels de réhydratation)', '20,5 g', 'Sachet', 'cat_dig', 300, 20, null, 40],
  ['Oméprazole', '20 mg', 'Gélule', 'cat_dig', 120, 28, 14, 56],
  ['Lopéramide', '2 mg', 'Gélule', 'cat_dig', 100, 20, 10, 40],
  ['Mébendazole', '100 mg', 'Comprimé', 'cat_dig', 150, 6, null, 30],
  ['Amlodipine', '5 mg', 'Comprimé', 'cat_cardio', 110, 30, 10, 60],
  ['Metformine', '500 mg', 'Comprimé', 'cat_cardio', 60, 60, 10, 120],
  ['Diazépam', '5 mg', 'Comprimé', 'cat_analg', 120, 30, 10, 30, true],
  ['Savon antiseptique', '100 g', 'Pain', 'cat_hyg', 2500, 1, null, 10],
  ['Gel hydroalcoolique', '250 ml', 'Flacon', 'cat_hyg', 4500, 1, null, 8],
  ['Compresses stériles', '10x10 cm', 'Sachet', 'cat_hyg', 200, 50, null, 50],
]

export function createSeedState(): AppState {
  const rand = rng(42)
  const now = new Date()
  const start = addDays(now, -45)
  const manager: User = { id: 'u_resp', displayName: 'Responsable Démo', email: 'responsable@demo.local', role: 'manager', active: true, authProvider: 'password', createdAt: iso(start) }
  const operator: User = { id: 'u_op', displayName: 'Opérateur Démo', email: 'operateur@demo.local', role: 'operator', active: true, authProvider: 'google', createdAt: iso(start) }
  const operator2: User = { id: 'u_op2', displayName: 'Opératrice Démo', email: 'operatrice@demo.local', role: 'operator', active: true, authProvider: 'password', createdAt: iso(start) }

  const s: AppState = {
    version: STATE_VERSION,
    users: [manager, operator, operator2],
    currentUserId: null,
    categories: [
      { id: 'cat_analg', name: 'Antalgiques', color: '#16697A' },
      { id: 'cat_atb', name: 'Antibiotiques', color: '#7C3AED' },
      { id: 'cat_palu', name: 'Antipaludiques', color: '#DB2777' },
      { id: 'cat_vit', name: 'Vitamines', color: '#D97706' },
      { id: 'cat_dig', name: 'Digestif', color: '#2D6A4F' },
      { id: 'cat_cardio', name: 'Cardio-métabolique', color: '#B91C1C' },
      { id: 'cat_hyg', name: 'Hygiène', color: '#0284C7' },
    ],
    products: [],
    locations: [
      { id: 'loc_comptoir', name: 'Comptoir', type: 'counter', active: true },
      { id: 'loc_reserve', name: 'Réserve principale', type: 'storage', active: true },
      { id: 'loc_depot', name: 'Dépôt', type: 'depot', active: true },
    ],
    suppliers: [
      { id: 'sup_1', name: 'Fournisseur Démo 1 — Grossiste', phone: '+243 000 000 001', email: 'contact@fournisseur1.demo', address: 'Av. Démo 1, Lubumbashi', contactName: 'Contact Démo', active: true, createdAt: iso(start) },
      { id: 'sup_2', name: 'Fournisseur Démo 2 — Dépositaire', phone: '+243 000 000 002', address: 'Av. Démo 2, Lubumbashi', contactName: 'Contact Démo 2', active: true, createdAt: iso(start) },
      { id: 'sup_3', name: 'Fournisseur Démo 3 — Hygiène', phone: '+243 000 000 003', active: true, createdAt: iso(start) },
    ],
    lots: [], balances: [], movements: [], sales: [], customerReturns: [], invoices: [], expenses: [], cashClosures: [],
    inventories: [], notifications: [], attendance: [], priceHistory: [], auditLogs: [], syncQueue: [], processedOps: [],
    settings: {
      pharmacyName: 'Pharmacie Démo', address: 'Lubumbashi, RDC', phone: '+243 000 000 000',
      expiryAlertDays: 60, blindCount: false, operatorCanValidateInvoice: false, operatorCanSeeReports: false,
      defaultSaleLocationId: 'loc_comptoir', forecastDays: 30,
    },
    counters: { sale: 0, invoice: 0 },
  }

  const ctxAt = (d: Date, actor: User = manager): S.Ctx => ({ actor, now: iso(d), online: true })

  PRODUCTS.forEach(([name, dosage, form, cat, price, box, blister, threshold, controlled], i) => {
    const units: Product['units'] = []
    const pack = !blister && box > 1 && box <= 24 && form.startsWith('Comprimé') // boîte = traitement complet
    if (box > 1) units.push({ unitType: 'box', factorToBaseUnit: box, isDefaultSaleUnit: pack })
    if (blister) units.push({ unitType: 'blister', factorToBaseUnit: blister, isDefaultSaleUnit: true })
    units.push({ unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: !blister && !pack })
    S.saveProduct(s, ctxAt(start), {
      name, dosage, form, categoryId: cat, salePriceBase: price, threshold, controlled: !!controlled,
      barcodes: [`6${String(100000000000 + i * 7919).slice(0, 12)}`], aliases: [], units,
    })
  })
  // alias pour la recherche « tout retrouver »
  s.products[0].aliases = ['doliprane', 'efferalgan', 'fièvre']
  s.products[9].aliases = ['coartem', 'ACT', 'paludisme']
  s.products[4].aliases = ['amox', 'clamoxyl']

  // Factures fournisseurs → lots
  const invoicePlan = [
    { day: 0, sup: 'sup_1', loc: 'loc_comptoir', pay: 1 },
    { day: 1, sup: 'sup_2', loc: 'loc_reserve', pay: 0.4 },
    { day: 20, sup: 'sup_1', loc: 'loc_comptoir', pay: 0 },
    { day: 38, sup: 'sup_3', loc: 'loc_comptoir', pay: 0.5 },
  ]
  invoicePlan.forEach((plan, k) => {
    const d = addDays(start, plan.day)
    const lines = s.products
      .filter((_, i) => (plan.sup === 'sup_3' ? i >= 23 : (i + k) % (k === 1 ? 2 : 1) === 0 && i < 23))
      .map((p, i) => {
        const factor = p.units[0].factorToBaseUnit
        const target = factor === 1 && p.units.length === 1
          ? 90 + Math.floor(rand() * 60)
          : (k === 2 ? 250 : k === 1 ? 300 : 700) + Math.floor(rand() * 500)
        const scarce = k === 2 && (i === 10 || i === 20) // quelques produits volontairement tendus
        const boxes = scarce ? 0 : Math.max(1, Math.round(target / factor))
        let expiry = todayISO(addDays(now, 120 + Math.floor(rand() * 600)))
        if (k === 0 && i === 2) expiry = todayISO(addDays(now, -8)) // lot périmé
        if (k === 0 && (i === 7 || i === 12)) expiry = todayISO(addDays(now, 18 + i)) // péremption proche
        return boxes === 0 ? null : {
          productId: p.id, quantityBase: boxes * factor,
          purchasePriceBase: Math.round(p.salePriceBase * (0.62 + rand() * 0.1)),
          expiryDate: expiry, batchNumber: `L${(2600 + k * 37 + i * 13).toString(36).toUpperCase()}${i}`,
        }
      })
      .filter((l): l is NonNullable<typeof l> => l !== null)
    s.counters.invoice++
    const total = lines.reduce((a, l) => a + l.quantityBase * l.purchasePriceBase, 0)
    const inv = S.saveInvoiceDraft(s, ctxAt(d), { supplierId: plan.sup, invoiceNumber: `FD-${2026}-${String(140 + k * 11)}`, invoiceDate: todayISO(d), locationId: plan.loc, declaredTotal: total, lines })
    S.validateInvoice(s, ctxAt(d), inv.id)
    if (plan.pay > 0) S.registerPayment(s, ctxAt(addDays(d, 1)), inv.id, Math.round(inv.total * plan.pay), plan.pay === 1 ? 'Virement' : 'Espèces')
  })

  // Transfert réserve → comptoir
  const reserveLot = s.balances.find((b) => b.locationId === 'loc_reserve' && b.quantityBase > 30)
  if (reserveLot) S.transferStock(s, ctxAt(addDays(start, 5)), { lotId: reserveLot.lotId, from: 'loc_reserve', to: 'loc_comptoir', quantityBase: Math.floor(reserveLot.quantityBase / 2) })

  // Historique de ventes sur 30 jours
  const popular = [0, 0, 0, 1, 4, 4, 9, 9, 12, 13, 16, 17, 2, 5, 7, 10, 14, 18, 20, 21, 23, 24, 25, 3]
  for (let d = 30; d >= 0; d--) {
    const day = addDays(now, -d)
    const nSales = d === 0 ? 7 : 9 + Math.floor(rand() * 9) + (day.getDay() === 6 ? 5 : 0)
    for (let k = 0; k < nSales; k++) {
      const t = new Date(day)
      t.setHours(8 + Math.floor((k / nSales) * 11), Math.floor(rand() * 60), 0, 0)
      if (t > now) continue
      const nLines = 1 + Math.floor(rand() * 3)
      const lines: S.CartLine[] = []
      for (let j = 0; j < nLines; j++) {
        const p = s.products[popular[Math.floor(rand() * popular.length)]]
        if (lines.some((l) => l.productId === p.id)) continue
        const def = p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]
        const unit: UnitType = def.unitType
        const qty = unit === 'unit' ? 1 + Math.floor(rand() * 3) : 1 + Math.floor(rand() * 2)
        lines.push({ productId: p.id, unit, qty })
      }
      const actor = rand() > 0.35 ? operator : operator2
      const ok = S.previewSale(s, lines, 'loc_comptoir').every((x) => x.missing === 0)
      if (!ok) continue
      S.createSale(s, ctxAt(t, actor), { lines, locationId: 'loc_comptoir', operationId: `seed_${d}_${k}` })
    }
    // Dépenses
    if (d % 3 === 0) S.addExpense(s, ctxAt(day), { category: 'Transport', amount: 5000 + Math.floor(rand() * 10) * 1000, date: todayISO(day), note: 'Course livraison grossiste' })
    if (d % 7 === 2) S.addExpense(s, ctxAt(day), { category: 'Électricité / générateur', amount: 45000, date: todayISO(day), note: 'Carburant générateur' })
    if (d === 15) S.addExpense(s, ctxAt(day), { category: 'Loyer', amount: 650000, date: todayISO(day), note: 'Loyer mensuel' })
    if (d % 10 === 4) S.addExpense(s, ctxAt(day), { category: 'Fournitures', amount: 12000, date: todayISO(day), note: 'Sachets & papier reçus' })
    // Clôtures de caisse passées
    if (d > 0 && d <= 6) {
      const sum = S.cashSummary(s, todayISO(day))
      if (sum.theoretical < 5000) continue
      const ecart = d === 3 ? -2500 : 0
      const end = new Date(day); end.setHours(19, 30)
      S.closeCash(s, ctxAt(end), todayISO(day), sum.theoretical + ecart, ecart ? 'Erreur de rendu monnaie' : '')
    }
    // Présence
    if (d > 0 && d <= 10) {
      for (const u of [manager, operator, operator2]) {
        if (u === operator2 && d % 4 === 0) continue
        const inT = new Date(day); inT.setHours(7, 40 + Math.floor(rand() * 35))
        const outT = new Date(day); outT.setHours(18, Math.floor(rand() * 50))
        s.attendance.push({ id: `att_${d}_${u.id}`, userId: u.id, checkInAt: iso(inT), checkOutAt: iso(outT), dateKey: todayISO(day) })
      }
    }
  }
  // Un changement de prix pour illustrer l'historique
  const p0 = s.products[1]
  S.saveProduct(s, ctxAt(addDays(now, -12)), { ...p0, salePriceBase: 100 }, p0.id)

  s.attendance.sort((a, b) => b.checkInAt.localeCompare(a.checkInAt))
  s.auditLogs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  s.movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  s.sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  S.refreshAlerts(s, ctxAt(now))
  return s
}

/** Démarrage réel : aucune donnée fictive, seulement les réglages de base. */
export function createEmptyState(args: { pharmacyName: string; managerName: string; email: string }): AppState {
  const now = new Date().toISOString()
  const demo = createSeedState()
  const manager: User = { id: 'u_' + Date.now().toString(36), displayName: args.managerName, email: args.email, role: 'manager', active: true, authProvider: 'password', createdAt: now }
  return {
    ...demo,
    users: [manager], currentUserId: manager.id,
    categories: [...demo.categories, { id: 'cat_a_classer', name: 'À classer', color: '#64748B' }],
    products: [], suppliers: [], lots: [], balances: [], movements: [], sales: [], customerReturns: [], invoices: [], expenses: [],
    cashClosures: [], inventories: [], notifications: [], attendance: [], priceHistory: [], syncQueue: [], processedOps: [],
    auditLogs: [{ id: 'aud_' + Date.now(), actorId: manager.id, action: 'system.start_real_data', entityType: 'settings', entityId: '*', metadata: { pharmacyName: args.pharmacyName }, createdAt: now }],
    settings: { ...demo.settings, pharmacyName: args.pharmacyName, address: 'Lubumbashi, RDC', phone: '' },
    counters: { sale: 0, invoice: 0 },
  }
}

/** Téléphone neuf : aucun compte ni donnée. La première connexion télécharge la pharmacie en ligne. */
export function createBlankState(): AppState {
  const base = createEmptyState({ pharmacyName: '', managerName: '', email: '' })
  return { ...base, users: [], currentUserId: null, auditLogs: [] }
}
