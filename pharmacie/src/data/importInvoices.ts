// Import de factures fournisseurs transcrites (fichier JSON « pharmaflow-invoices/1 »).
// Les factures arrivent en BROUILLON : rien n'entre en stock avant validation humaine (RG-014).
import { guessIngredient, guessSpecialty } from '../domain/molecule'
import type { AppState, Product, UnitType } from '../domain/types'
import { analyzeName, findSimilarProduct, FORM_LABEL, priceWithMargin, unitsFromName, type NameInfo } from '../domain/productMatch'
import { suggestCategory } from '../domain/productAssist'
import { DomainError, normalize } from '../domain/rules'
import { uid } from '../domain/format'
import { audit, marginFor, saveInvoiceDraft, type Ctx } from './services'

export interface ImportLine { name: string; qty: number; unitPrice: number; total?: number; flag?: string; note?: string; expiryDate?: string; batch?: string; productId?: string
  /** unité des quantités et prix : 'largest' = boîte (le plus grand conditionnement) ; absent = unité de base */
  unit?: UnitType | 'largest' }
export interface ImportInvoice {
  supplier: string; number: string; date: string; client?: string; page?: string
  lines: ImportLine[]; declaredSubtotal?: number | null; declaredTotal?: number | null
  discountPct?: number; discountAmount?: number; vatPct?: number; paid?: number | null; incomplete?: boolean; notes?: string[]
}
export interface ImportFile { format: string; source?: string; invoices: ImportInvoice[] }

export function parseImportFile(text: string): ImportFile {
  let data: unknown
  try { data = JSON.parse(text) } catch { throw new DomainError('VALIDATION_ERROR', "Le fichier n'est pas un JSON valide.") }
  const f = data as ImportFile
  if (!f || f.format !== 'pharmaflow-invoices/1' || !Array.isArray(f.invoices))
    throw new DomainError('VALIDATION_ERROR', "Format non reconnu (attendu : fichier d'import de factures PharmaFlow).")
  for (const i of f.invoices) {
    if (!i.supplier || !i.number || !/^\d{4}-\d{2}-\d{2}$/.test(i.date) || !Array.isArray(i.lines))
      throw new DomainError('VALIDATION_ERROR', `Facture incomplète dans le fichier : ${i.number ?? '?'}.`)
  }
  return f
}

const FORMS: [RegExp, string][] = [
  [/\b(INJ|INJECTION|INJECTABLE|AMP|AMPS|VIAL|IV|WFI|INFUSION)\b/, 'Injectable'],
  [/\b(SIROP|SYRUP|SP|SUSP|SUSPENSION)\b/, 'Sirop / suspension'],
  [/\b(GOUTT|GOUTTE|GOUTTES|GTTE|DROPS|COLLYRE|COLLYR)\b/, 'Gouttes'],
  [/\b(SUPPO)\b/, 'Suppositoire'],
  [/\b(OV|OVULE)\b/, 'Ovule'],
  [/\b(CREME|CREAM|POMMADE|PDE|GEL|BAUME)\b/, 'Crème / pommade'],
  [/\b(CAPS|CAP|GELULE)\b/, 'Gélule'],
  [/\b(CES|COMPRIMES|TABLET|DRAGE|EFF)\b/, 'Comprimé'],
  [/\b(SACHET|SACHETS|POUDRE)\b/, 'Sachet / poudre'],
  [/\b(LIQ|LIQUID|SOLUTION|ML)\b/, 'Solution'],
]
export const guessForm = (name: string) => FORMS.find(([re]) => re.test(name.toUpperCase()))?.[1] ?? 'Article'

const keyOf = (name: string) => normalize(name).replace(/[^a-z0-9]+/g, ' ').trim()

export function findProductByName(s: AppState, name: string): Product | undefined {
  const k = keyOf(name)
  return s.products.find((p) => !p.deletedAt && (keyOf(p.name) === k || p.aliases.some((a) => keyOf(a) === k)))
}

