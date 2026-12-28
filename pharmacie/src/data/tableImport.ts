import { guessIngredient, guessSpecialty } from '../domain/molecule'
import { findByCode } from '../domain/gs1'
// Import de tableaux (Excel, CSV, copier-coller) : produits, ventes, factures fournisseurs, dépenses.
// 1. on repère la ligne d'en-tête et on associe les colonnes aux champs (modifiable par l'utilisateur) ;
// 2. chaque ligne est contrôlée et rapprochée du catalogue (aperçu, rien n'est écrit) ;
// 3. les lignes retenues passent par les services métier habituels (FEFO, audit, contrôles).
import type { AppState, Product, ProductUnit, UnitType } from '../domain/types'
import { DomainError, EXPENSE_CATEGORIES, dayOf, normalize, similarity, todayISO } from '../domain/rules'
import { uid } from '../domain/format'
import { matchProduct } from '../domain/journalText'
import { suggestCategory } from '../domain/productAssist'
import { addExpense, addOpeningStock, can, createJournalSale, previewSale, saveProduct, saveSupplier, setDiscountPrice, setPurchasePrice, updateLotInfo, validateInvoice, recordHistoricalInvoice, marginFor, type Ctx, type JournalLine } from './services'
import { findProductByName, guessForm, importInvoices, resolveProduct, type ImportInvoice } from './importInvoices'
import { analyzeName, compareNames, FORM_LABEL, priceWithMargin, unitsFromName, type NameInfo } from '../domain/productMatch'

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
      F('ingredient', 'Principe actif', ['principe actif', 'dci', 'molecule', 'substance active', 'generique']),
      F('dosage', 'Dosage', ['dosage', 'dose']),
      F('form', 'Forme', ['forme', 'presentation']),
      F('category', 'Catégorie', ['categorie', 'famille', 'rayon', 'classe']),
      F('price', 'Prix de vente', ['prix de vente', 'pv', 'prix vente', 'prix public', 'prix', 'p v', 'tarif'], { not: ['achat', 'revient', 'reduit', 'rabais', 'remise'] }),
      F('discount', 'Prix réduit', ['prix reduit', 'prix au rabais', 'prix rabais', 'prix remise', 'prix promo']),
      F('saleUnit', 'Vendu à la', ['vendu a la', 'unite de vente', 'unite', 'conditionnement'], { hint: 'boîte, plaquette ou unité', not: ['par', 'stock'] }),
      F('perBox', 'Unités par boîte', ['unites par boite', 'par boite', 'comprimes par boite', 'nb par boite', 'contenance', 'qte par boite']),
      F('perBlister', 'Unités par plaquette', ['unites par plaquette', 'par plaquette', 'comprimes par plaquette']),
      F('barcode', 'Code-barres', ['code barre', 'code barres', 'codebarre', 'ean', 'gtin', 'code']),
      F('threshold', "Seuil d'alerte", ['seuil', 'stock minimum', 'stock mini', 'alerte', 'stock min']),
      F('stockQty', 'Stock actuel', ['stock actuel', 'stock', 'quantite en stock', 'qte stock', 'quantite', 'qte'], { not: ['minimum', 'mini', 'min', 'seuil', 'compte', 'unite'] }),
      F('stockUnit', 'Stock compté en', ['unite du stock', 'stock en', 'compte en']),
      F('expiry', 'Péremption', ['peremption', 'date de peremption', 'expiration', 'date exp', 'exp', 'dlu', 'perime le']),
      F('cost', "Prix d'achat", ["prix d'achat", 'prix achat', 'dernier pa', 'dernier prix d achat', 'pa', 'cout', 'prix de revient', 'p a']),
      F('depot', 'Dépôt', ['depot', 'depot de provenance', 'provenance', 'dernier fournisseur', 'fournisseur', 'grossiste']),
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
      F('supplier', 'Fournisseur', ['fournisseur', 'grossiste', 'supplier', 'vendeur'], { hint: 'sinon lu en haut de la facture' }),
      F('number', 'N° facture', ['n facture', 'numero facture', 'no facture', 'facture', 'num facture', 'invoice', 'reference', 'ref']),
      F('date', 'Date facture', ['date facture', 'date', 'date de facture', 'jour'], { not: NOT_DATE }),
      F('name', 'Produit', ['produit', 'designation', 'article', 'libelle', 'nom', 'medicament', 'description', 'item'], { required: true }),
      F('qty', 'Quantité', ['quantite', 'qte', 'nombre', 'nb', 'qty', 'quantite livree'], { required: true }),
      F('unitPrice', "Prix d'achat unitaire", ['prix unitaire', 'pu', "prix d'achat", 'prix achat', 'prix', 'p u', 'pa']),
      F('amount', 'Montant ligne', ['montant', 'total', 'montant total', 'prix total', 'total ligne', 'montant ligne', 'pt', 'p t', 'mt', 'valeur'], { not: ['facture', 'ttc', 'payer', 'remise', 'tva'] }),
      F('expiry', 'Péremption', ['peremption', 'date de peremption', 'expiration', 'date exp', 'exp', 'dlu']),
      F('batch', 'N° de lot', ['lot', 'n lot', 'numero de lot', 'batch', 'no lot']),
      F('discountPct', 'Remise %', ['remise pct', 'pct remise', 'taux remise', 'taux de remise', 'remise en pct', 'pourcentage remise', 'remise pourcentage'], { hint: 'par facture' }),
      F('discountAmount', 'Remise (FC)', ['remise', 'montant remise', 'remise fc', 'remise montant', 'escompte'], { not: ['pct', 'taux', 'pourcentage'], hint: 'par facture' }),
      F('vat', 'TVA %', ['tva', 'tva pct', 'taux tva', 'taux de tva', 'tva en pct'], { not: ['montant'], hint: 'par facture' }),
      F('total', 'Total facture', ['total facture', 'net a payer', 'montant facture', 'total net', 'total ttc', 'net facture', 'montant a payer'], { hint: 'par facture, pour contrôle' }),
      F('note', 'Note', ['note', 'notes', 'remarque', 'observation', 'commentaire'], { hint: '« Remise 5 % » y est reconnue' }),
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
const key = (v: unknown) => normalize(String(v ?? '')).replace(/%/g, ' pct ').replace(/[^a-z0-9']+/g, ' ').trim()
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
  const inv = m('invoices'), sales = m('sales'), exp = m('expenses')
  if (fits('invoices') && inv.supplier !== undefined) return 'invoices'
  // sans colonne Fournisseur : une colonne Date fait penser à des ventes, sinon PU / PT à une facture de grossiste
  if (fits('sales') && sales.date !== undefined && (sales.qty !== undefined || sales.amount !== undefined)) return 'sales'
  if (fits('invoices') && (inv.unitPrice !== undefined || inv.amount !== undefined)) return 'invoices'
  if (fits('sales') && (sales.qty !== undefined || sales.amount !== undefined)) return 'sales'
  if (fits('expenses') && exp.note !== undefined) return 'expenses'
  if (fits('products')) return 'products'
  return undefined
}

// ---------- Aperçu ----------
export type RowStatus = 'ok' | 'warn' | 'error'
export interface PreviewRow {
  /** feuille Excel d'origine (import de plusieurs feuilles) */
  sheet?: string
  line: number // numéro de ligne dans le tableau (comme dans Excel)
  status: RowStatus
  messages: string[]
  include: boolean
  /** produit rapproché (ventes, factures) ou à mettre à jour (produits) */
  productId?: string
  /** « nouveau » : sera créé (produits, factures) */
  isNew?: boolean
  matchScore?: number
  /** produit du catalogue qui ressemble (doublon probable) : à confirmer */
  suggestId?: string
  v: Record<string, Cell>
  // valeurs interprétées
  date?: string; qty?: number; unit?: UnitType; amount?: number; unitPrice?: number; expiry?: string
}

/** En-tête d'une facture de grossiste (fournisseur, n°, date, total…) quand ces informations ne sont pas en colonnes. */
export interface InvoiceHeader { supplier: string; number: string; date: string; total: string; discountPct: string; discount: string; vat: string }
export interface PreviewOptions { locationId: string; overrides: Record<number, string | null>; excluded: Set<number>; header?: InvoiceHeader }

/**
 * Lit l'en-tête d'une facture exportée par un grossiste : lignes au-dessus du tableau (fournisseur, « Facture N° … », date)
 * et lignes de pied (« Net à payer », « Remise », « TVA »), avec le nom du fichier en secours (ex. « Facture_Sifa_26111046164.xlsx »).
 */
export function readInvoiceHeader(s: AppState, rows: Cell[][], headerRow: number, fileName = ''): InvoiceHeader {
  const top = rows.slice(0, headerRow)
  const topCells = top.flat().map(cellText).filter(Boolean)
  const topText = topCells.join(' \n ')
  const base = fileName.replace(/\.[a-z0-9]+$/i, '')
  const h: InvoiceHeader = { supplier: '', number: '', date: '', total: '', discountPct: '', discount: '', vat: '' }
  // N° de facture
  const num = topText.match(/(?:facture|invoice|fact\.?|bon de livraison|bl)\s*(?:n[°ºo]\.?|num[ée]ro|no\.?)?\s*[:#]?\s*([A-Z]{0,4}[-/]?\d[\w\-/]{3,})/i)
    ?? topText.match(/\bn[°º]\s*[:#]?\s*([A-Z]{0,4}[-/]?\d[\w\-/]{3,})/i)
  h.number = num?.[1] ?? base.match(/(\d{5,})/)?.[1] ?? ''
  // Date : première date lisible en haut
  for (const c of top.flat()) {
    const t = cellText(c)
    if (c instanceof Date || /\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/.test(t)) { const d = parseDate(c instanceof Date ? c : (t.match(/\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/)?.[0] ?? t)); if (d) { h.date = d; break } }
  }
  // Fournisseur : un fournisseur connu cité en haut ou dans le nom du fichier, sinon le nom du fichier, sinon la première ligne
  const hay = normalize(`${topText} ${base.replace(/[_-]+/g, ' ')}`)
  const known = s.suppliers.filter((x) => x.name.trim().length >= 3).find((x) => hay.includes(normalize(x.name)) || normalize(x.name).split(/\s+/).some((w) => w.length >= 4 && new RegExp(`\\b${w}\\b`).test(hay)))
  const fromFile = base.replace(/^(facture|invoice|fact|bl)[\s_-]*/i, '').replace(/[\s_-]*\d{4,}.*$/, '').replace(/[_-]+/g, ' ').trim()
  const firstLine = topCells.find((t) => /\p{L}{3,}/u.test(t) && !/facture|invoice|date|client|tel|t[ée]l[ée]phone|adresse|page|n[°º]/i.test(t)) ?? ''
  const fileOk = fromFile && /\p{L}{2,}/u.test(fromFile)
  h.supplier = known?.name ?? (fileOk && firstLine && normalize(firstLine).includes(normalize(fromFile)) ? firstLine : fileOk ? fromFile.toUpperCase() : firstLine)
  // Pied de facture : total, remise, TVA (libellé dans une cellule, montant plus à droite)
  for (const r of rows.slice(headerRow + 1)) {
    const cells = r.map(cellText)
    cells.forEach((t, i) => {
      const k = normalize(t)
      if (!k || k.length > 40) return
      const val = cells.slice(i + 1).map((x) => parseAmount(x)).find((n) => Number.isFinite(n) && n > 0)
      const pct = t.match(/(\d+(?:[.,]\d+)?)\s*%/)?.[1]
      if (/net a payer|total (net|ttc|general|facture)|montant (net|a payer)|^net$/.test(k) && val) h.total = String(val)
      else if (/^total$/.test(k) && val && !h.total) h.total = String(val)
      else if (/remise|escompte|ristourne/.test(k)) { if (pct) h.discountPct = pct.replace(',', '.'); else if (val && val < 100 && cells.slice(i + 1).some((x) => x.includes('%'))) h.discountPct = String(val); else if (val) h.discount = String(val) }
      else if (/\btva\b/.test(k)) { if (pct) h.vat = pct.replace(',', '.'); else if (val && val <= 30) h.vat = String(val) }
    })
  }
  return h
}

export function buildPreview(s: AppState, kind: TableKind, rows: Cell[][], headerRow: number, map: Mapping, opts: PreviewOptions): PreviewRow[] {
  const today = todayISO()
  const cache = new Map<string, NameInfo>()
  // nouveaux produits déjà vus dans ce fichier : un même produit écrit autrement n'est créé qu'une fois
  const fresh: { info: NameInfo; line: number; name: string }[] = []
  const freshCheck = (row: PreviewRow, name: string, warn: (m: string) => void) => {
    const info = analyzeName(name)
    const twin = fresh.find((f) => normalize(f.name) !== normalize(name) && compareNames(info, f.info) === 'sure')
    const near = twin ? undefined : fresh.find((f) => normalize(f.name) !== normalize(name) && compareNames(info, f.info) === 'maybe')
    if (twin) row.messages.push(`Même produit que la ligne ${twin.line % 100000} (« ${twin.name} ») : un seul produit créé.`)
    else if (near) warn(`Ressemble à la ligne ${near.line % 100000} (« ${near.name} ») : créé à part ; fusionnez-les ensuite si c'est le même produit.`)
    if (!fresh.some((f) => normalize(f.name) === normalize(name))) fresh.push({ info, line: row.line, name })
  }
  const out: PreviewRow[] = []
  rows.slice(headerRow + 1).forEach((r, i) => {
    const v: Record<string, Cell> = {}
    for (const f of KINDS[kind].fields) { const c = map[f.key]; v[f.key] = c === undefined ? undefined : r[c] }
    // Facture : fournisseur, n°, date, total… pris dans l'en-tête quand ils ne sont pas dans une colonne
    if (kind === 'invoices' && opts.header && cellText(v.name) && map.number === undefined) {
      const hd = opts.header
      const fill = (k: string, val: string) => { if (val && cellText(v[k]) === '') v[k] = val }
      fill('supplier', hd.supplier); fill('number', hd.number); fill('date', hd.date ? hd.date.split('-').reverse().join('/') : ''); fill('total', hd.total)
      fill('discountPct', hd.discountPct); fill('discountAmount', hd.discount); fill('vat', hd.vat)
    }
    if (Object.values(v).every((x) => cellText(x) === '')) return
    const line = headerRow + i + 2
    const row: PreviewRow = { line, status: 'ok', messages: [], include: !opts.excluded.has(line), v }
    const err = (m: string) => { row.status = 'error'; row.messages.push(m) }
    const warn = (m: string) => { if (row.status === 'ok') row.status = 'warn'; row.messages.push(m) }
    const name = cellText(v.name)
    // Les lignes « Total » des tableaux ne sont pas des articles
    if (/^(sous[- ]?)?total\b/i.test(name) || /^(sous[- ]?)?total\b/i.test(cellText(v.note))) return
    // Pied de facture (Net à payer, Remise, TVA…) : pas de désignation ni de quantité
    if ((kind === 'invoices' || kind === 'sales') && !name && !cellText(v.qty)) return

    if (kind === 'products') {
      if (!name) err('Nom du produit manquant.')
      const code = cellText(v.barcode).replace(/\.0$/, '')
      const found = code && findByCode(s.products, code) ? { product: findByCode(s.products, code)!, level: 'exact' as const } : name ? resolveProduct(s, `${name} ${cellText(v.dosage)}`.trim(), cache) : {}
      const existing = found.product && found.level !== 'maybe' ? found.product : undefined
      const ov = opts.overrides[line]
      if (ov === null) row.isNew = true
      else if (ov) row.productId = ov
      else if (existing) { row.productId = existing.id; if (found.level === 'sure') row.messages.push(`Même produit que « ${existing.name} » (écrit autrement) : mis à jour, pas de doublon.`) }
      else {
        row.isNew = true
        if (found.product) { row.suggestId = found.product.id; warn(`Ressemble à « ${found.product.name} » : même produit ? Sinon il sera créé.`) }
        else if (name) freshCheck(row, `${name} ${cellText(v.dosage)}`.trim(), warn)
      }
      const price = parseAmount(v.price)
      if (cellText(v.price) && !(price >= 0)) err(`Prix illisible : « ${cellText(v.price)} ».`)
      row.unitPrice = price >= 0 ? price : undefined
      const sq = parseAmount(v.stockQty)
      if (cellText(v.stockQty)) {
        if (!(sq >= 0) || !Number.isInteger(sq)) err(`Stock illisible : « ${cellText(v.stockQty)} ».`)
        else if (sq > 0) {
          row.qty = sq
          row.expiry = parseDate(v.expiry)
          if (!row.expiry) warn('Sans date de péremption : produit enregistré, stock non ajouté (à saisir ensuite avec sa date).')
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
      else if (name && kind === 'invoices') {
        const r = resolveProduct(s, name, cache)
        if (r.product && r.level === 'exact') { row.productId = r.product.id; row.matchScore = 1 }
        else if (r.product && r.level === 'sure') { row.productId = r.product.id; row.matchScore = 0.95; row.messages.push(`Même produit que « ${r.product.name} » (écrit autrement) : regroupé.`) }
        else {
          row.isNew = true
          if (r.product) { row.suggestId = r.product.id; warn(`Ressemble à « ${r.product.name} » : même produit ? Sinon il sera créé.`) }
          else freshCheck(row, name, warn)
        }
      }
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
      if (amount > 0 && pu > 0 && Math.abs(pu * row.qty! - amount) > Math.max(1, amount * 0.01)) {
        // le montant de la ligne fait le total de la facture : c'est lui qui compte, le prix unitaire en est déduit
        if (kind === 'invoices' && row.qty! > 0) { row.unitPrice = Math.round((amount / row.qty!) * 10000) / 10000; warn(`Quantité × prix (${Math.round(pu * row.qty!)}) ≠ montant (${amount}) : prix unitaire corrigé à ${Math.round(row.unitPrice)} d'après le montant. Vérifiez.`) }
        else warn(`Quantité × prix (${Math.round(pu * row.qty!)}) ≠ montant (${amount}).`)
      }
      if (kind === 'invoices') {
        if (!cellText(v.supplier)) err('Fournisseur manquant : indiquez-le dans « En-tête de la facture ».')
        row.date = parseDate(v.date) ?? today
        if (cellText(v.date) && !parseDate(v.date)) warn(`Date illisible « ${cellText(v.date)} » : date du jour utilisée.`)
        if (!(row.unitPrice! >= 0) || row.unitPrice === undefined) err("Prix d'achat manquant (prix unitaire ou montant).")
        row.expiry = parseDate(v.expiry)
        if (!row.expiry) row.messages.push('Sans date de péremption (à compléter seulement si le stock entre).')
        if (row.isNew) row.messages.unshift('Nouveau produit.')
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

/** Factures importées : brouillon à vérifier, historique sans stock, ou validées avec entrée en stock. */
export type InvoiceImportMode = 'draft' | 'history' | 'stock'
export interface ApplyOptions {
  locationId: string
  /** ancien réglage : équivaut à mode 'stock' */
  autoValidate?: boolean
  mode?: InvoiceImportMode
  /** factures d'historique déjà payées */
  paid?: boolean
  /** prix de vente des nouveaux produits = prix d'achat + marge (%) */
  marginPct?: number
}

export function applyImport(s: AppState, ctx: Ctx, kind: TableKind, rows: PreviewRow[], opts: ApplyOptions): ImportResult {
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
      // même produit écrit autrement plus haut dans le fichier : pas de doublon
      const again = r.isNew ? createdHere.get(sameKey) ?? [...createdHere.values()].find((x) => compareNames(analyzeName(`${cellText(v.name)} ${cellText(v.dosage)}`), analyzeName(`${x.name} ${x.dosage}`)) === 'sure') : undefined
      if (again && normalize(again.name) !== normalize(cellText(v.name)) && !again.aliases.some((a) => normalize(a) === normalize(cellText(v.name)))) again.aliases.push(cellText(v.name))
      if (again) {
        // même produit sur plusieurs lignes (une par date de péremption) : un seul produit, plusieurs lots
        p = again
      } else if (r.productId && !r.isNew) {
        const ex = s.products.find((x) => x.id === r.productId)!
        const unit = saleUnit && ex.units.some((u) => u.unitType === saleUnit) ? saleUnit : (ex.units.find((u) => u.isDefaultSaleUnit) ?? ex.units[0]).unitType
        const factor = ex.units.find((u) => u.unitType === unit)!.factorToBaseUnit
        const raw = cellText(v.name)
        const aliases = raw && normalize(raw) !== normalize(ex.name) && !ex.aliases.some((a) => normalize(a) === normalize(raw)) ? [...ex.aliases, raw] : ex.aliases
        p = saveProduct(s, ctx, {
          name: ex.name, dosage: cellText(v.dosage) || ex.dosage, form: cellText(v.form) || ex.form, categoryId: cellText(v.category) ? catByName(cellText(v.category)) : ex.categoryId,
          salePriceBase: r.unitPrice !== undefined && cellText(v.price) ? r.unitPrice / factor : ex.salePriceBase,
          threshold: cellText(v.threshold) ? Math.max(0, parseAmount(v.threshold) || 0) * factor : ex.threshold,
          controlled: ex.controlled, barcodes: code && !ex.barcodes.includes(code) ? [...ex.barcodes, code] : ex.barcodes, aliases, units: ex.units,
        }, ex.id)
        res.updated++
      } else {
        const name = cellText(v.name)
        // conditionnement et forme lus dans le nom quand les colonnes sont vides (« AMOXY 500MG 10 X 10 CAPS »)
        const info = analyzeName(`${name} ${cellText(v.dosage)}`)
        const fromName = !(parseAmount(v.perBox) > 0) && !(parseAmount(v.perBlister) > 0) && !saleUnit ? unitsFromName(info) : undefined
        const units = fromName?.units ?? unitsFrom(parseAmount(v.perBox) || 0, parseAmount(v.perBlister) || 0, saleUnit)
        const def = units.find((u) => u.isDefaultSaleUnit)!
        // sans prix de vente : prix d'achat + marge (prix d'achat compté par boîte sauf unité indiquée)
        const cost = parseAmount(v.cost)
        const su = parseUnit(v.stockUnit)
        const costBase = cost > 0 ? cost / (units.find((u) => u.unitType === (su && units.some((x) => x.unitType === su) ? su : units.some((x) => x.unitType === 'box') ? 'box' : units[0].unitType))!.factorToBaseUnit) : 0
        const saleBase = r.unitPrice ? r.unitPrice / def.factorToBaseUnit : opts.marginPct && costBase > 0 ? priceWithMargin(costBase * def.factorToBaseUnit, marginFor(s, { categoryId: catByName(cellText(v.category)), form: cellText(v.form) || FORM_LABEL[info.form] || guessForm(name) }, opts.marginPct)) / def.factorToBaseUnit : 0
        p = saveProduct(s, ctx, {
          name, dosage: cellText(v.dosage), form: cellText(v.form) || FORM_LABEL[info.form] || guessForm(name), categoryId: catByName(cellText(v.category)),
          salePriceBase: saleBase, threshold: Math.max(0, parseAmount(v.threshold) || 0) * def.factorToBaseUnit,
          controlled: false, barcodes: code && !s.products.some((x) => x.barcodes.includes(code)) ? [code] : [], aliases: [], units,
          unitName: fromName?.unitName, activeIngredient: guessIngredient({ name, dosage: cellText(v.dosage), form: '' }), specialty: guessSpecialty({ name }) || undefined,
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
      // Colonnes du fichier « Saisie Excel Médicaments » : principe actif, dépôt de provenance, prix réduit
      if (cellText(v.ingredient) && can(s, ctx.actor, 'catalog.edit')) p.activeIngredient = cellText(v.ingredient)
      const depot = cellText(v.depot)
      if (depot && can(s, ctx.actor, 'catalog.edit')) {
        let sup = s.suppliers.find((x) => normalize(x.name) === normalize(depot)) ?? s.suppliers.find((x) => similarity(normalize(x.name), normalize(depot)) > 0.85)
        if (!sup) sup = saveSupplier(s, ctx, { name: depot, phone: '' })
        p.supplierId = sup.id
      }
      if (r.isNew && !cellText(v.category)) { const cid = suggestCategory(s, p.name, p.activeIngredient ?? '', p.id); if (cid) p.categoryId = cid }
      const red = parseAmount(v.discount)
      if (red > 0 && can(s, ctx.actor, 'catalog.edit')) {
        const du = (saleUnit && p.units.find((u) => u.unitType === saleUnit)) || p.units.find((u) => u.isDefaultSaleUnit) || p.units[0]
        const base = Math.round((red / du.factorToBaseUnit) * 10000) / 10000
        if (base < p.salePriceBase) setDiscountPrice(s, ctx, p.id, base)
        else res.detail.push(`${p.name} : prix réduit ignoré (pas inférieur au prix de vente).`)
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
    for (const r of [...rs].sort((a, b) => a.date!.localeCompare(b.date!) || a.line - b.line)) {
      const supplier = cellText(r.v.supplier)
      const number = cellText(r.v.number).replace(/\.0$/, '') || `IMP-${r.date!.replace(/-/g, '')}`
      const k = `${normalize(supplier)}|${number}`
      if (!invs.has(k)) invs.set(k, { supplier, number, date: r.date!, lines: [], declaredTotal: null })
      const inv = invs.get(k)!
      // Remise, TVA et total : valeurs de la facture, répétées sur chaque ligne ou écrites sur une seule
      const pct = parseAmount(r.v.discountPct) || notePct(r.v.note), disc = parseAmount(r.v.discountAmount), vat = parseAmount(r.v.vat), tot = parseAmount(r.v.total)
      if (pct > 0 && !inv.discountPct) inv.discountPct = pct < 1 ? pct * 100 : pct
      if (disc > 0 && !inv.discountAmount) inv.discountAmount = disc
      if (vat > 0 && !inv.vatPct) inv.vatPct = vat < 1 ? vat * 100 : vat
      if (tot > 0 && !inv.declaredTotal) inv.declaredTotal = tot
      const note = cellText(r.v.note)
      if (note && !notePct(r.v.note) && !(inv.notes ??= []).includes(note)) inv.notes.push(note)
      // Quantités converties dans l'unité de base du produit (ex. 2 boîtes de 30 → 60 unités) ;
      // sans unité indiquée, une facture de grossiste compte en boîtes (le plus grand conditionnement)
      invs.get(k)!.lines.push({ name: cellText(r.v.name), qty: r.qty!, unitPrice: r.unitPrice!, unit: r.unit ?? 'largest', productId: r.isNew ? undefined : r.productId, expiryDate: r.expiry, batch: cellText(r.v.batch) || undefined })
    }
    const mode: InvoiceImportMode = opts.mode ?? (opts.autoValidate ? 'stock' : 'draft')
    const before = s.products.length
    const out = importInvoices(s, ctx, { format: 'pharmaflow-invoices/1', source: 'tableau', invoices: [...invs.values()] }, opts.locationId, { marginPct: opts.marginPct })
    res.created = out.created; res.skipped = out.skipped; res.invoiceIds = out.ids
    const priced = s.products.slice(before).filter((p) => p.salePriceBase > 0).length
    res.detail.push(`${out.created} facture(s)${mode === 'draft' ? ' en brouillon' : ''}${out.products ? `, ${out.products} nouveau(x) produit(s)${priced ? ` (${priced} avec prix de vente = achat + marge)` : ''}` : ''}${out.suppliers ? `, ${out.suppliers} nouveau(x) fournisseur(s)` : ''}.`)
    if (out.skipped) res.detail.push(`${out.skipped} facture(s) déjà présente(s), ignorée(s).`)
    if (mode === 'history') {
      let ok = 0, paidTotal = 0
      const fail: string[] = []
      for (const id of out.ids) {
        try { const inv = recordHistoricalInvoice(s, ctx, id, { paid: !!opts.paid }); ok++; if (opts.paid) paidTotal += inv.total } catch (e) { fail.push(`${s.invoices.find((x) => x.id === id)?.invoiceNumber} : ${(e as Error).message}`) }
      }
      res.detail.push(`${ok} facture(s) enregistrée(s) pour l'historique, sans entrée en stock${opts.paid ? ` ; marquées payées (${Math.round(paidTotal).toLocaleString('fr-FR')} FC, sans dépense)` : ' ; à crédit (dettes fournisseurs)'}.`)
      if (fail.length) res.detail.push(`Restées en brouillon : ${fail.join(' ; ')}`)
    }
    if (mode === 'stock') {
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
    headers: ['Produit', 'Principe actif', 'Dosage', 'Forme', 'Catégorie', 'Prix de vente', 'Prix réduit', 'Vendu à la', 'Unités par boîte', 'Unités par plaquette', 'Code-barres', 'Stock actuel', 'Stock compté en', 'Péremption', "Prix d'achat", 'Dépôt'],
    rows: [
      ['Paracétamol', 'Paracétamol', '500 mg', 'Comprimé', 'Antalgiques', 500, 450, 'plaquette', 100, 10, '', 5, 'boîte', '31/12/2027', 3500, 'Grossiste A'],
      ['Paracétamol', 'Paracétamol', '500 mg', 'Comprimé', 'Antalgiques', 500, 450, 'plaquette', 100, 10, '', 3, 'boîte', '30/06/2028', 3500, 'Grossiste A'],
      ['Sirop contre la toux', 'Carbocistéine', '125 ml', 'Sirop', '', 4500, '', 'unité', '', '', '', 12, 'unité', '06/2027', 3000, ''],
    ],
  },
  sales: {
    headers: ['Date', 'Produit', 'Quantité', 'Unité', 'Montant'],
    rows: [['10/12/2026', 'Paracétamol 500 mg', 2, 'plaquette', 1000], ['10/12/2026', 'Sirop contre la toux', 1, 'unité', 4500]],
  },
  invoices: {
    headers: ['Fournisseur', 'N° facture', 'Date facture', 'Produit', 'Quantité', "Prix d'achat unitaire", 'Montant ligne', 'Péremption', 'N° de lot', 'Remise %', 'TVA %', 'Total facture'],
    rows: [
      ['Grossiste A', 'FA-001', '09/12/2026', 'Paracétamol 500 mg', 10, 3500, 35000, '31/12/2027', 'L123', 5, '', 50350],
      ['Grossiste A', 'FA-001', '09/12/2026', 'Sirop contre la toux', 6, 3000, 18000, '06/2027', '', '', '', ''],
      ['Grossiste B', 'B-778', '10/12/2026', 'Amoxicilline 500 mg', 4, 9000, 36000, '30/09/2027', 'AMX9', '', 16, 41760],
    ],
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

// ---------- Contrôle des factures avant import ----------
export interface InvoiceCheck { key: string; supplier: string; number: string; date: string; lines: number; gross: number; discount: number; vatPct: number; total: number; declared: number; diff: number }

/** Regroupe les lignes par facture (fournisseur + n°) et calcule : brut − remise + TVA = total, comparé au total écrit. */
export function invoiceChecks(rows: PreviewRow[]): InvoiceCheck[] {
  const m = new Map<string, InvoiceCheck>()
  for (const r of rows) {
    if (!r.include || r.status === 'error') continue
    const supplier = cellText(r.v.supplier), number = cellText(r.v.number).replace(/\.0$/, '') || `IMP-${(r.date ?? '').replace(/-/g, '')}`
    const k = `${normalize(supplier)}|${number}`
    const c = m.get(k) ?? { key: k, supplier, number, date: r.date ?? '', lines: 0, gross: 0, discount: 0, vatPct: 0, total: 0, declared: 0, diff: 0 }
    c.lines++; c.gross += (r.qty ?? 0) * (r.unitPrice ?? 0)
    const pct = parseAmount(r.v.discountPct) || notePct(r.v.note), disc = parseAmount(r.v.discountAmount), vat = parseAmount(r.v.vat), tot = parseAmount(r.v.total)
    if (pct > 0 && !c.discount && !(c as InvoiceCheck & { pct?: number }).pct) (c as InvoiceCheck & { pct?: number }).pct = pct < 1 ? pct * 100 : pct
    if (disc > 0 && !c.discount) c.discount = disc
    if (vat > 0 && !c.vatPct) c.vatPct = vat < 1 ? vat * 100 : vat
    if (tot > 0 && !c.declared) c.declared = tot
    m.set(k, c)
  }
  return [...m.values()].map((c) => {
    const pct = (c as InvoiceCheck & { pct?: number }).pct ?? 0
    const discount = c.discount || Math.round(c.gross * pct) / 100
    const total = Math.round((c.gross - discount) * (1 + c.vatPct / 100) * 100) / 100
    return { ...c, discount, total, diff: c.declared ? Math.round((c.declared - total) * 100) / 100 : 0 }
  })
}

// ---------- Modalités du fichier à importer ----------
export const FORMAT_RULES: Record<TableKind, string[]> = {
  products: [
    'Une ligne par produit. Si un produit a plusieurs dates de péremption, une ligne par date (même nom, même dosage).',
    'Obligatoire : Produit. Le reste peut être complété plus tard.',
    'Prix en francs, sans « FC » ni espace obligatoire (1500 ou 1 500). Prix de vente et prix réduit pour l’unité « Vendu à la ».',
    'Vendu à la / Stock compté en : boîte, plaquette ou unité.',
    'Péremption : JJ/MM/AAAA ou MM/AAAA (fin du mois).',
    'Prix d’achat : pour l’unité « Stock compté en » (sinon la boîte). Il devient le prix d’achat de référence (marge, réquisition).',
    'Dépôt : nom du fournisseur habituel (créé s’il n’existe pas). Principe actif : DCI (ex. Amoxicilline). Catégorie vide : proposée automatiquement.',
  ],
  sales: [
    'Une ligne par produit vendu. Obligatoire : Date et Produit.',
    'Date au format JJ/MM/AAAA. Une vente est créée par jour.',
    'Montant de la ligne en francs ; s’il manque, le prix du catalogue est utilisé.',
  ],
  invoices: [
    'Une ligne par produit facturé. Les lignes d’une même facture ont le même Fournisseur et le même N° facture.',
    'Plusieurs factures dans un même fichier : c’est possible, elles sont séparées par le Fournisseur et le N° facture. Plusieurs feuilles : cochez « Toutes les feuilles ».',
    'Obligatoire : Produit (désignation, libellé), Quantité, et Prix d’achat unitaire (PU) ou Montant ligne (PT).',
    'Facture exportée par le grossiste (fournisseur, n° et date écrits en haut, « Net à payer » en bas) : ces informations sont lues automatiquement et affichées dans « En-tête de la facture », à vérifier. Sinon, mettez des colonnes Fournisseur, N° facture et Date.',
    'La facture est enregistrée en brouillon et s’ouvre pour être vérifiée et corrigée ; les dates de péremption peuvent être ajoutées avant la validation.',
    'Remise % ou Remise (FC), TVA % et Total facture : valeurs de la facture, sur la première ligne de la facture ou répétées sur chaque ligne.',
    'Calcul : total des lignes − remise, puis + TVA. Le résultat est comparé au « Total facture » : les écarts sont affichés avant l’import.',
    'La TVA est ajoutée au prix d’achat de chaque produit (coût réel).',
    'Dates JJ/MM/AAAA ; péremption JJ/MM/AAAA ou MM/AAAA. Sans péremption, la facture reste en brouillon à compléter.',
    'Une facture déjà enregistrée (même fournisseur et même n°) est ignorée.',
    'Quantités et prix comptés par boîte, sauf colonne Unité. Le conditionnement écrit dans le nom (« 10*10 CES », « B/20 », « 10 AMP ») crée la boîte, la plaquette et l’unité du nouveau produit.',
    'Un même produit écrit autrement (« ERYTHROMICIN 250MG 10*10 CES » / « ERYTHROMYCINE 250MG 10X10 CES ») est regroupé, l’autre nom devient un alias ; les cas douteux sont signalés (« C’est le même produit ? »).',
    'Colonne Note : « Remise 5 % » y est reconnue et appliquée à cette facture. Si Quantité × PU ≠ Montant, le montant fait foi.',
    'Factures anciennes : choisissez « Historique, sans stock » (prix d’achat et fournisseurs enregistrés, stock inchangé), avec ou sans « Déjà payées ».',
  ],
  expenses: [
    'Une ligne par sortie de caisse. Obligatoire : Date, Montant et Motif (ou Catégorie).',
    `Catégories reconnues : ${EXPENSE_CATEGORIES.join(', ')}. Autre catégorie : « Divers ».`,
    'Les sorties « Achat ville » sont comparées chaque jour aux factures reçues (Achats → Achat ville).',
  ],
}

/** « Remise globale 5% sur facture » écrit dans une colonne Note → 5. */
function notePct(v: Cell): number {
  const m = cellText(v).match(/(?:remise|escompte|ristourne)[^0-9]{0,25}(\d+(?:[.,]\d+)?)\s*%/i)
  return m ? Number(m[1].replace(',', '.')) : 0
}
