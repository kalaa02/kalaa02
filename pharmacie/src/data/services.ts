// Services métier — fonctions qui mutent un brouillon d'état de manière atomique.
// Si une fonction lève une DomainError, le brouillon est abandonné (aucune écriture partielle).
import type {
  AppNotification, AppState, Category, Invoice, InvoiceLine, InventorySession, Lot, MovementType, PackagingPreset, Product, ProductUnit, Role, Sale, SaleItem,
  StockMovement, Supplier, UnitType, User,
} from '../domain/types'
import { DomainError, UNIT_LABEL, UNIT_LABEL_PLURAL, allocateFEFO, dayOf, isExpired, expiryError, expiryTooFar, normalize, sellableQty, similarity, toBase, todayISO, unitPrice, unitWord, linePrice, SUPPLIER_PAYMENT_CATEGORY, CITY_PURCHASE_CATEGORY, CITY_PURCHASE_METHOD } from '../domain/rules'
import { uid } from '../domain/format'
import { codeKey, findByCode, productCode } from '../domain/gs1'
import { priceWithMargin } from '../domain/productMatch'
import { moleculeGroups, type MoleculeGroup } from '../domain/molecule'

export interface Ctx { actor: User; now: string; online: boolean }

// ---------- Autorisation (deny-by-default) ----------
type Capability =
  | 'sale.create' | 'sale.noStock' | 'sale.reverse' | 'sale.edit' | 'return.validate' | 'invoice.create' | 'invoice.validate'
  | 'stock.adjust' | 'stock.transfer' | 'inventory.count' | 'inventory.close' | 'users.manage' | 'catalog.edit'
  | 'reports.view' | 'backup.restore' | 'expense.create' | 'cash.close' | 'settings.edit' | 'controlled.view'
  | 'invoice.edit' | 'lot.edit'

const MATRIX: Record<Capability, Role[]> = {
  'sale.create': ['manager', 'operator'],
  'sale.noStock': ['manager'],
  'sale.reverse': ['manager'],
  'sale.edit': ['manager'],
  'return.validate': ['manager'],
  'invoice.create': ['manager', 'operator'],
  'invoice.validate': ['manager'],
  'stock.adjust': ['manager'],
  'stock.transfer': ['manager', 'operator'],
  'inventory.count': ['manager', 'operator'],
  'inventory.close': ['manager'],
  'users.manage': ['manager'],
  'catalog.edit': ['manager'],
  'reports.view': ['manager'],
  'backup.restore': ['manager'],
  'expense.create': ['manager', 'operator'],
  'cash.close': ['manager'],
  'settings.edit': ['manager'],
  'controlled.view': ['manager'],
  'invoice.edit': ['manager'],
  'lot.edit': ['manager', 'operator'],
}

/** Droits que le Responsable peut accorder momentanément à un opérateur. */
export const GRANTABLE: { cap: Capability; label: string; text: string }[] = [
  { cap: 'catalog.edit', label: 'Produits & prix', text: 'Créer et modifier les produits, prix, catégories, formes et conditionnements' },
  { cap: 'invoice.validate', label: 'Valider les factures', text: 'Valider les factures fournisseurs et enregistrer les paiements' },
  { cap: 'invoice.edit', label: 'Corriger les factures validées', text: 'Modifier fournisseur, numéro, date, lignes, quantités, prix et lots' },
  { cap: 'stock.adjust', label: 'Corriger le stock', text: 'Ajustements, stock vendable, retours fournisseur, archivage des périmés' },
  { cap: 'sale.reverse', label: 'Annuler des ventes', text: 'Annuler une vente enregistrée' },
  { cap: 'sale.edit', label: 'Corriger des ventes', text: 'Modifier une vente enregistrée par un vendeur (produit, quantité, prix)' },
  { cap: 'return.validate', label: 'Retours clients', text: 'Enregistrer un retour de client' },
  { cap: 'sale.noStock', label: 'Vendre sans stock', text: 'Vendre un produit dont le stock affiché est insuffisant' },
  { cap: 'cash.close', label: 'Clôturer la caisse', text: 'Clôture du jour et annulation de dépenses' },
  { cap: 'inventory.close', label: 'Clôturer un inventaire', text: 'Appliquer les écarts d’inventaire au stock' },
  { cap: 'reports.view', label: 'Voir le chiffre d’affaires', text: 'Chiffre d’affaires, marges, bénéfices et valeur du stock (les rapports du travail journalier sont ouverts à tous)' },
  { cap: 'controlled.view', label: 'Produits contrôlés', text: 'Voir le registre des produits contrôlés' },
]
export type { Capability }

/** Droits supplémentaires encore valides pour cet utilisateur. */
export function activeGrants(user: User | undefined, now = new Date().toISOString()): string[] {
  if (!user?.grants?.length) return []
  if (user.grantsUntil && user.grantsUntil <= now) return []
  return user.grants
}

export function can(s: AppState, user: User | undefined, cap: Capability): boolean {
  if (!user || !user.active) return false
  if (user.role === 'operator' && GRANTABLE.some((g) => g.cap === cap) && activeGrants(user).includes(cap)) return true
  if (cap === 'invoice.validate' && user.role === 'operator') return s.settings.operatorCanValidateInvoice
  if (cap === 'reports.view' && user.role === 'operator') return s.settings.operatorCanSeeReports
  return MATRIX[cap]?.includes(user.role) ?? false
}

function authorize(s: AppState, ctx: Ctx, cap: Capability) {
  if (!can(s, ctx.actor, cap)) throw new DomainError('PERMISSION_DENIED', "Vous n'avez pas les droits pour cette opération.")
}

// ---------- Audit & mouvements ----------
export function audit(s: AppState, ctx: Ctx, action: string, entityType: string, entityId: string, metadata: Record<string, unknown> = {}, controlled = false) {
  s.auditLogs.unshift({ id: uid('aud_'), actorId: ctx.actor.id, action, entityType, entityId, metadata, createdAt: ctx.now, controlled })
}

function move(s: AppState, ctx: Ctx, m: Omit<StockMovement, 'id' | 'actorId' | 'createdAt'>): StockMovement {
  let bal = s.balances.find((b) => b.lotId === m.lotId && b.locationId === m.locationId)
  if (!bal) {
    bal = { lotId: m.lotId, locationId: m.locationId, productId: m.productId, quantityBase: 0 }
    s.balances.push(bal)
  }
  bal.quantityBase += m.quantityDeltaBase
  const mv: StockMovement = { ...m, id: uid('mv_'), actorId: ctx.actor.id, createdAt: ctx.now }
  s.movements.unshift(mv)
  const product = s.products.find((p) => p.id === m.productId)
  if (product?.controlled) audit(s, ctx, `controlled.${m.type}`, 'stock_movement', mv.id, { productId: m.productId, delta: m.quantityDeltaBase }, true)
  return mv
}

function getProduct(s: AppState, id: string): Product {
  const p = s.products.find((x) => x.id === id)
  if (!p) throw new DomainError('NOT_FOUND', 'Produit introuvable.')
  return p
}

/** Contrat d'idempotence (18.1). */
function guardOp(s: AppState, operationId: string) {
  if (s.processedOps.includes(operationId)) throw new DomainError('ALREADY_PROCESSED', 'Opération déjà enregistrée.')
  s.processedOps.push(operationId)
  if (s.processedOps.length > 5000) s.processedOps.splice(0, s.processedOps.length - 5000)
}

// ---------- Catalogue ----------
export interface ProductInput {
  name: string; dosage: string; form: string; categoryId: string; salePriceBase: number; threshold: number
  controlled: boolean; barcodes: string[]; aliases: string[]; unitName?: string
  activeIngredient?: string; supplierId?: string; photo?: string
  /** spécialité (marque d'origine) : seuil de molécule à part des génériques */
  specialty?: boolean
  units: { unitType: UnitType; factorToBaseUnit: number; isDefaultSaleUnit: boolean }[]
}

export function findDuplicates(s: AppState, name: string, barcodes: string[], excludeId?: string) {
  const keys = new Set(barcodes.filter((b) => b.trim()).map((b) => codeKey(productCode(b))))
  return s.products.filter((p) => p.id !== excludeId && !p.deletedAt && (
    similarity(`${p.name} ${p.dosage}`, name) > 0.82 || p.barcodes.some((b) => keys.has(codeKey(productCode(b))))))
}

export function saveProduct(s: AppState, ctx: Ctx, input: ProductInput, id?: string): Product {
  authorize(s, ctx, 'catalog.edit')
  if (!input.name.trim()) throw new DomainError('VALIDATION_ERROR', 'Le nom est obligatoire.')
  // Prix 0 autorisé : « prix à définir » (le produit ne peut pas être vendu tant qu'il n'a pas de prix).
  if (!(input.salePriceBase >= 0)) throw new DomainError('VALIDATION_ERROR', 'Le prix de vente ne peut pas être négatif.')
  if (input.units.length === 0 || input.units.some((u) => !(u.factorToBaseUnit > 0) || !Number.isInteger(u.factorToBaseUnit)))
    throw new DomainError('VALIDATION_ERROR', 'Les facteurs de conversion doivent être des entiers positifs.')
  // Un DataMatrix complet collé dans le champ : on garde le code produit (GTIN), pas le lot ni la série.
  const codes = [...new Set(input.barcodes.map((b) => productCode(b)).filter(Boolean))]
  const keys = new Set(codes.map(codeKey))
  const clash = s.products.find((p) => p.id !== id && p.barcodes.some((b) => keys.has(codeKey(b))))
  if (clash) throw new DomainError('DUPLICATE_SUSPECTED', `Code-barres déjà utilisé par « ${clash.name} ».`)

  if (id) {
    const p = getProduct(s, id)
    const used = s.balances.some((b) => b.productId === id && b.quantityBase !== 0) || s.movements.some((m) => m.productId === id)
      || s.sales.some((x) => x.items.some((it) => it.productId === id))
    const k = rescaleFactor(p.units, input.units, used)
    if (k !== 1) rescaleProduct(s, ctx, p, k)
    if (p.salePriceBase !== input.salePriceBase) {
      s.priceHistory.unshift({ id: uid('ph_'), productId: id, priceType: 'sale', oldValue: p.salePriceBase, newValue: input.salePriceBase, changedBy: ctx.actor.id, changedAt: ctx.now })
    }
    Object.assign(p, { ...input, barcodes: codes, units: input.units.map((u) => ({ ...u })), updatedAt: ctx.now })
    audit(s, ctx, 'product.update', 'product', id, { name: p.name }, p.controlled)
    return p
  }
  const p: Product = { id: uid('p_'), ...input, barcodes: codes, active: true, createdAt: ctx.now, updatedAt: ctx.now }
  s.products.push(p)
  s.priceHistory.unshift({ id: uid('ph_'), productId: p.id, priceType: 'sale', oldValue: null, newValue: p.salePriceBase, changedBy: ctx.actor.id, changedAt: ctx.now })
  audit(s, ctx, 'product.create', 'product', p.id, { name: p.name }, p.controlled)
  return p
}

/**
 * Changement de conditionnement : si l'unité de base change (ex. produit importé « à la boîte »
 * que l'on vend désormais à la plaquette), renvoie k = nombre de nouvelles unités de base
 * dans l'ancienne. Toutes les quantités existantes sont alors multipliées par k et les prix divisés.
 */
export function rescaleFactor(oldUnits: ProductUnit[], newUnits: ProductUnit[], used = true): number {
  const oldBase = oldUnits.find((u) => u.factorToBaseUnit === 1)?.unitType
  if (!oldBase) return 1
  const inNew = newUnits.find((u) => u.unitType === oldBase)
  if (inNew) return inNew.factorToBaseUnit
  // Aucun stock ni historique : rien à convertir.
  if (!used) return 1
  // Article vendu tel quel des deux côtés (ex. sirop importé « à la boîte », vendu désormais « à l'unité ») :
  // 1 ancien article = 1 nouvel article, simple changement de nom.
  if (oldUnits.length === 1 && newUnits.length === 1) return 1
  throw new DomainError('VALIDATION_ERROR', `Ce produit a déjà du stock compté en ${UNIT_LABEL_PLURAL[oldBase]}. Choisissez un conditionnement qui contient la ${UNIT_LABEL[oldBase].toLowerCase()} (par ex. « Boîte d'unités » ou « Boîte de plaquettes »).`)
}

function rescaleProduct(s: AppState, ctx: Ctx, p: Product, k: number) {
  const r2 = (x: number) => Math.round((x / k) * 10000) / 10000
  for (const b of s.balances) if (b.productId === p.id) b.quantityBase *= k
  for (const m of s.movements) if (m.productId === p.id) m.quantityDeltaBase *= k
  for (const l of s.lots) if (l.productId === p.id) l.purchasePriceBase = r2(l.purchasePriceBase)
  for (const inv of s.invoices) for (const l of inv.lines) if (l.productId === p.id) { l.quantityBase *= k; l.purchasePriceBase = r2(l.purchasePriceBase) }
  for (const sale of s.sales) for (const it of sale.items) if (it.productId === p.id) {
    it.baseQty *= k
    if (it.uncoveredBase) it.uncoveredBase *= k
    for (const a of it.allocations) { a.quantityBase *= k; a.purchasePriceSnapshot = r2(a.purchasePriceSnapshot) }
  }
  for (const r of s.customerReturns) if (r.productId === p.id) r.quantityBase *= k
  for (const inv of s.inventories) for (const it of inv.items) if (it.productId === p.id) { it.theoreticalQty *= k; if (it.countedQty != null) it.countedQty *= k }
  for (const h of s.priceHistory) if (h.productId === p.id) { h.newValue = r2(h.newValue); if (h.oldValue != null) h.oldValue = r2(h.oldValue) }
  p.salePriceBase = r2(p.salePriceBase)
  if (p.discountPriceBase) p.discountPriceBase = r2(p.discountPriceBase)
  if (p.purchasePriceBase) p.purchasePriceBase = r2(p.purchasePriceBase)
  p.threshold *= k
  audit(s, ctx, 'product.repackage', 'product', p.id, { name: p.name, factor: k })
}

