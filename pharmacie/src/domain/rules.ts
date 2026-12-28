// Règles métier pures (sans effet de bord) : conversions, FEFO, péremption, réappro.
import type { Lot, Product, StockBalance, UnitType, SaleAllocation } from './types'

export const UNIT_LABEL: Record<UnitType, string> = { box: 'Boîte', blister: 'Plaquette', unit: 'Unité' }
export const SUPPLIER_PAYMENT_CATEGORY = 'Paiement fournisseur'
/** Argent sorti de la caisse pour acheter en ville ; comparé chaque jour aux factures reçues */
export const CITY_PURCHASE_CATEGORY = 'Achat ville'
export const CITY_PURCHASE_METHOD = 'Achat ville'
export const EXPENSE_CATEGORIES = [SUPPLIER_PAYMENT_CATEGORY, CITY_PURCHASE_CATEGORY, 'Transport', 'Électricité / générateur', 'Loyer', 'Fournitures', 'Salaires & primes', 'Entretien', 'Communication', 'Taxes & frais', 'Divers']
export const DEFAULT_FORMS = ['Comprimé', 'Gélule', 'Sirop', 'Injectable', 'Crème / pommade', 'Suppositoire', 'Ovule', 'Gouttes', 'Sachet / poudre', 'Solution', 'Article']
export const CATEGORY_COLORS = ['#16697A', '#7C3AED', '#DB2777', '#D97706', '#2D6A4F', '#B91C1C', '#0284C7', '#64748B', '#9333EA', '#0F766E']
export const UNIT_LABEL_PLURAL: Record<UnitType, string> = { box: 'boîtes', blister: 'plaquettes', unit: 'unités' }

export type ErrorCode =
  | 'STOCK_INSUFFICIENT' | 'PERMISSION_DENIED' | 'VALIDATION_ERROR' | 'EXPIRED_LOT'
  | 'INVOICE_TOTAL_MISMATCH' | 'PAYMENT_EXCEEDS_BALANCE' | 'INVENTORY_CLOSED'
  | 'ALREADY_PROCESSED' | 'DUPLICATE_SUSPECTED' | 'NOT_FOUND' | 'FORBIDDEN'

export class DomainError extends Error {
  code: ErrorCode
  correlationId: string
  constructor(code: ErrorCode, message: string) {
    super(message)
    this.code = code
    this.correlationId = Math.random().toString(36).slice(2, 8).toUpperCase()
  }
}

/** RG-003 / RG-004 : conversion vers l'unité canonique. */
export function toBase(product: Product, unit: UnitType, qty: number): number {
  const u = product.units.find((x) => x.unitType === unit)
  if (!u) throw new DomainError('VALIDATION_ERROR', `Unité « ${UNIT_LABEL[unit]} » non disponible pour ce produit.`)
  if (!(u.factorToBaseUnit > 0)) throw new DomainError('VALIDATION_ERROR', 'Facteur de conversion invalide.')
  if (!(qty > 0) || !Number.isFinite(qty)) throw new DomainError('VALIDATION_ERROR', 'La quantité doit être positive.')
  return Math.round(qty * u.factorToBaseUnit)
}

export function factorOf(product: Product, unit: UnitType): number {
  return product.units.find((x) => x.unitType === unit)?.factorToBaseUnit ?? 1
}

export function unitPrice(product: Product, unit: UnitType): number {
  return Math.round(product.salePriceBase * factorOf(product, unit))
}

/** Prix au rabais pour une unité de vente (0 si le produit n'en a pas). */
export function discountUnitPrice(product: Product, unit: UnitType): number {
  return product.discountPriceBase && product.discountPriceBase > 0 ? Math.round(product.discountPriceBase * factorOf(product, unit)) : 0
}

/** Prix d'une ligne de vente : rabais si demandé et défini, sinon prix normal. */
export function linePrice(product: Product, unit: UnitType, discount?: boolean): number {
  return (discount && discountUnitPrice(product, unit)) || unitPrice(product, unit)
}