export interface ImportPlan {
  invoices: { inv: ImportInvoice; duplicate: boolean; supplierExists: boolean; newProducts: number; flagged: number }[]
  newSuppliers: string[]; newProducts: string[]; flaggedLines: number
}

export function planImport(s: AppState, f: ImportFile): ImportPlan {
  const sup = new Set<string>(); const prod = new Set<string>(); let flaggedLines = 0
  const invoices = f.invoices.map((inv) => {
    const existing = s.suppliers.find((x) => keyOf(x.name) === keyOf(inv.supplier))
    if (!existing) sup.add(inv.supplier)
    const duplicate = !!existing && s.invoices.some((x) => x.supplierId === existing.id && x.invoiceNumber.trim() === inv.number.trim())
    let newProducts = 0
    for (const l of inv.lines) if (!findProductByName(s, l.name) && !prod.has(keyOf(l.name))) { prod.add(keyOf(l.name)); newProducts++ }
    const flagged = inv.lines.filter((l) => l.flag).length
    if (!duplicate) flaggedLines += flagged
    return { inv, duplicate, supplierExists: !!existing, newProducts, flagged }
  })
  return { invoices, newSuppliers: [...sup], newProducts: [...prod], flaggedLines }
}

/** Crée fournisseurs, produits (prix de vente à définir) et factures en brouillon. */
export interface ImportInvoicesOptions { /** marge pour le prix de vente des nouveaux produits (%), absent = prix à définir */ marginPct?: number }

/** Produit du catalogue pour un nom de facture : nom identique ou alias, sinon même produit écrit autrement (dosage, forme, conditionnement identiques). */
export function resolveProduct(s: AppState, name: string, cache?: Map<string, NameInfo>): { product?: Product; level?: 'exact' | 'sure' | 'maybe' } {
  const exact = findProductByName(s, name)
  if (exact) return { product: exact, level: 'exact' }
  const sim = findSimilarProduct(s.products, name, cache)
  return sim ? { product: sim.product, level: sim.level } : {}
}

