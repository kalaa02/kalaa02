// Modèle de données — aligné sur la section 16 du dossier de spécifications.
// Toutes les quantités sont exprimées dans l'unité canonique (RG-003).

export type Role = 'manager' | 'operator'
export type UnitType = 'box' | 'blister' | 'unit'

export interface User {
  id: string
  displayName: string
  email: string
  role: Role
  active: boolean
  authProvider: 'password' | 'google'
  createdAt: string
  /** PBKDF2 (hex). Absent : le mot de passe sera choisi à la première connexion. */
  passwordHash?: string
  passwordSalt?: string
  /** Droits supplémentaires accordés temporairement par le Responsable */
  grants?: string[]
  /** Fin des droits supplémentaires (ISO) ; absent = jusqu'à désactivation */
  grantsUntil?: string
  /** Fiche d'ajout de produit choisie par le Responsable ; absent = selon le rôle */
  productForm?: 'classic' | 'steps'
}

export interface ProductUnit {
  unitType: UnitType
  factorToBaseUnit: number
  barcode?: string
  isDefaultSaleUnit: boolean
}

export interface Product {
  id: string
  name: string
  dosage: string
  form: string
  categoryId: string
  /** principe actif (DCI), ex. « Amoxicilline » */
  activeIngredient?: string
  /** dépôt de provenance : fournisseur habituel */
  supplierId?: string
  /** petite photo de la boîte (JPEG réduit, data URL) */
  photo?: string
  /** Prix de vente par unité canonique, en CDF */
  salePriceBase: number
  /** prix au rabais facultatif (par unité de base) : le vendeur choisit à la caisse le prix normal ou ce prix */
  discountPriceBase?: number
  /** prix d'achat de référence (par unité de base), saisi à la main ; sinon celui du dernier lot reçu */
  purchasePriceBase?: number
  /** Seuil d'alerte en unités canoniques */
  threshold: number
  controlled: boolean
  barcodes: string[]
  aliases: string[]
  units: ProductUnit[]
  /** Nom de l'unité de base à la vente (comprimé, ampoule, flacon…). Absent : « unité ». */
  unitName?: string
  active: boolean
  /** produit supprimé (fiche vide) ou fusionné dans un autre : gardé pour la synchronisation, caché partout */
  deletedAt?: string
  /** produit qui a repris son stock et son historique */
  mergedInto?: string
  /** produits signalés « pas le même produit » à la fusion guidée des doublons */
  distinctFrom?: string[]
  /** dernier comptage en rayon (inventaire guidé) */
  lastCountedAt?: string
  /** spécialité (marque d'origine, souvent européenne) : seuil de groupe à part des génériques */
  specialty?: boolean
  createdAt: string
  updatedAt: string
}

export interface Category { id: string; name: string; color: string; /** masquée (les catégories ne sont jamais effacées) */ archived?: boolean
  /** alerte quand moins de N produits différents de la catégorie sont en stock (0/absent = pas d'alerte) */
  minInStock?: number }

/** Conditionnement type, réutilisable à la création d'un produit. */
export interface PackagingPreset {
  id: string
  name: string
  kind: 'boxBlister' | 'boxUnits' | 'single'
  blisters?: number
  perBlister?: number
  perBox?: number
  single?: UnitType
  unitName?: string
}

export interface Location { id: string; name: string; type: 'counter' | 'storage' | 'depot'; active: boolean }

export interface Supplier {
  id: string
  name: string
  phone: string
  email?: string
  address?: string
  contactName?: string
  active: boolean
  createdAt: string
}

export type LotStatus = 'active' | 'archived'

export interface Lot {
  id: string
  productId: string
  invoiceId?: string
  /** ligne de facture d'origine */
  invoiceLineId?: string
  /** lot créé en séparant une partie d'un autre lot (péremption différente) */
  splitFrom?: string
  batchNumber?: string
  expiryDate: string // YYYY-MM-DD
  purchasePriceBase: number
  status: LotStatus
  createdAt: string
}

export interface StockBalance { lotId: string; locationId: string; productId: string; quantityBase: number }

export type MovementType =
  | 'purchase_in' | 'sale_out' | 'sale_reversal' | 'customer_return' | 'supplier_return'
  | 'transfer_out' | 'transfer_in' | 'adjustment' | 'inventory_adjustment' | 'expiry_archive'

