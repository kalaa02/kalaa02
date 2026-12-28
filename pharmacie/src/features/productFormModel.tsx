// Fonctionnement commun aux deux fiches produit (ancienne et nouvelle) : état, calculs, scan,
// lecture de la boîte, brouillon et enregistrement. Chaque fiche ne fait que l'affichage.
import { DRAFT_KEY, clearProductDraft, productDraft } from './productDraft'
import { useMemo, useState } from 'react'
import { useEffect } from 'react'
import { sameIngredient, shrinkPhoto, suggestCategory, type BoxFill } from '../domain/productAssist'
import type { BoxField } from './BoxReader'
import { guessIngredient } from '../domain/molecule'
import { act, getState, useStore } from '../data/store'
import { addOpeningStock, findDuplicates, saveCatalogLists, saveCategory, saveProduct, setDiscountPrice, setSellableStock, updateLotInfo, type ProductInput } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { CATEGORY_COLORS, DEFAULT_FORMS, isExpired, sellableQty, suggestUnitName, expiryError } from '../domain/rules'
import { dateFr } from '../domain/format'
import { findByCode, parseGs1, productCode } from '../domain/gs1'
import { toast } from '../data/store'
import type { PackagingPreset, Product, ProductUnit, UnitType } from '../domain/types'

/** Comment le produit est conditionné — traduit en unités et facteurs. */
export type Pack = 'single' | 'boxUnits' | 'boxBlister' | 'custom'

export interface PackState { pack: Pack; single: UnitType; perBox: number; blisters: number; perBlister: number; custom: ProductUnit[]; presetId?: string }

export const fromPreset = (pk: PackState, k: PackagingPreset): PackState => ({
  ...pk, pack: k.kind, presetId: k.id, blisters: k.blisters ?? pk.blisters, perBlister: k.perBlister ?? pk.perBlister, perBox: k.perBox ?? pk.perBox, single: k.single ?? 'unit',
})

export function detectPack(units: ProductUnit[]): PackState {
  const base: PackState = { pack: 'boxBlister', single: 'unit', perBox: 10, blisters: 3, perBlister: 10, custom: units }
  const f = (t: UnitType) => units.find((u) => u.unitType === t)?.factorToBaseUnit
  const box = f('box'), bl = f('blister'), un = f('unit')
  if (units.length === 1 && units[0].factorToBaseUnit === 1) return { ...base, pack: 'single', single: units[0].unitType }
  if (units.length === 2 && box && un === 1) return { ...base, pack: 'boxUnits', perBox: box }
  if (units.length === 3 && box && bl && un === 1 && box % bl === 0) return { ...base, pack: 'boxBlister', blisters: box / bl, perBlister: bl }
  return { ...base, pack: 'custom' }
}

export function packUnits(p: PackState, def: UnitType): ProductUnit[] {
  const mk = (list: [UnitType, number][]) => {
    const d = list.some(([t]) => t === def) ? def : list[list.length > 1 ? 1 : 0][0]
    return list.map(([unitType, factorToBaseUnit]) => ({ unitType, factorToBaseUnit, isDefaultSaleUnit: unitType === d }))
  }
  if (p.pack === 'single') return mk([[p.single, 1]])
  if (p.pack === 'boxUnits') return mk([['box', Math.max(1, p.perBox)], ['unit', 1]])
  if (p.pack === 'boxBlister') return mk([['box', Math.max(1, p.blisters) * Math.max(1, p.perBlister)], ['blister', Math.max(1, p.perBlister)], ['unit', 1]])
  return mk(p.custom.map((u) => [u.unitType, u.factorToBaseUnit]))
}