export function importInvoices(s: AppState, ctx: Ctx, f: ImportFile, locationId: string, opts: ImportInvoicesOptions = {}) {
  if (ctx.actor.role !== 'manager') throw new DomainError('FORBIDDEN', 'Seul le Responsable peut importer des factures.')
  let created = 0, skipped = 0, products = 0, suppliers = 0
  const ids: string[] = []
  let catId = s.categories.find((c) => c.name === 'À classer' && !c.archived)?.id
  const cache = new Map<string, NameInfo>()
  for (const inv of f.invoices) {
    let sup = s.suppliers.find((x) => keyOf(x.name) === keyOf(inv.supplier))
    if (!sup) {
      sup = { id: uid('sup_'), name: inv.supplier, phone: '', active: true, createdAt: ctx.now }
      s.suppliers.push(sup); suppliers++
      audit(s, ctx, 'supplier.create', 'supplier', sup.id, { name: sup.name, source: 'import' })
    }
    if (s.invoices.some((x) => x.supplierId === sup.id && x.invoiceNumber.trim() === inv.number.trim())) { skipped++; continue }
    const vat = inv.vatPct && inv.vatPct > 0 ? inv.vatPct : 0
    const lines = inv.lines.map((l) => {
      let p = l.productId ? s.products.find((x) => x.id === l.productId) : undefined
      if (!p) {
        // même produit écrit autrement (« ERYTHROMICIN 250MG 10*10 CES » = « ERYTHROMYCINE 250MG 10X10 CES ») : regroupé, l'autre nom devient un alias
        const r = resolveProduct(s, l.name, cache)
        if (r.product && r.level !== 'maybe') p = r.product
      }
      if (!p) {
        const info = analyzeName(l.name)
        const suggested = suggestCategory(s, l.name, info.ingredient ?? '')
        if (!suggested && !catId) { catId = uid('cat_'); s.categories.push({ id: catId, name: 'À classer', color: '#64748B' }) }
        const controlled = /contr[ôo]l|barr/i.test(l.flag ?? '')
        // conditionnement lu dans le nom : « 10*10 CES » → boîte de 10 plaquettes de 10 comprimés, vendu à la plaquette
        const { units, unitName } = l.unit === 'largest' ? unitsFromName(info) : { units: [{ unitType: 'box' as const, factorToBaseUnit: 1, isDefaultSaleUnit: true }], unitName: undefined }
        p = {
          id: uid('p_'), name: l.name.trim(), dosage: '', form: FORM_LABEL[info.form] ?? guessForm(l.name), categoryId: suggested || catId!, salePriceBase: 0, threshold: 0,
          controlled, barcodes: [], aliases: [], units, unitName, activeIngredient: guessIngredient({ name: l.name, dosage: '', form: '' }), specialty: guessSpecialty({ name: l.name }) || undefined, supplierId: sup.id,
          active: true, createdAt: ctx.now, updatedAt: ctx.now,
        }
        s.products.push(p); products++
        audit(s, ctx, 'product.create', 'product', p.id, { name: p.name, source: 'import', salePrice: opts.marginPct ? `marge ${opts.marginPct} %` : 'à définir' }, controlled)
      } else if (normalize(p.name) !== normalize(l.name) && !p.aliases.some((a) => normalize(a) === normalize(l.name))) {
        p.aliases.push(l.name.trim()); p.updatedAt = ctx.now
      }
      if (!p.supplierId) p.supplierId = sup.id
      const factor = !l.unit ? 1 : l.unit === 'largest' ? Math.max(...p.units.map((u) => u.factorToBaseUnit)) : p.units.find((u) => u.unitType === l.unit)?.factorToBaseUnit ?? 1
      const unitCost = (vat ? l.unitPrice * (1 + vat / 100) : l.unitPrice) / factor
      // nouveau produit sans prix : prix de vente = coût + marge, arrondi sur l'unité de vente habituelle
      if (opts.marginPct && !(p.salePriceBase > 0) && unitCost > 0) {
        const def = p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]
        p.salePriceBase = priceWithMargin(unitCost * def.factorToBaseUnit, marginFor(s, p, opts.marginPct)) / def.factorToBaseUnit
      }
      return {
        productId: p.id, quantityBase: l.qty * factor, purchasePriceBase: Math.round(unitCost * 10000) / 10000, expiryDate: l.expiryDate ?? '', batchNumber: l.batch || undefined, rawName: l.name,
        flag: l.flag, note: l.note,
      }
    })
    const gross = inv.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0)
    const net = inv.declaredTotal ?? 0
    // Remise : montant écrit, sinon % du brut ; sans TVA et avec un total écrit, la remise exacte = brut − total.
    const rawDisc = inv.discountAmount && inv.discountAmount > 0 ? inv.discountAmount
      : inv.discountPct && net && !vat && Math.abs(gross - net - (gross * inv.discountPct) / 100) <= Math.max(1, gross * 0.005) ? gross - net
      : inv.discountPct ? (gross * inv.discountPct) / 100 : 0
    // La TVA est incluse dans le coût des produits : la remise est ramenée au même niveau (TTC).
    const discount = Math.round(rawDisc * (1 + vat / 100) * 100) / 100
    const notes = [...(inv.notes ?? [])]
    if (vat) notes.push(`TVA ${vat} % incluse dans les prix d'achat.`)
    if (inv.discountPct) notes.push(`Remise ${inv.discountPct} %.`)
    if (inv.incomplete) notes.unshift('Facture incomplète : vérifier la page manquante avant validation.')
    const d = saveInvoiceDraft(s, ctx, {
      supplierId: sup.id, invoiceNumber: inv.number, invoiceDate: inv.date, locationId, declaredTotal: net,
      lines, discount, paidOnReceipt: inv.paid ?? 0, notes,
    })
    d.importedFrom = f.source ?? 'import'
    ids.push(d.id)
    created++
  }
  audit(s, ctx, 'invoice.import', 'invoice', '*', { created, skipped, products, suppliers, source: f.source })
  return { created, skipped, products, suppliers, ids }
}