/** Décompose une quantité canonique en boîtes / plaquettes / unités pour l'affichage. */
const plural = (w: string) => (/[sxz]$/i.test(w) ? w : /(au|eu)$/i.test(w) ? w + 'x' : w + 's')
/** Nom d'une unité pour un produit, en minuscules (« comprimé », « ampoules »…). */
export function unitWord(p: Pick<Product, 'unitName'> | undefined, t: UnitType, n = 1): string {
  const custom = t === 'unit' && p?.unitName?.trim() ? p.unitName.trim().toLowerCase() : ''
  if (custom) return n > 1 ? plural(custom) : custom
  return n > 1 ? UNIT_LABEL_PLURAL[t] : UNIT_LABEL[t].toLowerCase()
}
/** Même chose avec majuscule, pour les listes et boutons. */
export const unitTitle = (p: Pick<Product, 'unitName'> | undefined, t: UnitType, n = 1) => { const w = unitWord(p, t, n); return w[0].toUpperCase() + w.slice(1) }
/** Nom d'unité proposé selon la forme. */
export function suggestUnitName(form: string): string {
  const f = form.toLowerCase()
  if (/compr/.test(f)) return 'comprimé'
  if (/g[ée]lule|caps/.test(f)) return 'gélule'
  if (/inject|ampoule/.test(f)) return 'ampoule'
  if (/sirop|solution|gouttes|suspension/.test(f)) return 'flacon'
  if (/cr[èe]me|pommade|gel/.test(f)) return 'tube'
  if (/suppo/.test(f)) return 'suppositoire'
  if (/ovule/.test(f)) return 'ovule'
  if (/sachet|poudre/.test(f)) return 'sachet'
  return ''
}

export function describeQty(product: Product, base: number): string {
  if (base === 0) return '0'
  const sign = base < 0 ? '-' : ''
  let rest = Math.abs(base)
  const parts: string[] = []
  const ordered = [...product.units].sort((a, b) => b.factorToBaseUnit - a.factorToBaseUnit)
  for (const u of ordered) {
    const n = Math.floor(rest / u.factorToBaseUnit)
    if (n > 0) {
      parts.push(`${n} ${unitWord(product, u.unitType, n)}`)
      rest -= n * u.factorToBaseUnit
    }
  }
  return sign + parts.join(' + ')
}

export function todayISO(now = new Date()): string {
  const d = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return d.toISOString().slice(0, 10)
}

/** Jour local (heure de Lubumbashi sur l'appareil) d'un horodatage ISO. */
export const dayOf = (iso: string) => todayISO(new Date(iso))

/** RG-001 : un lot dont la date est dépassée est non vendable. */
/** Durée maximale acceptée entre aujourd'hui et une péremption (au-delà : erreur de saisie probable). */
export const MAX_EXPIRY_YEARS = 7
export function maxExpiryISO(today = todayISO()): string {
  return `${Number(today.slice(0, 4)) + MAX_EXPIRY_YEARS}${today.slice(4)}`.replace(/-02-29$/, '-02-28')
}
/** Message d'erreur si la péremption est déjà passée (aujourd'hui est accepté). */
export function expiryPast(dateISO: string | undefined, today = todayISO()): string {
  return dateISO && /^\d{4}-\d{2}-\d{2}$/.test(dateISO) && dateISO < today ? `Date de péremption déjà passée (${dateISO.split('-').reverse().join('/')}) : un produit périmé ne peut pas être entré. Vérifiez la date, ou retirez la boîte du rayon.` : ''
}
/** Contrôle complet d'une péremption saisie : ni passée, ni à plus de 7 ans. */
export const expiryError = (dateISO: string | undefined, today = todayISO()) => expiryPast(dateISO, today) || expiryTooFar(dateISO, today)