/** Stock déjà présent en rayon (sans facture) : crée un lot et une entrée « Stock initial ». */
export function addOpeningStock(s: AppState, ctx: Ctx, a: { productId: string; quantityBase: number; expiryDate: string; purchasePriceBase: number; locationId: string; batchNumber?: string }) {
  const p = getProduct(s, a.productId)
  // Stock de départ d'un produit encore jamais mouvementé (création, import) : le droit de créer des produits suffit.
  const fresh = !s.movements.some((m) => m.productId === p.id && m.createdAt !== ctx.now)
  if (!(fresh && can(s, ctx.actor, 'catalog.edit'))) authorize(s, ctx, 'stock.adjust')
  if (!(a.quantityBase > 0) || !Number.isInteger(a.quantityBase)) throw new DomainError('VALIDATION_ERROR', 'Quantité de stock invalide.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.expiryDate)) throw new DomainError('VALIDATION_ERROR', 'La date de péremption est obligatoire pour entrer du stock.')
  { const far = expiryError(a.expiryDate, todayISO(new Date(ctx.now))); if (far) throw new DomainError('VALIDATION_ERROR', far) }
  if (!(a.purchasePriceBase >= 0)) throw new DomainError('VALIDATION_ERROR', "Prix d'achat invalide.")
  const lot = { id: uid('lot_'), productId: p.id, batchNumber: a.batchNumber, expiryDate: a.expiryDate, purchasePriceBase: a.purchasePriceBase, status: 'active' as const, createdAt: ctx.now }
  s.lots.push(lot)
  move(s, ctx, { productId: p.id, lotId: lot.id, locationId: a.locationId, type: 'adjustment', quantityDeltaBase: a.quantityBase, reason: 'Stock initial', sourceType: 'opening_stock', sourceId: lot.id })
  audit(s, ctx, 'stock.opening', 'lot', lot.id, { productId: p.id, quantityBase: a.quantityBase, expiryDate: a.expiryDate })
  return lot
}

/**
 * Corrige le stock vendable d'un produit à un emplacement (quantité comptée en rayon).
 * Baisse : retirée des lots qui périment le plus tôt. Hausse : ajoutée au lot indiqué par sa péremption
 * (nouveau lot si besoin), sinon au lot valide qui périme le plus tard.
 */
export function setSellableStock(s: AppState, ctx: Ctx, a: {
  productId: string; locationId: string; targetBase: number; reason: string; expiryDate?: string; purchasePriceBase?: number
}): number {
  authorize(s, ctx, 'stock.adjust')
  const p = getProduct(s, a.productId)
  if (!(a.targetBase >= 0) || !Number.isInteger(a.targetBase)) throw new DomainError('VALIDATION_ERROR', 'Quantité de stock invalide.')
  if (!s.locations.some((l) => l.id === a.locationId)) throw new DomainError('NOT_FOUND', 'Emplacement introuvable.')
  const today = todayISO(new Date(ctx.now))
  const current = sellableQty(p.id, s.balances, s.lots, a.locationId, today)
  const delta = a.targetBase - current
  if (!delta) return 0
  const reason = a.reason.trim() || 'Correction du stock vendable'
  const valid = s.lots.filter((l) => l.productId === p.id && l.status === 'active' && !isExpired(l, today))
  if (delta < 0) {
    let left = -delta
    for (const lot of [...valid].sort((x, y) => x.expiryDate.localeCompare(y.expiryDate))) {
      const b = s.balances.find((x) => x.lotId === lot.id && x.locationId === a.locationId)
      if (!b || b.quantityBase <= 0) continue
      const take = Math.min(left, b.quantityBase)
      move(s, ctx, { productId: p.id, lotId: lot.id, locationId: a.locationId, type: 'adjustment', quantityDeltaBase: -take, reason, sourceType: 'stock_correction', sourceId: p.id })
      left -= take
      if (!left) break
    }
  } else {
    let lot = a.expiryDate ? valid.find((l) => l.expiryDate === a.expiryDate) : [...valid].sort((x, y) => y.expiryDate.localeCompare(x.expiryDate))[0]
    if (!lot) {
      if (!a.expiryDate || !/^\d{4}-\d{2}-\d{2}$/.test(a.expiryDate)) throw new DomainError('VALIDATION_ERROR', 'Indiquez la date de péremption du stock ajouté.')
      { const far = expiryTooFar(a.expiryDate); if (far) throw new DomainError('VALIDATION_ERROR', far) }
      if (a.expiryDate < today) throw new DomainError('VALIDATION_ERROR', 'Cette date de péremption est déjà passée.')
      const cost = a.purchasePriceBase ?? p.purchasePriceBase ?? s.lots.filter((l) => l.productId === p.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]?.purchasePriceBase ?? 0
      lot = { id: uid('lot_'), productId: p.id, expiryDate: a.expiryDate, purchasePriceBase: cost, status: 'active', createdAt: ctx.now }
      s.lots.push(lot)
    }
    move(s, ctx, { productId: p.id, lotId: lot.id, locationId: a.locationId, type: 'adjustment', quantityDeltaBase: delta, reason, sourceType: 'stock_correction', sourceId: p.id })
  }
  audit(s, ctx, 'stock.correct', 'product', p.id, { locationId: a.locationId, from: current, to: a.targetBase, reason })
  return delta
}

// Remise à zéro des quantités choisies : des produits entiers (tous lots, tous emplacements, périmés compris)
// et/ou des lignes précises (lot × emplacement). Chaque sortie est un mouvement « Ajustement » traçable.
export function resetStock(s: AppState, ctx: Ctx, a: { all?: boolean; productIds?: string[]; lines?: { lotId: string; locationId: string }[]; reason: string }): number {
  authorize(s, ctx, 'stock.adjust')
  const reason = a.reason.trim()
  if (reason.length < 3) throw new DomainError('VALIDATION_ERROR', 'Indiquez le motif de la remise à zéro.')
  const products = new Set(a.productIds ?? [])
  const lines = new Set((a.lines ?? []).map((l) => l.lotId + '|' + l.locationId))
  if (!a.all && !products.size && !lines.size) throw new DomainError('VALIDATION_ERROR', 'Aucune quantité sélectionnée.')
  let removed = 0
  const touched = new Set<string>()
  for (const b of s.balances.filter((x) => x.quantityBase > 0 && (a.all || products.has(x.productId) || lines.has(x.lotId + '|' + x.locationId)))) {
    const qty = b.quantityBase
    move(s, ctx, { productId: b.productId, lotId: b.lotId, locationId: b.locationId, type: 'adjustment', quantityDeltaBase: -qty, reason, sourceType: 'stock_reset', sourceId: b.lotId })
    removed += qty
    touched.add(b.productId)
  }
  if (removed) audit(s, ctx, 'stock.reset', 'product', [...touched].join(','), { all: !!a.all, products: touched.size, removed, reason })
  return removed
}

// ---------- Catalogue : catégories, formes, conditionnements ----------
export function saveCategory(s: AppState, ctx: Ctx, input: { name: string; color: string }, id?: string): Category {
  authorize(s, ctx, 'catalog.edit')
  const name = input.name.trim()
  if (!name) throw new DomainError('VALIDATION_ERROR', 'Le nom de la catégorie est obligatoire.')
  const clash = s.categories.find((c) => c.id !== id && !c.archived && normalize(c.name) === normalize(name))
  if (clash) throw new DomainError('DUPLICATE_SUSPECTED', `La catégorie « ${clash.name} » existe déjà.`)
  if (id) {
    const c = s.categories.find((x) => x.id === id)
    if (!c) throw new DomainError('NOT_FOUND', 'Catégorie introuvable.')
    Object.assign(c, { name, color: input.color })
    audit(s, ctx, 'category.update', 'category', id, { name })
    return c
  }
  const old = s.categories.find((c) => c.archived && normalize(c.name) === normalize(name))
  if (old) { Object.assign(old, { archived: false, color: input.color }); audit(s, ctx, 'category.restore', 'category', old.id, { name }); return old }
  const c: Category = { id: uid('cat_'), name, color: input.color }
  s.categories.push(c)
  audit(s, ctx, 'category.create', 'category', c.id, { name })
  return c
}

/** Supprime une catégorie (masquée) après avoir déplacé ses produits. */
export function removeCategory(s: AppState, ctx: Ctx, id: string, moveTo: string) {
  authorize(s, ctx, 'catalog.edit')
  const c = s.categories.find((x) => x.id === id)
  const dest = s.categories.find((x) => x.id === moveTo && !x.archived)
  if (!c) throw new DomainError('NOT_FOUND', 'Catégorie introuvable.')
  if (!dest || dest.id === id) throw new DomainError('VALIDATION_ERROR', 'Choisissez la catégorie qui recevra ses produits.')
  for (const p of s.products) if (p.categoryId === id) { p.categoryId = dest.id; p.updatedAt = ctx.now }
  c.archived = true
  audit(s, ctx, 'category.remove', 'category', id, { name: c.name, moveTo: dest.name })
}

export function saveCatalogLists(s: AppState, ctx: Ctx, a: { forms?: string[]; packagings?: PackagingPreset[]; renameForms?: Record<string, string> }) {
  authorize(s, ctx, 'catalog.edit')
  for (const [from, to] of Object.entries(a.renameForms ?? {})) {
    if (!to.trim() || from === to.trim()) continue
    for (const p of s.products) if (p.form === from) { p.form = to.trim(); p.updatedAt = ctx.now }
  }
  if (a.forms) {
    const seen = new Set<string>()
    const forms = a.forms.map((f) => f.trim()).filter((f) => f && !seen.has(normalize(f)) && seen.add(normalize(f)))
    if (!forms.length) throw new DomainError('VALIDATION_ERROR', 'Gardez au moins une forme.')
    s.settings.forms = forms
  }
  if (a.packagings) {
    for (const k of a.packagings) {
      if (!k.name.trim()) throw new DomainError('VALIDATION_ERROR', 'Chaque conditionnement doit avoir un nom.')
      const nums = k.kind === 'boxBlister' ? [k.blisters, k.perBlister] : k.kind === 'boxUnits' ? [k.perBox] : []
      if (nums.some((n) => !(Number.isInteger(n) && n! > 0))) throw new DomainError('VALIDATION_ERROR', `« ${k.name} » : les quantités doivent être des nombres entiers positifs.`)
    }
    s.settings.packagings = a.packagings.map((k) => ({ ...k, name: k.name.trim() }))
  }
  audit(s, ctx, 'catalog.lists', 'settings', 'app', { forms: a.forms?.length, packagings: a.packagings?.length })
}

/** Associe un code-barres scanné à un produit existant. */
/** Photo du produit seule (bouton « Ajouter une photo » de la liste). */
export function setProductPhoto(s: AppState, ctx: Ctx, productId: string, photo: string) {
  authorize(s, ctx, 'catalog.edit')
  const p = getProduct(s, productId)
  p.photo = photo || undefined
  p.updatedAt = ctx.now
  audit(s, ctx, 'product.photo', 'product', p.id, { removed: !photo })
  return true
}

export function addBarcode(s: AppState, ctx: Ctx, productId: string, code: string) {
  authorize(s, ctx, 'catalog.edit')
  const c = productCode(code)
  if (!c) throw new DomainError('VALIDATION_ERROR', 'Code vide.')
  const clash = findByCode(s.products, c)
  if (clash) throw new DomainError('DUPLICATE_SUSPECTED', `Code-barres déjà utilisé par « ${clash.name} ».`)
  const p = getProduct(s, productId)
  p.barcodes.push(c)
  p.updatedAt = ctx.now
  audit(s, ctx, 'product.barcode', 'product', p.id, { code: c })
  return p
}

export function toggleProduct(s: AppState, ctx: Ctx, id: string) {
  authorize(s, ctx, 'catalog.edit')
  const p = getProduct(s, id)
  if (p.deletedAt) throw new DomainError('VALIDATION_ERROR', 'Ce produit a été supprimé ou fusionné.')
  p.active = !p.active
  audit(s, ctx, p.active ? 'product.activate' : 'product.deactivate', 'product', id)
}

/** Un produit déjà utilisé (stock, ventes, factures, inventaires) ne peut pas être supprimé : le fusionner ou le désactiver. */
export function productUsed(s: AppState, id: string): boolean {
  return s.movements.some((m) => m.productId === id) || s.lots.some((l) => l.productId === id)
    || s.sales.some((x) => x.items.some((it) => it.productId === id)) || s.invoices.some((x) => x.lines.some((l) => l.productId === id))
    || s.inventories.some((x) => x.items.some((it) => it.productId === id))
}

/** Supprime une fiche produit mal saisie et jamais utilisée (gardée en « supprimée » pour la synchronisation). */
export function deleteProduct(s: AppState, ctx: Ctx, id: string) {
  authorize(s, ctx, 'catalog.edit')
  const p = getProduct(s, id)
  if (productUsed(s, id)) throw new DomainError('VALIDATION_ERROR', `« ${p.name} » a déjà du stock ou un historique : fusionnez-le avec le bon produit, ou désactivez-le.`)
  p.deletedAt = ctx.now; p.active = false; p.barcodes = []; p.updatedAt = ctx.now
  s.notifications = s.notifications.filter((n) => n.entityId !== id)
  audit(s, ctx, 'product.delete', 'product', id, { name: p.name })
}

/**
 * Fusionne un produit saisi en double dans le bon produit : lots, stock, ventes, factures, inventaires,
 * historique des prix, codes-barres et noms passent sur le produit gardé. Les quantités sont converties
 * si l'unité de base diffère (ex. doublon compté à la boîte, produit gardé compté à l'unité).
 */
export function mergeProducts(s: AppState, ctx: Ctx, keepId: string, dupId: string) {
  authorize(s, ctx, 'catalog.edit')
  if (keepId === dupId) throw new DomainError('VALIDATION_ERROR', 'Choisissez deux produits différents.')
  const keep = getProduct(s, keepId), dup = getProduct(s, dupId)
  if (keep.deletedAt || dup.deletedAt) throw new DomainError('VALIDATION_ERROR', 'Ce produit a déjà été supprimé ou fusionné.')
  const dupBase = dup.units.find((u) => u.factorToBaseUnit === 1)?.unitType ?? dup.units[0].unitType
  const k = keep.units.find((u) => u.unitType === dupBase)?.factorToBaseUnit
  if (!k) throw new DomainError('VALIDATION_ERROR', `Conditionnements incompatibles : « ${dup.name} » se compte en ${unitWord(dup, dupBase, 2)}, que « ${keep.name} » n'a pas. Ajoutez cette unité au produit gardé, puis recommencez.`)
  const q = (n: number) => n * k, pr = (n: number) => Math.round((n / k) * 10000) / 10000
  for (const l of s.lots) if (l.productId === dupId) { l.productId = keepId; l.purchasePriceBase = pr(l.purchasePriceBase) }
  for (const b of s.balances) if (b.productId === dupId) { b.productId = keepId; b.quantityBase = q(b.quantityBase) }
  for (const m of s.movements) if (m.productId === dupId) { m.productId = keepId; m.quantityDeltaBase = q(m.quantityDeltaBase) }
  for (const sale of s.sales) for (const it of sale.items) if (it.productId === dupId) {
    it.productId = keepId; it.baseQty = q(it.baseQty); if (it.uncoveredBase) it.uncoveredBase = q(it.uncoveredBase)
    for (const a of it.allocations) { a.quantityBase = q(a.quantityBase); a.purchasePriceSnapshot = pr(a.purchasePriceSnapshot) }
  }
  for (const r of s.customerReturns) if (r.productId === dupId) { r.productId = keepId; r.quantityBase = q(r.quantityBase) }
  for (const inv of s.invoices) for (const l of inv.lines) if (l.productId === dupId) { l.productId = keepId; l.quantityBase = q(l.quantityBase); l.purchasePriceBase = pr(l.purchasePriceBase) }
  for (const inv of s.inventories) for (const it of inv.items) if (it.productId === dupId) {
    it.productId = keepId; it.theoreticalQty = q(it.theoreticalQty); if (it.countedQty != null) it.countedQty = q(it.countedQty)
  }
  for (const h of s.priceHistory) if (h.productId === dupId) { h.productId = keepId; h.newValue = pr(h.newValue); if (h.oldValue != null) h.oldValue = pr(h.oldValue) }
  const names = [dup.name, `${dup.name} ${dup.dosage}`.trim(), ...dup.aliases].filter((n) => normalize(n) !== normalize(keep.name))
  keep.aliases = [...new Set([...keep.aliases, ...names])]
  keep.barcodes = [...new Set([...keep.barcodes, ...dup.barcodes])]
  if (!(keep.salePriceBase > 0) && dup.salePriceBase > 0) keep.salePriceBase = pr(dup.salePriceBase)
  if (!keep.discountPriceBase && dup.discountPriceBase) keep.discountPriceBase = pr(dup.discountPriceBase)
  if (!keep.purchasePriceBase && dup.purchasePriceBase) keep.purchasePriceBase = pr(dup.purchasePriceBase)
  keep.threshold = Math.max(keep.threshold, Math.round(dup.threshold * k))
  keep.controlled = keep.controlled || dup.controlled
  keep.updatedAt = ctx.now
  dup.deletedAt = ctx.now; dup.mergedInto = keepId; dup.active = false; dup.barcodes = []; dup.updatedAt = ctx.now
  s.notifications = s.notifications.filter((n) => n.entityId !== dupId)
  audit(s, ctx, 'product.merge', 'product', keepId, { kept: keep.name, merged: dup.name, mergedId: dupId, factor: k }, keep.controlled)
}

/** Modifie quelques champs d'un produit (forme, conditionnement…) en gardant le reste de la fiche. */
export function patchProduct(s: AppState, ctx: Ctx, id: string, patch: Partial<ProductInput>) {
  const p = getProduct(s, id)
  const { name, dosage, form, unitName, categoryId, controlled, barcodes, aliases, units } = p
  let { salePriceBase, threshold } = p
  // Unité de base changée : saveProduct convertit le stock ; le prix et le seuil suivent la même conversion.
  if (patch.units) {
    const used = s.balances.some((b) => b.productId === id && b.quantityBase !== 0) || s.movements.some((m) => m.productId === id)
      || s.sales.some((x) => x.items.some((it) => it.productId === id))
    const k = rescaleFactor(p.units, patch.units, used)
    if (k !== 1) { salePriceBase = Math.round((salePriceBase / k) * 10000) / 10000; threshold *= k }
  }
  return saveProduct(s, ctx, { name, dosage, form, unitName, categoryId, salePriceBase, threshold, controlled, barcodes, aliases, units, ...patch }, id)
}

// ---------- Ventes ----------
export interface CartLine { productId: string; unit: UnitType; qty: number; /** vendu au prix au rabais */ discount?: boolean; /** prix imposé par unité de vente (correction par le Responsable) */ price?: number }

export function previewSale(s: AppState, lines: CartLine[], locationId: string) {
  // Allocation FEFO globale en tenant compte des lignes multiples d'un même produit
  const balances = s.balances.map((b) => ({ ...b }))
  return lines.map((l) => {
    const product = getProduct(s, l.productId)
    const baseQty = toBase(product, l.unit, l.qty)
    const res = allocateFEFO(l.productId, baseQty, locationId, balances, s.lots)
    for (const a of res.allocations) {
      const b = balances.find((x) => x.lotId === a.lotId && x.locationId === a.locationId)!
      b.quantityBase -= a.quantityBase
    }
    return { line: l, product, baseQty, ...res }
  })
}

export function createSale(
  s: AppState, ctx: Ctx,
  args: { lines: CartLine[]; locationId: string; operationId: string; exceptionJustification?: string },
): Sale {
  authorize(s, ctx, 'sale.create')
  if (args.lines.length === 0) throw new DomainError('VALIDATION_ERROR', 'Le panier est vide.')
  guardOp(s, args.operationId)
  const preview = previewSale(s, args.lines, args.locationId)
  const noPrice = preview.filter((p) => !(p.product.salePriceBase > 0) && !(p.line.price !== undefined && p.line.price >= 0))
  if (noPrice.length)
    throw new DomainError('VALIDATION_ERROR', `Prix de vente à définir avant de vendre : ${noPrice.map((p) => p.product.name).join(', ')}.`)
  const missing = preview.filter((p) => p.missing > 0)
  if (missing.length) {
    if (!can(s, ctx.actor, 'sale.noStock'))
      throw new DomainError('STOCK_INSUFFICIENT', `Stock vendable insuffisant : ${missing.map((m) => m.product.name).join(', ')}.`)
    if (!args.exceptionJustification?.trim())
      throw new DomainError('VALIDATION_ERROR', 'Une justification est obligatoire pour une vente sans stock.')
  }
  s.counters.sale += 1
  const sale: Sale = {
    id: uid('s_'),
    number: `V-${String(s.counters.sale).padStart(5, '0')}`,
    status: 'validated',
    items: [],
    total: 0,
    createdBy: ctx.actor.id,
    createdAt: ctx.now,
    operationId: args.operationId,
    offline: !ctx.online,
  }
  for (const p of preview) {
    if (p.line.price !== undefined) authorize(s, ctx, 'sale.edit')
    const price = p.line.price !== undefined ? Math.round(p.line.price * 100) / 100 : linePrice(p.product, p.line.unit, p.line.discount)
    const discounted = price !== unitPrice(p.product, p.line.unit)
    const item: SaleItem = {
      productId: p.product.id, saleUnit: p.line.unit, saleQty: p.line.qty, baseQty: p.baseQty,
      unitPrice: price, lineTotal: Math.round(price * p.line.qty), allocations: p.allocations,
      uncoveredBase: p.missing || undefined,
      ...(discounted ? { discounted: true, catalogPrice: unitPrice(p.product, p.line.unit) } : {}),
    }
    sale.items.push(item)
    sale.total += item.lineTotal
    for (const a of p.allocations) {
      move(s, ctx, { productId: p.product.id, lotId: a.lotId, locationId: a.locationId, type: 'sale_out', quantityDeltaBase: -a.quantityBase, sourceType: 'sale', sourceId: sale.id })
    }
  }
  if (missing.length) {
    sale.exception = { justification: args.exceptionJustification!.trim(), approvedBy: ctx.actor.id }
    audit(s, ctx, 'sale.no_stock_exception', 'sale', sale.id, { justification: sale.exception.justification, products: missing.map((m) => m.product.name) })
    notify(s, ctx, { key: `anomaly:${sale.id}`, type: 'anomaly', severity: 'warning', entityType: 'sale', entityId: sale.id, title: 'Vente sans stock autorisée', body: `${sale.number} — ${sale.exception.justification}` })
  }
  s.sales.unshift(sale)
  if (!ctx.online) s.syncQueue.push({ operationId: args.operationId, kind: 'sale.create', entityId: sale.id, createdAt: ctx.now })
  audit(s, ctx, 'sale.validate', 'sale', sale.id, { total: sale.total, offline: !ctx.online })
  return sale
}

/** RG-005 : annulation par contre-opération liée. */
export function reverseSale(s: AppState, ctx: Ctx, saleId: string, reason: string) {
  authorize(s, ctx, 'sale.reverse')
  if (!reason.trim()) throw new DomainError('VALIDATION_ERROR', "Le motif d'annulation est obligatoire.")
  const sale = s.sales.find((x) => x.id === saleId)
  if (!sale || sale.status !== 'validated' || sale.reversalOf) throw new DomainError('VALIDATION_ERROR', 'Cette vente ne peut pas être annulée.')
  s.counters.sale += 1
  const rev: Sale = {
    id: uid('s_'), number: `A-${String(s.counters.sale).padStart(5, '0')}`, status: 'validated',
    items: sale.items.map((i) => ({ ...i, saleQty: -i.saleQty, baseQty: -i.baseQty, lineTotal: -i.lineTotal })),
    total: -sale.total, createdBy: ctx.actor.id, createdAt: ctx.now, operationId: uid('op_'), offline: !ctx.online, reversalOf: sale.id,
  }
  for (const i of sale.items) for (const a of i.allocations) {
    move(s, ctx, { productId: i.productId, lotId: a.lotId, locationId: a.locationId, type: 'sale_reversal', quantityDeltaBase: a.quantityBase, reason, sourceType: 'sale', sourceId: rev.id })
  }
  sale.status = 'reversed'
  sale.reversedBy = rev.id
  s.sales.unshift(rev)
  audit(s, ctx, 'sale.reverse', 'sale', sale.id, { reason, reversalId: rev.id })
}

/**
 * Correction d'une vente par le Responsable (erreur du vendeur : produit, quantité, unité, prix).
 * La vente d'origine est annulée par contre-opération (stock réintégré) et remplacée par une vente corrigée,
 * datée du même jour et attribuée au même vendeur : les totaux du jour deviennent justes, tout reste tracé.
 */
export function correctSale(s: AppState, ctx: Ctx, a: { saleId: string; lines: CartLine[]; reason: string; locationId?: string }): Sale {
  authorize(s, ctx, 'sale.edit')
  if (!a.reason.trim()) throw new DomainError('VALIDATION_ERROR', 'Indiquez le motif de la correction.')
  const orig = s.sales.find((x) => x.id === a.saleId)
  if (!orig || orig.status !== 'validated' || orig.reversalOf) throw new DomainError('VALIDATION_ERROR', 'Cette vente ne peut pas être corrigée.')
  if (!a.lines.length || a.lines.some((l) => !(l.qty > 0) || !Number.isInteger(l.qty))) throw new DomainError('VALIDATION_ERROR', 'Chaque ligne doit avoir une quantité entière positive (pour tout annuler, utilisez « Annuler la vente »).')
  if (a.lines.some((l) => l.price !== undefined && !(l.price >= 0))) throw new DomainError('VALIDATION_ERROR', 'Prix invalide.')
  const locationId = a.locationId ?? orig.items[0]?.allocations[0]?.locationId ?? s.settings.defaultSaleLocationId
  const reason = `Correction : ${a.reason.trim()}`
  reverseSale(s, ctx, orig.id, reason)
  const rev = s.sales.find((x) => x.id === orig.reversedBy)!
  rev.createdAt = orig.createdAt
  const next = createSale(s, ctx, { lines: a.lines, locationId, operationId: uid('op_'), exceptionJustification: reason })
  next.createdAt = orig.createdAt
  next.createdBy = orig.createdBy
  next.correctionOf = orig.id
  orig.correctedBy = next.id
  audit(s, ctx, 'sale.correct', 'sale', orig.id, { reason: a.reason.trim(), before: orig.total, after: next.total, correctionId: next.id })
  return next
}

/** F-037 / RG-009 : retour client avec validation responsable. */
export function customerReturn(s: AppState, ctx: Ctx, args: { saleId: string; productId: string; quantityBase: number; reason: string; restock: boolean }) {
  authorize(s, ctx, 'return.validate')
  const sale = s.sales.find((x) => x.id === args.saleId)
  if (!sale || sale.status !== 'validated' || sale.reversalOf) throw new DomainError('NOT_FOUND', 'Vente d’origine introuvable ou annulée.')
  const item = sale.items.find((i) => i.productId === args.productId)
  if (!item) throw new DomainError('VALIDATION_ERROR', 'Produit absent de la vente.')
  const already = s.customerReturns.filter((r) => r.saleId === sale.id && r.productId === args.productId).reduce((a, r) => a + r.quantityBase, 0)
  if (!(args.quantityBase > 0) || args.quantityBase + already > item.baseQty) throw new DomainError('VALIDATION_ERROR', 'Quantité de retour invalide.')
  if (!args.reason.trim()) throw new DomainError('VALIDATION_ERROR', 'Le motif est obligatoire.')
  const alloc = item.allocations[0]
  const amount = Math.round((item.lineTotal / item.baseQty) * args.quantityBase)
  const id = uid('ret_')
  if (args.restock && alloc) {
    move(s, ctx, { productId: args.productId, lotId: alloc.lotId, locationId: alloc.locationId, type: 'customer_return', quantityDeltaBase: args.quantityBase, reason: args.reason, sourceType: 'customer_return', sourceId: id })
  }
  s.customerReturns.unshift({ id, saleId: sale.id, productId: args.productId, quantityBase: args.quantityBase, amount, reason: args.reason, locationId: alloc?.locationId ?? '', lotId: alloc?.lotId ?? '', approvedBy: ctx.actor.id, createdAt: ctx.now })
  audit(s, ctx, 'customer_return.validate', 'sale', sale.id, { productId: args.productId, quantityBase: args.quantityBase, amount, restock: args.restock })
}

// ---------- Stock ----------
export function transferStock(s: AppState, ctx: Ctx, args: { lotId: string; from: string; to: string; quantityBase: number }) {
  authorize(s, ctx, 'stock.transfer')
  if (args.from === args.to) throw new DomainError('VALIDATION_ERROR', 'Les emplacements source et destination doivent différer.')
  const bal = s.balances.find((b) => b.lotId === args.lotId && b.locationId === args.from)
  if (!bal || bal.quantityBase < args.quantityBase || !(args.quantityBase > 0)) throw new DomainError('STOCK_INSUFFICIENT', 'Quantité insuffisante dans l’emplacement source.')
  const out = move(s, ctx, { productId: bal.productId, lotId: args.lotId, locationId: args.from, type: 'transfer_out', quantityDeltaBase: -args.quantityBase, sourceType: 'transfer', sourceId: args.lotId })
  const inn = move(s, ctx, { productId: bal.productId, lotId: args.lotId, locationId: args.to, type: 'transfer_in', quantityDeltaBase: args.quantityBase, sourceType: 'transfer', sourceId: args.lotId, linkedMovementId: out.id })
  out.linkedMovementId = inn.id
  audit(s, ctx, 'stock.transfer', 'lot', args.lotId, args)
}

export function adjustStock(s: AppState, ctx: Ctx, args: { lotId: string; locationId: string; delta: number; reason: string }) {
  authorize(s, ctx, 'stock.adjust')
  if (!args.reason.trim()) throw new DomainError('VALIDATION_ERROR', 'Le motif est obligatoire.')
  if (!args.delta) throw new DomainError('VALIDATION_ERROR', 'L’ajustement ne peut pas être nul.')
  const lot = s.lots.find((l) => l.id === args.lotId)
  if (!lot) throw new DomainError('NOT_FOUND', 'Lot introuvable.')
  const bal = s.balances.find((b) => b.lotId === args.lotId && b.locationId === args.locationId)
  if ((bal?.quantityBase ?? 0) + args.delta < 0) throw new DomainError('STOCK_INSUFFICIENT', 'L’ajustement rendrait le stock négatif.')
  move(s, ctx, { productId: lot.productId, lotId: lot.id, locationId: args.locationId, type: 'adjustment', quantityDeltaBase: args.delta, reason: args.reason, sourceType: 'adjustment', sourceId: lot.id })
  audit(s, ctx, 'stock.adjust', 'lot', lot.id, args)
}

/** F-026 : archive les lots périmés (sortie du stock, historique conservé). */
export function archiveExpiredLots(s: AppState, ctx: Ctx): number {
  authorize(s, ctx, 'stock.adjust')
  const today = todayISO(new Date(ctx.now))
  let n = 0
  for (const lot of s.lots.filter((l) => l.status === 'active' && isExpired(l, today))) {
    for (const b of s.balances.filter((x) => x.lotId === lot.id && x.quantityBase > 0)) {
      move(s, ctx, { productId: lot.productId, lotId: lot.id, locationId: b.locationId, type: 'expiry_archive', quantityDeltaBase: -b.quantityBase, reason: 'Lot périmé archivé', sourceType: 'lot', sourceId: lot.id })
    }
    lot.status = 'archived'
    n++
  }
  if (n) audit(s, ctx, 'lots.archive_expired', 'lot', '*', { count: n })
  return n
}

// ---------- Achats ----------
export interface InvoiceDraft {
  supplierId: string; invoiceNumber: string; invoiceDate: string; locationId: string; declaredTotal: number
  lines: (Omit<InvoiceLine, 'id'> & { id?: string })[]; fromOcr?: boolean; discount?: number; discountPct?: number; paidOnReceipt?: number; paidMethod?: string; notes?: string[]
}

export const invoiceGross = (lines: { quantityBase: number; purchasePriceBase: number }[]) =>
  Math.round(lines.reduce((a, l) => a + l.quantityBase * l.purchasePriceBase, 0) * 100) / 100
export const invoiceNet = (lines: { quantityBase: number; purchasePriceBase: number }[], discount = 0) =>
  Math.round((invoiceGross(lines) - (discount || 0)) * 100) / 100

export function saveInvoiceDraft(s: AppState, ctx: Ctx, d: InvoiceDraft, id?: string): Invoice {
  authorize(s, ctx, 'invoice.create')
  if ((d.discount ?? 0) < 0) throw new DomainError('VALIDATION_ERROR', 'La remise ne peut pas être négative.')
  const total = invoiceNet(d.lines, d.discount)
  if (id) {
    const inv = s.invoices.find((x) => x.id === id)
    if (!inv || inv.status !== 'draft') throw new DomainError('VALIDATION_ERROR', 'Facture déjà validée : modification impossible.')
    Object.assign(inv, { ...d, lines: d.lines.map((l) => ({ ...l, id: uid('il_') })), total })
    return inv
  }
  const inv: Invoice = {
    id: uid('inv_'), ...d, lines: d.lines.map((l) => ({ ...l, id: uid('il_') })), total, status: 'draft',
    payments: [], createdBy: ctx.actor.id, createdAt: ctx.now,
  }
  s.invoices.unshift(inv)
  audit(s, ctx, 'invoice.draft', 'invoice', inv.id, { number: d.invoiceNumber })
  return inv
}

/** F-013 / F-014 : validation atomique (lots + mouvements d'entrée + historique prix). */
export const HISTORICAL_PAYMENT_METHOD = 'Déjà payée (historique)'

/**
 * Facture ancienne enregistrée pour l'historique : fournisseur, prix d'achat de chaque produit, totaux et paiements,
 * SANS entrée en stock (la marchandise a déjà été vendue ou sera comptée par inventaire) ; date de péremption inutile.
 * « Déjà payée » : paiement daté du jour de la facture, sans dépense (l'argent est sorti avant l'application).
 */
export function recordHistoricalInvoice(s: AppState, ctx: Ctx, id: string, opts: { paid: boolean }): Invoice {
  authorize(s, ctx, 'invoice.validate')
  const inv = s.invoices.find((x) => x.id === id)
  if (!inv) throw new DomainError('NOT_FOUND', 'Facture introuvable.')
  if (inv.status !== 'draft') throw new DomainError('VALIDATION_ERROR', 'Facture déjà validée.')
  if (!inv.invoiceNumber.trim() || !inv.supplierId) throw new DomainError('VALIDATION_ERROR', 'Numéro et fournisseur obligatoires.')
  if (inv.lines.length === 0) throw new DomainError('VALIDATION_ERROR', 'La facture ne contient aucune ligne.')
  for (const l of inv.lines) {
    if (!l.productId) throw new DomainError('VALIDATION_ERROR', `Ligne « ${l.rawName ?? '?'} » : produit non associé.`)
    if (!(l.quantityBase > 0) || !(l.purchasePriceBase >= 0)) throw new DomainError('VALIDATION_ERROR', 'Quantités et coûts doivent être positifs.')
  }
  const gross = invoiceGross(inv.lines)
  inv.total = invoiceNet(inv.lines, inv.discount)
  const ratio = gross > 0 ? inv.total / gross : 1
  for (const l of inv.lines) {
    const cost = Math.round(l.purchasePriceBase * ratio * 100) / 100
    const p = s.products.find((x) => x.id === l.productId)
    // prix d'achat de référence = celui de la facture la plus récente
    const lastDate = s.invoices.filter((x) => x.id !== inv.id && x.status === 'validated' && x.lines.some((y) => y.productId === l.productId)).reduce((a, x) => (x.invoiceDate > a ? x.invoiceDate : a), '')
    if (p && cost > 0 && inv.invoiceDate >= lastDate) p.purchasePriceBase = cost
    s.priceHistory.unshift({ id: uid('ph_'), productId: l.productId, priceType: 'purchase', oldValue: null, newValue: cost, sourceId: inv.id, changedBy: ctx.actor.id, changedAt: ctx.now })
  }
  if (opts.paid && inv.total > 0) inv.payments.push({ id: uid('pay_'), amount: Math.round(inv.total * 100) / 100, paidAt: `${inv.invoiceDate}T12:00:00.000Z`, method: HISTORICAL_PAYMENT_METHOD, createdBy: ctx.actor.id })
  inv.status = 'validated'
  inv.historical = true
  inv.validatedBy = ctx.actor.id
  inv.validatedAt = ctx.now
  audit(s, ctx, 'invoice.history', 'invoice', inv.id, { total: inv.total, lines: inv.lines.length, paid: opts.paid })
  return inv
}

export function validateInvoice(s: AppState, ctx: Ctx, id: string): Invoice {
  authorize(s, ctx, 'invoice.validate')
  const inv = s.invoices.find((x) => x.id === id)
  if (!inv) throw new DomainError('NOT_FOUND', 'Facture introuvable.')
  if (inv.status !== 'draft') throw new DomainError('VALIDATION_ERROR', 'Facture déjà validée.')
  if (!inv.invoiceNumber.trim() || !inv.supplierId) throw new DomainError('VALIDATION_ERROR', 'Numéro et fournisseur obligatoires.')
  if (inv.lines.length === 0) throw new DomainError('VALIDATION_ERROR', 'La facture ne contient aucune ligne.')
  for (const l of inv.lines) {
    if (!l.productId) throw new DomainError('VALIDATION_ERROR', `Ligne « ${l.rawName ?? '?'} » : produit non associé.`)
    if (!(l.quantityBase > 0) || !(l.purchasePriceBase >= 0)) throw new DomainError('VALIDATION_ERROR', 'Quantités et coûts doivent être positifs.')
    if (!l.expiryDate) throw new DomainError('VALIDATION_ERROR', 'Chaque ligne doit avoir une date de péremption.')
    { const far = expiryError(l.expiryDate, todayISO(new Date(ctx.now))); if (far) throw new DomainError('VALIDATION_ERROR', far) }
  }
  const dup = s.invoices.find((x) => x.id !== id && x.status === 'validated' && x.supplierId === inv.supplierId && x.invoiceNumber.trim() === inv.invoiceNumber.trim())
  if (dup) throw new DomainError('DUPLICATE_SUSPECTED', 'Une facture validée porte déjà ce numéro pour ce fournisseur.')
  const gross = invoiceGross(inv.lines)
  inv.total = invoiceNet(inv.lines, inv.discount)
  if (inv.declaredTotal > 0 && Math.abs(inv.declaredTotal - inv.total) > 1)
    throw new DomainError('INVOICE_TOTAL_MISMATCH', `Le total déclaré (${inv.declaredTotal}) ne correspond pas au total des lignes${inv.discount ? ' après remise' : ''} (${Math.round(inv.total)}).`)
  if ((inv.paidOnReceipt ?? 0) > inv.total + 1) throw new DomainError('PAYMENT_EXCEEDS_BALANCE', 'Le montant payé à la réception dépasse le total de la facture.')
  // La remise globale est répartie au prorata pour obtenir le coût réel de chaque lot.
  const ratio = gross > 0 ? inv.total / gross : 1
  for (const l of inv.lines) {
    const cost = Math.round(l.purchasePriceBase * ratio * 100) / 100
    const lot = { id: uid('lot_'), productId: l.productId, invoiceId: inv.id, invoiceLineId: l.id, batchNumber: l.batchNumber, expiryDate: l.expiryDate, purchasePriceBase: cost, status: 'active' as const, createdAt: ctx.now }
    s.lots.push(lot)
    move(s, ctx, { productId: l.productId, lotId: lot.id, locationId: inv.locationId, type: 'purchase_in', quantityDeltaBase: l.quantityBase, sourceType: 'invoice', sourceId: inv.id })
    // le prix d'achat de référence suit la dernière facture reçue
    const prod = s.products.find((x) => x.id === l.productId)
    if (prod?.purchasePriceBase && cost > 0) prod.purchasePriceBase = cost
    const last = s.priceHistory.find((h) => h.productId === l.productId && h.priceType === 'purchase')
    if (!last || last.newValue !== cost)
      s.priceHistory.unshift({ id: uid('ph_'), productId: l.productId, priceType: 'purchase', oldValue: last?.newValue ?? null, newValue: cost, sourceId: inv.id, changedBy: ctx.actor.id, changedAt: ctx.now })
  }
  if ((inv.paidOnReceipt ?? 0) > 0) paySupplier(s, ctx, inv, Math.min(inv.paidOnReceipt!, inv.total), inv.paidMethod || 'Payé à la réception')
  inv.status = 'validated'
  inv.validatedBy = ctx.actor.id
  inv.validatedAt = ctx.now
  audit(s, ctx, 'invoice.validate', 'invoice', inv.id, { total: inv.total, lines: inv.lines.length, fromOcr: !!inv.fromOcr })
  return inv
}

/**
 * Correction d'une facture déjà validée : en-tête, lignes (produit, quantité, coût, péremption, lot),
 * ajout ou suppression de lignes. Le stock est corrigé par des mouvements tracés.
 */
export function editValidatedInvoice(s: AppState, ctx: Ctx, id: string, d: InvoiceDraft): Invoice {
  authorize(s, ctx, 'invoice.edit')
  const inv = s.invoices.find((x) => x.id === id)
  if (!inv) throw new DomainError('NOT_FOUND', 'Facture introuvable.')
  if (inv.status !== 'validated') throw new DomainError('VALIDATION_ERROR', 'Cette facture est un brouillon : enregistrez-la normalement.')
  if (inv.historical) throw new DomainError('VALIDATION_ERROR', "Facture d'historique (sans stock) : elle ne se corrige pas ici.")
  if (!d.invoiceNumber.trim() || !d.supplierId) throw new DomainError('VALIDATION_ERROR', 'Numéro et fournisseur obligatoires.')
  if (d.lines.length === 0) throw new DomainError('VALIDATION_ERROR', 'Une facture validée doit garder au moins une ligne.')
  if ((d.discount ?? 0) < 0) throw new DomainError('VALIDATION_ERROR', 'La remise ne peut pas être négative.')
  for (const l of d.lines) {
    if (!l.productId || !s.products.some((p) => p.id === l.productId)) throw new DomainError('VALIDATION_ERROR', `Ligne « ${l.rawName ?? '?'} » : produit non associé.`)
    if (!(l.quantityBase > 0) || !Number.isInteger(l.quantityBase) || !(l.purchasePriceBase >= 0)) throw new DomainError('VALIDATION_ERROR', 'Quantités et coûts doivent être positifs.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(l.expiryDate)) throw new DomainError('VALIDATION_ERROR', 'Chaque ligne doit avoir une date de péremption.')
    { const same = inv.lines.some((o) => o.productId === l.productId && o.expiryDate === l.expiryDate); const bad = same ? expiryTooFar(l.expiryDate) : expiryError(l.expiryDate, todayISO(new Date(ctx.now))); if (bad) throw new DomainError('VALIDATION_ERROR', bad) }
  }
  const dup = s.invoices.find((x) => x.id !== id && x.status === 'validated' && x.supplierId === d.supplierId && x.invoiceNumber.trim() === d.invoiceNumber.trim())
  if (dup) throw new DomainError('DUPLICATE_SUSPECTED', 'Une autre facture validée porte déjà ce numéro pour ce fournisseur.')
  const total = invoiceNet(d.lines, d.discount)
  if (d.declaredTotal > 0 && Math.abs(d.declaredTotal - total) > 1)
    throw new DomainError('INVOICE_TOTAL_MISMATCH', `Le total déclaré (${d.declaredTotal}) ne correspond pas au total des lignes (${Math.round(total)}).`)
  if (invoicePaid(inv) > total + 1) throw new DomainError('PAYMENT_EXCEEDS_BALANCE', `Déjà payé ${invoicePaid(inv)} FC : le nouveau total ne peut pas être inférieur.`)
  const gross = invoiceGross(d.lines)
  const ratio = gross > 0 ? total / gross : 1
  const reason = `Correction facture ${d.invoiceNumber.trim()}`
  const invLots = s.lots.filter((l) => l.invoiceId === inv.id)
  const lotOf = (lineId: string, i: number) => invLots.find((l) => l.invoiceLineId === lineId) ?? (invLots[i] && !invLots[i].invoiceLineId && invLots[i].productId === inv.lines[i].productId ? invLots[i] : undefined)
  const oldLots = new Map(inv.lines.map((l, i) => [l.id, lotOf(l.id, i)]))
  const label = (pid: string) => s.products.find((p) => p.id === pid)?.name ?? '?'
  const changeQty = (lotId: string, productId: string, delta: number) => {
    if (!delta) return
    const bal = s.balances.find((b) => b.lotId === lotId && b.locationId === inv.locationId)?.quantityBase ?? 0
    if (bal + delta < 0) throw new DomainError('STOCK_INSUFFICIENT', `« ${label(productId)} » : ${-delta} u. à retirer mais il n'en reste que ${bal} à l'emplacement de réception (déjà vendu ou transféré).`)
    move(s, ctx, { productId, lotId, locationId: inv.locationId, type: 'adjustment', quantityDeltaBase: delta, reason, sourceType: 'invoice_edit', sourceId: inv.id })
  }
  const kept = new Set<string>()
  const newLines: InvoiceLine[] = []
  for (const l of d.lines) {
    const old = l.id ? inv.lines.find((x) => x.id === l.id) : undefined
    const cost = Math.round(l.purchasePriceBase * ratio * 100) / 100
    const line: InvoiceLine = { ...l, id: old?.id ?? uid('il_') }
    newLines.push(line)
    const lot = old && oldLots.get(old.id)
    if (old && lot) {
      kept.add(old.id)
      if (l.productId !== lot.productId) {
        const used = s.movements.some((m) => m.lotId === lot.id && !['purchase_in', 'transfer_in', 'transfer_out', 'adjustment'].includes(m.type))
        if (used) throw new DomainError('VALIDATION_ERROR', `« ${label(lot.productId)} » a déjà été vendu ou retourné : impossible de changer le produit de cette ligne.`)
        lot.productId = l.productId
        for (const m of s.movements) if (m.lotId === lot.id) m.productId = l.productId
        for (const b of s.balances) if (b.lotId === lot.id) b.productId = l.productId
      }
      changeQty(lot.id, l.productId, l.quantityBase - old.quantityBase)
      Object.assign(lot, { invoiceLineId: line.id, expiryDate: l.expiryDate, batchNumber: l.batchNumber, purchasePriceBase: cost })
      if (lot.status === 'archived' && l.expiryDate >= todayISO(new Date(ctx.now)) && l.quantityBase > 0) lot.status = 'active'
    } else {
      const nl = { id: uid('lot_'), productId: l.productId, invoiceId: inv.id, invoiceLineId: line.id, batchNumber: l.batchNumber, expiryDate: l.expiryDate, purchasePriceBase: cost, status: 'active' as const, createdAt: ctx.now }
      s.lots.push(nl)
      move(s, ctx, { productId: l.productId, lotId: nl.id, locationId: inv.locationId, type: 'purchase_in', quantityDeltaBase: l.quantityBase, sourceType: 'invoice', sourceId: inv.id, reason })
    }
  }
  for (const old of inv.lines) {
    if (kept.has(old.id)) continue
    const lot = oldLots.get(old.id)
    if (!lot) continue
    changeQty(lot.id, lot.productId, -old.quantityBase)
    if (!s.balances.some((b) => b.lotId === lot.id && b.quantityBase > 0)) lot.status = 'archived'
  }
  Object.assign(inv, {
    supplierId: d.supplierId, invoiceNumber: d.invoiceNumber.trim(), invoiceDate: d.invoiceDate, declaredTotal: d.declaredTotal,
    discount: d.discount, discountPct: d.discountPct, lines: newLines, total, notes: d.notes ?? inv.notes,
  })
  audit(s, ctx, 'invoice.edit', 'invoice', inv.id, { number: inv.invoiceNumber, total, lines: newLines.length })
  return inv
}

/** Date de péremption et n° de lot d'un lot (ouvert aux opérateurs). */
export function updateLotInfo(s: AppState, ctx: Ctx, lotId: string, a: { expiryDate: string; batchNumber?: string }) {
  authorize(s, ctx, 'lot.edit')
  const lot = s.lots.find((l) => l.id === lotId)
  if (!lot) throw new DomainError('NOT_FOUND', 'Lot introuvable.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.expiryDate)) throw new DomainError('VALIDATION_ERROR', 'Date de péremption invalide.')
  { const bad = a.expiryDate === lot.expiryDate ? '' : expiryError(a.expiryDate, todayISO(new Date(ctx.now))); if (bad) throw new DomainError('VALIDATION_ERROR', bad) }
  const before = { expiryDate: lot.expiryDate, batchNumber: lot.batchNumber }
  lot.expiryDate = a.expiryDate
  if (a.batchNumber !== undefined) lot.batchNumber = a.batchNumber.trim() || undefined
  const inv = lot.invoiceId ? s.invoices.find((x) => x.id === lot.invoiceId) : undefined
  const line = inv?.lines.find((l) => l.id === lot.invoiceLineId) ?? (inv && inv.lines.filter((l) => l.productId === lot.productId).length === 1 ? inv.lines.find((l) => l.productId === lot.productId) : undefined)
  if (line) { line.expiryDate = lot.expiryDate; line.batchNumber = lot.batchNumber }
  audit(s, ctx, 'lot.update', 'lot', lot.id, { before, after: { expiryDate: lot.expiryDate, batchNumber: lot.batchNumber } })
  return lot
}

/**
 * Deux péremptions pour un même produit : sépare une partie d'un lot dans un autre lot
 * (même coût d'achat, même emplacement). Le stock total ne change pas.
 * Si un lot actif du produit a déjà cette date (et ce n° de lot), la quantité y est ajoutée.
 */
export function splitLot(s: AppState, ctx: Ctx, a: { lotId: string; locationId: string; quantityBase: number; expiryDate: string; batchNumber?: string }) {
  authorize(s, ctx, 'lot.edit')
  const lot = s.lots.find((l) => l.id === a.lotId)
  if (!lot || lot.status !== 'active') throw new DomainError('NOT_FOUND', 'Lot introuvable.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.expiryDate)) throw new DomainError('VALIDATION_ERROR', 'Date de péremption invalide.')
  { const far = expiryError(a.expiryDate, todayISO(new Date(ctx.now))); if (far) throw new DomainError('VALIDATION_ERROR', far) }
  const bal = s.balances.find((b) => b.lotId === lot.id && b.locationId === a.locationId)?.quantityBase ?? 0
  if (!(a.quantityBase > 0) || !Number.isInteger(a.quantityBase)) throw new DomainError('VALIDATION_ERROR', 'Quantité invalide.')
  if (a.quantityBase > bal) throw new DomainError('STOCK_INSUFFICIENT', `Ce lot n'a que ${bal} u. à cet emplacement.`)
  const batch = a.batchNumber?.trim() || undefined
  if (a.expiryDate === lot.expiryDate && batch === lot.batchNumber) throw new DomainError('VALIDATION_ERROR', 'Indiquez une autre date de péremption (ou un autre n° de lot).')
  let target = s.lots.find((l) => l.id !== lot.id && l.productId === lot.productId && l.status === 'active' && l.expiryDate === a.expiryDate && (l.batchNumber ?? undefined) === batch)
  if (!target) {
    target = { id: uid('lot_'), productId: lot.productId, splitFrom: lot.id, batchNumber: batch, expiryDate: a.expiryDate, purchasePriceBase: lot.purchasePriceBase, status: 'active', createdAt: ctx.now }
    s.lots.push(target)
  }
  const reason = `Séparation de lot : ${a.quantityBase} u. avec péremption ${a.expiryDate}`
  move(s, ctx, { productId: lot.productId, lotId: lot.id, locationId: a.locationId, type: 'adjustment', quantityDeltaBase: -a.quantityBase, reason, sourceType: 'lot_split', sourceId: target.id })
  move(s, ctx, { productId: lot.productId, lotId: target.id, locationId: a.locationId, type: 'adjustment', quantityDeltaBase: a.quantityBase, reason, sourceType: 'lot_split', sourceId: lot.id })
  audit(s, ctx, 'lot.split', 'lot', lot.id, { to: target.id, quantityBase: a.quantityBase, expiryDate: a.expiryDate })
  return target
}

export interface ExpiryScanEntry { expiryDate: string; batchNumber?: string; quantityBase: number }
export interface ExpiryScanResult { moved: number; added: number; removed: number; shortfall: number; unscanned: number }

/**
 * Péremptions scannées pour un produit à un emplacement : le stock existant est réparti sur les dates lues
 * (lots créés si besoin, mouvements « Ajustement » tracés). Options (droit « Corriger le stock ») :
 * ajouter ce qui manque, retirer ce qui n'a pas été scanné (comme un comptage).
 */
export function applyExpiryScan(s: AppState, ctx: Ctx, a: { productId: string; locationId: string; entries: ExpiryScanEntry[]; addMissing?: boolean; removeUnscanned?: boolean }): ExpiryScanResult {
  authorize(s, ctx, 'lot.edit')
  if (a.addMissing || a.removeUnscanned) authorize(s, ctx, 'stock.adjust')
  const p = getProduct(s, a.productId)
  if (!s.locations.some((l) => l.id === a.locationId)) throw new DomainError('NOT_FOUND', 'Emplacement introuvable.')
  // regroupe les lignes identiques (même date, même lot)
  const merged = new Map<string, ExpiryScanEntry>()
  for (const e of a.entries) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.expiryDate)) throw new DomainError('VALIDATION_ERROR', 'Date de péremption invalide.')
    { const far = expiryError(e.expiryDate, todayISO(new Date(ctx.now))); if (far) throw new DomainError('VALIDATION_ERROR', far) }
    if (!(e.quantityBase > 0) || !Number.isInteger(e.quantityBase)) continue
    const batch = e.batchNumber?.trim() || undefined
    const k = e.expiryDate + '|' + (batch ?? '')
    const m = merged.get(k)
    if (m) m.quantityBase += e.quantityBase
    else merged.set(k, { expiryDate: e.expiryDate, batchNumber: batch, quantityBase: e.quantityBase })
  }
  if (!merged.size) throw new DomainError('VALIDATION_ERROR', 'Aucune quantité scannée.')
  const bal = (lotId: string) => s.balances.find((b) => b.lotId === lotId && b.locationId === a.locationId)?.quantityBase ?? 0
  const lots = () => s.lots.filter((l) => l.productId === p.id && l.status === 'active')
  const lastCost = [...s.lots].filter((l) => l.productId === p.id).sort((x, y) => y.createdAt.localeCompare(x.createdAt))[0]?.purchasePriceBase ?? 0
  const reason = 'Péremptions scannées'
  const mv = (lotId: string, d: number, src = 'expiry_scan') => move(s, ctx, { productId: p.id, lotId, locationId: a.locationId, type: 'adjustment', quantityDeltaBase: d, reason, sourceType: src, sourceId: p.id })

  // 1. lot cible de chaque date scannée
  const targets: { lot: Lot; qty: number }[] = []
  for (const e of merged.values()) {
    let lot = lots().find((l) => l.expiryDate === e.expiryDate && (l.batchNumber ?? undefined) === e.batchNumber && !targets.some((t) => t.lot.id === l.id))
      ?? lots().find((l) => l.expiryDate === e.expiryDate && !l.batchNumber && !targets.some((t) => t.lot.id === l.id))
    if (lot && e.batchNumber && !lot.batchNumber) lot.batchNumber = e.batchNumber
    if (!lot) {
      lot = { id: uid('lot_'), productId: p.id, batchNumber: e.batchNumber, expiryDate: e.expiryDate, purchasePriceBase: lastCost, status: 'active', createdAt: ctx.now }
      s.lots.push(lot)
    }
    targets.push({ lot, qty: e.quantityBase })
  }
  // ce qu'un lot détient au-delà de ce qui a été scanné à sa date
  const spare = (id: string) => bal(id) - targets.filter((t) => t.lot.id === id).reduce((x, t) => x + t.qty, 0)
  const r: ExpiryScanResult = { moved: 0, added: 0, removed: 0, shortfall: 0, unscanned: 0 }

  // 2. le stock des autres lots (non scannés) passe sur les dates lues
  for (const t of targets) {
    let need = t.qty - bal(t.lot.id)
    if (need <= 0) continue
    const sources = lots().filter((l) => l.id !== t.lot.id && spare(l.id) > 0).sort((x, y) => x.expiryDate.localeCompare(y.expiryDate))
    for (const src of sources) {
      const take = Math.min(need, spare(src.id))
      if (t.lot.purchasePriceBase === 0 && src.purchasePriceBase) t.lot.purchasePriceBase = src.purchasePriceBase
      mv(src.id, -take); mv(t.lot.id, take)
      r.moved += take; need -= take
      if (!need) break
    }
    if (need > 0) {
      if (a.addMissing) { mv(t.lot.id, need, 'stock_correction'); r.added += need } else r.shortfall += need
    }
  }

  // 3. reste non scanné : conservé, ou retiré si demandé
  for (const l of lots()) {
    const t = targets.find((x) => x.lot.id === l.id)
    const extra = bal(l.id) - (t ? t.qty : 0)
    if (extra <= 0) continue
    if (a.removeUnscanned) { mv(l.id, -extra, 'stock_correction'); r.removed += extra } else r.unscanned += extra
  }
  audit(s, ctx, 'lot.expiry_scan', 'product', p.id, { locationId: a.locationId, entries: [...merged.values()], ...r })
  return r
}

/** Droits temporaires d'un opérateur (Responsable uniquement). */
export function setUserGrants(s: AppState, ctx: Ctx, userId: string, grants: string[], until?: string) {
  authorize(s, ctx, 'users.manage')
  const u = s.users.find((x) => x.id === userId)
  if (!u) throw new DomainError('NOT_FOUND', 'Utilisateur introuvable.')
  if (u.role !== 'operator') throw new DomainError('VALIDATION_ERROR', 'Le Responsable a déjà tous les droits.')
  const allowed = new Set(GRANTABLE.map((g) => g.cap as string))
  u.grants = grants.filter((g) => allowed.has(g))
  u.grantsUntil = u.grants.length && until ? until : undefined
  audit(s, ctx, 'user.grants', 'user', u.id, { grants: u.grants, until: u.grantsUntil ?? null })
}

export const invoicePaid = (inv: Invoice) => inv.payments.reduce((a, p) => a + p.amount, 0)
export const invoiceBalance = (inv: Invoice) => Math.max(0, Math.round(inv.total - invoicePaid(inv)))
export const invoicePayStatus = (inv: Invoice) => (invoicePaid(inv) <= 0 ? 'unpaid' : invoiceBalance(inv) <= 0 ? 'paid' : 'partial') as 'unpaid' | 'partial' | 'paid'

/** RG-008 : un paiement ne peut dépasser le solde dû. */
export function registerPayment(s: AppState, ctx: Ctx, invoiceId: string, amount: number, method: string) {
  authorize(s, ctx, 'invoice.validate')
  const inv = s.invoices.find((x) => x.id === invoiceId)
  if (!inv || inv.status !== 'validated') throw new DomainError('VALIDATION_ERROR', 'Seule une facture validée peut être réglée.')
  if (!(amount > 0)) throw new DomainError('VALIDATION_ERROR', 'Montant invalide.')
  if (amount > invoiceBalance(inv)) throw new DomainError('PAYMENT_EXCEEDS_BALANCE', 'Le paiement dépasse le solde dû.')
  paySupplier(s, ctx, inv, amount, method)
  audit(s, ctx, 'supplier_payment.create', 'invoice', inv.id, { amount, method })
}

/** Paiement fournisseur : ajouté à la facture ET enregistré comme dépense « Paiement fournisseur ». */
function paySupplier(s: AppState, ctx: Ctx, inv: Invoice, amount: number, method: string) {
  const payId = uid('pay_')
  inv.payments.push({ id: payId, amount, paidAt: ctx.now, method, createdBy: ctx.actor.id })
  // Payée avec l'argent d'une sortie « Achat ville » : la dépense existe déjà, pas de deuxième dépense.
  if (method === CITY_PURCHASE_METHOD) return
  const sup = s.suppliers.find((x) => x.id === inv.supplierId)
  s.expenses.unshift({
    id: uid('exp_'), category: SUPPLIER_PAYMENT_CATEGORY, amount, date: dayOf(ctx.now), note: `${sup?.name ?? 'Fournisseur'} · facture ${inv.invoiceNumber || '—'}`,
    createdBy: ctx.actor.id, createdAt: ctx.now, status: 'active', supplierId: inv.supplierId, invoiceId: inv.id, paymentId: payId, method,
  })
}

/** Paiement d'un fournisseur sans choisir la facture : réparti sur ses factures impayées, de la plus ancienne à la plus récente. */
export function paySupplierAccount(s: AppState, ctx: Ctx, supplierId: string, amount: number, method: string) {
  authorize(s, ctx, 'invoice.validate')
  if (!(amount > 0)) throw new DomainError('VALIDATION_ERROR', 'Montant invalide.')
  // plus ancienne d'abord (à date égale : la première saisie, les factures récentes étant en tête de liste)
  const open = s.invoices.map((inv, k) => ({ inv, k })).filter(({ inv: i }) => i.supplierId === supplierId && i.status === 'validated' && invoiceBalance(i) > 0)
    .sort((a, b) => a.inv.invoiceDate.localeCompare(b.inv.invoiceDate) || b.k - a.k).map((x) => x.inv)
  const due = open.reduce((a, i) => a + invoiceBalance(i), 0)
  if (!open.length) throw new DomainError('VALIDATION_ERROR', 'Ce fournisseur n’a aucune facture impayée.')
  if (amount > due + 0.5) throw new DomainError('PAYMENT_EXCEEDS_BALANCE', `Le paiement dépasse le solde dû (${Math.round(due)} FC).`)
  let left = amount
  for (const inv of open) {
    if (left <= 0) break
    const part = Math.min(left, invoiceBalance(inv))
    paySupplier(s, ctx, inv, Math.round(part * 100) / 100, method)
    left -= part
  }
  audit(s, ctx, 'supplier_payment.create', 'supplier', supplierId, { amount, method })
}

export interface CityPurchaseDay { date: string; outflows: number; outCount: number; invoices: number; invoiceList: { id: string; number: string; supplierId: string; amount: number; status: string }[]; others: number; diff: number }

/**
 * Achat ville : pour chaque jour, total des sorties « Achat ville » comparé au total des factures de ce jour
 * payées par Achat ville. Écart = factures − sorties (négatif : argent sorti sans facture ; positif : factures au-delà de la sortie).
 * « others » : autres factures non payées du même jour (peut-être à marquer « Achat ville »).
 */
export function cityPurchaseReport(s: AppState, month: string): CityPurchaseDay[] {
  const days = new Map<string, CityPurchaseDay>()
  const day = (d: string) => { let x = days.get(d); if (!x) { x = { date: d, outflows: 0, outCount: 0, invoices: 0, invoiceList: [], others: 0, diff: 0 }; days.set(d, x) } return x }
  for (const e of s.expenses) if (e.status === 'active' && e.category === CITY_PURCHASE_CATEGORY && e.date.startsWith(month)) { const x = day(e.date); x.outflows += e.amount; x.outCount++ }
  for (const inv of s.invoices) {
    if (!inv.invoiceDate.startsWith(month)) continue
    const city = inv.status === 'validated' ? inv.payments.filter((p) => p.method === CITY_PURCHASE_METHOD).reduce((a, p) => a + p.amount, 0)
      : inv.paidMethod === CITY_PURCHASE_METHOD ? inv.total : 0
    if (city > 0) { const x = day(inv.invoiceDate); x.invoices += city; x.invoiceList.push({ id: inv.id, number: inv.invoiceNumber, supplierId: inv.supplierId, amount: city, status: inv.status }) }
    else if (inv.status === 'draft' || invoiceBalance(inv) > 0) { if (days.has(inv.invoiceDate) || s.expenses.some((e) => e.status === 'active' && e.category === CITY_PURCHASE_CATEGORY && e.date === inv.invoiceDate)) day(inv.invoiceDate).others += inv.total }
  }
  return [...days.values()].map((x) => ({ ...x, diff: Math.round((x.invoices - x.outflows) * 100) / 100 })).sort((a, b) => b.date.localeCompare(a.date))
}

/** Total payé à chaque fournisseur, par mois (AAAA-MM). */
export function supplierPaymentsByMonth(s: AppState): Map<string, Map<string, number>> {
  const m = new Map<string, Map<string, number>>()
  for (const inv of s.invoices) for (const p of inv.payments) {
    const row = m.get(inv.supplierId) ?? new Map<string, number>()
    const k = dayOf(p.paidAt).slice(0, 7)
    row.set(k, (row.get(k) ?? 0) + p.amount)
    m.set(inv.supplierId, row)
  }
  return m
}

export function saveSupplier(s: AppState, ctx: Ctx, f: { name: string; phone: string; email?: string; address?: string; contactName?: string }, id?: string): Supplier {
  authorize(s, ctx, id ? 'catalog.edit' : 'invoice.create')
  if (!f.name.trim()) throw new DomainError('VALIDATION_ERROR', 'Le nom du fournisseur est obligatoire.')
  if (s.suppliers.some((x) => x.id !== id && x.name.trim().toUpperCase() === f.name.trim().toUpperCase())) throw new DomainError('VALIDATION_ERROR', 'Ce fournisseur existe déjà.')
  const clean = { name: f.name.trim(), phone: f.phone.trim(), email: f.email?.trim() || undefined, address: f.address?.trim() || undefined, contactName: f.contactName?.trim() || undefined }
  if (id) {
    const sup = s.suppliers.find((x) => x.id === id)
    if (!sup) throw new DomainError('NOT_FOUND', 'Fournisseur introuvable.')
    Object.assign(sup, clean)
    audit(s, ctx, 'supplier.update', 'supplier', id, { name: clean.name })
    return sup
  }
  const sup: Supplier = { id: uid('sup_'), ...clean, active: true, createdAt: ctx.now }
  s.suppliers.push(sup)
  audit(s, ctx, 'supplier.create', 'supplier', sup.id, { name: clean.name })
  return sup
}

export function supplierReturn(s: AppState, ctx: Ctx, args: { lotId: string; locationId: string; quantityBase: number; reason: string }) {
  authorize(s, ctx, 'stock.adjust')
  if (!args.reason.trim()) throw new DomainError('VALIDATION_ERROR', 'Le motif est obligatoire.')
  const lot = s.lots.find((l) => l.id === args.lotId)
  const bal = s.balances.find((b) => b.lotId === args.lotId && b.locationId === args.locationId)
  if (!lot || !bal || bal.quantityBase < args.quantityBase || !(args.quantityBase > 0)) throw new DomainError('STOCK_INSUFFICIENT', 'Quantité insuffisante.')
  move(s, ctx, { productId: lot.productId, lotId: lot.id, locationId: args.locationId, type: 'supplier_return', quantityDeltaBase: -args.quantityBase, reason: args.reason, sourceType: 'supplier_return', sourceId: lot.invoiceId ?? lot.id })
  audit(s, ctx, 'supplier_return.create', 'lot', lot.id, args)
}

// ---------- Dépenses & caisse ----------
export function addExpense(s: AppState, ctx: Ctx, e: { category: string; amount: number; date: string; note: string }) {
  authorize(s, ctx, 'expense.create')
  if (!(e.amount > 0)) throw new DomainError('VALIDATION_ERROR', 'Le montant doit être positif.')
  if (!e.note.trim()) throw new DomainError('VALIDATION_ERROR', 'Le motif est obligatoire.')
  const id = uid('exp_')
  s.expenses.unshift({ id, ...e, createdBy: ctx.actor.id, createdAt: ctx.now, status: 'active' })
  audit(s, ctx, 'expense.create', 'expense', id, { amount: e.amount, category: e.category })
}

export function cancelExpense(s: AppState, ctx: Ctx, id: string) {
  authorize(s, ctx, 'cash.close')
  const e = s.expenses.find((x) => x.id === id)
  if (!e || e.status !== 'active') throw new DomainError('NOT_FOUND', 'Dépense introuvable.')
  if (s.cashClosures.some((c) => c.date === e.date)) throw new DomainError('VALIDATION_ERROR', 'La caisse de ce jour est clôturée.')
  e.status = 'cancelled'
  // Paiement fournisseur annulé : retiré de la facture (le solde dû revient)
  if (e.paymentId) { const inv = s.invoices.find((i) => i.id === e.invoiceId); if (inv) inv.payments = inv.payments.filter((p) => p.id !== e.paymentId) }
  audit(s, ctx, 'expense.cancel', 'expense', id, { amount: e.amount })
}

/** Le Responsable corrige une dépense (catégorie, montant, date, motif). */
export function editExpense(s: AppState, ctx: Ctx, id: string, f: { category: string; amount: number; date: string; note: string }) {
  authorize(s, ctx, 'cash.close')
  const e = s.expenses.find((x) => x.id === id)
  if (!e || e.status !== 'active') throw new DomainError('NOT_FOUND', 'Dépense introuvable.')
  if (!(f.amount > 0)) throw new DomainError('VALIDATION_ERROR', 'Le montant doit être positif.')
  if (!f.note.trim()) throw new DomainError('VALIDATION_ERROR', 'Le motif est obligatoire.')
  if ([e.date, f.date].some((d) => s.cashClosures.some((c) => c.date === d))) throw new DomainError('VALIDATION_ERROR', 'La caisse de ce jour est clôturée.')
  if (e.paymentId) {
    const inv = s.invoices.find((i) => i.id === e.invoiceId)
    const pay = inv?.payments.find((p) => p.id === e.paymentId)
    if (inv && pay) {
      if (f.amount > invoiceBalance(inv) + pay.amount + 0.5) throw new DomainError('PAYMENT_EXCEEDS_BALANCE', 'Le paiement dépasse le solde dû de la facture.')
      pay.amount = f.amount
    }
    f = { ...f, category: SUPPLIER_PAYMENT_CATEGORY }
  }
  const before = { amount: e.amount, category: e.category, date: e.date, note: e.note }
  Object.assign(e, { ...f, note: f.note.trim(), editedBy: ctx.actor.id, editedAt: ctx.now })
  audit(s, ctx, 'expense.edit', 'expense', id, { before, after: f })
}

export function cashSummary(s: AppState, date: string) {
  const sales = s.sales.filter((x) => dayOf(x.createdAt) === date).reduce((a, x) => a + x.total, 0)
  const returns = s.customerReturns.filter((r) => dayOf(r.createdAt) === date).reduce((a, r) => a + r.amount, 0)
  const day = s.expenses.filter((e) => e.status === 'active' && e.date === date)
  // Les paiements fournisseurs sont des dépenses (total des dépenses) ; seuls ceux payés en espèces sortent de la caisse.
  const expenses = day.reduce((a, e) => a + e.amount, 0)
  const cashOut = day.filter((e) => !e.paymentId || e.method === 'Espèces').reduce((a, e) => a + e.amount, 0)
  const linked = new Set(s.expenses.map((e) => e.paymentId).filter(Boolean))
  const supplierPayments = s.invoices.flatMap((i) => i.payments).filter((p) => dayOf(p.paidAt) === date && p.method === 'Espèces').reduce((a, p) => a + p.amount, 0)
  const legacy = s.invoices.flatMap((i) => i.payments).filter((p) => !linked.has(p.id) && dayOf(p.paidAt) === date && p.method === 'Espèces').reduce((a, p) => a + p.amount, 0)
  const supplierPaid = day.filter((e) => e.paymentId).reduce((a, e) => a + e.amount, 0)
  return { sales: sales - returns, expenses, supplierPaid, supplierPayments, cashOut: cashOut + legacy, theoretical: sales - returns - cashOut - legacy }
}

export function closeCash(s: AppState, ctx: Ctx, date: string, physical: number, note: string) {
  authorize(s, ctx, 'cash.close')
  if (s.cashClosures.some((c) => c.date === date)) throw new DomainError('VALIDATION_ERROR', 'Cette journée est déjà clôturée.')
  if (!(physical >= 0)) throw new DomainError('VALIDATION_ERROR', 'Solde physique invalide.')
  const sum = cashSummary(s, date)
  const difference = physical - sum.theoretical
  if (difference !== 0 && !note.trim()) throw new DomainError('VALIDATION_ERROR', 'Expliquez l’écart de caisse.')
  const id = uid('cc_')
  s.cashClosures.unshift({ id, date, ...sum, physical, difference, note, closedBy: ctx.actor.id, closedAt: ctx.now })
  audit(s, ctx, 'cash.close', 'cash_closure', id, { date, theoretical: sum.theoretical, physical, difference })
  if (difference !== 0) notify(s, ctx, { key: `cash:${date}`, type: 'anomaly', severity: 'warning', entityType: 'cash', entityId: id, title: 'Écart de caisse', body: `${date} : écart de ${difference} FC` })
}

// ---------- Inventaire ----------
export function startInventory(s: AppState, ctx: Ctx, args: { name: string; scope: InventorySession['scope']; locationId?: string; categoryId?: string; blind: boolean }): InventorySession {
  authorize(s, ctx, 'inventory.count')
  const products = new Map(s.products.map((p) => [p.id, p]))
  const items = s.balances
    .filter((b) => {
      const lot = s.lots.find((l) => l.id === b.lotId)
      if (!lot || lot.status !== 'active') return false
      if (args.scope === 'location' && b.locationId !== args.locationId) return false
      if (args.scope === 'category' && products.get(b.productId)?.categoryId !== args.categoryId) return false
      return b.quantityBase > 0
    })
    .map((b) => ({ productId: b.productId, lotId: b.lotId, locationId: b.locationId, theoreticalQty: b.quantityBase, countedQty: null }))
  if (!items.length) throw new DomainError('VALIDATION_ERROR', 'Aucun stock dans ce périmètre.')
  const inv: InventorySession = { id: uid('ivt_'), ...args, status: 'open', items, startedAt: ctx.now, startedBy: ctx.actor.id }
  s.inventories.unshift(inv)
  audit(s, ctx, 'inventory.start', 'inventory', inv.id, { scope: args.scope, items: items.length })
  return inv
}

export function countInventory(s: AppState, ctx: Ctx, invId: string, idx: number, counted: number | null, justification?: string) {
  authorize(s, ctx, 'inventory.count')
  const inv = s.inventories.find((x) => x.id === invId)
  if (!inv) throw new DomainError('NOT_FOUND', 'Inventaire introuvable.')
  if (inv.status === 'closed') throw new DomainError('INVENTORY_CLOSED', 'Inventaire clôturé : modification impossible.')
  if (counted !== null && (!(counted >= 0) || !Number.isInteger(counted))) throw new DomainError('VALIDATION_ERROR', 'Quantité comptée invalide.')
  inv.items[idx].countedQty = counted
  if (justification !== undefined) inv.items[idx].justification = justification
}

export function closeInventory(s: AppState, ctx: Ctx, invId: string) {
  authorize(s, ctx, 'inventory.close')
  const inv = s.inventories.find((x) => x.id === invId && !x.deletedAt)
  if (!inv) throw new DomainError('NOT_FOUND', 'Inventaire introuvable.')
  if (inv.status === 'closed') throw new DomainError('INVENTORY_CLOSED', 'Inventaire déjà clôturé.')
  if (inv.items.some((i) => i.countedQty === null)) throw new DomainError('VALIDATION_ERROR', 'Toutes les lignes doivent être comptées.')
  const gaps = inv.items.filter((i) => i.countedQty! !== i.theoreticalQty)
  if (gaps.some((g) => !g.justification?.trim())) throw new DomainError('VALIDATION_ERROR', 'Chaque écart doit être justifié avant clôture.')
  for (const g of gaps) {
    const current = s.balances.find((b) => b.lotId === g.lotId && b.locationId === g.locationId)?.quantityBase ?? 0
    const delta = g.countedQty! - current
    if (delta !== 0) move(s, ctx, { productId: g.productId, lotId: g.lotId, locationId: g.locationId, type: 'inventory_adjustment', quantityDeltaBase: delta, reason: g.justification, sourceType: 'inventory', sourceId: inv.id })
    const p = s.products.find((x) => x.id === g.productId)
    if (p?.controlled) notify(s, ctx, { key: `ctrl-inv:${inv.id}:${g.lotId}`, type: 'anomaly', severity: 'danger', entityType: 'product', entityId: p.id, title: 'Écart sur produit contrôlé', body: `${p.name} : écart de ${g.countedQty! - g.theoreticalQty} unités.` })
  }
  inv.status = 'closed'
  inv.closedAt = ctx.now
  inv.closedBy = ctx.actor.id
  audit(s, ctx, 'inventory.close', 'inventory', inv.id, { gaps: gaps.length })
}

/**
 * Supprime un inventaire (en cours ou clôturé). Pour un inventaire clôturé, `revert` annule aussi
 * les corrections de stock qu'il avait appliquées (mouvements inverses, tracés).
 */
export function deleteInventory(s: AppState, ctx: Ctx, invId: string, opts: { revert: boolean }) {
  authorize(s, ctx, 'inventory.close')
  const inv = s.inventories.find((x) => x.id === invId && !x.deletedAt)
  if (!inv) throw new DomainError('NOT_FOUND', 'Inventaire introuvable.')
  let reverted = 0
  if (inv.status === 'closed' && opts.revert) {
    const moves = s.movements.filter((m) => m.sourceType === 'inventory' && m.sourceId === inv.id && m.type === 'inventory_adjustment')
    // Vérifier d'abord que tout peut être annulé (sinon rien n'est fait).
    const need = new Map<string, number>()
    for (const m of moves) { const k = m.lotId + '|' + m.locationId; need.set(k, (need.get(k) ?? 0) - m.quantityDeltaBase) }
    for (const [k, delta] of need) {
      const [lotId, locationId] = k.split('|')
      const bal = s.balances.find((b) => b.lotId === lotId && b.locationId === locationId)?.quantityBase ?? 0
      if (bal + delta < 0) {
        const lot = s.lots.find((l) => l.id === lotId)
        const name = s.products.find((p) => p.id === lot?.productId)?.name ?? '?'
        throw new DomainError('STOCK_INSUFFICIENT', `Impossible d'annuler la correction de « ${name} » : ce stock a déjà été vendu. Supprimez sans annuler les corrections.`)
      }
    }
    for (const m of moves) {
      move(s, ctx, { productId: m.productId, lotId: m.lotId, locationId: m.locationId, type: 'inventory_adjustment', quantityDeltaBase: -m.quantityDeltaBase, reason: `Annulation de l'inventaire « ${inv.name} »`, sourceType: 'inventory_cancel', sourceId: inv.id })
      reverted++
    }
  }
  inv.deletedAt = ctx.now
  inv.deletedBy = ctx.actor.id
  audit(s, ctx, 'inventory.delete', 'inventory', inv.id, { name: inv.name, status: inv.status, reverted })
  return reverted
}

// ---------- Notifications ----------
function notify(s: AppState, ctx: Ctx, n: Omit<AppState['notifications'][number], 'id' | 'status' | 'createdAt'>) {
  if (s.notifications.some((x) => x.key === n.key && x.status !== 'processed')) return
  s.notifications.unshift({ ...n, id: uid('n_'), status: 'unread', createdAt: ctx.now })
}

/** F-072 : recalcul des alertes ruptures / seuils / péremptions / dettes. */
export function refreshAlerts(s: AppState, ctx: Ctx) {
  const today = todayISO(new Date(ctx.now))
  const active = new Set<string>()
  const push = (n: Parameters<typeof notify>[2]) => { active.add(n.key); notify(s, ctx, n) }
  const received = new Set(s.lots.map((l) => l.productId))
  // Même molécule (plusieurs noms, seuil de groupe) : une seule alerte sur le stock total du groupe
  const grouped = new Set<string>()
  for (const g of alertGroups(s)) {
    if (!g.products.some((p) => received.has(p.id))) continue
    g.products.forEach((p) => grouped.add(p.id))
    const q = groupQty(s, g, today), th = groupThreshold(s, g.key)
    const names = g.products.map((p) => p.name).join(', ')
    if (q <= 0) push({ key: `goos:${g.key}`, type: 'out_of_stock', severity: 'danger', entityType: 'molecule', entityId: g.key, title: 'Rupture de la molécule', body: `${g.label} : plus aucun stock (${names}).` })
    else if (q <= th) push({ key: `glow:${g.key}`, type: 'low_stock', severity: 'warning', entityType: 'molecule', entityId: g.key, title: 'Molécule sous le seuil', body: `${g.label} : ${q} unités au total (seuil ${th}) — ${names}.` })
  }
  // Catégorie : moins de N produits différents en stock
  for (const c of s.categories) {
    if (!(c.minInStock && c.minInStock > 0) || c.archived) continue
    const n = categoryInStock(s, c.id, today)
    if (n < c.minInStock) push({ key: `cat:${c.id}`, type: 'low_stock', severity: 'warning', entityType: 'category', entityId: c.id, title: 'Catégorie peu fournie', body: `${c.name} : ${n} produit(s) en stock (minimum ${c.minInStock}).` })
  }
  for (const p of s.products.filter((x) => x.active)) {
    if (grouped.has(p.id)) continue
    const q = sellableQty(p.id, s.balances, s.lots, undefined, today)
    // Un produit jamais reçu (ex. créé par import, facture encore en brouillon) n'est pas « en rupture ».
    if (!received.has(p.id)) continue
    if (q <= 0) push({ key: `oos:${p.id}`, type: 'out_of_stock', severity: 'danger', entityType: 'product', entityId: p.id, title: 'Rupture de stock', body: `${p.name} ${p.dosage} n'est plus disponible à la vente.` })
    else if (q <= p.threshold) push({ key: `low:${p.id}`, type: 'low_stock', severity: 'warning', entityType: 'product', entityId: p.id, title: 'Stock sous le seuil', body: `${p.name} ${p.dosage} : ${q} unités restantes (seuil ${p.threshold}).` })
  }
  for (const lot of s.lots.filter((l) => l.status === 'active')) {
    const qty = s.balances.filter((b) => b.lotId === lot.id).reduce((a, b) => a + b.quantityBase, 0)
    if (qty <= 0) continue
    const p = s.products.find((x) => x.id === lot.productId)
    const days = Math.round((Date.parse(lot.expiryDate) - Date.parse(today)) / 86400000)
    if (days < 0) push({ key: `expired:${lot.id}`, type: 'expired', severity: 'danger', entityType: 'lot', entityId: lot.id, title: 'Lot périmé en stock', body: `${p?.name} — lot ${lot.batchNumber ?? '—'} (${qty} u.) à archiver.` })
    else if (days <= s.settings.expiryAlertDays) push({ key: `exp:${lot.id}`, type: 'expiry', severity: 'warning', entityType: 'lot', entityId: lot.id, title: 'Péremption proche', body: `${p?.name} — lot ${lot.batchNumber ?? '—'} expire le ${lot.expiryDate} (${qty} u.).` })
  }
  for (const inv of s.invoices.filter((i) => i.status === 'validated' && invoiceBalance(i) > 0)) {
    const age = Math.round((Date.parse(today) - Date.parse(inv.invoiceDate)) / 86400000)
    if (age > 30) push({ key: `debt:${inv.id}`, type: 'debt', severity: 'warning', entityType: 'invoice', entityId: inv.id, title: 'Dette fournisseur ancienne', body: `Facture ${inv.invoiceNumber} : ${invoiceBalance(inv)} FC dus depuis ${age} jours.` })
  }
  // Les alertes devenues sans objet sont marquées traitées automatiquement
  for (const n of s.notifications) {
    if (['out_of_stock', 'low_stock', 'expiry', 'expired', 'debt'].includes(n.type) && n.status !== 'processed' && !active.has(n.key)) n.status = 'processed'
  }
  pruneNotifications(s)
}

/** Nombre de notifications traitées gardées : les plus anciennes sont supprimées pour garder l'application légère. */
export const KEEP_NOTIFICATIONS = 15
export function pruneNotifications(s: AppState) {
  const done = s.notifications.filter((n) => n.status === 'processed').sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  if (done.length <= KEEP_NOTIFICATIONS) return
  const drop = new Set(done.slice(KEEP_NOTIFICATIONS).map((n) => n.id))
  s.notifications = s.notifications.filter((n) => !drop.has(n.id))
}

/** Heure de la réquisition quotidienne : « 17:00 » par défaut, vide = désactivée. */
export const requisitionTime = (s: AppState) => s.settings.requisitionTime ?? '17:00'

/** La réquisition du jour est due : heure passée et pas encore envoyée aujourd'hui. */
export function requisitionDue(s: AppState, now = new Date()): boolean {
  const t = requisitionTime(s)
  if (!/^\d{2}:\d{2}$/.test(t)) return false
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  return hm >= t && !s.notifications.some((n) => n.key === `req:${todayISO(now)}`)
}

/** Alerte quotidienne : produits en rupture ou sous le seuil, à commander (lien vers Réapprovisionnement). */
export function createRequisitionNotice(s: AppState, ctx: Ctx) {
  const now = new Date(ctx.now), today = todayISO(now)
  const key = `req:${today}`
  if (s.notifications.some((n) => n.key === key)) return undefined
  const received = new Set(s.lots.map((l) => l.productId))
  let out = 0, low = 0
  const grouped = new Set<string>()
  for (const g of alertGroups(s)) {
    if (!g.products.some((p) => received.has(p.id))) continue
    g.products.forEach((p) => grouped.add(p.id))
    const q = groupQty(s, g, today)
    if (q <= 0) out++; else if (q <= groupThreshold(s, g.key)) low++
  }
  for (const p of s.products) {
    if (!p.active || p.deletedAt || !received.has(p.id) || grouped.has(p.id)) continue
    const q = sellableQty(p.id, s.balances, s.lots, undefined, today)
    if (q <= 0) out++; else if (q <= p.threshold) low++
  }
  const n: AppNotification = { id: uid('n_'), key, type: 'requisition', severity: out ? 'danger' : 'info', entityType: 'restock', entityId: today, status: 'unread', createdAt: ctx.now,
    title: 'Réquisition du jour', body: out + low ? `${out + low} produit(s) à commander : ${out} en rupture, ${low} sous le seuil. Ouvrez Réapprovisionnement pour préparer la réquisition.` : 'Aucun produit à commander aujourd\'hui.' }
  s.notifications.unshift(n)
  return n
}

// ---------- Présence ----------
export function toggleAttendance(s: AppState, ctx: Ctx) {
  const dateKey = ctx.now.slice(0, 10)
  const open = s.attendance.find((a) => a.userId === ctx.actor.id && !a.checkOutAt)
  if (open) { open.checkOutAt = ctx.now; audit(s, ctx, 'attendance.check_out', 'attendance', open.id) }
  else {
    const id = uid('att_')
    s.attendance.unshift({ id, userId: ctx.actor.id, checkInAt: ctx.now, dateKey })
    audit(s, ctx, 'attendance.check_in', 'attendance', id)
  }
}

// ---------- Utilisateurs & paramètres ----------
export function saveUser(s: AppState, ctx: Ctx, input: { displayName: string; email: string; role: Role; productForm?: User['productForm'] }, id?: string) {
  const { productForm, ...u } = input
  authorize(s, ctx, 'users.manage')
  if (!u.displayName.trim() || !/^\S+@\S+\.\S+$/.test(u.email)) throw new DomainError('VALIDATION_ERROR', 'Nom et e-mail valides requis.')
  if (id) {
    const x = s.users.find((y) => y.id === id)!
    Object.assign(x, u)
    if (productForm) x.productForm = productForm; else delete x.productForm
    audit(s, ctx, 'user.update', 'user', id, { role: u.role, productForm: productForm ?? null })
  } else {
    if (s.users.some((y) => normalize(y.email) === normalize(u.email))) throw new DomainError('DUPLICATE_SUSPECTED', 'Cet e-mail existe déjà.')
    const nu: User = { id: uid('u_'), ...u, ...(productForm ? { productForm } : {}), active: true, authProvider: 'password', createdAt: ctx.now }
    s.users.push(nu)
    audit(s, ctx, 'user.create', 'user', nu.id, { role: u.role })
  }
}

export function toggleUser(s: AppState, ctx: Ctx, id: string) {
  authorize(s, ctx, 'users.manage')
  if (id === ctx.actor.id) throw new DomainError('VALIDATION_ERROR', 'Vous ne pouvez pas désactiver votre propre compte.')
  const u = s.users.find((x) => x.id === id)!
  u.active = !u.active
  audit(s, ctx, u.active ? 'user.activate' : 'user.deactivate', 'user', id)
}

export function updateSettings(s: AppState, ctx: Ctx, patch: Partial<AppState['settings']>) {
  authorize(s, ctx, 'settings.edit')
  if (patch.expiryAlertDays !== undefined && !(patch.expiryAlertDays > 0)) throw new DomainError('VALIDATION_ERROR', 'Le seuil de péremption doit être positif.')
  Object.assign(s.settings, patch)
  audit(s, ctx, 'settings.update', 'app_settings', '*', patch)
}

export function syncPending(s: AppState, ctx: Ctx): number {
  const n = s.syncQueue.length
  for (const op of s.syncQueue) audit(s, ctx, 'sync.confirmed', op.kind, op.entityId, { operationId: op.operationId })
  for (const sale of s.sales) if (sale.offline && s.syncQueue.some((o) => o.entityId === sale.id)) sale.offline = false
  s.syncQueue = []
  return n
}

export type MovementLabel = Record<MovementType, string>
export const MOVEMENT_LABEL: MovementLabel = {
  purchase_in: 'Entrée achat', sale_out: 'Vente', sale_reversal: 'Annulation vente', customer_return: 'Retour client',
  supplier_return: 'Retour fournisseur', transfer_out: 'Transfert sortant', transfer_in: 'Transfert entrant',
  adjustment: 'Ajustement', inventory_adjustment: 'Ajustement inventaire', expiry_archive: 'Archivage périmé',
}

/** Saisie du prix de vente (ex. produits créés par import, prix « à fournir »). */
/** Prix d'achat de référence (par unité de base) ; 0 le retire (on reprend alors celui du dernier lot). */
export function setPurchasePrice(s: AppState, ctx: Ctx, productId: string, price: number) {
  authorize(s, ctx, 'catalog.edit')
  const p = getProduct(s, productId)
  if (!(price >= 0)) throw new DomainError('VALIDATION_ERROR', "Prix d'achat invalide.")
  const next = price > 0 ? price : undefined
  if (p.purchasePriceBase === next) return
  s.priceHistory.unshift({ id: uid('ph_'), productId, priceType: 'purchase', oldValue: p.purchasePriceBase ?? null, newValue: price, changedBy: ctx.actor.id, changedAt: ctx.now })
  p.purchasePriceBase = next
  p.updatedAt = ctx.now
  audit(s, ctx, 'product.purchasePrice', 'product', productId, { name: p.name, price: next ?? null })
}

/** Prix au rabais (par unité de base) ; 0 ou vide le retire. Doit rester sous le prix normal. */
export function setDiscountPrice(s: AppState, ctx: Ctx, productId: string, price: number) {
  authorize(s, ctx, 'catalog.edit')
  const p = getProduct(s, productId)
  if (!(price >= 0)) throw new DomainError('VALIDATION_ERROR', 'Prix au rabais invalide.')
  if (price > 0 && p.salePriceBase > 0 && price >= p.salePriceBase) throw new DomainError('VALIDATION_ERROR', 'Le prix au rabais doit être inférieur au prix normal.')
  const next = price > 0 ? price : undefined
  if (p.discountPriceBase === next) return
  p.discountPriceBase = next
  p.updatedAt = ctx.now
  audit(s, ctx, 'product.discountPrice', 'product', productId, { name: p.name, price: next ?? null })
}

/** Change seulement la catégorie d'un produit (modification rapide depuis la liste). */
export function setProductCategory(s: AppState, ctx: Ctx, productId: string, categoryId: string) {
  authorize(s, ctx, 'catalog.edit')
  const p = getProduct(s, productId)
  const c = s.categories.find((x) => x.id === categoryId && !x.archived)
  if (!c) throw new DomainError('NOT_FOUND', 'Catégorie introuvable.')
  if (p.categoryId === categoryId) return
  const before = p.categoryId
  p.categoryId = categoryId
  p.updatedAt = ctx.now
  audit(s, ctx, 'product.category', 'product', productId, { name: p.name, before, after: categoryId })
}

export function setSalePrice(s: AppState, ctx: Ctx, productId: string, price: number) {
  authorize(s, ctx, 'catalog.edit')
  if (!(price > 0)) throw new DomainError('VALIDATION_ERROR', 'Le prix de vente doit être positif.')
  const p = getProduct(s, productId)
  if (p.salePriceBase === price) return
  s.priceHistory.unshift({ id: uid('ph_'), productId, priceType: 'sale', oldValue: p.salePriceBase || null, newValue: price, changedBy: ctx.actor.id, changedAt: ctx.now })
  p.salePriceBase = price
  // Un rabais qui ne serait plus inférieur au nouveau prix est retiré.
  if (p.discountPriceBase && p.discountPriceBase >= price) p.discountPriceBase = undefined
  p.updatedAt = ctx.now
  audit(s, ctx, 'product.price', 'product', productId, { name: p.name, price })
}

// ---------- Cahier de caisse manuscrit ----------
export interface JournalLine { productId: string; unit: UnitType; qty: number; amount: number; rawText?: string }

/**
 * Enregistre les ventes d'un cahier de caisse (vendues sans téléphone) comme UNE vente datée du jour du cahier.
 * Le montant écrit fait foi ; le stock est sorti en FEFO. Sans stock : exception réservée au Responsable.
 */
export function createJournalSale(
  s: AppState, ctx: Ctx,
  args: { date: string; lines: JournalLine[]; locationId: string; operationId: string; declaredTotal?: number; source?: 'journal' | 'import' },
): Sale {
  authorize(s, ctx, 'sale.create')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(args.date)) throw new DomainError('VALIDATION_ERROR', 'Date du cahier invalide.')
  if (args.date > todayISO(new Date(ctx.now))) throw new DomainError('VALIDATION_ERROR', 'La date du cahier ne peut pas être dans le futur.')
  if (s.cashClosures.some((c) => c.date === args.date))
    throw new DomainError('VALIDATION_ERROR', 'La caisse de ce jour est déjà clôturée : impossible d’y ajouter des ventes.')
  if (args.lines.length === 0) throw new DomainError('VALIDATION_ERROR', 'Aucune ligne à enregistrer.')
  for (const l of args.lines) {
    if (!l.productId) throw new DomainError('VALIDATION_ERROR', `Ligne « ${l.rawText ?? '?'} » : choisissez le produit.`)
    if (!(l.qty > 0) || !Number.isInteger(l.qty)) throw new DomainError('VALIDATION_ERROR', `Quantité invalide (« ${l.rawText ?? getProduct(s, l.productId).name} »).`)
    if (!(l.amount > 0)) throw new DomainError('VALIDATION_ERROR', `Montant manquant (« ${l.rawText ?? getProduct(s, l.productId).name} »).`)
  }
  guardOp(s, args.operationId)
  const preview = previewSale(s, args.lines, args.locationId)
  const missing = preview.filter((p) => p.missing > 0)
  if (missing.length && !can(s, ctx.actor, 'sale.noStock'))
    throw new DomainError('STOCK_INSUFFICIENT', `Stock insuffisant : ${missing.map((m) => m.product.name).join(', ')}. Demandez au Responsable d’enregistrer ce cahier.`)
  // Vente datée du jour du cahier (midi, heure locale de l'appareil)
  const createdAt = new Date(`${args.date}T12:00:00`).toISOString()
  const dctx: Ctx = { ...ctx, now: createdAt }
  s.counters.sale += 1
  const sale: Sale = {
    id: uid('s_'), number: `V-${String(s.counters.sale).padStart(5, '0')}`, status: 'validated', items: [], total: 0,
    createdBy: ctx.actor.id, createdAt, operationId: args.operationId, offline: !ctx.online, source: args.source ?? 'journal',
    declaredTotal: args.declaredTotal || undefined,
  }
  preview.forEach((p, i) => {
    const l = args.lines[i]
    const item: SaleItem = {
      productId: p.product.id, saleUnit: l.unit, saleQty: l.qty, baseQty: p.baseQty,
      unitPrice: Math.round((l.amount / l.qty) * 100) / 100, lineTotal: Math.round(l.amount), allocations: p.allocations,
      uncoveredBase: p.missing || undefined, catalogPrice: unitPrice(p.product, l.unit) || undefined, rawText: l.rawText,
    }
    sale.items.push(item)
    sale.total += item.lineTotal
    for (const a of p.allocations)
      move(s, dctx, { productId: p.product.id, lotId: a.lotId, locationId: a.locationId, type: 'sale_out', quantityDeltaBase: -a.quantityBase, sourceType: 'sale', sourceId: sale.id })
  })
  if (missing.length) {
    sale.exception = { justification: `${args.source === 'import' ? 'Ventes importées' : 'Cahier de caisse'} du ${args.date} : vendu sans stock enregistré`, approvedBy: ctx.actor.id }
    notify(s, ctx, { key: `anomaly:${sale.id}`, type: 'anomaly', severity: 'warning', entityType: 'sale', entityId: sale.id, title: 'Cahier : ventes sans stock', body: `${sale.number} — ${missing.map((m) => m.product.name).join(', ')}` })
  }
  // Les ventes sont triées de la plus récente à la plus ancienne
  const at = s.sales.findIndex((x) => x.createdAt <= createdAt)
  s.sales.splice(at === -1 ? s.sales.length : at, 0, sale)
  if (!ctx.online) s.syncQueue.push({ operationId: args.operationId, kind: 'sale.create', entityId: sale.id, createdAt: ctx.now })
  const diffs = sale.items.filter((it) => it.catalogPrice && Math.abs(it.unitPrice - it.catalogPrice) >= 1).length
  audit(s, ctx, args.source === 'import' ? 'sale.import' : 'sale.journal', 'sale', sale.id, { date: args.date, total: sale.total, declaredTotal: args.declaredTotal, lines: sale.items.length, priceDiffs: diffs, noStock: missing.length })
  return sale
}

