export { clearProductDraft, productDraft } from './productDraft'
import {  useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Boxes, CalendarClock, Camera, CheckCircle2, ChevronDown, ImagePlus, Lock, Minus, PlusCircle, Plus, ScanText, Settings2, Trash2, X } from 'lucide-react'
import { useEffect } from 'react'
import { SupplierModal } from './SupplierModal'
import { Button, Field, Input, Modal, Select, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { PhotoCapture } from '../components/PhotoCapture'
import { BoxReader } from './BoxReader'
import {  guessSpecialty } from '../domain/molecule'
import { LotInfoModal } from './LotModals'
import { productLabel, useMe } from '../data/selectors'
import { ProductFormClassic } from './ProductFormClassic'
import { productFormStyle } from './productDraft'
import {  describeQty, suggestUnitName, unitTitle, unitWord, maxExpiryISO, todayISO, expiryError } from '../domain/rules'
import { dateFr, money } from '../domain/format'
import type {  UnitType } from '../domain/types'
import { CatalogSettings, packDescription } from './CatalogSettings'
import { countsOf, detectPack, fromPreset, int, num, packUnits, useProductFormModel, type ProductFormProps } from './productFormModel'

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

function ProductFormSteps(props: ProductFormProps) {
  const { applyReading, ack, activeLocs, boxScan, camera, can, canFix, canStock, catAuto, cats, close, counts, currentAt, def, disc, discError, dups, editLots, emptyRow, expiredQty, f, factor, fix, fixError, fixInfo, fixU, forms, guess, hasValidLot, invalid, lotDateError, lotDates, manage, more, newCat, newForm, newSup, nm, onClose, onPhoto, onScanned, pk, presets, price, product, rises, s, salePriceBase, save, savedList, scan, setAck, setBoxScan, setCamera, setCatAuto, setCatTouched, setCount, setCounts, setDefUnit, setDisc, setFix, setFixInfo, setFixUnit, setLotDates, setManage, setMore, setNewCat, setNewForm, setNewSup, setPk, setPrice, setRow, setScan, setSplitLotId, setStock, splitLotId, stock, stockQty, stockRows, stockUnit, targets, twins, units, up } = useProductFormModel(props, { priceFollowsSaleUnit: true })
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
          <Button type="button" size="sm" variant="secondary" icon={ScanText} onClick={() => setCamera('read')} title="Photos des faces de la boîte : remplit le nom, le dosage, le principe actif, la forme, le code-barres, la péremption et le lot">Lire la boîte</Button>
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
            <Field label={i === 0 ? <N n={stockNo + 2} t="Péremption" req={int(x.qty) > 0} /> : 'Péremption'} error={x.qty && int(x.qty) > 0 && !x.expiry ? 'Obligatoire quand il y a du stock' : expiryError(x.expiry) || undefined}>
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
        <PhotoCapture open={camera === 'photo'} onClose={() => setCamera(null)} title="Photo du produit" onPhoto={(b) => void onPhoto(b)} />
          <BoxReader open={camera === 'read'} onClose={() => setCamera(null)} onApply={(r, k, b) => void applyReading(r, k, b)} forms={forms} withStock={canStock} withPack={!product}
            filled={{ name: !!f.name.trim(), dosage: !!f.dosage.trim(), ingredient: !!f.activeIngredient.trim(), barcode: !!f.barcodes[0]?.trim(), expiry: !!stock.rows[0]?.expiry, batch: !!stock.rows[0]?.batch }} />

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

/** Fiche d'ajout/modification : ancienne ou nouvelle selon le choix fait pour la personne connectée (Équipe & réglages). */
export function ProductForm(props: ProductFormProps) {
  const me = useMe()
  return productFormStyle(me) === 'classic' ? <ProductFormClassic {...props} /> : <ProductFormSteps {...props} />
}