export interface StockMovement {
  id: string
  productId: string
  lotId: string
  locationId: string
  type: MovementType
  quantityDeltaBase: number
  reason?: string
  sourceType: string
  sourceId: string
  actorId: string
  createdAt: string
  linkedMovementId?: string
}

export interface SaleAllocation { lotId: string; locationId: string; quantityBase: number; purchasePriceSnapshot: number }

export interface SaleItem {
  productId: string
  saleUnit: UnitType
  saleQty: number
  baseQty: number
  unitPrice: number // prix par unité de vente
  lineTotal: number
  allocations: SaleAllocation[]
  /** quantité vendue hors stock (exception responsable) */
  uncoveredBase?: number
  /** prix catalogue au moment de la saisie (ventes reprises du cahier, où le montant écrit fait foi) */
  catalogPrice?: number
  /** vendu au prix au rabais (catalogPrice = prix normal) */
  discounted?: boolean
  /** texte lu dans le cahier de caisse */
  rawText?: string
}

export type SaleStatus = 'validated' | 'reversed'

export interface Sale {
  id: string
  number: string
  status: SaleStatus
  items: SaleItem[]
  total: number
  createdBy: string
  createdAt: string
  operationId: string
  offline: boolean
  reversalOf?: string
  reversedBy?: string
  /** vente qui remplace une vente corrigée par le Responsable */
  correctionOf?: string
  /** vente de remplacement (cette vente a été corrigée) */
  correctedBy?: string
  exception?: { justification: string; approvedBy: string }
  /** 'journal' : vente reprise d'un cahier de caisse manuscrit */
  source?: 'pos' | 'journal' | 'import'
  /** total écrit dans le cahier pour cette page */
  declaredTotal?: number
}

export interface CustomerReturn {
  id: string
  saleId: string
  productId: string
  quantityBase: number
  amount: number
  reason: string
  locationId: string
  lotId: string
  approvedBy: string
  createdAt: string
}

export type InvoiceStatus = 'draft' | 'validated'
export type PaymentStatus = 'unpaid' | 'partial' | 'paid'

export interface InvoiceLine {
  id: string
  productId: string
  quantityBase: number
  purchasePriceBase: number
  expiryDate: string
  batchNumber?: string
  rawName?: string
  confidence?: number
  /** Signalement à vérifier (ligne barrée, gratuite, illisible…) */
  flag?: string
  note?: string
}

export interface SupplierPayment { id: string; amount: number; paidAt: string; method: string; createdBy: string }

export interface Invoice {
  id: string
  supplierId: string
  invoiceNumber: string
  invoiceDate: string
  status: InvoiceStatus
  locationId: string
  lines: InvoiceLine[]
  declaredTotal: number
  total: number
  payments: SupplierPayment[]
  createdBy: string
  createdAt: string
  validatedBy?: string
  validatedAt?: string
  fromOcr?: boolean
  /** Remise globale en CDF (ex. 5 % Prince Pharma) */
  discount?: number
  /** Remise saisie en pourcentage (la remise en FC en est déduite automatiquement) */
  discountPct?: number
  /** Montant déjà réglé à la réception, enregistré comme paiement à la validation */
  paidOnReceipt?: number
  /** Mode de ce règlement (Espèces, Virement, Chèque) */
  paidMethod?: string
  notes?: string[]
  importedFrom?: string
  /** facture ancienne enregistrée pour l'historique (prix, fournisseur, paiements) : n'a pas fait entrer de stock */
  historical?: boolean
}

export interface Expense {
  id: string
  category: string
  amount: number
  date: string
  note: string
  createdBy: string
  createdAt: string
  status: 'active' | 'cancelled'
  /** Dépense créée par un paiement fournisseur (comptée dans le total des dépenses et sur la page du fournisseur) */
  supplierId?: string
  invoiceId?: string
  paymentId?: string
  /** Mode de règlement du paiement fournisseur (Espèces, Virement…) */
  method?: string
  editedBy?: string
  editedAt?: string
}

export interface CashClosure {
  id: string
  date: string
  sales: number
  expenses: number
  supplierPayments: number
  theoretical: number
  physical: number
  difference: number
  note?: string
  closedBy: string
  closedAt: string
}

