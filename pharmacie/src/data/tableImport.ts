import { findByCode } from '../domain/gs1'
// Import de tableaux (Excel, CSV, copier-coller) : produits, ventes, factures fournisseurs, dépenses.
// 1. on repère la ligne d'en-tête et on associe les colonnes aux champs (modifiable par l'utilisateur) ;
// 2. chaque ligne est contrôlée et rapprochée du catalogue (aperçu, rien n'est écrit) ;
// 3. les lignes retenues passent par les services métier habituels (FEFO, audit, contrôles).
import type { AppState, Product, ProductUnit, UnitType } from '../domain/types'
import { DomainError, EXPENSE_CATEGORIES, dayOf, normalize, similarity, todayISO } from '../domain/rules'
import { uid } from '../domain/format'
import { matchProduct } from '../domain/journalText'
import { addExpense, addOpeningStock, can, createJournalSale, previewSale, saveProduct, setPurchasePrice, updateLotInfo, validateInvoice, type Ctx, type JournalLine } from './services'
import { findProductByName, guessForm, importInvoices, type ImportInvoice } from './importInvoices'

export type TableKind = 'products' | 'sales' | 'invoices' | 'expenses'
export type Cell = string | number | boolean | Date | null | undefined

export interface FieldDef { key: string; label: string; required?: boolean; synonyms: string[]; hint?: string; /** mots qui excluent la colonne */ not?: string[] }

const NOT_DATE = ['peremption', 'expiration', 'exp', 'dlu', 'perime']
const F = (key: string, label: string, synonyms: string[], extra: Partial<FieldDef> = {}): FieldDef => ({ key, label, synonyms, ...extra })

export const KINDS: Record<TableKind, { label: string; text: string; fields: FieldDef[] }> = {
  products: {
    label: 'Produits', text: 'Catalogue : nom, prix de vente, conditionnement, code-barres, stock actuel et sa date de péremption (une ligne par date si plusieurs).',
    fields: [
      F('name', 'Produit', ['produit', 'designation', 'article', 'libelle', 'nom', 'medicament', 'nom du produit', 'description', 'item'], { required: true }),
      F('dosage', 'Dosage', ['dosage', 'dose']),
      F('form', 'Forme', ['forme', 'presentation']),
      F('category', 'Catégorie', ['categorie', 'famille', 'rayon', 'classe']),
      F('price', 'Prix de vente', ['prix de vente', 'pv', 'prix vente', 'prix public', 'prix', 'p v', 'tarif'], { not: ['achat', 'revient'] }),
      F('saleUnit', 'Vendu à la', ['vendu a la', 'unite de vente', 'unite', 'conditionnement'], { hint: 'boîte, plaquette ou unité', not: ['par', 'stock'] }),
      F('perBox', 'Unités par boîte', ['unites par boite', 'par boite', 'comprimes par boite', 'nb par boite', 'contenance', 'qte par boite']),
      F('perBlister', 'Unités par plaquette', ['unites par plaquette', 'par plaquette', 'comprimes par plaquette']),
      F('barcode', 'Code-barres', ['code barre', 'code barres', 'codebarre', 'ean', 'gtin', 'code']),
      F('threshold', "Seuil d'alerte", ['seuil', 'stock minimum', 'stock mini', 'alerte', 'stock min']),
      F('stockQty', 'Stock actuel', ['stock actuel', 'stock', 'quantite en stock', 'qte stock', 'quantite', 'qte'], { not: ['minimum', 'mini', 'min', 'seuil', 'compte', 'unite'] }),
      F('stockUnit', 'Stock compté en', ['unite du stock', 'stock en', 'compte en']),
      F('expiry', 'Péremption', ['peremption', 'date de peremption', 'expiration', 'date exp', 'exp', 'dlu', 'perime le']),
      F('cost', "Prix d'achat", ["prix d'achat", 'prix achat', 'pa', 'cout', 'prix de revient', 'p a']),
    ],
  },
  sales: {
    label: 'Ventes', text: 'Ventes faites hors application : date, produit, quantité, montant.',
    fields: [
      F('date', 'Date', ['date', 'jour', 'date de vente', 'date vente'], { required: true, not: NOT_DATE }),
      F('name', 'Produit', ['produit', 'designation', 'article', 'libelle', 'nom', 'medicament', 'description', 'item'], { required: true }),
      F('qty', 'Quantité', ['quantite', 'qte', 'nombre', 'nb', 'qty', 'quantite vendue']),
      F('unit', 'Unité', ['unite', 'unite de vente', 'conditionnement'], { hint: 'boîte, plaquette ou unité', not: ['par'] }),
      F('amount', 'Montant', ['montant', 'total', 'montant total', 'prix total', 'recette', 'somme', 'montant ligne']),
      F('unitPrice', 'Prix unitaire', ['prix unitaire', 'pu', 'prix', 'p u'], { not: ['achat'] }),
    ],
  },
  invoices: {
    label: 'Factures (entrées)', text: 'Achats fournisseurs : une ligne par produit facturé. Arrivent en brouillon à vérifier.',
    fields: [
      F('supplier', 'Fournisseur', ['fournisseur', 'grossiste', 'supplier', 'vendeur'], { required: true }),
      F('number', 'N° facture', ['n facture', 'numero facture', 'no facture', 'facture', 'num facture', 'invoice', 'reference', 'ref']),
      F('date', 'Date facture', ['date facture', 'date', 'date de facture', 'jour'], { not: NOT_DATE }),
      F('name', 'Produit', ['produit', 'designation', 'article', 'libelle', 'nom', 'medicament', 'description', 'item'], { required: true }),
      F('qty', 'Quantité', ['quantite', 'qte', 'nombre', 'nb', 'qty', 'quantite livree'], { required: true }),
      F('unitPrice', "Prix d'achat unitaire", ['prix unitaire', 'pu', "prix d'achat", 'prix achat', 'prix', 'p u', 'pa']),
      F('amount', 'Montant ligne', ['montant', 'total', 'montant total', 'prix total', 'total ligne']),
      F('expiry', 'Péremption', ['peremption', 'date de peremption', 'expiration', 'date exp', 'exp', 'dlu']),
      F('batch', 'N° de lot', ['lot', 'n lot', 'numero de lot', 'batch', 'no lot']),
    ],
  },
  expenses: {
    label: 'Dépenses (sorties caisse)', text: 'Sorties de caisse : date, montant, motif, catégorie.',
    fields: [
      F('date', 'Date', ['date', 'jour'], { required: true, not: NOT_DATE }),
      F('amount', 'Montant', ['montant', 'somme', 'total', 'sortie', 'depense', 'montant sortie'], { required: true }),
      F('note', 'Motif', ['motif', 'libelle', 'description', 'objet', 'designation', 'detail', 'details', 'raison', 'beneficiaire']),
      F('category', 'Catégorie', ['categorie', 'rubrique', 'type', 'nature', 'poste']),
    ],
  },
}