/** « Unités par boîte » et « Unités par plaquette » → conditionnement. */
export function packFromCounts(pk: PackState, boxS: string, blS: string): PackState {
  const box = int(boxS), bl = int(blS)
  if (box > 0 && bl > 0 && bl < box) return box % bl === 0 ? { ...pk, pack: 'boxBlister', presetId: undefined, blisters: box / bl, perBlister: bl }
    : { ...pk, pack: 'custom', presetId: undefined, custom: [{ unitType: 'box', factorToBaseUnit: box, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: bl, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }] }
  if (box > 1) return { ...pk, pack: 'boxUnits', presetId: undefined, perBox: box }
  if (bl > 1) return { ...pk, pack: 'custom', presetId: undefined, custom: [{ unitType: 'blister', factorToBaseUnit: bl, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }] }
  return { ...pk, pack: 'single', presetId: undefined, single: 'unit' }
}
export function countsOf(units: ProductUnit[]): [string, string] {
  const f = (t: UnitType) => units.find((u) => u.unitType === t)?.factorToBaseUnit
  const box = f('box'), bl = f('blister')
  return [box && box > 1 ? String(box) : '', bl && bl > 1 ? String(bl) : '']
}

export const int = (v: string) => Math.max(0, parseInt(v.replace(/\D/g, '')) || 0)
export const num = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.')) || 0


export interface ProductFormProps { product?: Product; onClose: () => void; onSaved?: (id: string, again?: boolean) => void; initialName?: string; initialBarcode?: string }