// ---------- Inventaire guidé, seuils automatiques, marges ----------

export interface CountEntry { quantityBase: number; expiryDate: string; batchNumber?: string }

/**
 * Comptage d'un produit en rayon (inventaire guidé) : le stock vendable de l'emplacement devient exactement
 * la somme comptée, une ligne par date de péremption. Rien en rayon = liste vide (stock remis à 0).
 */
export function recordStockCount(s: AppState, ctx: Ctx, a: { productId: string; locationId: string; entries: CountEntry[] }) {
  const p = getProduct(s, a.productId)
  for (const e of a.entries) {
    if (!(e.quantityBase > 0) || !Number.isInteger(e.quantityBase)) throw new DomainError('VALIDATION_ERROR', `${p.name} : quantité comptée invalide.`)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.expiryDate)) throw new DomainError('VALIDATION_ERROR', `${p.name} : date de péremption obligatoire pour chaque quantité.`)
    { const far = expiryError(e.expiryDate, todayISO(new Date(ctx.now))); if (far) throw new DomainError('VALIDATION_ERROR', far) }
  }
  const current = sellableQty(p.id, s.balances, s.lots, a.locationId)
  const fresh = !s.movements.some((m) => m.productId === p.id)
  if (!(fresh && can(s, ctx.actor, 'catalog.edit'))) authorize(s, ctx, 'stock.adjust')
  if (current > 0) setSellableStock(s, ctx, { productId: p.id, locationId: a.locationId, targetBase: 0, reason: 'Inventaire : stock recompté' })
  const cost = p.purchasePriceBase ?? 0
  for (const e of a.entries) addOpeningStock(s, ctx, { productId: p.id, quantityBase: e.quantityBase, expiryDate: e.expiryDate, purchasePriceBase: cost, locationId: a.locationId, batchNumber: e.batchNumber })
  p.lastCountedAt = ctx.now
  audit(s, ctx, 'inventory.guided_count', 'product', p.id, { before: current, after: a.entries.reduce((x, e) => x + e.quantityBase, 0) })
  return true
}

