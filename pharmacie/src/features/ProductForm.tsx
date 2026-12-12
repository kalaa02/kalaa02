import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Boxes, Camera, ChevronDown, Lock, Plus, Trash2 } from 'lucide-react'
import { Button, Field, Input, Modal, Select, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { act, getState, useStore } from '../data/store'
import { addOpeningStock, findDuplicates, saveCatalogLists, saveCategory, saveProduct, setSellableStock, type ProductInput } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { CATEGORY_COLORS, DEFAULT_FORMS, describeQty, isExpired, sellableQty, suggestUnitName, unitTitle, unitWord } from '../domain/rules'
import { money } from '../domain/format'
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
  return p.custom.map((u) => ({ ...u, isDefaultSaleUnit: u.unitType === def }))
}

const int = (v: string) => Math.max(0, parseInt(v.replace(/\D/g, '')) || 0)
const num = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.')) || 0

export function ProductForm({ product, onClose, onSaved, initialName, initialBarcode }: {
  product?: Product; onClose: () => void; onSaved?: (id: string) => void; initialName?: string; initialBarcode?: string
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
    threshold: 0, controlled: false, barcodes: [initialBarcode ?? ''], aliases: [] as string[],
  })
  const [f, setF] = useState(() => product
    ? { name: product.name, dosage: product.dosage, form: product.form, unitName: product.unitName ?? '', categoryId: product.categoryId, threshold: product.threshold, controlled: product.controlled, barcodes: product.barcodes.length ? [...product.barcodes] : [''], aliases: [...product.aliases] }
    : fresh())
  const [pk, setPk] = useState<PackState>(() => detectPack(product?.units ?? [{ unitType: 'box', factorToBaseUnit: 30, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }]))
  const [defUnit, setDefUnit] = useState<UnitType>(() => (product?.units.find((u) => u.isDefaultSaleUnit) ?? product?.units[0])?.unitType ?? 'blister')
  const units = useMemo(() => packUnits(pk, defUnit), [pk, defUnit])
  const nm = { unitName: f.unitName }
  const factor = (t: UnitType) => units.find((u) => u.unitType === t)?.factorToBaseUnit ?? 1
  const def = units.find((u) => u.isDefaultSaleUnit)!.unitType

  // Prix saisi pour l'unité choisie (par défaut l'unité de vente)
  const [priceUnit, setPriceUnit] = useState<UnitType>(def)
  const pu = units.some((u) => u.unitType === priceUnit) ? priceUnit : def
  const [price, setPrice] = useState(() => (product?.salePriceBase ? String(Math.round(product.salePriceBase * (product.units.find((u) => u.unitType === def)?.factorToBaseUnit ?? 1))) : ''))
  const salePriceBase = num(price) / factor(pu)

  // Stock déjà en rayon (nouveau produit uniquement)
  const canStock = !product && can('stock.adjust')
  const [stock, setStock] = useState({ qty: '', unit: 'box' as UnitType, expiry: '', cost: '', locationId: s.settings.defaultSaleLocationId })
  const stockUnit = units.some((u) => u.unitType === stock.unit) ? stock.unit : units[0].unitType
  const stockQty = int(stock.qty) * factor(stockUnit)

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
  const fixError = rises && !hasValidLot && !fixInfo.expiry ? 'Indiquez la péremption du stock ajouté.' : ''

  const [more, setMore] = useState(!!product)
  const [ack, setAck] = useState(false)
  const [scan, setScan] = useState(false)
  const up = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }))
  const dups = useMemo(() => (f.name.length > 2 ? findDuplicates(getState(), `${f.name} ${f.dosage}`, f.barcodes.filter(Boolean), product?.id) : []), [f.name, f.dosage, f.barcodes, product?.id])

  const stockError = canStock && stock.qty ? (!stock.expiry ? 'Indiquez la date de péremption.' : stockQty <= 0 ? 'Quantité invalide.' : '') : ''
  const invalid = !f.name.trim() || (dups.length > 0 && !product && !ack) || !!stockError || !!fixError || (newCat !== null && !newCat.trim())

  const save = (again: boolean) => {
    const input: ProductInput = { ...f, name: f.name.trim(), salePriceBase: Math.round(salePriceBase * 10000) / 10000, units, barcodes: f.barcodes, aliases: f.aliases.map((a) => a.trim()).filter(Boolean) }
    const p = act((d, c) => {
      if (newCat?.trim()) input.categoryId = saveCategory(d, c, { name: newCat, color: CATEGORY_COLORS[d.categories.length % CATEGORY_COLORS.length] }).id
      const fl = d.settings.forms ?? DEFAULT_FORMS
      if (input.form && !fl.includes(input.form) && can('catalog.edit')) saveCatalogLists(d, c, { forms: [...fl, input.form] })
      const saved = saveProduct(d, c, input, product?.id)
      if (canFix) for (const { l, target } of targets)
        setSellableStock(d, c, { productId: saved.id, locationId: l.id, targetBase: target, reason: fixInfo.reason || 'Correction depuis la fiche produit', expiryDate: fixInfo.expiry || undefined })
      if (canStock && stockQty > 0)
        addOpeningStock(d, c, { productId: saved.id, quantityBase: stockQty, expiryDate: stock.expiry, purchasePriceBase: num(stock.cost) / factor(stockUnit), locationId: stock.locationId })
      return saved
    }, { success: product ? (targets.length ? 'Produit et stock mis à jour.' : 'Produit mis à jour.') : stockQty > 0 ? 'Produit créé avec son stock.' : 'Produit créé.' })
    if (!p) return
    if (again) {
      setF(fresh()); setNewCat(null); setNewForm(null); setPrice(''); setStock((x) => ({ ...x, qty: '', expiry: '', cost: '' })); setAck(false)
      onSaved?.(p.id)
    } else { onClose(); onSaved?.(p.id) }
  }

  const packCard = (value: Pack, title: string, text: string) => (
    <button type="button" onClick={() => setPk({ ...pk, pack: value, presetId: undefined })}
      className={cx('rounded-xl p-3 text-left ring-1 transition', pk.pack === value && !pk.presetId ? 'ring-2 ring-primary bg-primary-50/50' : 'ring-slate-200 hover:ring-slate-300')}>
      <span className="block text-sm font-medium text-navy">{title}</span>
      <span className="block text-xs text-slate-500 mt-0.5">{text}</span>
    </button>
  )

  return (
    <Modal open onClose={onClose} title={product ? 'Modifier le produit' : 'Nouveau produit'} subtitle={product ? undefined : 'Seul le nom est obligatoire : le reste peut être complété plus tard.'} size="lg"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        {!product && <Button variant="secondary" onClick={() => save(true)} disabled={invalid}>Enregistrer et nouveau</Button>}
        <Button onClick={() => save(false)} disabled={invalid}>Enregistrer</Button>
      </>}>
      <div className="space-y-5">
        {/* 1. Identité */}
        <div className="grid sm:grid-cols-[1fr_140px] gap-3">
          <Field label="Nom du produit"><Input value={f.name} onChange={(e) => up({ name: e.target.value })} placeholder="Ex. : Paracétamol" autoFocus /></Field>
          <Field label="Dosage"><Input value={f.dosage} onChange={(e) => up({ dosage: e.target.value })} placeholder="500 mg" /></Field>
        </div>
        {dups.length > 0 && (
          <div className="rounded-xl bg-amber-50 ring-1 ring-amber-200 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4" /> Ce produit existe peut-être déjà</p>
            <ul className="mt-1 ml-6 list-disc">{dups.map((d) => <li key={d.id}><Link to={`/produits/${d.id}`} onClick={onClose} className="underline">{productLabel(d)}</Link></li>)}</ul>
            {!product && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="accent-primary" /> C'est un produit différent</label>}
          </div>
        )}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Forme</p>
          <div className="flex flex-wrap gap-1.5">
            {forms.map((x) => (
              <button key={x} type="button" onClick={() => { up({ form: x, ...(!f.unitName || f.unitName === suggestUnitName(f.form) ? { unitName: suggestUnitName(x) } : {}) }); setNewForm(null) }}
                className={cx('rounded-full px-3 py-1 text-xs font-medium ring-1', f.form === x && newForm === null ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200')}>{x}</button>
            ))}
            {!forms.includes(f.form) && newForm === null && f.form && <span className="rounded-full px-3 py-1 text-xs font-medium bg-primary text-white">{f.form}</span>}
            {newForm === null
              ? <button type="button" onClick={() => setNewForm('')} className="rounded-full px-3 py-1 text-xs font-medium ring-1 ring-dashed ring-primary/50 text-primary"><Plus className="inline size-3" /> Autre forme</button>
              : <Input value={newForm} autoFocus onChange={(e) => { setNewForm(e.target.value); up({ form: e.target.value.trim() }) }} placeholder="Ex. : Spray nasal" className="!w-48 !py-1 text-xs" />}
          </div>
          {newForm !== null && newForm.trim() && can('catalog.edit') && <p className="mt-1 text-xs text-slate-500">« {newForm.trim()} » sera ajoutée à la liste des formes.</p>}
        </div>
        <Field label="Code-barres" hint="Scannez la boîte avec la caméra ou une douchette, ou laissez vide.">
          <div className="flex gap-2">
            <Input value={f.barcodes[0] ?? ''} onChange={(e) => up({ barcodes: [e.target.value, ...f.barcodes.slice(1)] })} placeholder="Ex. 6001234567890" className="font-mono" inputMode="numeric" />
            <Button type="button" variant="secondary" icon={Camera} onClick={() => setScan(true)}>Scanner</Button>
          </div>
        </Field>

        {/* 2. Conditionnement */}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Comment est-il conditionné ?</p>
          <div className="grid sm:grid-cols-3 gap-2">
            {packCard('boxBlister', 'Boîte de plaquettes', 'Comprimés, gélules…')}
            {packCard('boxUnits', "Boîte d'unités", 'Ampoules, sachets, suppositoires…')}
            {packCard('single', 'Une seule unité', 'Flacon, tube, sirop, pot…')}
            {presets.map((k) => (
              <button key={k.id} type="button" onClick={() => { setPk(fromPreset(pk, k)); if (k.unitName) up({ unitName: k.unitName }) }}
                className={cx('rounded-xl p-3 text-left ring-1 transition', pk.presetId === k.id && pk.pack === k.kind ? 'ring-2 ring-primary bg-primary-50/50' : 'ring-slate-200 hover:ring-slate-300')}>
                <span className="block text-sm font-medium text-navy">{k.name}</span>
                <span className="block text-xs text-slate-500 mt-0.5">{packDescription(k)}</span>
              </button>
            ))}
          </div>
          {can('catalog.edit') && <button type="button" onClick={() => setManage(true)} className="mt-1.5 text-xs font-medium text-primary hover:underline">Gérer les conditionnements, formes et catégories…</button>}
          <div className="mt-3 flex flex-wrap items-end gap-3 text-sm">
            {pk.pack === 'boxBlister' && <>
              <Field label="Plaquettes par boîte" className="w-36"><Input inputMode="numeric" value={pk.blisters || ''} onChange={(e) => setPk({ ...pk, blisters: int(e.target.value) })} /></Field>
              <Field label="Unités par plaquette" className="w-36"><Input inputMode="numeric" value={pk.perBlister || ''} onChange={(e) => setPk({ ...pk, perBlister: int(e.target.value) })} /></Field>
            </>}
            {pk.pack === 'boxUnits' && <Field label="Unités par boîte" className="w-36"><Input inputMode="numeric" value={pk.perBox || ''} onChange={(e) => setPk({ ...pk, perBox: int(e.target.value) })} /></Field>}
            {pk.pack === 'single' && (
              <Field label="Vendu comme" className="w-40"><Select value={pk.single} onChange={(e) => setPk({ ...pk, single: e.target.value as UnitType })}><option value="unit">{f.unitName ? unitTitle(nm, 'unit') : 'Unité (flacon, tube…)'}</option><option value="box">Boîte</option></Select></Field>
            )}
            {pk.pack === 'custom' && <p className="text-xs text-slate-500">{units.map((u) => `${unitTitle(nm, u.unitType)} = ${u.factorToBaseUnit}`).join(' · ')}</p>}
            {units.length > 1 && (
              <Field label="Vendu d'habitude à la" className="w-40"><Select value={def} onChange={(e) => setDefUnit(e.target.value as UnitType)}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(nm, u.unitType)}</option>)}</Select></Field>
            )}
          </div>
          {pk.pack === 'boxBlister' && <p className="mt-1 text-xs text-slate-500">Une boîte = {pk.blisters * pk.perBlister} {unitWord(nm, 'unit', 2)}.</p>}
          {units.some((u) => u.unitType === 'unit') && (
            <div className="mt-3">
              <Field label="Nom de l'unité à la vente" hint="Affiché à la caisse et sur les tickets : « 2 ampoules », « 1 flacon »…" className="max-w-60">
                <Input value={f.unitName} onChange={(e) => up({ unitName: e.target.value })} placeholder="unité" />
              </Field>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {['comprimé', 'gélule', 'ampoule', 'flacon', 'tube', 'sachet', 'suppositoire', 'pièce'].map((w) => (
                  <button key={w} type="button" onClick={() => up({ unitName: w })}
                    className={cx('rounded-full px-2.5 py-0.5 text-xs ring-1', f.unitName === w ? 'bg-primary text-white ring-primary' : 'bg-white text-slate-600 ring-slate-200')}>{w}</button>
                ))}
              </div>
            </div>
          )}
          {product && detectPack(product.units).pack !== pk.pack && <p className="mt-1 text-xs text-amber-700">Le stock et l'historique de ce produit seront convertis automatiquement dans le nouveau conditionnement.</p>}
        </div>

        {/* 3. Prix */}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Prix de vente</p>
          <div className="flex gap-2 items-center">
            <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="À définir" className="max-w-40 tabular" />
            <span className="text-sm text-slate-500">FC par</span>
            <Select value={pu} onChange={(e) => { const t = e.target.value as UnitType; if (num(price)) setPrice(String(Math.round(salePriceBase * factor(t)))); setPriceUnit(t) }} className="max-w-36">
              {units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(nm, u.unitType)}</option>)}
            </Select>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {num(price) > 0 ? units.filter((u) => u.unitType !== pu).map((u) => `${unitTitle(nm, u.unitType)} : ${money(Math.round(salePriceBase * u.factorToBaseUnit))}`).join(' · ') : 'Sans prix, le produit ne pourra pas être vendu.'}
          </p>
        </div>

        {/* 4. Stock en rayon */}
        {canStock && (
          <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4">
            <p className="text-sm font-medium text-navy">Stock déjà en rayon <span className="font-normal text-slate-500">(facultatif)</span></p>
            <p className="text-xs text-slate-500">Pour la marchandise déjà présente, sans facture. Les nouveaux achats passent par les factures.</p>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Field label="Quantité"><Input inputMode="numeric" value={stock.qty} onChange={(e) => setStock({ ...stock, qty: e.target.value })} /></Field>
              <Field label="En"><Select value={stockUnit} onChange={(e) => setStock({ ...stock, unit: e.target.value as UnitType })}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(nm, u.unitType, 2)}</option>)}</Select></Field>
              <Field label="Péremption" error={stock.qty && !stock.expiry ? 'Obligatoire' : undefined}><Input type="date" value={stock.expiry} onChange={(e) => setStock({ ...stock, expiry: e.target.value })} /></Field>
              <Field label={`Prix d'achat / ${unitWord(nm, stockUnit)}`}><Input inputMode="decimal" value={stock.cost} onChange={(e) => setStock({ ...stock, cost: e.target.value })} placeholder="FC" /></Field>
            </div>
            {s.locations.filter((l) => l.active).length > 1 && (
              <Field label="Emplacement" className="mt-3 max-w-60"><Select value={stock.locationId} onChange={(e) => setStock({ ...stock, locationId: e.target.value })}>{s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
            )}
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
              {rises && <Field label={hasValidLot ? 'Péremption (si nouveau lot)' : 'Péremption du stock ajouté'} error={fixError || undefined}><Input type="date" value={fixInfo.expiry} min={today} onChange={(e) => setFixInfo({ ...fixInfo, expiry: e.target.value })} /></Field>}
              {targets.length > 0 && <Field label="Motif" className={rises ? '' : 'sm:col-span-2'}><Input value={fixInfo.reason} onChange={(e) => setFixInfo({ ...fixInfo, reason: e.target.value })} placeholder="Ex. : comptage du rayon" /></Field>}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Une baisse est retirée des lots qui périment en premier ; une hausse est ajoutée au lot qui périme le plus tard{hasValidLot ? ', ou à un nouveau lot si vous indiquez une autre date' : ''}. Chaque correction est tracée dans les mouvements.
            </p>
            {expiredQty > 0 && <p className="mt-1 text-xs text-danger">{expiredQty} unité(s) périmée(s) ne sont pas comptées comme vendables : archivez-les dans Stock & lots → Péremptions.</p>}
          </div>
        )}

        {/* 5. Options */}
        <div>
          <button type="button" onClick={() => setMore(!more)} className="flex items-center gap-1 text-sm font-medium text-primary">
            <ChevronDown className={cx('size-4 transition', more && 'rotate-180')} /> Plus d'options (catégorie, seuil, autres codes…)
          </button>
          {more && (
            <div className="mt-3 grid sm:grid-cols-2 gap-4">
              <Field label="Catégorie">
                {newCat === null ? (
                  <div className="flex gap-2">
                    <Select value={f.categoryId} onChange={(e) => up({ categoryId: e.target.value })}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                    {can('catalog.edit') && <Button type="button" variant="secondary" icon={Plus} onClick={() => setNewCat('')} title="Nouvelle catégorie">Nouvelle</Button>}
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input value={newCat} autoFocus onChange={(e) => setNewCat(e.target.value)} placeholder="Nom de la nouvelle catégorie" />
                    <Button type="button" variant="ghost" onClick={() => setNewCat(null)}>Annuler</Button>
                  </div>
                )}
              </Field>
              <Field label={`Seuil d'alerte (en ${unitWord(nm, def, 2)})`}>
                <Input inputMode="numeric" value={Math.round(f.threshold / factor(def)) || ''} onChange={(e) => up({ threshold: int(e.target.value) * factor(def) })} placeholder="0" />
              </Field>
              <label className="sm:col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.controlled} onChange={(e) => up({ controlled: e.target.checked })} className="size-4 accent-violet-600" /> <Lock className="size-4 text-violet-500" /> Produit contrôlé (traçabilité renforcée)</label>
              <div className="sm:col-span-2">
                <p className="mb-1.5 text-sm font-medium text-slate-700">Autres codes-barres</p>
                <div className="space-y-2">
                  {f.barcodes.slice(1).map((b, i) => (
                    <div key={i} className="flex gap-2">
                      <Input value={b} onChange={(e) => up({ barcodes: f.barcodes.map((x, k) => (k === i + 1 ? e.target.value : x)) })} className="font-mono" />
                      <Button variant="ghost" onClick={() => up({ barcodes: f.barcodes.filter((_, k) => k !== i + 1) })} aria-label="Supprimer"><Trash2 className="size-4" /></Button>
                    </div>
                  ))}
                  <Button size="sm" variant="secondary" icon={Plus} onClick={() => up({ barcodes: [...f.barcodes, ''] })}>Ajouter un code</Button>
                </div>
              </div>
              <Field label="Autres noms pour la recherche" hint="Séparés par des virgules (nom commercial, abréviation…)" className="sm:col-span-2">
                <Input value={f.aliases.join(', ')} onChange={(e) => up({ aliases: e.target.value.split(',').map((x) => x.trimStart()) })} />
              </Field>
            </div>
          )}
        </div>
      </div>
      {manage && <CatalogSettings onClose={() => setManage(false)} initialTab="packs" />}
      <CameraScanner open={scan} onClose={() => setScan(false)} onCode={(c) => up({ barcodes: [c, ...f.barcodes.slice(1)] })} />
    </Modal>
  )
}