export function useProductFormModel({ product, onClose, onSaved, initialName, initialBarcode }: ProductFormProps, { priceFollowsSaleUnit }: { priceFollowsSaleUnit: boolean }) {
  const s = useStore((x) => x)
  const can = useCan()
  const forms = s.settings.forms ?? DEFAULT_FORMS
  const cats = s.categories.filter((c) => !c.archived || c.id === product?.categoryId)
  const presets = s.settings.packagings ?? []
  const [newForm, setNewForm] = useState<string | null>(null)
  const [newCat, setNewCat] = useState<string | null>(null)
  const [manage, setManage] = useState(false)
  const fresh = () => ({
    name: initialName ?? '', dosage: '', form: forms[0] ?? 'Comprimé', unitName: suggestUnitName(forms[0] ?? 'Comprimé'), categoryId: cats.find((c) => c.name === 'À classer')?.id ?? cats[0]?.id ?? s.categories[0].id,
    threshold: 0, controlled: false, barcodes: [initialBarcode ? productCode(initialBarcode) : ''], aliases: [] as string[],
    activeIngredient: '', supplierId: '', photo: '', specialty: false,
  })
  const [draft] = useState(() => (!product && !initialName && !initialBarcode ? productDraft() : null))
  const [f, setF] = useState(() => draft ? { ...fresh(), ...(draft.f as object) } as ReturnType<typeof fresh> : product
    ? { name: product.name, dosage: product.dosage, form: product.form, unitName: product.unitName ?? '', categoryId: product.categoryId, threshold: product.threshold, controlled: product.controlled, barcodes: product.barcodes.length ? [...product.barcodes] : [''], aliases: [...product.aliases], activeIngredient: product.activeIngredient ?? '', supplierId: product.supplierId ?? '', photo: product.photo ?? '', specialty: !!product.specialty }
    : fresh())
  const [pk, setPk] = useState<PackState>(() => detectPack(product?.units ?? [{ unitType: 'box', factorToBaseUnit: 30, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }]))
  const [counts, setCounts] = useState<[string, string]>(() => countsOf(packUnits(pk, 'blister')))
  const setCount = (i: 0 | 1, v: string) => { const c: [string, string] = i === 0 ? [v.replace(/\D/g, ''), counts[1]] : [counts[0], v.replace(/\D/g, '')]; setCounts(c); setPk(packFromCounts(pk, c[0], c[1])) }
  const [defUnit, setDefUnitRaw] = useState<UnitType>(() => (product?.units.find((u) => u.isDefaultSaleUnit) ?? product?.units[0])?.unitType ?? 'blister')
  const units = useMemo(() => packUnits(pk, defUnit), [pk, defUnit])
  const nm = { unitName: f.unitName }
  const factor = (t: UnitType) => units.find((u) => u.unitType === t)?.factorToBaseUnit ?? 1
  const def = units.find((u) => u.isDefaultSaleUnit)!.unitType

  // Fiche numérotée : prix saisis pour l'unité de vente (« Vendu à la »), convertis si elle change.
  // Ancienne fiche : unité du prix choisie à côté du prix.
  const [priceUnit, setPriceUnit] = useState<UnitType>(def)
  const pu = priceFollowsSaleUnit ? def : units.some((u) => u.unitType === priceUnit) ? priceUnit : def
  const [price, setPrice] = useState(() => draft?.price ?? (product?.salePriceBase ? String(Math.round(product.salePriceBase * (product.units.find((u) => u.unitType === def)?.factorToBaseUnit ?? 1))) : ''))
  const salePriceBase = num(price) / factor(pu)
  // Prix au rabais facultatif, saisi pour la même unité que le prix normal
  const [disc, setDisc] = useState(() => (product?.discountPriceBase ? String(Math.round(product.discountPriceBase * (product.units.find((u) => u.unitType === def)?.factorToBaseUnit ?? 1))) : ''))
  const discBase = num(disc) / factor(pu)
  const setDefUnit = (t: UnitType) => {
    const r = (x: string) => (num(x) ? String(Math.round((num(x) / factor(def)) * factor(t))) : x)
    setPrice(r(price)); setDisc(r(disc)); setDefUnitRaw(t)
  }
  const discError = num(disc) > 0 && num(price) > 0 && discBase >= salePriceBase ? 'Le prix au rabais doit être inférieur au prix normal.' : ''

  // Stock déjà en rayon (nouveau produit uniquement)
  // à la création : le droit de créer le produit suffit pour saisir son stock de départ et ses péremptions
  const canStock = !product && (can('stock.adjust') || can('catalog.edit'))
  const emptyRow = { qty: '', expiry: '', cost: '', batch: '' }
  const [stock, setStock] = useState(() => {
    if (draft?.stock) return draft.stock as { unit: UnitType; locationId: string; rows: (typeof emptyRow)[] }
    const g = initialBarcode ? parseGs1(initialBarcode) : null
    return { unit: 'box' as UnitType, locationId: s.settings.defaultSaleLocationId, rows: [g?.expiry ? { ...emptyRow, expiry: g.expiry, batch: g.batch ?? '' } : emptyRow] }
  })
  const stockUnit = units.some((u) => u.unitType === stock.unit) ? stock.unit : units[0].unitType
  const stockRows = stock.rows.map((x) => ({ ...x, base: int(x.qty) * factor(stockUnit) }))
  const stockQty = stockRows.reduce((a, x) => a + x.base, 0)
  const setRow = (i: number, patch: Partial<typeof emptyRow>) => setStock({ ...stock, rows: stock.rows.map((x, k) => (k === i ? { ...x, ...patch } : x)) })

  // à la modification : dates de péremption des lots en stock
  const editLots = product ? s.lots.filter((l) => l.productId === product.id && l.status === 'active')
    .map((l) => ({ l, qty: s.balances.filter((b) => b.lotId === l.id).reduce((a, b) => a + b.quantityBase, 0) }))
    .filter((x) => x.qty > 0).sort((a, b) => a.l.expiryDate.localeCompare(b.l.expiryDate)) : []
  const [lotDates, setLotDates] = useState<Record<string, string>>({})
  const [splitLotId, setSplitLotId] = useState<string | null>(null)

  // Correction du stock vendable (produit existant)
  const canFix = !!product && can('stock.adjust')
  const activeLocs = s.locations.filter((l) => l.active)
  const today = new Date().toISOString().slice(0, 10)
  const currentAt = (lid: string) => (product ? sellableQty(product.id, s.balances, s.lots, lid) : 0)
  const expiredQty = product ? s.balances.filter((b) => b.productId === product.id && b.quantityBase > 0 && s.lots.some((l) => l.id === b.lotId && l.status === 'active' && isExpired(l))).reduce((a, b) => a + b.quantityBase, 0) : 0
  const hasValidLot = !!product && s.lots.some((l) => l.productId === product.id && l.status === 'active' && l.expiryDate >= today)
  const [fix, setFix] = useState<Record<string, string>>({})
  const [fixUnit, setFixUnit] = useState<UnitType>(def)
  const fixU = units.some((u) => u.unitType === fixUnit) ? fixUnit : def
  const [fixInfo, setFixInfo] = useState({ expiry: '', reason: '' })
  const targets = activeLocs.filter((l) => fix[l.id] !== undefined && fix[l.id].trim() !== '').map((l) => ({ l, target: int(fix[l.id]) * factor(fixU) }))
  const rises = targets.some(({ l, target }) => target > currentAt(l.id))
  const fixError = rises && !hasValidLot && !fixInfo.expiry ? 'Indiquez la péremption du stock ajouté.' : expiryError(fixInfo.expiry)

  const [more, setMore] = useState(!!product)
  const [ack, setAck] = useState(false)
  const [scan, setScan] = useState(false)
  const [savedList, setSavedList] = useState<string[]>([])
  const [boxScan, setBoxScan] = useState(false)
  const bigUnit = units.reduce((a, u) => (u.factorToBaseUnit > a.factorToBaseUnit ? u : a), units[0]).unitType
  /** Code scanné sur la fiche : identifie un produit existant, garde le code produit et, pour un DataMatrix, la péremption et le lot. */
  const onScanned = (raw: string, countBox: boolean): string => {
    const g = parseGs1(raw)
    const code = productCode(raw)
    const known = findByCode(getState().products.filter((x) => x.id !== product?.id), raw)
    if (!f.barcodes[0]?.trim() || !countBox) up({ barcodes: [code, ...f.barcodes.slice(1)] })
    if (known) { toast(`Ce code est celui de « ${productLabel(known)} » (déjà enregistré).`, 'danger'); return `Déjà enregistré : ${productLabel(known)}` }
    if (!g?.expiry || !canStock) return g?.expiry ? `Péremption ${dateFr(g.expiry)}` : countBox ? 'Code sans date de péremption : tapez la date.' : `Code ${code}`
    setStock((st) => {
      const unit = st.rows.some((x) => x.qty) ? st.unit : bigUnit
      const i = st.rows.findIndex((x) => x.expiry === g.expiry && (x.batch || '') === (g.batch || ''))
      const empty = st.rows.findIndex((x) => !x.qty && !x.expiry)
      const add = countBox ? 1 : 0
      const rows = i >= 0 ? st.rows.map((x, k) => (k === i ? { ...x, qty: String(int(x.qty) + add || '') } : x))
        : empty >= 0 ? st.rows.map((x, k) => (k === empty ? { ...x, expiry: g.expiry!, batch: g.batch ?? '', qty: add ? '1' : x.qty } : x))
        : [...st.rows, { ...emptyRow, expiry: g.expiry!, batch: g.batch ?? '', qty: add ? '1' : '' }]
      return { ...st, unit, rows }
    })
    return `Péremption ${dateFr(g.expiry)}${g.batch ? ` · lot ${g.batch}` : ''}${countBox ? ' · +1' : ''}`
  }
  const up = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }))
  // Catégorie proposée automatiquement (tant que l'utilisateur ne l'a pas choisie lui-même)
  const [catAuto, setCatAuto] = useState(false)
  const [catTouched, setCatTouched] = useState(!!product && !s.categories.find((c) => c.id === product.categoryId)?.name.toLowerCase().includes('classer'))
  useEffect(() => {
    if (catTouched || newCat !== null) return
    const t = setTimeout(() => { const id = suggestCategory(getState(), f.name, f.activeIngredient, product?.id); if (id && id !== f.categoryId) { up({ categoryId: id }); setCatAuto(true) } }, 400)
    return () => clearTimeout(t)
  }, [f.name, f.activeIngredient, catTouched, newCat]) // eslint-disable-line react-hooks/exhaustive-deps
  const guess = useMemo(() => (f.name.trim().length > 2 ? guessIngredient({ name: f.name, dosage: f.dosage, form: f.form }) : undefined), [f.name, f.dosage, f.form])
  const twins = useMemo(() => sameIngredient(getState(), f.activeIngredient, product?.id), [f.activeIngredient, product?.id])
  const [newSup, setNewSup] = useState(false)
  // Photo de la boîte et lecture du texte (nom, dosage, péremption, lot)
  const [camera, setCamera] = useState<null | 'read' | 'photo'>(null)
  const onPhoto = async (file?: Blob) => { if (!file) return; try { const photo = await shrinkPhoto(file); up({ photo }) } catch { toast('Photo illisible.', 'danger') } }
  /** Remplit la fiche avec ce qui a été lu sur les photos de la boîte (cases choisies seulement). */
  const applyReading = async (r: BoxFill, fields: BoxField[], front?: Blob) => {
    const on = new Set(fields)
    const photo = front && !f.photo ? await shrinkPhoto(front).catch(() => '') : ''
    setF((x) => ({
      ...x,
      ...(photo && !x.photo ? { photo } : {}),
      ...(on.has('name') && r.name ? { name: r.name } : {}),
      ...(on.has('dosage') && r.dosage ? { dosage: r.dosage } : {}),
      ...(on.has('ingredient') && r.ingredient ? { activeIngredient: r.ingredient } : {}),
      ...(on.has('form') && r.form ? { form: r.form, ...(!x.unitName || x.unitName === suggestUnitName(x.form) ? { unitName: suggestUnitName(r.form) } : {}) } : {}),
      ...(on.has('barcode') && r.barcode ? { barcodes: [r.barcode, ...x.barcodes.slice(1).filter((b) => b !== r.barcode)] } : {}),
    }))
    if (canStock && (on.has('expiry') || on.has('batch'))) setStock((st) => ({ ...st, rows: st.rows.map((x, k) => (k === 0 ? { ...x, ...(on.has('expiry') && r.expiry ? { expiry: r.expiry } : {}), ...(on.has('batch') && r.batch ? { batch: r.batch } : {}) } : x)) }))
    if (on.has('pack') && r.pack && !product) {
      const u: ProductUnit[] = 'perBox' in r.pack
        ? [{ unitType: 'box', factorToBaseUnit: r.pack.perBox, isDefaultSaleUnit: false }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: true }]
        : [{ unitType: 'box', factorToBaseUnit: r.pack.blisters * r.pack.perBlister, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: r.pack.perBlister, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }]
      setPk(detectPack(u)); setCounts(countsOf(u)); setDefUnitRaw(u.find((x) => x.isDefaultSaleUnit)!.unitType)
    }
    toast(`${fields.length} case(s) remplie(s) depuis les photos. Vérifiez avant d'enregistrer.`, 'success')
  }
  useEffect(() => { if (draft) toast('Fiche reprise là où vous l’aviez laissée.', 'info') }, []) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (product) return
    if (!f.name.trim() && !f.photo && !price && !f.dosage) { clearProductDraft(); return }
    const t = setTimeout(() => { try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ at: Date.now(), f, price, stock })) } catch { /* plein */ } }, 300)
    return () => clearTimeout(t)
  }, [f, price, stock, product])
  const close = () => { if (!product) clearProductDraft(); onClose() }
  const dups = useMemo(() => (f.name.length > 2 || f.barcodes.some((b) => b.trim().length >= 6) ? findDuplicates(getState(), `${f.name} ${f.dosage}`, f.barcodes.filter(Boolean), product?.id) : []), [f.name, f.dosage, f.barcodes, product?.id])

  const stockError = canStock && stockRows.some((x) => x.qty && !x.expiry) ? 'Indiquez la date de péremption.' : canStock ? stockRows.map((x) => expiryError(x.expiry)).find(Boolean) ?? '' : ''
  // une date inchangée (même passée) reste acceptée : seule une nouvelle date est contrôlée
  const lotDateError = Object.entries(lotDates).map(([id, d]) => d === s.lots.find((l) => l.id === id)?.expiryDate ? '' : expiryError(d)).find(Boolean) ?? ''
  const invalid = !!lotDateError || !f.name.trim() || (dups.length > 0 && !product && !ack) || !!stockError || !!fixError || !!discError || (newCat !== null && !newCat.trim())

  const save = (again: boolean) => {
    const input: ProductInput = { ...f, activeIngredient: f.activeIngredient.trim() || undefined, supplierId: f.supplierId || undefined, photo: f.photo || undefined, name: f.name.trim(), salePriceBase: Math.round(salePriceBase * 10000) / 10000, units, barcodes: f.barcodes, aliases: f.aliases.map((a) => a.trim()).filter(Boolean) }
    const p = act((d, c) => {
      if (newCat?.trim()) input.categoryId = saveCategory(d, c, { name: newCat, color: CATEGORY_COLORS[d.categories.length % CATEGORY_COLORS.length] }).id
      const fl = d.settings.forms ?? DEFAULT_FORMS
      if (input.form && !fl.includes(input.form) && can('catalog.edit')) saveCatalogLists(d, c, { forms: [...fl, input.form] })
      const saved = saveProduct(d, c, input, product?.id)
      setDiscountPrice(d, c, saved.id, discBase > 0 ? Math.round(discBase * 10000) / 10000 : 0)
      if (canFix) for (const { l, target } of targets)
        setSellableStock(d, c, { productId: saved.id, locationId: l.id, targetBase: target, reason: fixInfo.reason || 'Correction depuis la fiche produit', expiryDate: fixInfo.expiry || undefined })
      if (canStock) for (const x of stockRows) if (x.base > 0)
        addOpeningStock(d, c, { productId: saved.id, quantityBase: x.base, expiryDate: x.expiry, batchNumber: x.batch || undefined, purchasePriceBase: num(x.cost || stockRows.find((y) => y.cost)?.cost || '') / factor(stockUnit), locationId: stock.locationId })
      for (const { l } of editLots) if (lotDates[l.id] && lotDates[l.id] !== l.expiryDate) updateLotInfo(d, c, l.id, { expiryDate: lotDates[l.id] })
      return saved
    }, { success: product ? (targets.length ? 'Produit et stock mis à jour.' : 'Produit mis à jour.') : stockQty > 0 ? 'Produit créé avec son stock.' : 'Produit créé.' })
    if (!p) return
    if (!product) clearProductDraft()
    if (again) {
      setF(fresh()); setDisc(''); setNewCat(null); setNewForm(null); setPrice(''); setStock((x) => ({ ...x, rows: [emptyRow] })); setAck(false)
      setSavedList((l) => [...l, productLabel(p)])
      onSaved?.(p.id, true)
      // fiche vierge, prête pour le produit suivant
      setTimeout(() => { const el = document.getElementById('pf-name') as HTMLInputElement | null; el?.closest('.overflow-y-auto')?.scrollTo({ top: 0, behavior: 'smooth' }); el?.focus() }, 50)
    } else { close(); onSaved?.(p.id) }
  }

  return { ack, activeLocs, applyReading, bigUnit, boxScan, camera, can, canFix, canStock, catAuto, catTouched, cats, close, counts, currentAt, def, defUnit, disc, discBase, discError, draft, dups, editLots, emptyRow, expiredQty, f, factor, fix, fixError, fixInfo, fixU, fixUnit, forms, fresh, guess, hasValidLot, initialBarcode, initialName, invalid, lotDateError, lotDates, manage, more, newCat, newForm, newSup, nm, onClose, onPhoto, onSaved, onScanned, pk, presets, price, priceUnit, product, pu, rises, s, salePriceBase, save, savedList, scan, setAck, setBoxScan, setCamera, setCatAuto, setCatTouched, setCount, setCounts, setDefUnit, setDefUnitRaw, setDisc, setF, setFix, setFixInfo, setFixUnit, setLotDates, setManage, setMore, setNewCat, setNewForm, setNewSup, setPk, setPrice, setPriceUnit, setRow, setSavedList, setScan, setSplitLotId, setStock, splitLotId, stock, stockError, stockQty, stockRows, stockUnit, targets, today, twins, units, up }
}