/** Consommation moyenne par jour (unités de base) : ventes des 60 derniers jours, ou achats des 90 derniers jours si plus élevés. */
export function dailyConsumption(s: AppState, productId: string, today = todayISO()): number {
  const t = new Date(`${today}T12:00:00Z`).getTime()
  const since = (days: number) => new Date(t - days * 86400000).toISOString().slice(0, 10)
  const sold = s.movements.filter((m) => m.productId === productId && m.type === 'sale_out' && m.createdAt.slice(0, 10) >= since(60)).reduce((a, m) => a - m.quantityDeltaBase, 0)
  const invs = s.invoices.filter((i) => i.status === 'validated' && i.invoiceDate >= since(90) && i.lines.some((l) => l.productId === productId))
  const bought = invs.reduce((a, i) => a + i.lines.filter((l) => l.productId === productId).reduce((x, l) => x + l.quantityBase, 0), 0)
  const first = invs.reduce((a, i) => (i.invoiceDate < a ? i.invoiceDate : a), today)
  const span = Math.max(30, (t - new Date(`${first}T12:00:00Z`).getTime()) / 86400000)
  return Math.max(sold / 60, bought / span)
}

/**
 * Seuils d'alerte automatiques = N jours de consommation, arrondis à l'unité de vente habituelle (au moins 1).
 * `onlyEmpty` : seulement les produits sans seuil. Rend le nombre de produits modifiés.
 */