// ---------- Lecture des valeurs ----------
const key = (v: unknown) => normalize(String(v ?? '')).replace(/[^a-z0-9']+/g, ' ').trim()
export const cellText = (v: Cell) => (v instanceof Date ? v.toISOString().slice(0, 10) : v == null ? '' : String(v).trim())

/** « 1 234,50 FC », « 1.234,50 », « 1,234.50 », « 12,5 », 1500 → nombre (NaN si vide/illisible) */
export function parseAmount(v: Cell): number {
  if (typeof v === 'number') return v
  let t = cellText(v).replace(/[\s  ]/g, '').replace(/(fc|cdf|f|fr|\$|usd)$/i, '')
  if (!t) return NaN
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(t)) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '')
  else t = t.replace(',', '.')
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN
}

const pad = (n: number) => String(n).padStart(2, '0')
const lastDay = (y: number, m: number) => new Date(y, m, 0).getDate()

/** Dates : cellule Excel, numéro de série Excel, « 25/12/2026 », « 25-12-26 », « 2026-12-25 », « 12/2027 » (fin de mois). */
export function parseDate(v: Cell): string | undefined {
  if (v instanceof Date) return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  if (typeof v === 'number') {
    if (v < 20000 || v > 80000) return undefined
    const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5)
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  }
  const t = cellText(v)
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
  if (m) return valid(+m[1], +m[2], +m[3])
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/)
  if (m) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1])
  m = t.match(/^(\d{1,2})[-/.](\d{2,4})$/)
  if (m) { const y = m[2].length === 2 ? 2000 + +m[2] : +m[2]; return valid(y, +m[1], lastDay(y, +m[1])) }
  if (/^\d{5}$/.test(t)) return parseDate(Number(t))
  return undefined
}
function valid(y: number, m: number, d: number) {
  if (m < 1 || m > 12 || d < 1 || d > lastDay(y, m) || y < 2000 || y > 2100) return undefined
  return `${y}-${pad(m)}-${pad(d)}`
}