export interface InventoryItem {
  productId: string
  lotId: string
  locationId: string
  theoreticalQty: number
  countedQty: number | null
  justification?: string
}

export interface InventorySession {
  id: string
  name: string
  scope: 'location' | 'category' | 'full'
  locationId?: string
  categoryId?: string
  blind: boolean
  status: 'open' | 'closed'
  items: InventoryItem[]
  startedAt: string
  startedBy: string
  closedAt?: string
  closedBy?: string
  /** supprimé (masqué ; jamais effacé pour la synchronisation) */
  deletedAt?: string
  deletedBy?: string
}

export type NotificationType = 'out_of_stock' | 'low_stock' | 'expiry' | 'expired' | 'debt' | 'anomaly' | 'requisition'
export type Severity = 'info' | 'warning' | 'danger'

export interface AppNotification {
  id: string
  key: string
  type: NotificationType
  severity: Severity
  entityType: string
  entityId: string
  title: string
  body: string
  status: 'unread' | 'read' | 'processed'
  createdAt: string
}

export interface Attendance { id: string; userId: string; checkInAt: string; checkOutAt?: string; dateKey: string }

export interface PriceHistory {
  id: string
  productId: string
  priceType: 'sale' | 'purchase'
  oldValue: number | null
  newValue: number
  sourceId?: string
  changedBy: string
  changedAt: string
}

export interface AuditLog {
  id: string
  actorId: string
  action: string
  entityType: string
  entityId: string
  metadata: Record<string, unknown>
  createdAt: string
  controlled?: boolean
}

export interface SyncOp { operationId: string; kind: string; entityId: string; createdAt: string }

export interface Settings {
  pharmacyName: string
  address: string
  phone: string
  expiryAlertDays: number
  blindCount: boolean
  operatorCanValidateInvoice: boolean
  operatorCanSeeReports: boolean
  defaultSaleLocationId: string
  forecastDays: number
  /** heure de l'alerte quotidienne de réquisition (« 17:00 ») ; vide = désactivée ; absente = 17:00 */
  requisitionTime?: string
  /** Formes proposées (Comprimé, Sirop…). Absent : liste par défaut. */
  forms?: string[]
  /** Conditionnements ajoutés par la pharmacie */
  packagings?: PackagingPreset[]
  /** marge par défaut pour proposer le prix de vente (%) ; absente = 30 */
  defaultMargin?: number
  /** marge par forme (« Injectable » → 25) */
  marginByForm?: Record<string, number>
  /** marge par catégorie (id → %) : prioritaire sur la forme */
  marginByCategory?: Record<string, number>
  /** seuil d'alerte automatique = N jours de consommation ; absent = 10 */
  thresholdDays?: number
  /** seuil d'alerte par groupe « même molécule » (clé moleculeKey → quantité en unités de base) */
  groupThresholds?: Record<string, number>
  /** groupes dont le seuil a été saisi à la main (non recalculé automatiquement) */
  groupManual?: string[]
  /** début de l'inventaire guidé en cours (les produits comptés depuis sont « faits ») */
  stockCountSince?: string
}

/** Synchronisation en ligne (Firebase) — propre à l'appareil, jamais envoyé. */
export interface CloudState {
  connected: boolean
  /** compte Firebase de l'appareil */
  email: string
  /** dernier horodatage serveur reçu, par collection (ms) */
  since: Record<string, number>
  lastRemoteAt?: string
}

export interface AppState {
  version: number
  cloud?: CloudState
  users: User[]
  currentUserId: string | null
  categories: Category[]
  products: Product[]
  locations: Location[]
  suppliers: Supplier[]
  lots: Lot[]
  balances: StockBalance[]
  movements: StockMovement[]
  sales: Sale[]
  customerReturns: CustomerReturn[]
  invoices: Invoice[]
  expenses: Expense[]
  cashClosures: CashClosure[]
  inventories: InventorySession[]
  notifications: AppNotification[]
  attendance: Attendance[]
  priceHistory: PriceHistory[]
  auditLogs: AuditLog[]
  syncQueue: SyncOp[]
  processedOps: string[]
  settings: Settings
  counters: { sale: number; invoice: number }
}