export function applyAutoThresholds(s: AppState, ctx: Ctx, a: { days: number; onlyEmpty: boolean }): number {
  authorize(s, ctx, 'catalog.edit')
  if (!(a.days > 0)) throw new DomainError('VALIDATION_ERROR', 'Nombre de jours invalide.')
  let n = 0
  for (const p of s.products) {
    if (p.deletedAt || !p.active || (a.onlyEmpty && p.threshold > 0)) continue
    const rate = dailyConsumption(s, p.id)
    if (!(rate > 0)) continue
    const f = (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).factorToBaseUnit
    const th = Math.max(f, Math.ceil((rate * a.days) / f) * f)
    if (th !== p.threshold) { p.threshold = th; p.updatedAt = ctx.now; n++ }
  }
  const ng = applyGroupThresholds(s, ctx, a.days)
  if (s.settings.thresholdDays !== a.days) s.settings.thresholdDays = a.days
  audit(s, ctx, 'product.auto_threshold', 'product', '*', { days: a.days, changed: n, groups: ng })
  return n + ng
}

/** Seuils des molécules à plusieurs noms : consommation du groupe entier × N jours, sauf seuils saisis à la main. */
export function applyGroupThresholds(s: AppState, ctx: Ctx, days: number): number {
  authorize(s, ctx, 'catalog.edit')
  const manual = new Set(s.settings.groupManual ?? [])
  const gth = { ...(s.settings.groupThresholds ?? {}) }
  let ng = 0
  for (const g of moleculeGroups(s.products)) {
    if (g.products.length < 2 || manual.has(g.key)) continue
    const rate = g.products.reduce((x, p) => x + dailyConsumption(s, p.id), 0)
    if (!(rate > 0)) continue
    const f = Math.min(...g.products.map((p) => (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).factorToBaseUnit))
    const th = Math.max(f, Math.ceil((rate * days) / f) * f)
    if (gth[g.key] !== th) { gth[g.key] = th; ng++ }
  }
  s.settings.groupThresholds = gth
  return ng
}