export function parseUnit(v: Cell): UnitType | undefined {
  const t = key(v)
  if (!t) return undefined
  if (/^(boite|boites|bte|btes|bt|box|carton|b)$/.test(t)) return 'box'
  if (/^(plaquette|plaquettes|plq|plaq|blister|pl|strip)$/.test(t)) return 'blister'
  if (/^(unite|unites|u|comprime|comprimes|cp|cps|gelule|gelules|flacon|flacons|fl|tube|tubes|ampoule|ampoules|amp|sachet|sachets|piece|pieces|pce|pot|ovule|suppositoire|cés|ces)$/.test(t)) return 'unit'
  return undefined
}

// ---------- En-têtes et correspondance des colonnes ----------
function headerScore(h: string, f: FieldDef): number {
  const k = key(h)
  if (!k) return 0
  if (f.not?.some((w) => (` ${k} `).includes(` ${w} `))) return 0
  let best = 0
  for (const syn of f.synonyms) {
    if (k === syn) best = Math.max(best, 100 + syn.length)
    else if (syn.length >= 3 && (` ${k} `).includes(` ${syn} `)) best = Math.max(best, 50 + syn.length)
    else if (syn.length >= 5 && k.startsWith(syn)) best = Math.max(best, 40 + syn.length)
  }
  return best
}

/** Ligne d'en-tête : parmi les 15 premières, celle qui ressemble le plus aux noms de colonnes attendus. */
export function findHeaderRow(rows: Cell[][], kind: TableKind): number {
  let best = 0, bestScore = -1
  rows.slice(0, 15).forEach((r, i) => {
    const sc = r.reduce<number>((a, c) => a + (typeof c === 'string' && KINDS[kind].fields.some((f) => headerScore(c, f) > 0) ? 1 : 0), 0)
    if (sc > bestScore) { best = i; bestScore = sc }
  })
  return bestScore > 0 ? best : 0
}

export type Mapping = Record<string, number | undefined>

export function autoMap(headers: Cell[], kind: TableKind): Mapping {
  const pairs: { f: string; c: number; sc: number }[] = []
  for (const f of KINDS[kind].fields) headers.forEach((h, c) => { const sc = headerScore(cellText(h), f); if (sc) pairs.push({ f: f.key, c, sc }) })
  pairs.sort((a, b) => b.sc - a.sc)
  const map: Mapping = {}; const used = new Set<number>()
  for (const p of pairs) if (map[p.f] === undefined && !used.has(p.c)) { map[p.f] = p.c; used.add(p.c) }
  return map
}

/** Détecte le type de tableau d'après ses colonnes (pour pré-sélectionner le bon onglet). */
export function guessKind(headers: Cell[], preferred?: TableKind): TableKind | undefined {
  const m = (kind: TableKind) => autoMap(headers, kind)
  const fits = (kind: TableKind) => KINDS[kind].fields.every((f) => !f.required || m(kind)[f.key] !== undefined)
  if (preferred && fits(preferred)) return preferred
  if (fits('invoices')) return 'invoices'
  const sales = m('sales'), exp = m('expenses')
  if (fits('sales') && (sales.qty !== undefined || sales.amount !== undefined)) return 'sales'
  if (fits('expenses') && exp.note !== undefined) return 'expenses'
  if (fits('products')) return 'products'
  return undefined
}

// ---------- Aperçu ----------
export type RowStatus = 'ok' | 'warn' | 'error'
export interface PreviewRow {
  line: number // numéro de ligne dans le tableau (comme dans Excel)
  status: RowStatus
  messages: string[]
  include: boolean
  /** produit rapproché (ventes, factures) ou à mettre à jour (produits) */
  productId?: string
  /** « nouveau » : sera créé (produits, factures) */
  isNew?: boolean
  matchScore?: number
  v: Record<string, Cell>
  // valeurs interprétées
  date?: string; qty?: number; unit?: UnitType; amount?: number; unitPrice?: number; expiry?: string
}

export interface PreviewOptions { locationId: string; overrides: Record<number, string | null>; excluded: Set<number> }

