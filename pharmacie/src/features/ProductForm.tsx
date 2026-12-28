import { DRAFT_KEY, clearProductDraft, productDraft } from './productDraft'
export { clearProductDraft, productDraft } from './productDraft'
import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Boxes, CalendarClock, Camera, CheckCircle2, ChevronDown, ImagePlus, Lock, Minus, PlusCircle, Plus, ScanText, Settings2, Trash2, X } from 'lucide-react'
import { useEffect } from 'react'
import { parseBoxText, sameIngredient, shrinkPhoto, suggestCategory } from '../domain/productAssist'
import { SupplierModal } from './Purchasing'
import { Button, Field, Input, Modal, Select, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { PhotoCapture } from '../components/PhotoCapture'
import { guessIngredient, guessSpecialty } from '../domain/molecule'
import { act, getState, useStore } from '../data/store'
import { addOpeningStock, findDuplicates, saveCatalogLists, saveCategory, saveProduct, setDiscountPrice, setSellableStock, updateLotInfo, type ProductInput } from '../data/services'
import { LotInfoModal } from './ProductDetail'
import { productLabel, useCan, useMe } from '../data/selectors'
import { ProductFormClassic } from './ProductFormClassic'
import { productFormStyle } from './productDraft'
import { CATEGORY_COLORS, DEFAULT_FORMS, describeQty, isExpired, sellableQty, suggestUnitName, unitTitle, unitWord, maxExpiryISO, expiryTooFar } from '../domain/rules'
import { dateFr, money } from '../domain/format'
import { findByCode, parseGs1, productCode } from '../domain/gs1'
import { toast } from '../data/store'
import type { PackagingPreset, Product, ProductUnit, UnitType } from '../domain/types'
import { CatalogSettings, packDescription } from './CatalogSettings'

/** Comment le produit est conditionné — traduit en unités et facteurs. */
type Pack = 'single' | 'boxUnits' | 'boxBlister' | 'custom'

interface PackState { pack: Pack; single: UnitType; perBox: number; blisters: number; perBlister: number; custom: ProductUnit[]; presetId?: string }

const fromPreset = (pk: PackState, k: PackagingPreset): PackState => ({
  ...pk, pack: k.kind, presetId: k.id, blisters: k.blisters ?? pk.blisters, perBlister: k.perBlister ?? pk.perBlister, perBox: k.perBox ?? pk.perBox, single: k.single ?? 'unit',
})

function detectPack(units: ProductUnit[]): PackState {
  const base: PackState = { pack: 'boxBlister', single: 'unit', perBox: 10, blisters: 3, perBlister: 10, custom: units }
  const f = (t: UnitType) => units.find((u) => u.unitType === t)?.factorToBaseUnit
  const box = f('box'), bl = f('blister'), un = f('unit')
  if (units.length === 1 && units[0].factorToBaseUnit === 1) return { ...base, pack: 'single', single: units[0].unitType }
  if (units.length === 2 && box && un === 1) return { ...base, pack: 'boxUnits', perBox: box }
  if (units.length === 3 && box && bl && un === 1 && box % bl === 0) return { ...base, pack: 'boxBlister', blisters: box / bl, perBlister: bl }
  return { ...base, pack: 'custom' }
}

function packUnits(p: PackState, def: UnitType): ProductUnit[] {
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
function packFromCounts(pk: PackState, boxS: string, blS: string): PackState {
  const box = int(boxS), bl = int(blS)
  if (box > 0 && bl > 0 && bl < box) return box % bl === 0 ? { ...pk, pack: 'boxBlister', presetId: undefined, blisters: box / bl, perBlister: bl }
    : { ...pk, pack: 'custom', presetId: undefined, custom: [{ unitType: 'box', factorToBaseUnit: box, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: bl, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }] }
  if (box > 1) return { ...pk, pack: 'boxUnits', presetId: undefined, perBox: box }
  if (bl > 1) return { ...pk, pack: 'custom', presetId: undefined, custom: [{ unitType: 'blister', factorToBaseUnit: bl, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }] }
  return { ...pk, pack: 'single', presetId: undefined, single: 'unit' }
}
function countsOf(units: ProductUnit[]): [string, string] {
  const f = (t: UnitType) => units.find((u) => u.unitType === t)?.factorToBaseUnit
  const box = f('box'), bl = f('blister')
  return [box && box > 1 ? String(box) : '', bl && bl > 1 ? String(bl) : '']
}

/** Péremption saisie « MM / AAAA » → dernier jour du mois (une date exacte lue sur la boîte est gardée). */
const toMY = (iso: string) => (iso ? `${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')
function ExpiryInput({ value, onChange, label }: { value: string; onChange: (iso: string) => void; label: string }) {
  const [text, setText] = useState(() => toMY(value))
  useEffect(() => { if (value && toMY(value) !== text) setText(toMY(value)) }, [value]) // eslint-disable-line react-hooks/exhaustive-deps
  const parse = (raw: string, done: boolean) => {
    let d = raw.replace(/\D/g, '').slice(0, 6)
    if (d.length === 1 && Number(d) > 1) d = '0' + d
    if (done && d.length === 4) d = d.slice(0, 2) + '20' + d.slice(2)
    setText(d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d)
    const m = Number(d.slice(0, 2)), y = Number(d.slice(2))
    onChange(d.length === 6 && m >= 1 && m <= 12 && y >= 2000 ? new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) : '')
  }
  return <Input inputMode="numeric" value={text} onChange={(e) => parse(e.target.value, false)} onBlur={(e) => parse(e.target.value, true)} placeholder="MM / AAAA" aria-label={label} className="text-center tracking-widest tabular" />
}

const PlusBtn = ({ onClick, label }: { onClick: () => void; label: string }) => (
  <button type="button" onClick={onClick} aria-label={label} title={label} className="grid size-11 shrink-0 place-items-center rounded-full bg-primary-50 text-primary ring-1 ring-primary/15 hover:bg-primary-100"><Plus className="size-4" /></button>
)
const N = ({ n, t, req, extra }: { n: number; t: string; req?: boolean; extra?: ReactNode }) => <span>{n}. {t}{req && <span className="text-danger"> *</span>}{extra && <span className="font-normal text-slate-400"> {extra}</span>}</span>

const int = (v: string) => Math.max(0, parseInt(v.replace(/\D/g, '')) || 0)
const num = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.')) || 0


function ProductFormSteps({ product, onClose, onSaved, initialName, initialBarcode }: {
  product?: Product; onClose: () => void; onSaved?: (id: string, again?: boolean) => void; initialName?: string; initialBarcode?: string
}) {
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

  // Prix saisis pour l'unité de vente (« Vendu à la ») ; changer d'unité convertit les prix
  const pu = def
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
  const fixError = rises && !hasValidLot && !fixInfo.expiry ? 'Indiquez la péremption du stock ajouté.' : expiryTooFar(fixInfo.expiry)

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
  const [reading, setReading] = useState<string | null>(null)
  const [camera, setCamera] = useState<null | 'read' | 'photo'>(null)
  const onPhoto = async (file?: Blob) => { if (!file) return; try { const photo = await shrinkPhoto(file); up({ photo }) } catch { toast('Photo illisible.', 'danger') } }
  const onRead = async (file?: Blob) => {
    if (!file) return
    setReading('Lecture de la boîte…')
    try {
      if (!navigator.onLine && !localStorage.getItem('pharmaflow.ocrReady')) throw new Error('offline')
      const { readBoxPhoto } = await import('../utils/ocr')
      const got = await readBoxPhoto(file, (m) => setReading(m))
      localStorage.setItem('pharmaflow.ocrReady', '1')
      const r = parseBoxText(got.text)
      const name = got.title || r.name
      const photo = await shrinkPhoto(file).catch(() => '')
      // mise à jour sur l'état le plus récent (la fiche a pu être modifiée pendant la lecture)
      setF((x) => ({ ...x, photo: x.photo || photo, name: x.name.trim() ? x.name : name, dosage: x.dosage.trim() ? x.dosage : r.dosage }))
      if (r.expiry && canStock) setStock((st) => ({ ...st, rows: st.rows.map((x, k) => (k === 0 && !x.expiry ? { ...x, expiry: r.expiry, batch: x.batch || r.batch } : x)) }))
      toast(name || r.dosage || r.expiry ? `Lu : ${[name, r.dosage, r.expiry && `exp. ${dateFr(r.expiry)}`, r.batch && `lot ${r.batch}`].filter(Boolean).join(' · ')}. Vérifiez et corrigez si besoin.` : 'Texte non reconnu : rapprochez la boîte (le nom bien lisible), bonne lumière, sans reflet.', name || r.expiry ? 'success' : 'danger')
    } catch (e) {
      const m = String((e as Error)?.message)
      toast(m === 'timeout' ? 'Lecture trop longue : reprenez la photo plus près du nom.' : m === 'offline' ? 'Connexion nécessaire la première fois (téléchargement du lecteur).' : 'Lecture impossible. Réessayez, ou tapez le nom.', 'danger')
    } finally { setReading(null) }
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

  const stockError = canStock && stockRows.some((x) => x.qty && !x.expiry) ? 'Indiquez la date de péremption.' : canStock ? stockRows.map((x) => expiryTooFar(x.expiry)).find(Boolean) ?? '' : ''
  const lotDateError = Object.values(lotDates).map((d) => expiryTooFar(d)).find(Boolean) ?? ''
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

  const stockNo = canStock ? 10 : 0
  const photoNo = canStock ? 14 : 10
  const costHint = (x: { cost: string }) => {
    const c = num(x.cost) / factor(stockUnit)
    if (!(c > 0) || !(salePriceBase > 0)) return null
    return <span className={cx(salePriceBase <= c && 'text-danger')}>Marge {money(Math.round((salePriceBase - c) * factor(def)))} / {unitWord(nm, def)} ({Math.round((salePriceBase / c - 1) * 100)} %){salePriceBase <= c ? ' : vendu à perte' : ''}</span>
  }

  return (
    <Modal open onClose={close} title={<span className="flex items-center gap-2"><PlusCircle className="size-5 text-primary" />{product ? 'Modifier le médicament' : 'Nouveau médicament'}</span>}
      subtitle={product ? undefined : savedList.length ? `✓ ${savedList.length} produit${savedList.length > 1 ? 's' : ''} enregistré${savedList.length > 1 ? 's' : ''} (dernier : ${savedList[savedList.length - 1]}). Fiche suivante :` : 'Seul le nom est obligatoire : le reste peut être complété plus tard.'} size="lg"
      footer={<div className="flex w-full flex-col gap-2">
        <Button onClick={() => save(false)} disabled={invalid} icon={CheckCircle2} className="w-full !h-12 !rounded-2xl text-base">Valider et enregistrer</Button>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={close} className="flex-1">{savedList.length ? 'Fermer' : 'Annuler'}</Button>
          {!product && <Button variant="secondary" icon={Plus} onClick={() => save(true)} disabled={invalid} className="flex-1" title="Enregistre ce produit et ouvre une fiche vide pour le suivant">Ajouter un autre produit</Button>}
        </div>
      </div>}>
      <div className="mx-auto max-w-xl space-y-4">
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="secondary" icon={ScanText} disabled={!!reading} onClick={() => setCamera('read')} title="Photo de la boîte : remplit le nom, le dosage, la péremption et le lot">{reading ?? 'Lire la boîte'}</Button>
          {canStock && <Button type="button" size="sm" variant="secondary" icon={Camera} onClick={() => setBoxScan(true)} title="Code carré DataMatrix : péremption et lot remplis seuls">Scanner les boîtes</Button>}
        </div>

        {/* 1. Produit */}
        <Field label={<N n={1} t="Produit" req />}>
          <Input id="pf-name" value={f.name} onChange={(e) => up({ name: e.target.value })} placeholder="Ex : Paracétamol, Sirop contre la toux…" autoFocus />
        </Field>
        {dups.length > 0 && (
          <div className="rounded-xl bg-amber-50 ring-1 ring-amber-200 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4" /> Ce produit existe peut-être déjà</p>
            <ul className="mt-1 ml-6 list-disc">{dups.map((d) => <li key={d.id}><Link to={`/produits/${d.id}`} onClick={onClose} className="underline">{productLabel(d)}</Link></li>)}</ul>
            {!product && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="accent-primary" /> C'est un produit différent</label>}
          </div>
        )}
        <Field label="Principe actif">
          <Input value={f.activeIngredient} onChange={(e) => up({ activeIngredient: e.target.value })} placeholder="Ex : Paracétamol, Amoxicilline, Ibuprofène…" list="pf-ingredients" />
          <datalist id="pf-ingredients">{[...new Set(s.products.map((x) => x.activeIngredient).filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
          {twins.length > 0 && <p className="mt-1 text-xs text-amber-700">Même principe actif : {twins.map((x) => productLabel(x)).join(', ')}</p>}
          {!f.activeIngredient.trim() && guess && <button type="button" onClick={() => up({ activeIngredient: guess, specialty: f.specialty || guessSpecialty({ name: f.name }) })} className="mt-1 text-left text-xs font-medium text-primary underline">Proposé : {guess}</button>}
          <span className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600" title="Marque d'origine (souvent européenne) : son seuil de molécule est compté à part des génériques">
            <input type="checkbox" checked={f.specialty} onChange={(e) => up({ specialty: e.target.checked })} className="accent-primary" /> Spécialité (marque d'origine)</span>
        </Field>
        <Field label="Dépôt de provenance">
          <div className="flex gap-2">
            <Select value={f.supplierId} onChange={(e) => up({ supplierId: e.target.value })}><option value="">Sélectionner un dépôt…</option>{s.suppliers.filter((x) => x.active !== false || x.id === f.supplierId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
            {can('invoice.create') && <PlusBtn label="Nouveau dépôt / fournisseur" onClick={() => setNewSup(true)} />}
          </div>
        </Field>

        {/* 2. Dosage */}
        <Field label={<N n={2} t="Dosage" />}><Input value={f.dosage} onChange={(e) => up({ dosage: e.target.value })} placeholder="Ex : 500 mg, 125 ml" /></Field>

        {/* 3. Forme */}
        <Field label={<N n={3} t="Forme" req />}>
          {newForm === null ? (
            <div className="flex gap-2">
              <Select value={f.form} onChange={(e) => { const x = e.target.value; up({ form: x, ...(!f.unitName || f.unitName === suggestUnitName(f.form) ? { unitName: suggestUnitName(x) } : {}) }) }}>
                {!forms.includes(f.form) && f.form && <option value={f.form}>{f.form}</option>}
                {forms.map((x) => <option key={x} value={x}>{x}</option>)}
              </Select>
              <PlusBtn label="Autre forme" onClick={() => setNewForm('')} />
            </div>
          ) : (
            <div className="flex gap-2">
              <Input value={newForm} autoFocus onChange={(e) => { setNewForm(e.target.value); up({ form: e.target.value.trim() }) }} placeholder="Ex : Spray nasal" />
              <Button type="button" variant="ghost" onClick={() => { setNewForm(null); up({ form: forms[0] ?? 'Comprimé' }) }}>Annuler</Button>
            </div>
          )}
          {newForm !== null && newForm.trim() && can('catalog.edit') && <p className="mt-1 text-xs text-slate-500">« {newForm.trim()} » sera ajoutée à la liste des formes.</p>}
        </Field>

        {/* 4. Catégorie */}
        <Field label={<span className="flex items-center gap-1.5"><N n={4} t="Catégorie" /> {catAuto && <span className="rounded-full bg-violet-100 px-1.5 text-[10px] font-medium text-violet-700">proposée</span>}</span>}>
          {newCat === null ? (
            <div className="flex gap-2">
              <Select value={f.categoryId} onChange={(e) => { setCatAuto(false); setCatTouched(true); up({ categoryId: e.target.value }) }}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
              {can('catalog.edit') && <PlusBtn label="Nouvelle catégorie" onClick={() => setNewCat('')} />}
            </div>
          ) : (
            <div className="flex gap-2">
              <Input value={newCat} autoFocus onChange={(e) => setNewCat(e.target.value)} placeholder="Nom de la nouvelle catégorie" />
              <Button type="button" variant="ghost" onClick={() => setNewCat(null)}>Annuler</Button>
            </div>
          )}
        </Field>

        {/* 5. Prix de vente / prix réduit (pour l'unité « Vendu à la ») */}
        <div className="grid grid-cols-2 gap-3">
          <Field label={<N n={5} t="Prix de vente" />}><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="Ex : 500" className="tabular" aria-label="Prix de vente" /></Field>
          <Field label="Prix réduit" error={discError || undefined}><Input inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value)} placeholder="Min." aria-label="Prix au rabais" className={cx('tabular', discError && 'ring-red-300')} /></Field>
        </div>
        <p className="-mt-2 text-xs text-slate-500">
          Prix en FC par {unitWord(nm, def)}. {num(price) > 0 ? units.filter((u) => u.unitType !== def).map((u) => `${unitTitle(nm, u.unitType)} : ${money(Math.round(salePriceBase * u.factorToBaseUnit))}`).join(' · ') || 'Prix réduit : choisi à la caisse (« Rabais »).' : 'Sans prix, le produit ne pourra pas être vendu.'}
        </p>

        {/* 6. Vendu à la */}
        <Field label={<N n={6} t="Vendu à la" req />}>
          <div className="flex gap-2">
            <Select value={def} onChange={(e) => setDefUnit(e.target.value as UnitType)}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(nm, u.unitType)}{u.factorToBaseUnit > 1 ? ` (${u.factorToBaseUnit} ${unitWord(nm, 'unit', u.factorToBaseUnit)})` : ''}</option>)}</Select>
            {can('catalog.edit') && <PlusBtn label="Gérer les conditionnements, formes et catégories" onClick={() => setManage(true)} />}
          </div>
        </Field>

        {/* 7-8. Conditionnement */}
        <div className="grid grid-cols-2 gap-3">
          <Field label={<N n={7} t="Unités par boîte" />}><Input inputMode="numeric" value={counts[0]} onChange={(e) => setCount(0, e.target.value)} placeholder="Ex : 100" aria-label="Unités par boîte" /></Field>
          <Field label={<N n={8} t="Unités par plaquette" />}><Input inputMode="numeric" value={counts[1]} onChange={(e) => setCount(1, e.target.value)} placeholder="Ex : 10" aria-label="Unités par plaquette" /></Field>
        </div>
        <p className="-mt-2 text-xs text-slate-500">
          {pk.pack === 'single' ? `Vendu à l'unité (${unitWord(nm, 'unit')}) : flacon, tube, sirop… Laissez vide.` : units.map((u) => `${unitTitle(nm, u.unitType)} = ${u.factorToBaseUnit}`).join(' · ')}
          {pk.pack === 'custom' && int(counts[0]) > 0 && int(counts[1]) > 0 && int(counts[0]) % int(counts[1]) !== 0 && <span className="text-amber-700"> · la boîte n'est pas un nombre entier de plaquettes</span>}
        </p>
        {presets.length > 0 && <div className="-mt-1 flex flex-wrap gap-1.5">
          {presets.map((k) => (
            <button key={k.id} type="button" onClick={() => { const n = fromPreset(pk, k); setPk(n); setCounts(countsOf(packUnits(n, 'blister'))); if (k.unitName) up({ unitName: k.unitName }) }}
              className={cx('rounded-full px-2.5 py-1 text-xs ring-1', pk.presetId === k.id ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200')} title={packDescription(k)}>{k.name}</button>
          ))}
        </div>}
        {product && detectPack(product.units).pack !== pk.pack && <p className="text-xs text-amber-700">Le stock et l'historique de ce produit seront convertis automatiquement dans le nouveau conditionnement.</p>}

        {/* 9. Code-barres */}
        <Field label={<N n={9} t="Code-barres" />}>
          <div className="flex gap-2">
            <Input value={f.barcodes[0] ?? ''} onChange={(e) => up({ barcodes: [e.target.value, ...f.barcodes.slice(1)] })} placeholder="Scanner ou taper le code" className="font-mono" inputMode="numeric" />
            <Button type="button" variant="secondary" icon={Camera} onClick={() => setScan(true)}>Scanner</Button>
          </div>
        </Field>

        {/* 10-13. Stock en rayon, unité, péremption, prix d'achat (nouveau produit) */}
        {canStock && stock.rows.map((x, i) => (
          <div key={i} className={cx('space-y-4', i > 0 && 'rounded-2xl bg-slate-50 p-3 ring-1 ring-slate-200')}>
            {i > 0 && <div className="flex items-center justify-between"><p className="text-sm font-medium text-navy">Autre date de péremption ({i + 1})</p>
              <Button type="button" size="sm" variant="ghost" icon={Trash2} onClick={() => setStock({ ...stock, rows: stock.rows.filter((_, k) => k !== i) })}>Retirer</Button></div>}
            <Field label={i === 0 ? <N n={stockNo} t="Stock actuel" extra="(0 si pas encore en rayon)" /> : 'Quantité'}>
              <div className="flex items-center gap-2">
                <button type="button" aria-label="Moins" onClick={() => setRow(i, { qty: String(Math.max(0, int(x.qty) - 1)) })} className="grid size-11 shrink-0 place-items-center rounded-full text-navy hover:bg-slate-100"><Minus className="size-4" /></button>
                <Input inputMode="numeric" value={x.qty} onChange={(e) => setRow(i, { qty: e.target.value })} placeholder="0" aria-label={`Quantité ${i + 1}`} className="text-center text-base font-semibold tabular" />
                <button type="button" aria-label="Plus" onClick={() => setRow(i, { qty: String(int(x.qty) + 1) })} className="grid size-11 shrink-0 place-items-center rounded-full bg-primary text-white shadow hover:bg-primary-600"><Plus className="size-4" /></button>
              </div>
            </Field>
            {i === 0 && <Field label={<N n={stockNo + 1} t="Stock compté en" req />}>
              <div className="flex gap-2">
                <Select value={stockUnit} onChange={(e) => setStock({ ...stock, unit: e.target.value as UnitType })}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(nm, u.unitType)}s</option>)}</Select>
                {can('catalog.edit') && <PlusBtn label="Gérer les conditionnements" onClick={() => setManage(true)} />}
              </div>
              {s.locations.filter((l) => l.active).length > 1 && <Select value={stock.locationId} onChange={(e) => setStock({ ...stock, locationId: e.target.value })} className="mt-2" aria-label="Emplacement">{s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>}
            </Field>}
            <Field label={i === 0 ? <N n={stockNo + 2} t="Péremption" req={int(x.qty) > 0} /> : 'Péremption'} error={x.qty && int(x.qty) > 0 && !x.expiry ? 'Obligatoire quand il y a du stock' : expiryTooFar(x.expiry) || undefined}>
              <ExpiryInput value={x.expiry} onChange={(iso) => setRow(i, { expiry: iso })} label={`Péremption ${i + 1}`} />
              {x.batch && <span className="mt-1 block text-xs text-slate-500">Lot {x.batch}{x.expiry && x.expiry.slice(8) !== new Date(Date.UTC(+x.expiry.slice(0, 4), +x.expiry.slice(5, 7), 0)).toISOString().slice(8, 10) ? ` · ${dateFr(x.expiry)}` : ''}</span>}
            </Field>
            <Field label={i === 0 ? <N n={stockNo + 3} t="Prix d'achat" extra={`FC / ${unitWord(nm, stockUnit)}`} /> : `Prix d'achat / ${unitWord(nm, stockUnit)}`} hint={costHint(x.cost ? x : { cost: stockRows[0].cost })}>
              <Input inputMode="decimal" value={x.cost} onChange={(e) => setRow(i, { cost: e.target.value })} placeholder={i > 0 && stockRows[0].cost ? stockRows[0].cost : 'Ex : 3500'} aria-label={`Prix d'achat ${i + 1}`} className="tabular" />
            </Field>
          </div>
        ))}
        {canStock && <div className="-mt-1 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" icon={Plus} onClick={() => setStock({ ...stock, rows: [...stock.rows, emptyRow] })}>Autre date de péremption</Button>
          {stockQty > 0 && <span className="text-xs text-slate-500">Total : {stockQty} {unitWord(nm, 'unit', 2)}{stock.rows.length > 1 ? ` en ${stockRows.filter((y) => y.base > 0).length} lots` : ''}.</span>}
        </div>}

        {/* Photo */}
        <Field label={<N n={photoNo} t="Photo du médicament" extra="(facultatif)" />}>
          <div className="flex flex-wrap items-center gap-2">
            {f.photo && <span className="relative"><img src={f.photo} alt="Photo du produit" className="size-16 rounded-xl object-cover ring-1 ring-slate-200" /><button type="button" aria-label="Retirer la photo" onClick={() => up({ photo: '' })} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-white text-danger shadow ring-1 ring-slate-200"><X className="size-3" /></button></span>}
            <Button type="button" variant="secondary" icon={ImagePlus} onClick={() => setCamera('photo')}>{f.photo ? 'Changer la photo' : 'Prendre une photo'}</Button>
          </div>
        </Field>
        <PhotoCapture open={camera !== null} onClose={() => setCamera(null)} title={camera === 'read' ? 'Lire la boîte' : 'Photo du produit'}
          hint={camera === 'read' ? 'Face de la boîte avec le nom bien visible, de près, bonne lumière.' : undefined} onPhoto={(b) => { if (camera === 'read') void onRead(b); else void onPhoto(b) }} />

        {product && editLots.length > 0 && can('lot.edit') && (
          <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4">
            <p className="text-sm font-medium text-navy"><CalendarClock className="inline size-4 mr-1.5 -mt-0.5" />Dates de péremption</p>
            {lotDateError && <p className="mt-1 text-xs text-danger">{lotDateError}</p>}
            <div className="mt-2 space-y-2">
              {editLots.map(({ l, qty }) => (
                <div key={l.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-40 text-slate-600">{describeQty(product, qty)}{l.batchNumber && <span className="block text-xs text-slate-400">lot {l.batchNumber}</span>}</span>
                  <Input type="date" max={maxExpiryISO()} value={lotDates[l.id] ?? l.expiryDate} onChange={(e) => setLotDates({ ...lotDates, [l.id]: e.target.value })} className="!w-44" aria-label={`Péremption du lot ${l.batchNumber ?? ''}`} />
                  <Button type="button" size="sm" variant="ghost" onClick={() => setSplitLotId(l.id)}>Une partie a une autre date</Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {canFix && (
          <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4">
            <p className="text-sm font-medium text-navy"><Boxes className="inline size-4 mr-1.5 -mt-0.5" />Stock vendable</p>
            <p className="text-xs text-slate-500">Si le comptage en rayon est différent, tapez la quantité réelle.</p>
            <Field label="Quantités saisies en" className="mt-3 max-w-48"><Select value={fixU} onChange={(e) => setFixUnit(e.target.value as UnitType)}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(nm, u.unitType, 2)}</option>)}</Select></Field>
            <div className="mt-3 space-y-2">
              {activeLocs.map((l) => {
                const cur = currentAt(l.id)
                const v = fix[l.id]
                const tgt = v !== undefined && v.trim() !== '' ? int(v) * factor(fixU) : null
                return (
                  <div key={l.id} className="grid grid-cols-[1fr_auto_7rem] items-center gap-3 text-sm">
                    <div><p className="font-medium text-slate-700">{l.name}</p><p className="text-xs text-slate-500">Actuel : {cur} u.{cur > 0 && product ? ` (${describeQty(product, cur)})` : ''}</p></div>
                    <span className={cx('text-xs tabular', tgt === null ? 'text-slate-300' : tgt > cur ? 'text-success' : tgt < cur ? 'text-danger' : 'text-slate-400')}>
                      {tgt === null ? '' : tgt === cur ? 'inchangé' : `${tgt > cur ? '+' : ''}${tgt - cur} u.`}
                    </span>
                    <Input inputMode="numeric" value={v ?? ''} onChange={(e) => setFix({ ...fix, [l.id]: e.target.value })} placeholder="Nouveau" aria-label={`Nouveau stock ${l.name}`} />
                  </div>
                )
              })}
            </div>
            <div className="mt-3 grid sm:grid-cols-2 gap-3">
              {rises && <Field label={hasValidLot ? 'Péremption (si nouveau lot)' : 'Péremption du stock ajouté'} error={fixError || undefined}><Input type="date" max={maxExpiryISO()} value={fixInfo.expiry} min={today} onChange={(e) => setFixInfo({ ...fixInfo, expiry: e.target.value })} /></Field>}
              {targets.length > 0 && <Field label="Motif" className={rises ? '' : 'sm:col-span-2'}><Input value={fixInfo.reason} onChange={(e) => setFixInfo({ ...fixInfo, reason: e.target.value })} placeholder="Ex. : comptage du rayon" /></Field>}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Une baisse est retirée des lots qui périment en premier ; une hausse est ajoutée au lot qui périme le plus tard{hasValidLot ? ', ou à un nouveau lot si vous indiquez une autre date' : ''}. Chaque correction est tracée dans les mouvements.
            </p>
            {expiredQty > 0 && <p className="mt-1 text-xs text-danger">{expiredQty} unité(s) périmée(s) ne sont pas comptées comme vendables : archivez-les dans Stock & lots → Péremptions.</p>}
          </div>
        )}

        {/* Options */}
        <div>
          <button type="button" onClick={() => setMore(!more)} className="flex items-center gap-1 text-sm font-medium text-primary">
            <ChevronDown className={cx('size-4 transition', more && 'rotate-180')} /> Plus d'options (seuil, nom de l'unité, autres noms…)
          </button>
          {more && (
            <div className="mt-3 grid gap-4">
              <Field label={`Seuil d'alerte (en ${unitWord(nm, def, 2)})`}>
                <Input inputMode="numeric" value={Math.round(f.threshold / factor(def)) || ''} onChange={(e) => up({ threshold: int(e.target.value) * factor(def) })} placeholder="0" />
              </Field>
              {units.some((u) => u.unitType === 'unit') && (
                <Field label="Nom de l'unité à la vente" hint="Affiché à la caisse et sur les tickets : « 2 ampoules », « 1 flacon »…">
                  <Input value={f.unitName} onChange={(e) => up({ unitName: e.target.value })} placeholder="unité" />
                  <span className="mt-1.5 flex flex-wrap gap-1.5">
                    {['comprimé', 'gélule', 'ampoule', 'flacon', 'tube', 'sachet', 'suppositoire', 'pièce'].map((w) => (
                      <button key={w} type="button" onClick={() => up({ unitName: w })}
                        className={cx('rounded-full px-2.5 py-0.5 text-xs ring-1', f.unitName === w ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200')}>{w}</button>
                    ))}
                  </span>
                </Field>
              )}
              <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.controlled} onChange={(e) => up({ controlled: e.target.checked })} className="size-4 accent-violet-600" /> <Lock className="size-4 text-violet-500" /> Produit contrôlé (traçabilité renforcée)</label>
              <Field label="Autres noms pour la recherche" hint="Séparés par des virgules (nom commercial, abréviation…)">
                <Input value={f.aliases.join(', ')} onChange={(e) => up({ aliases: e.target.value.split(',').map((x) => x.trimStart()) })} />
              </Field>
              {can('catalog.edit') && <Button type="button" size="sm" variant="ghost" icon={Settings2} onClick={() => setManage(true)} className="justify-self-start">Gérer les conditionnements, formes et catégories…</Button>}
            </div>
          )}
        </div>
      </div>
      {splitLotId && <LotInfoModal lotId={splitLotId} initialMode="split" onClose={() => setSplitLotId(null)} />}
      {manage && <CatalogSettings onClose={() => setManage(false)} initialTab="packs" />}
      <CameraScanner open={scan} onClose={() => setScan(false)} onCode={(c) => { onScanned(c, false) }} />
      <CameraScanner open={boxScan} continuous title="Scanner les boîtes en rayon" onClose={() => setBoxScan(false)} onCode={(c) => onScanned(c, true)} />
      {newSup && <SupplierModal onClose={() => setNewSup(false)} onSaved={(id) => up({ supplierId: id })} />}
    </Modal>
  )
}

type FormProps = Parameters<typeof ProductFormSteps>[0]
/** Fiche d'ajout/modification : ancienne ou nouvelle selon le choix fait pour la personne connectée (Équipe & réglages). */
export function ProductForm(props: FormProps) {
  const me = useMe()
  return productFormStyle(me) === 'classic' ? <ProductFormClassic {...props} /> : <ProductFormSteps {...props} />
}