/** Marge applicable à un produit : catégorie, sinon forme, sinon marge par défaut. */
export function marginFor(s: Pick<AppState, 'settings'>, p: Pick<Product, 'categoryId' | 'form'>, fallback?: number): number {
  const st = s.settings
  const byCat = st.marginByCategory?.[p.categoryId]
  if (byCat !== undefined && byCat > 0) return byCat
  const byForm = Object.entries(st.marginByForm ?? {}).find(([f]) => normalize(f) === normalize(p.form ?? ''))?.[1]
  if (byForm !== undefined && byForm > 0) return byForm
  return fallback ?? (st.defaultMargin && st.defaultMargin > 0 ? st.defaultMargin : 30)
}

/** Prix de vente proposés (coût + marge) pour les produits sans prix ayant un prix d'achat. Rend le nombre fixé. */
export function priceProductsWithoutPrice(s: AppState, ctx: Ctx): number {
  authorize(s, ctx, 'catalog.edit')
  let n = 0
  for (const p of s.products) {
    if (p.deletedAt || p.salePriceBase > 0) continue
    const cost = p.purchasePriceBase && p.purchasePriceBase > 0 ? p.purchasePriceBase : [...s.lots].reverse().find((l) => l.productId === p.id && l.purchasePriceBase > 0)?.purchasePriceBase
    if (!cost) continue
    const f = (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).factorToBaseUnit
    p.salePriceBase = priceWithMargin(cost * f, marginFor(s, p)) / f
    p.updatedAt = ctx.now
    n++
  }
  audit(s, ctx, 'product.auto_price', 'product', '*', { priced: n })
  return n
}