/** Message d'erreur si la péremption dépasse aujourd'hui + 7 ans, sinon chaîne vide. */
export function expiryTooFar(dateISO: string | undefined, today = todayISO()): string {
  return dateISO && dateISO > maxExpiryISO(today) ? `Péremption trop lointaine : au plus ${MAX_EXPIRY_YEARS} ans après aujourd'hui (${maxExpiryISO(today).split('-').reverse().join('/')}). Vérifiez l'année.` : ''
}

export function isExpired(lot: Pick<Lot, 'expiryDate'>, today = todayISO()): boolean {
  return lot.expiryDate < today
}

export function daysUntil(dateISO: string, today = todayISO()): number {
  return Math.round((Date.parse(dateISO) - Date.parse(today)) / 86400000)
}

/**
 * RG-002 : FEFO — prélever d'abord dans le lot vendable à l'échéance la plus proche.
 * Retourne les allocations et la quantité non couverte.
 */
export function allocateFEFO(
  productId: string,
  quantityBase: number,
  locationId: string,
  balances: StockBalance[],
  lots: Lot[],
  today = todayISO(),
): { allocations: SaleAllocation[]; missing: number } {
  const lotById = new Map(lots.map((l) => [l.id, l]))
  const candidates = balances
    .filter((b) => b.productId === productId && b.locationId === locationId && b.quantityBase > 0)
    .map((b) => ({ b, lot: lotById.get(b.lotId)! }))
    .filter(({ lot }) => lot && lot.status === 'active' && !isExpired(lot, today))
    .sort((a, z) => a.lot.expiryDate.localeCompare(z.lot.expiryDate))

  let remaining = quantityBase
  const allocations: SaleAllocation[] = []
  for (const { b, lot } of candidates) {
    if (remaining <= 0) break
    const take = Math.min(remaining, b.quantityBase)
    allocations.push({ lotId: lot.id, locationId, quantityBase: take, purchasePriceSnapshot: lot.purchasePriceBase })
    remaining -= take
  }
  return { allocations, missing: Math.max(0, remaining) }
}

/** Stock vendable (hors lots périmés/archivés). */
export function sellableQty(productId: string, balances: StockBalance[], lots: Lot[], locationId?: string, today = todayISO()): number {
  const lotById = new Map(lots.map((l) => [l.id, l]))
  return balances
    .filter((b) => b.productId === productId && (!locationId || b.locationId === locationId))
    .filter((b) => {
      const l = lotById.get(b.lotId)
      return l && l.status === 'active' && !isExpired(l, today)
    })
    .reduce((s, b) => s + b.quantityBase, 0)
}

/** F-061 / F-062 : suggestion de réapprovisionnement (seuil + consommation moyenne). */
export function restockSuggestion(opts: {
  stock: number
  threshold: number
  soldLastPeriod: number
  periodDays: number
  coverDays: number
}): { dailyAvg: number; daysLeft: number | null; suggested: number } {
  const dailyAvg = opts.periodDays > 0 ? opts.soldLastPeriod / opts.periodDays : 0
  const daysLeft = dailyAvg > 0 ? Math.floor(opts.stock / dailyAvg) : null
  const target = Math.max(opts.threshold * 2, Math.ceil(dailyAvg * opts.coverDays) + opts.threshold)
  const suggested = opts.stock <= opts.threshold || (daysLeft !== null && daysLeft < opts.coverDays / 2)
    ? Math.max(0, target - opts.stock)
    : 0
  return { dailyAvg, daysLeft, suggested }
}

export function normalize(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
}

/** Détection simple de doublons (F-004). */
export function similarity(a: string, b: string): number {
  const x = normalize(a).replace(/\s+/g, ' ')
  const y = normalize(b).replace(/\s+/g, ' ')
  if (!x || !y) return 0
  if (x === y) return 1
  const grams = (s: string) => { const g = new Set<string>(); for (let i = 0; i < s.length - 1; i++) g.add(s.slice(i, i + 2)); return g }
  const gx = grams(x), gy = grams(y)
  let inter = 0
  gx.forEach((g) => { if (gy.has(g)) inter++ })
  return (2 * inter) / (gx.size + gy.size || 1)
}