export function buildPreview(s: AppState, kind: TableKind, rows: Cell[][], headerRow: number, map: Mapping, opts: PreviewOptions): PreviewRow[] {
  const today = todayISO()
  const out: PreviewRow[] = []
  rows.slice(headerRow + 1).forEach((r, i) => {
    const v: Record<string, Cell> = {}
    for (const f of KINDS[kind].fields) { const c = map[f.key]; v[f.key] = c === undefined ? undefined : r[c] }
    if (Object.values(v).every((x) => cellText(x) === '')) return
    const line = headerRow + i + 2
    const row: PreviewRow = { line, status: 'ok', messages: [], include: !opts.excluded.has(line), v }
    const err = (m: string) => { row.status = 'error'; row.messages.push(m) }
    const warn = (m: string) => { if (row.status === 'ok') row.status = 'warn'; row.messages.push(m) }
    const name = cellText(v.name)
    // Les lignes « Total » des tableaux ne sont pas des articles
    if (/^(sous[- ]?)?total\b/i.test(name) || /^(sous[- ]?)?total\b/i.test(cellText(v.note))) return

    if (kind === 'products') {
      if (!name) err('Nom du produit manquant.')
      const code = cellText(v.barcode).replace(/\.0$/, '')
      const existing = (code && findByCode(s.products, code)) || (name ? findProductByName(s, name) : undefined)
      const ov = opts.overrides[line]
      if (ov === null) row.isNew = true
      else if (ov) row.productId = ov
      else if (existing) row.productId = existing.id
      else row.isNew = true
      const price = parseAmount(v.price)
      if (cellText(v.price) && !(price >= 0)) err(`Prix illisible : « ${cellText(v.price)} ».`)
      row.unitPrice = price >= 0 ? price : undefined
      const sq = parseAmount(v.stockQty)
      if (cellText(v.stockQty)) {
        if (!(sq >= 0) || !Number.isInteger(sq)) err(`Stock illisible : « ${cellText(v.stockQty)} ».`)
        else if (sq > 0) {
          row.qty = sq
          row.expiry = parseDate(v.expiry)
          if (!row.expiry) err('Stock indiqué sans date de péremption valide.')
          if (row.productId) warn('Produit existant : ce stock sera AJOUTÉ au stock déjà enregistré.')
        }
      }
      // Produit existant, date sans quantité : on corrige la péremption de son stock
      if (row.productId && !row.qty && cellText(v.expiry)) {
        row.expiry = parseDate(v.expiry)
        const lots = activeLotsOf(s, row.productId)
        if (!row.expiry) err(`Date de péremption illisible : « ${cellText(v.expiry)} ».`)
        else if (lots.length === 1) { if (lots[0].expiryDate !== row.expiry) warn(`Péremption du stock changée : ${lots[0].expiryDate.split('-').reverse().join('/')} → ${row.expiry.split('-').reverse().join('/')}.`) }
        else if (lots.length > 1) warn('Plusieurs lots en stock : date non appliquée (modifiez-la dans la fiche produit → Péremptions).')
        else warn('Aucun stock : la date sera utilisée seulement si une quantité est indiquée.')
      }
      if (cellText(v.saleUnit) && !parseUnit(v.saleUnit)) warn(`Unité « ${cellText(v.saleUnit)} » non reconnue : unité par défaut utilisée.`)
      if (row.productId && !row.isNew) row.messages.unshift('Mise à jour du produit existant.')
      if (!(price > 0) && row.isNew) warn('Sans prix de vente : le produit ne pourra pas être vendu.')
    }

    if (kind === 'sales' || kind === 'invoices') {
      if (!name) err('Produit manquant.')
      const ov = opts.overrides[line]
      if (ov) { row.productId = ov; row.matchScore = 1 }
      else if (ov === null && kind === 'invoices') row.isNew = true
      else if (name) {
        const exact = findProductByName(s, name)
        const m = exact ? { product: exact, score: 1 } : matchProduct(s.products, name)
        if (m.product && m.score >= 0.85) { row.productId = m.product.id; row.matchScore = m.score }
        else if (m.product && m.score >= 0.6) { row.productId = m.product.id; row.matchScore = m.score; warn(`Rapproché de « ${m.product.name} » : vérifiez.`) }
        else if (kind === 'invoices') row.isNew = true
        else err('Produit introuvable au catalogue : choisissez-le.')
      }
      const p = row.productId ? s.products.find((x) => x.id === row.productId) : undefined
      row.qty = cellText(v.qty) ? parseAmount(v.qty) : kind === 'sales' ? 1 : NaN
      if (!(row.qty! > 0) || !Number.isInteger(row.qty)) err(`Quantité invalide : « ${cellText(v.qty)} ».`)
      row.unit = parseUnit(v.unit)
      if (p && row.unit && !p.units.some((u) => u.unitType === row.unit)) { warn(`« ${p.name} » ne se vend pas à la ${cellText(v.unit)} : unité par défaut utilisée.`); row.unit = undefined }
      const amount = parseAmount(v.amount), pu = parseAmount(v.unitPrice)
      row.amount = amount > 0 ? amount : pu > 0 && row.qty! > 0 ? Math.round(pu * row.qty! * 100) / 100 : undefined
      row.unitPrice = pu > 0 ? pu : amount > 0 && row.qty! > 0 ? Math.round((amount / row.qty!) * 10000) / 10000 : undefined
      // Ligne gratuite (bonus fournisseur) : prix 0 écrit explicitement.
      if (kind === 'invoices' && row.unitPrice === undefined && pu === 0 && !(amount > 0)) { row.unitPrice = 0; row.amount = 0; warn('Ligne gratuite (prix 0).') }
      if (amount > 0 && pu > 0 && Math.abs(pu * row.qty! - amount) > Math.max(1, amount * 0.01)) warn(`Quantité × prix (${Math.round(pu * row.qty!)}) ≠ montant (${amount}).`)
      if (kind === 'invoices') {
        if (!cellText(v.supplier)) err('Fournisseur manquant.')
        row.date = parseDate(v.date) ?? today
        if (cellText(v.date) && !parseDate(v.date)) warn(`Date illisible « ${cellText(v.date)} » : date du jour utilisée.`)
        if (!(row.unitPrice! >= 0) || row.unitPrice === undefined) err("Prix d'achat manquant (prix unitaire ou montant).")
        row.expiry = parseDate(v.expiry)
        if (!row.expiry) warn('Sans date de péremption : à compléter avant validation.')
        if (row.isNew) row.messages.unshift('Nouveau produit (prix de vente à définir).')
      } else {
        row.date = parseDate(v.date)
        if (!row.date) err(`Date illisible : « ${cellText(v.date)} ».`)
        else if (row.date > today) err('Date dans le futur.')
        else if (s.cashClosures.some((c) => c.date === row.date)) err('Caisse de ce jour déjà clôturée.')
        if (p && !row.amount) {
          const unit = row.unit ?? (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).unitType
          const cat = Math.round(p.salePriceBase * (p.units.find((u) => u.unitType === unit)?.factorToBaseUnit ?? 1))
          if (cat > 0 && row.qty! > 0) { row.amount = cat * row.qty!; warn('Montant absent : prix du catalogue utilisé.') }
          else err('Montant absent et produit sans prix.')
        }
      }
    }

    if (kind === 'expenses') {
      row.date = parseDate(v.date)
      if (!row.date) err(`Date illisible : « ${cellText(v.date)} ».`)
      else if (row.date > today) err('Date dans le futur.')
      else if (s.cashClosures.some((c) => c.date === row.date)) err('Caisse de ce jour déjà clôturée.')
      row.amount = parseAmount(v.amount)
      if (!(row.amount > 0)) err(`Montant invalide : « ${cellText(v.amount)} ».`)
      const note = cellText(v.note) || cellText(v.category)
      if (!note) err('Motif manquant.')
      if (row.date && row.amount > 0 && s.expenses.some((e) => e.status === 'active' && e.date === row.date && e.amount === row.amount && normalize(e.note) === normalize(note)))
        { warn('Déjà enregistrée (même date, montant et motif) : ignorée.'); row.include = false }
    }
    if (row.status === 'error') row.include = false
    out.push(row)
  })

  // Produits : un même nouveau produit sur plusieurs lignes = un produit, un lot par date
  if (kind === 'products') {
    const first = new Map<string, number>()
    for (const r of out) {
      if (!r.isNew || !r.include) continue
      const k = normalize(`${cellText(r.v.name)} ${cellText(r.v.dosage)}`)
      const f = first.get(k)
      if (f === undefined) first.set(k, r.line)
      else { r.messages = r.messages.filter((m) => !m.startsWith('Nouveau produit')); r.messages.unshift(`Même produit que la ligne ${f} : stock ajouté avec cette autre date de péremption.`) }
    }
  }

  // Ventes : contrôle du stock par journée (FEFO), comme à la caisse
  if (kind === 'sales') {
    for (const [, group] of groupBy(out.filter((r) => r.include && r.productId), (r) => r.date!)) {
      try {
        const pv = previewSale(s, group.map((r) => ({ productId: r.productId!, unit: unitFor(s, r), qty: r.qty! })), opts.locationId)
        pv.forEach((x, k) => { if (x.missing > 0) { const r = group[k]; if (r.status === 'ok') r.status = 'warn'; r.messages.push('Stock insuffisant : vente hors stock (Responsable).') } })
      } catch { /* déjà signalé ligne par ligne */ }
    }
    for (const [date, group] of groupBy(out.filter((r) => r.include), (r) => r.date!)) {
      const total = group.reduce((a, r) => a + (r.amount ?? 0), 0)
      if (s.sales.some((x) => x.source === 'import' && x.status === 'validated' && dayOf(x.createdAt) === date && Math.abs(x.total - total) < 1))
        group.forEach((r) => { r.status = r.status === 'error' ? 'error' : 'warn'; r.messages.push('Une vente importée identique existe déjà pour ce jour.') })
    }
  }
  return out
}