/** Fusion guidée : « ce ne sont pas les mêmes produits » (ne plus les proposer comme doublons). */
export function markDistinct(s: AppState, ctx: Ctx, ids: string[]) {
  authorize(s, ctx, 'catalog.edit')
  for (const id of ids) {
    const p = getProduct(s, id)
    const others = ids.filter((x) => x !== id)
    p.distinctFrom = [...new Set([...(p.distinctFrom ?? []), ...others])]
    p.updatedAt = ctx.now
  }
}

// ---------- Même molécule (principe actif + dosage + forme) ----------
/** Seuil d'un groupe de molécule (0 = pas de seuil de groupe). */
export const groupThreshold = (s: AppState, key: string) => s.settings.groupThresholds?.[key] ?? 0
/** Groupes surveillés : au moins deux noms et un seuil de groupe. */
export function alertGroups(s: AppState): MoleculeGroup[] {
  return moleculeGroups(s.products).filter((g) => g.products.length >= 2 && groupThreshold(s, g.key) > 0)
}
/** Stock vendable total d'un groupe (unités de base). */
export function groupQty(s: AppState, g: MoleculeGroup, today = todayISO()): number {
  return g.products.reduce((a, p) => a + sellableQty(p.id, s.balances, s.lots, undefined, today), 0)
}
/** Nombre de produits différents en stock dans une catégorie (une molécule à plusieurs noms compte une fois). */
export function categoryInStock(s: AppState, categoryId: string, today = todayISO()): number {
  const keys = new Set<string>()
  for (const g of moleculeGroups(s.products.filter((p) => p.categoryId === categoryId))) if (groupQty(s, g, today) > 0) keys.add(g.key)
  const inGroup = new Set(moleculeGroups(s.products.filter((p) => p.categoryId === categoryId)).flatMap((g) => g.products.map((p) => p.id)))
  let n = keys.size
  for (const p of s.products) if (p.categoryId === categoryId && p.active && !p.deletedAt && !inGroup.has(p.id) && sellableQty(p.id, s.balances, s.lots, undefined, today) > 0) n++
  return n
}

