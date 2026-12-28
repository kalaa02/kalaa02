import { Link } from 'react-router-dom'
import { AlertTriangle, Boxes, CalendarClock, Camera, ChevronDown, ImagePlus, Lock, Plus, ScanText, Trash2, X } from 'lucide-react'
import { SupplierModal } from './SupplierModal'
import { Button, Field, Input, Modal, Select, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { PhotoCapture } from '../components/PhotoCapture'
import { BoxReader } from './BoxReader'
import {  guessSpecialty } from '../domain/molecule'
import { LotInfoModal } from './LotModals'
import { productLabel } from '../data/selectors'
import { marginFor } from '../data/services'
import { priceWithMargin } from '../domain/productMatch'
import {  describeQty, suggestUnitName, unitTitle, unitWord, maxExpiryISO, todayISO, expiryError } from '../domain/rules'
import {  money } from '../domain/format'
import type {  UnitType } from '../domain/types'
import { CatalogSettings, packDescription } from './CatalogSettings'
import { detectPack, fromPreset, int, num, useProductFormModel, type Pack, type ProductFormProps } from './productFormModel'

/** Ancienne fiche (en blocs, cartes de conditionnement), au choix de chaque membre. */
export function ProductFormClassic(props: ProductFormProps) {
  const { applyReading, ack, activeLocs, boxScan, camera, can, canFix, canStock, catAuto, cats, close, currentAt, def, disc, discBase, discError, dups, editLots, emptyRow, expiredQty, f, factor, fix, fixError, fixInfo, fixU, forms, guess, hasValidLot, invalid, lotDateError, lotDates, manage, more, newCat, newForm, newSup, nm, onClose, onPhoto, onScanned, pk, presets, price, product, pu, rises, s, salePriceBase, save, savedList, scan, setAck, setBoxScan, setCamera, setCatAuto, setCatTouched, setDefUnitRaw, setDisc, setFix, setFixInfo, setFixUnit, setLotDates, setManage, setMore, setNewCat, setNewForm, setNewSup, setPk, setPrice, setPriceUnit, setRow, setScan, setSplitLotId, setStock, splitLotId, stock, stockQty, stockRows, stockUnit, targets, twins, units, up } = useProductFormModel(props, { priceFollowsSaleUnit: false })
  const packCard = (value: Pack, title: string, text: string) => (
    <button type="button" onClick={() => setPk({ ...pk, pack: value, presetId: undefined })}
      className={cx('rounded-xl p-3 text-left ring-1 transition', pk.pack === value && !pk.presetId ? 'ring-2 ring-primary bg-primary-50/50' : 'ring-slate-200 hover:ring-slate-300')}>
      <span className="block text-sm font-medium text-navy">{title}</span>
      <span className="block text-xs text-slate-500 mt-0.5">{text}</span>
    </button>
  )

  return (
    <Modal open onClose={close} title={product ? 'Modifier le produit' : 'Nouveau produit'} subtitle={product ? undefined : savedList.length ? `✓ ${savedList.length} produit${savedList.length > 1 ? 's' : ''} enregistré${savedList.length > 1 ? 's' : ''} (dernier : ${savedList[savedList.length - 1]}). Fiche suivante :` : 'Seul le nom est obligatoire : le reste peut être complété plus tard.'} size="lg"
      footer={<>
        <Button variant="secondary" onClick={close}>{savedList.length ? 'Fermer' : 'Annuler'}</Button>
        <Button onClick={() => save(false)} disabled={invalid}>Enregistrer</Button>
        {!product && <Button variant="secondary" icon={Plus} onClick={() => save(true)} disabled={invalid} title="Enregistre ce produit et ouvre une fiche vide pour le suivant">Ajouter un autre produit</Button>}
      </>}>
      <div className="space-y-5">
        {/* 1. Identité */}
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400"><span className="grid size-5 place-items-center rounded-full bg-primary-50 text-[11px] text-primary">1</span>Identité du produit</p>
        <div className="grid sm:grid-cols-[1fr_140px] gap-3">
          <Field label="Nom du produit"><Input id="pf-name" value={f.name} onChange={(e) => up({ name: e.target.value })} placeholder="Ex. : Paracétamol" autoFocus /></Field>
          <Field label="Dosage"><Input value={f.dosage} onChange={(e) => up({ dosage: e.target.value })} placeholder="500 mg" /></Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {f.photo && <span className="relative"><img src={f.photo} alt="Photo du produit" className="size-14 rounded-xl object-cover ring-1 ring-slate-200" /><button type="button" aria-label="Retirer la photo" onClick={() => up({ photo: '' })} className="absolute -right-1.5 -top-1.5 grid size-5 place-items-center rounded-full bg-white text-danger shadow ring-1 ring-slate-200"><X className="size-3" /></button></span>}
          <Button type="button" size="sm" variant="secondary" icon={ScanText} onClick={() => setCamera('read')} title="Photos des faces de la boîte : remplit le nom, le dosage, le principe actif, la forme, le code-barres, la péremption et le lot">Lire la boîte</Button>
          <Button type="button" size="sm" variant="secondary" icon={ImagePlus} onClick={() => setCamera('photo')}>{f.photo ? 'Changer la photo' : 'Ajouter une photo'}</Button>
          <PhotoCapture open={camera === 'photo'} onClose={() => setCamera(null)} title="Photo du produit" onPhoto={(b) => void onPhoto(b)} />
          <BoxReader open={camera === 'read'} onClose={() => setCamera(null)} onApply={(r, k, b) => void applyReading(r, k, b)} forms={forms} withStock={canStock} withPack={!product}
            filled={{ name: !!f.name.trim(), dosage: !!f.dosage.trim(), ingredient: !!f.activeIngredient.trim(), barcode: !!f.barcodes[0]?.trim(), expiry: !!stock.rows[0]?.expiry, batch: !!stock.rows[0]?.batch }} />
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Principe actif" hint={twins.length ? undefined : 'DCI, ex. Amoxicilline'}>
            <Input value={f.activeIngredient} onChange={(e) => up({ activeIngredient: e.target.value })} placeholder="Ex. : Amoxicilline" list="pf-ingredients" />
            <datalist id="pf-ingredients">{[...new Set(s.products.map((x) => x.activeIngredient).filter(Boolean))].map((x) => <option key={x} value={x} />)}</datalist>
            {twins.length > 0 && <p className="mt-1 text-xs text-amber-700">Même principe actif : {twins.map((x) => productLabel(x)).join(', ')}</p>}
            {!f.activeIngredient.trim() && guess && <button type="button" onClick={() => up({ activeIngredient: guess, specialty: f.specialty || guessSpecialty({ name: f.name }) })} className="mt-1 text-left text-xs font-medium text-primary underline">Proposé : {guess}</button>}
            <label className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-600" title="Marque d'origine (souvent européenne) : son seuil de molécule est compté à part des génériques">
              <input type="checkbox" checked={f.specialty} onChange={(e) => up({ specialty: e.target.checked })} className="accent-primary" /> Spécialité (marque d'origine)</label>
          </Field>
          <Field className="min-w-0" label={<span className="flex items-center gap-1.5">Catégorie {catAuto && <span className="rounded-full bg-violet-100 px-1.5 text-[10px] font-medium text-violet-700">proposée</span>}</span>}>
            {newCat === null ? (
              <div className="flex gap-2">
                <Select value={f.categoryId} onChange={(e) => { setCatAuto(false); setCatTouched(true); up({ categoryId: e.target.value }) }}>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
                {can('catalog.edit') && <Button type="button" variant="secondary" onClick={() => setNewCat('')} title="Nouvelle catégorie" aria-label="Nouvelle catégorie"><Plus className="size-4" /></Button>}
              </div>
            ) : (
              <div className="flex gap-2">
                <Input value={newCat} autoFocus onChange={(e) => setNewCat(e.target.value)} placeholder="Nom de la nouvelle catégorie" />
                <Button type="button" variant="ghost" onClick={() => setNewCat(null)}>Annuler</Button>
              </div>
            )}
          </Field>
          <Field label="Dépôt de provenance" hint="Fournisseur habituel">
            <div className="flex gap-1.5">
              <Select value={f.supplierId} onChange={(e) => up({ supplierId: e.target.value })}><option value="">—</option>{s.suppliers.filter((x) => x.active !== false || x.id === f.supplierId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
              {can('invoice.create') && <Button type="button" variant="secondary" aria-label="Nouveau dépôt" title="Nouveau dépôt / fournisseur" onClick={() => setNewSup(true)}><Plus className="size-4" /></Button>}
            </div>
          </Field>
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
        <div className="border-t border-slate-100 pt-4">
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400"><span className="grid size-5 place-items-center rounded-full bg-primary-50 text-[11px] text-primary">2</span>Conditionnement</p>
          <div className="h-2" />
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
              <Field label="Vendu d'habitude à la" className="w-40"><Select value={def} onChange={(e) => setDefUnitRaw(e.target.value as UnitType)}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(nm, u.unitType)}</option>)}</Select></Field>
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

        {/* 3. Prix (à la création avec stock : sur la même ligne que le prix d'achat et la péremption, plus bas) */}
        <div className="border-t border-slate-100 pt-4"><p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400"><span className="grid size-5 place-items-center rounded-full bg-primary-50 text-[11px] text-primary">3</span>{canStock ? 'Prix, stock et péremption' : 'Prix'}</p></div>
        {!canStock && <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Prix de vente</p>
          <div className="flex gap-2 items-center">
            <Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="À définir" className="max-w-40 tabular" />
            <span className="text-sm text-slate-500">FC par</span>
            <Select value={pu} onChange={(e) => { const t = e.target.value as UnitType; if (num(price)) setPrice(String(Math.round(salePriceBase * factor(t)))); if (num(disc)) setDisc(String(Math.round(discBase * factor(t)))); setPriceUnit(t) }} className="max-w-36">
              {units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(nm, u.unitType)}</option>)}
            </Select>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {num(price) > 0 ? units.filter((u) => u.unitType !== pu).map((u) => `${unitTitle(nm, u.unitType)} : ${money(Math.round(salePriceBase * u.factorToBaseUnit))}`).join(' · ') : 'Sans prix, le produit ne pourra pas être vendu.'}
          </p>
        </div>}
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700">Prix au rabais <span className="font-normal text-slate-400">(facultatif)</span></p>
          <div className="flex gap-2 items-center">
            <Input inputMode="decimal" value={disc} onChange={(e) => setDisc(e.target.value)} placeholder="Aucun" aria-label="Prix au rabais" className={cx('max-w-40 tabular', discError && 'ring-red-300')} />
            <span className="text-sm text-slate-500">FC par {unitWord(nm, pu)}</span>
          </div>
          <p className={cx('mt-1 text-xs', discError ? 'text-danger' : 'text-slate-500')}>{discError || 'À la caisse, le vendeur choisit « Prix normal » ou « Rabais » pour chaque article.'}</p>
        </div>

        {/* 4. Stock en rayon et péremptions */}
        {canStock && (
          <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-navy">Prix, stock en rayon et péremption</p>
                <p className="text-xs text-slate-500">Stock facultatif. Deux dates de péremption ? Une ligne par date — ou scannez les boîtes (code carré DataMatrix) : la date et le lot se remplissent seuls.</p>
              </div>
              <Button type="button" size="sm" variant="secondary" icon={Camera} onClick={() => setBoxScan(true)}>Scanner les boîtes</Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-3">
              <Field label="Unité (quantité et prix)" className="w-44"><Select value={stockUnit} onChange={(e) => setStock({ ...stock, unit: e.target.value as UnitType })}>{units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(nm, u.unitType, 2)}</option>)}</Select></Field>
              {s.locations.filter((l) => l.active).length > 1 && (
                <Field label="Emplacement" className="w-44"><Select value={stock.locationId} onChange={(e) => setStock({ ...stock, locationId: e.target.value })}>{s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
              )}
            </div>
            <div className="mt-3 space-y-2">
              {stock.rows.map((x, i) => (
                <div key={i} className={cx('grid grid-cols-6 sm:grid-cols-[4.5rem_1fr_1fr_10rem_auto] items-end gap-2', i > 0 && 'pt-2 border-t border-slate-200 sm:pt-0 sm:border-0')}>
                  <Field label={i === 0 ? 'Quantité' : ''} className="col-span-2 sm:col-span-1"><Input inputMode="numeric" value={x.qty} onChange={(e) => setRow(i, { qty: e.target.value })} placeholder="0" aria-label={`Quantité ${i + 1}`} /></Field>
                  <Field label={i === 0 ? `Prix d'achat / ${unitWord(nm, stockUnit)}` : ''} className="col-span-2 sm:col-span-1"><Input inputMode="decimal" value={x.cost} onChange={(e) => setRow(i, { cost: e.target.value })} placeholder={i > 0 && stockRows[0].cost ? stockRows[0].cost : 'FC'} aria-label={`Prix d'achat ${i + 1}`} /></Field>
                  <Field label={i === 0 ? `Prix de vente / ${unitWord(nm, stockUnit)}` : ''} className="col-span-2 sm:col-span-1">
                    {i === 0 ? <Input inputMode="decimal" value={pu === stockUnit ? price : num(price) ? String(Math.round(salePriceBase * factor(stockUnit))) : ''} placeholder="À définir" aria-label="Prix de vente"
                      onChange={(e) => { setPriceUnit(stockUnit); setPrice(e.target.value) }} className={cx(num(price) > 0 && num(x.cost) >= Math.round(salePriceBase * factor(stockUnit)) && 'ring-red-300')} />
                      : <span className="flex h-10 items-center px-3 text-sm text-slate-400 tabular">{num(price) ? `= ${money(Math.round(salePriceBase * factor(stockUnit)))}` : '—'}</span>}
                  </Field>
                  <Field label={i === 0 ? 'Péremption' : ''} error={x.qty && !x.expiry ? 'Obligatoire' : expiryError(x.expiry) || undefined} className="col-span-5 sm:col-span-1"><Input type="date" min={todayISO()} max={maxExpiryISO()} value={x.expiry} onChange={(e) => setRow(i, { expiry: e.target.value })} aria-label={`Péremption ${i + 1}`} /></Field>
                  {stock.rows.length > 1 ? <Button type="button" variant="ghost" aria-label="Retirer cette date" onClick={() => setStock({ ...stock, rows: stock.rows.filter((_, k) => k !== i) })}><Trash2 className="size-4" /></Button> : <span className="w-10" />}
                  {x.batch && <p className="col-span-6 sm:col-span-5 -mt-1 text-xs text-slate-500">Lot {x.batch}</p>}
                </div>
              ))}
            </div>
            <Button type="button" size="sm" variant="secondary" icon={Plus} className="mt-2" onClick={() => setStock({ ...stock, rows: [...stock.rows, emptyRow] })}>Autre date de péremption</Button>
            {(() => {
              const cost = num(stockRows[0].cost), sale = Math.round(salePriceBase * factor(stockUnit))
              if (!(cost > 0)) return null
              const pct = marginFor(s, { categoryId: f.categoryId, form: f.form })
              const proposed = priceWithMargin(cost, pct)
              return <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                {num(price) > 0 && sale <= cost && <span className="rounded-lg bg-red-50 px-2 py-1 font-medium text-danger ring-1 ring-red-200">Prix de vente ≤ prix d'achat : vente à perte.</span>}
                {proposed !== sale && <button type="button" onClick={() => { setPriceUnit(stockUnit); setPrice(String(proposed)) }} className="rounded-lg bg-violet-50 px-2 py-1 font-medium text-violet-700 ring-1 ring-violet-200 hover:bg-violet-100">Prix proposé (marge {pct} %) : {money(proposed)} / {unitWord(nm, stockUnit)} — appliquer</button>}
              </div>
            })()}
            <p className="mt-2 text-xs text-slate-500">
              {num(price) > 0 ? units.filter((u) => u.unitType !== stockUnit).map((u) => `Vente ${unitWord(nm, u.unitType)} : ${money(Math.round(salePriceBase * u.factorToBaseUnit))}`).join(' · ') : 'Sans prix de vente, le produit ne pourra pas être vendu.'}
              {num(price) > 0 && num(stockRows[0].cost) > 0 && <> · marge {money(Math.round(salePriceBase * factor(stockUnit) - num(stockRows[0].cost)))} / {unitWord(nm, stockUnit)} ({Math.round((salePriceBase * factor(stockUnit) / num(stockRows[0].cost) - 1) * 100)} %)</>}
            </p>
            {stockQty > 0 && <p className="mt-1 text-xs text-slate-500">Total : {stockQty} {unitWord(nm, 'unit', 2)}{stock.rows.length > 1 ? ` en ${stockRows.filter((x) => x.base > 0).length} lots` : ''}.</p>}
          </div>
        )}

        {product && editLots.length > 0 && can('lot.edit') && (
          <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4">
            <p className="text-sm font-medium text-navy"><CalendarClock className="inline size-4 mr-1.5 -mt-0.5" />Dates de péremption</p>
            {lotDateError && <p className="mt-1 text-xs text-danger">{lotDateError}</p>}
            <div className="mt-2 space-y-2">
              {editLots.map(({ l, qty }) => (
                <div key={l.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-40 text-slate-600">{describeQty(product, qty)}{l.batchNumber && <span className="block text-xs text-slate-400">lot {l.batchNumber}</span>}</span>
                  <Input type="date" min={todayISO()} max={maxExpiryISO()} value={lotDates[l.id] ?? l.expiryDate} onChange={(e) => setLotDates({ ...lotDates, [l.id]: e.target.value })} className="!w-44" aria-label={`Péremption du lot ${l.batchNumber ?? ''}`} />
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
              {rises && <Field label={hasValidLot ? 'Péremption (si nouveau lot)' : 'Péremption du stock ajouté'} error={fixError || undefined}><Input type="date" min={todayISO()} max={maxExpiryISO()} value={fixInfo.expiry} onChange={(e) => setFixInfo({ ...fixInfo, expiry: e.target.value })} /></Field>}
              {targets.length > 0 && <Field label="Motif" className={rises ? '' : 'sm:col-span-2'}><Input value={fixInfo.reason} onChange={(e) => setFixInfo({ ...fixInfo, reason: e.target.value })} placeholder="Ex. : comptage du rayon" /></Field>}
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Une baisse est retirée des lots qui périment en premier ; une hausse est ajoutée au lot qui périme le plus tard{hasValidLot ? ', ou à un nouveau lot si vous indiquez une autre date' : ''}. Chaque correction est tracée dans les mouvements.
            </p>
            {expiredQty > 0 && <p className="mt-1 text-xs text-danger">{expiredQty} unité(s) périmée(s) ne sont pas comptées comme vendables : archivez-les dans Stock & lots → Péremptions.</p>}
          </div>
        )}

        {/* 5. Options */}
        <div className="border-t border-slate-100 pt-4">
          <button type="button" onClick={() => setMore(!more)} className="flex items-center gap-1 text-sm font-medium text-primary">
            <ChevronDown className={cx('size-4 transition', more && 'rotate-180')} /> Plus d'options (seuil, autres noms…)
          </button>
          {more && (
            <div className="mt-3 grid sm:grid-cols-2 gap-4">
              <Field label={`Seuil d'alerte (en ${unitWord(nm, def, 2)})`}>
                <Input inputMode="numeric" value={Math.round(f.threshold / factor(def)) || ''} onChange={(e) => up({ threshold: int(e.target.value) * factor(def) })} placeholder="0" />
              </Field>
              <label className="sm:col-span-2 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.controlled} onChange={(e) => up({ controlled: e.target.checked })} className="size-4 accent-violet-600" /> <Lock className="size-4 text-violet-500" /> Produit contrôlé (traçabilité renforcée)</label>
              <Field label="Autres noms pour la recherche" hint="Séparés par des virgules (nom commercial, abréviation…)" className="sm:col-span-2">
                <Input value={f.aliases.join(', ')} onChange={(e) => up({ aliases: e.target.value.split(',').map((x) => x.trimStart()) })} />
              </Field>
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