function groupBy<T>(list: T[], k: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const x of list) { const g = k(x); m.set(g, [...(m.get(g) ?? []), x]) }
  return m
}
const unitFor = (s: AppState, r: PreviewRow): UnitType => {
  const p = s.products.find((x) => x.id === r.productId)!
  return r.unit && p.units.some((u) => u.unitType === r.unit) ? r.unit : (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).unitType
}

// ---------- Application ----------
export interface ImportResult { lines: number; created: number; updated: number; skipped: number; detail: string[]; invoiceIds?: string[] }

/** Conditionnement d'un produit importé d'après « unités par boîte / par plaquette ». */
function unitsFrom(perBox: number, perBlister: number, saleUnit?: UnitType): ProductUnit[] {
  let list: [UnitType, number][]
  if (perBox > 0 && perBlister > 0 && perBox % perBlister === 0 && perBox > perBlister) list = [['box', perBox], ['blister', perBlister], ['unit', 1]]
  else if (perBox > 1) list = [['box', perBox], ['unit', 1]]
  else list = [[saleUnit === 'box' ? 'box' : 'unit', 1]]
  const def = saleUnit && list.some(([t]) => t === saleUnit) ? saleUnit : list.length === 3 ? 'blister' : list[0][0]
  return list.map(([unitType, factorToBaseUnit]) => ({ unitType, factorToBaseUnit, isDefaultSaleUnit: unitType === def }))
}