/** Principe actif et spécialité/générique de plusieurs produits (confirmation des propositions). */
export function setIngredients(s: AppState, ctx: Ctx, items: { productId: string; ingredient: string; specialty: boolean }[]) {
  authorize(s, ctx, 'catalog.edit')
  let n = 0
  for (const it of items) {
    const p = getProduct(s, it.productId)
    const ing = it.ingredient.trim() || undefined
    if (p.activeIngredient === ing && p.specialty === it.specialty) continue
    p.activeIngredient = ing
    p.specialty = it.specialty
    p.updatedAt = ctx.now
    n++
  }
  audit(s, ctx, 'product.ingredients', 'product', '*', { changed: n })
  return n
}

/** Seuil d'un groupe saisi à la main (unités de base) ; `null` = revenir au calcul automatique. */
export function setGroupThreshold(s: AppState, ctx: Ctx, key: string, base: number | null) {
  authorize(s, ctx, 'catalog.edit')
  const manual = new Set(s.settings.groupManual ?? [])
  const th = { ...(s.settings.groupThresholds ?? {}) }
  if (base === null) manual.delete(key)
  else {
    if (!(base >= 0)) throw new DomainError('VALIDATION_ERROR', 'Seuil invalide.')
    th[key] = Math.round(base); manual.add(key)
  }
  s.settings.groupThresholds = th
  s.settings.groupManual = [...manual]
  audit(s, ctx, 'molecule.threshold', 'molecule', key, { base })
  return true
}

/** Minimum de produits différents en stock pour une catégorie (0 = pas d'alerte). */
export function setCategoryMin(s: AppState, ctx: Ctx, categoryId: string, min: number) {
  authorize(s, ctx, 'catalog.edit')
  const c = s.categories.find((x) => x.id === categoryId)
  if (!c) throw new DomainError('NOT_FOUND', 'Catégorie introuvable.')
  c.minInStock = min > 0 ? Math.round(min) : undefined
  audit(s, ctx, 'category.min', 'category', c.id, { min })
  return true
}