export function applyImport(s: AppState, ctx: Ctx, kind: TableKind, rows: PreviewRow[], opts: { locationId: string; autoValidate?: boolean }): ImportResult {
  const rs = rows.filter((r) => r.include && r.status !== 'error')
  if (!rs.length) throw new DomainError('VALIDATION_ERROR', 'Aucune ligne à importer.')
  const res: ImportResult = { lines: rs.length, created: 0, updated: 0, skipped: 0, detail: [] }

  if (kind === 'products') {
    const catByName = (n: string) => {
      const k = normalize(n)
      if (!k) return s.categories.find((c) => c.name === 'À classer' && !c.archived)?.id ?? s.categories.find((c) => !c.archived)?.id ?? s.categories[0].id
      let c = s.categories.find((x) => normalize(x.name) === k) ?? s.categories.find((x) => similarity(normalize(x.name), k) > 0.8)
      if (!c) { c = { id: uid('cat_'), name: n.trim(), color: '#64748B' }; s.categories.push(c) }
      if (c.archived) c.archived = false
      return c.id
    }
    const createdHere = new Map<string, Product>()
    for (const r of rs) {
      const v = r.v
      const code = cellText(v.barcode).replace(/\.0$/, '')
      const saleUnit = parseUnit(v.saleUnit)
      let p: Product
      const sameKey = normalize(`${cellText(v.name)} ${cellText(v.dosage)}`)
      const again = r.isNew ? createdHere.get(sameKey) : undefined
      if (again) {
        // même produit sur plusieurs lignes (une par date de péremption) : un seul produit, plusieurs lots
        p = again
      } else if (r.productId && !r.isNew) {
        const ex = s.products.find((x) => x.id === r.productId)!
        const unit = saleUnit && ex.units.some((u) => u.unitType === saleUnit) ? saleUnit : (ex.units.find((u) => u.isDefaultSaleUnit) ?? ex.units[0]).unitType
        const factor = ex.units.find((u) => u.unitType === unit)!.factorToBaseUnit
        p = saveProduct(s, ctx, {
          name: ex.name, dosage: cellText(v.dosage) || ex.dosage, form: cellText(v.form) || ex.form, categoryId: cellText(v.category) ? catByName(cellText(v.category)) : ex.categoryId,
          salePriceBase: r.unitPrice !== undefined && cellText(v.price) ? r.unitPrice / factor : ex.salePriceBase,
          threshold: cellText(v.threshold) ? Math.max(0, parseAmount(v.threshold) || 0) * factor : ex.threshold,
          controlled: ex.controlled, barcodes: code && !ex.barcodes.includes(code) ? [...ex.barcodes, code] : ex.barcodes, aliases: ex.aliases, units: ex.units,
        }, ex.id)
        res.updated++
      } else {
        const units = unitsFrom(parseAmount(v.perBox) || 0, parseAmount(v.perBlister) || 0, saleUnit)
        const def = units.find((u) => u.isDefaultSaleUnit)!
        const name = cellText(v.name)
        p = saveProduct(s, ctx, {
          name, dosage: cellText(v.dosage), form: cellText(v.form) || guessForm(name), categoryId: catByName(cellText(v.category)),
          salePriceBase: (r.unitPrice ?? 0) / def.factorToBaseUnit, threshold: Math.max(0, parseAmount(v.threshold) || 0) * def.factorToBaseUnit,
          controlled: false, barcodes: code && !s.products.some((x) => x.barcodes.includes(code)) ? [code] : [], aliases: [], units,
        })
        createdHere.set(sameKey, p)
        res.created++
      }
      if (!r.isNew && !r.qty && r.expiry) {
        const lots = activeLotsOf(s, p.id)
        if (lots.length === 1 && lots[0].expiryDate !== r.expiry) { updateLotInfo(s, ctx, lots[0].id, { expiryDate: r.expiry }); res.detail.push(`${p.name} : péremption mise au ${r.expiry.split('-').reverse().join('/')}.`) }
      }
      if (r.qty && r.qty > 0 && r.expiry && !r.isNew && !again && !can(s, ctx.actor, 'stock.adjust')) {
        res.skipped++; res.detail.push(`${p.name} : stock non ajouté (produit existant : droit « Corriger le stock » nécessaire).`)
      } else if (r.qty && r.qty > 0 && r.expiry) {
        const su = parseUnit(v.stockUnit)
        const unit = su && p.units.some((u) => u.unitType === su) ? su : p.units.some((u) => u.unitType === 'box') ? 'box' : p.units[0].unitType
        const factor = p.units.find((u) => u.unitType === unit)!.factorToBaseUnit
        const cost = parseAmount(v.cost)
        addOpeningStock(s, ctx, { productId: p.id, quantityBase: r.qty * factor, expiryDate: r.expiry, purchasePriceBase: cost > 0 ? cost / factor : 0, locationId: opts.locationId })
      }
      // Prix d'achat : gardé comme prix de référence (marge, réquisition), même sans stock importé
      const cost = parseAmount(v.cost)
      if (cost > 0 && can(s, ctx.actor, 'catalog.edit')) {
        const su = parseUnit(v.stockUnit)
        const unit = su && p.units.some((u) => u.unitType === su) ? su : p.units.some((u) => u.unitType === 'box') ? 'box' : p.units[0].unitType
        const base = Math.round((cost / p.units.find((u) => u.unitType === unit)!.factorToBaseUnit) * 100) / 100
        if (p.purchasePriceBase !== base) setPurchasePrice(s, ctx, p.id, base)
      }
    }
    res.detail.push(`${res.created} produit(s) créé(s), ${res.updated} mis à jour.`)
  }

  if (kind === 'sales') {
    for (const [date, group] of [...groupBy(rs, (r) => r.date!)].sort(([a], [b]) => a.localeCompare(b))) {
      const lines: JournalLine[] = group.map((r) => ({ productId: r.productId!, unit: unitFor(s, r), qty: r.qty!, amount: r.amount!, rawText: cellText(r.v.name) }))
      const sale = createJournalSale(s, ctx, { date, lines, locationId: opts.locationId, operationId: uid('op_imp_'), source: 'import' })
      res.created++
      res.detail.push(`${date.split('-').reverse().join('/')} : ${sale.number}, ${lines.length} ligne(s), ${Math.round(sale.total).toLocaleString('fr-FR')} FC`)
    }
  }

  if (kind === 'invoices') {
    const invs = new Map<string, ImportInvoice>()
    for (const r of rs) {
      const supplier = cellText(r.v.supplier)
      const number = cellText(r.v.number).replace(/\.0$/, '') || `IMP-${r.date!.replace(/-/g, '')}`
      const k = `${normalize(supplier)}|${number}`
      if (!invs.has(k)) invs.set(k, { supplier, number, date: r.date!, lines: [], declaredTotal: null })
      const p = r.productId ? s.products.find((x) => x.id === r.productId) : undefined
      // Quantités converties dans l'unité de base du produit (ex. 2 boîtes de 30 → 60 unités)
      const factor = p && r.unit ? p.units.find((u) => u.unitType === r.unit)?.factorToBaseUnit ?? 1 : 1
      invs.get(k)!.lines.push({ name: cellText(r.v.name), qty: r.qty! * factor, unitPrice: Math.round((r.unitPrice! / factor) * 10000) / 10000, productId: r.isNew ? undefined : r.productId, expiryDate: r.expiry, batch: cellText(r.v.batch) || undefined })
    }
    const out = importInvoices(s, ctx, { format: 'pharmaflow-invoices/1', source: 'tableau', invoices: [...invs.values()] }, opts.locationId)
    res.created = out.created; res.skipped = out.skipped; res.invoiceIds = out.ids
    res.detail.push(`${out.created} facture(s) en brouillon${out.products ? `, ${out.products} nouveau(x) produit(s)` : ''}${out.suppliers ? `, ${out.suppliers} nouveau(x) fournisseur(s)` : ''}.`)
    if (out.skipped) res.detail.push(`${out.skipped} facture(s) déjà présente(s), ignorée(s).`)
    if (opts.autoValidate) {
      let ok = 0
      for (const id of out.ids) {
        const inv = s.invoices.find((x) => x.id === id)!
        if (inv.lines.every((l) => l.expiryDate)) { validateInvoice(s, ctx, id); ok++ }
      }
      res.detail.push(ok ? `${ok} facture(s) complète(s) validée(s) : stock mis à jour.` : 'Aucune facture complète à valider (dates de péremption manquantes).')
    }
  }

  if (kind === 'expenses') {
    for (const r of rs) {
      const cat = cellText(r.v.category)
      const category = EXPENSE_CATEGORIES.find((c) => normalize(c) === normalize(cat)) ?? EXPENSE_CATEGORIES.find((c) => cat && normalize(c).includes(normalize(cat).split(' ')[0])) ?? 'Divers'
      addExpense(s, ctx, { category, amount: r.amount!, date: r.date!, note: cellText(r.v.note) || cat })
      res.created++
    }
    res.detail.push(`${res.created} dépense(s) enregistrée(s), ${Math.round(rs.reduce((a, r) => a + r.amount!, 0)).toLocaleString('fr-FR')} FC.`)
  }
  return res
}

// ---------- Modèles à télécharger ----------
export const TEMPLATES: Record<TableKind, { headers: string[]; rows: (string | number)[][] }> = {
  products: {
    headers: ['Produit', 'Dosage', 'Forme', 'Catégorie', 'Prix de vente', 'Vendu à la', 'Unités par boîte', 'Unités par plaquette', 'Code-barres', 'Stock actuel', 'Stock compté en', 'Péremption', "Prix d'achat"],
    rows: [
      ['Paracétamol', '500 mg', 'Comprimé', 'Antalgiques', 500, 'plaquette', 100, 10, '', 5, 'boîte', '31/12/2027', 3500],
      ['Paracétamol', '500 mg', 'Comprimé', 'Antalgiques', 500, 'plaquette', 100, 10, '', 3, 'boîte', '30/06/2028', 3500],
      ['Sirop contre la toux', '125 ml', 'Sirop', '', 4500, 'unité', '', '', '', 12, 'unité', '06/2027', 3000],
    ],
  },
  sales: {
    headers: ['Date', 'Produit', 'Quantité', 'Unité', 'Montant'],
    rows: [['10/12/2026', 'Paracétamol 500 mg', 2, 'plaquette', 1000], ['10/12/2026', 'Sirop contre la toux', 1, 'unité', 4500]],
  },
  invoices: {
    headers: ['Fournisseur', 'N° facture', 'Date facture', 'Produit', 'Quantité', "Prix d'achat unitaire", 'Montant ligne', 'Péremption', 'N° de lot'],
    rows: [['Grossiste A', 'FA-001', '09/12/2026', 'Paracétamol 500 mg', 10, 3500, 35000, '31/12/2027', 'L123'], ['Grossiste A', 'FA-001', '09/12/2026', 'Sirop contre la toux', 6, 3000, 18000, '06/2027', '']],
  },
  expenses: {
    headers: ['Date', 'Montant', 'Motif', 'Catégorie'],
    rows: [['10/12/2026', 15000, 'Carburant générateur', 'Électricité / générateur'], ['10/12/2026', 3000, 'Transport livraison', 'Transport']],
  },
}

/** Lots actifs (non archivés) ayant du stock. */
function activeLotsOf(s: AppState, productId: string) {
  return s.lots.filter((l) => l.productId === productId && l.status === 'active' && s.balances.some((b) => b.lotId === l.id && b.quantityBase > 0))
}
