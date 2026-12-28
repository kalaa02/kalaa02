// Modification rapide depuis la liste des produits : catégorie, prix, péremption, stock vendable.
// Chaque case enregistre à la sortie du champ (ou avec Entrée) ; Échap annule. Tout passe par les services
// habituels : droits vérifiés, historique des prix, mouvements de stock et journal d'audit.
import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { act, toast } from '../data/store'
import { patchProduct, saveCatalogLists, saveCategory, setDiscountPrice, setPurchasePrice, setProductCategory, setSalePrice, setSellableStock, updateLotInfo } from '../data/services'
import { DEFAULT_FORMS, describeQty, isExpired, normalize, suggestUnitName, todayISO, unitTitle, unitWord, maxExpiryISO } from '../domain/rules'
import { dateFr } from '../domain/format'
import { cx } from '../components/ui'
import type { AppState, PackagingPreset, Product, ProductUnit, UnitType } from '../domain/types'

const cell = 'h-9 shrink-0 rounded-lg bg-white px-2 text-sm ring-1 ring-slate-200 focus:ring-2 focus:ring-primary outline-none tabular'
const stop = (e: React.SyntheticEvent) => e.stopPropagation()

/** Champ qui n'enregistre qu'en quittant la case (ou Entrée) ; Échap revient à la valeur enregistrée. */
function CommitInput({ value, onCommit, className, ...rest }: { value: string; onCommit: (v: string) => boolean | void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const [v, setV] = useState(value)
  const [base, setBase] = useState(value)
  if (base !== value) { setBase(value); setV(value) } // valeur changée ailleurs (autre téléphone, autre case)
  const commit = () => { if (v !== value && onCommit(v) === false) setV(value) }
  const { onBlur, ...others } = rest
  return <input {...others} value={v} onChange={(e) => setV(e.target.value)} onClick={stop} onBlur={(e) => { commit(); onBlur?.(e) }}
    onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(value); setTimeout(() => (e.target as HTMLInputElement).blur()) } }}
    className={cx(cell, v !== value && 'ring-amber-300 bg-amber-50', className)} />
}

const num = (s: string) => Number(s.replace(/\s/g, '').replace(',', '.'))

const CAT_COLORS = ['#16697A', '#7C3AED', '#DB2777', '#EA580C', '#059669', '#2563EB', '#CA8A04', '#0891B2']

/** Catégorie : liste déroulante, « + Nouvelle catégorie… » (créée et appliquée), « Renommer / gérer… » (fenêtre des catégories). */
export function CategoryCell({ s, p, editable, onManage }: { s: AppState; p: Product; editable: boolean; onManage?: () => void }) {
  const c = s.categories.find((x) => x.id === p.categoryId)
  const [adding, setAdding] = useState(false)
  if (!editable) return <span className="inline-flex items-center gap-1.5 text-slate-600"><span className="size-2 rounded-full" style={{ background: c?.color }} />{c?.name}</span>
  if (adding) return <CommitInput value="" autoFocus placeholder="Nouvelle catégorie" aria-label={`Nouvelle catégorie pour ${p.name}`} className="w-36 min-w-36"
    onBlur={() => setAdding(false)} onCommit={(v) => {
      const name = v.trim(); setAdding(false); if (!name) return
      act((d, ctx) => {
        const existing = d.categories.find((x) => !x.archived && normalize(x.name) === normalize(name))
        const id = existing?.id ?? saveCategory(d, ctx, { name, color: CAT_COLORS[d.categories.length % CAT_COLORS.length] }).id
        setProductCategory(d, ctx, p.id, id)
      }, { success: 'Catégorie créée et appliquée.' })
    }} />
  return (
    <select value={p.categoryId} onClick={stop} aria-label={`Catégorie de ${p.name}`} className={cx(cell, 'w-36 min-w-36')}
      onChange={(e) => {
        const v = e.target.value
        if (v === '__newcat__') return setAdding(true)
        if (v === '__manage__') return onManage?.()
        act((d, ctx) => setProductCategory(d, ctx, p.id, v), { success: 'Catégorie modifiée.' })
      }}>
      {s.categories.filter((x) => !x.archived || x.id === p.categoryId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      <option value="__newcat__">+ Nouvelle catégorie…</option>
      {onManage && <option value="__manage__">Renommer / gérer les catégories…</option>}
    </select>
  )
}

/** Prix de vente pour l'unité vendue par défaut (plaquette, boîte…) ; l'unité de vente se change à côté. */
export function PriceCell({ p, unit, editable }: { p: Product; unit: UnitType; editable: boolean }) {
  const f = p.units.find((u) => u.unitType === unit)?.factorToBaseUnit ?? 1
  const shown = p.salePriceBase > 0 ? String(Math.round(p.salePriceBase * f)) : ''
  return (
    <div className="flex items-center gap-1 min-w-40">
      <CommitInput value={shown} disabled={!editable} inputMode="decimal" placeholder="À définir" aria-label={`Prix de vente de ${p.name}`} className={cx('w-24 min-w-24', !shown && 'ring-amber-300')}
        onCommit={(v) => {
          const n = num(v)
          if (!(n > 0)) { toast('Indiquez un prix supérieur à 0.', 'danger'); return false }
          return act((d, ctx) => { setSalePrice(d, ctx, p.id, Math.round((n / f) * 10000) / 10000); return true }, { success: 'Prix enregistré.' }) ?? false
        }} />
      <span className="text-xs text-slate-400">FC /</span>
      {editable && p.units.length > 1 ? (
        <select value={unit} onClick={stop} aria-label={`Unité de vente de ${p.name}`} title="Unité vendue par défaut à la caisse" className={cx(cell, 'w-28 min-w-28 text-xs')}
          onChange={(e) => act((d, ctx) => { patchProduct(d, ctx, p.id, { units: p.units.map((u) => ({ ...u, isDefaultSaleUnit: u.unitType === e.target.value })) }); return true }, { success: 'Unité de vente modifiée.' })}>
          {p.units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(p, u.unitType)}</option>)}
        </select>
      ) : <span className="text-xs text-slate-400 whitespace-nowrap">{unitWord(p, unit)}</span>}
    </div>
  )
}

/** Prix au rabais (facultatif) pour la même unité ; vide = pas de rabais. Le vendeur choisit à la caisse. */
export function DiscountCell({ p, unit, editable }: { p: Product; unit: UnitType; editable: boolean }) {
  const f = p.units.find((u) => u.unitType === unit)?.factorToBaseUnit ?? 1
  const shown = p.discountPriceBase ? String(Math.round(p.discountPriceBase * f)) : ''
  if (!editable) return <span className="text-sm tabular text-slate-600">{shown || '—'}</span>
  return (
    <div className="flex items-center gap-1">
      <CommitInput value={shown} inputMode="decimal" placeholder="Aucun" aria-label={`Prix au rabais de ${p.name}`} className="w-24 min-w-24"
        onCommit={(v) => {
          const n = v.trim() ? num(v) : 0
          if (!(n >= 0)) { toast('Prix au rabais invalide.', 'danger'); return false }
          return act((d, ctx) => { setDiscountPrice(d, ctx, p.id, n ? Math.round((n / f) * 10000) / 10000 : 0); return true }, { success: n ? 'Prix au rabais enregistré.' : 'Prix au rabais retiré.' }) ?? false
        }} />
      <span className="text-xs text-slate-400">FC</span>
    </div>
  )
}

/** Lots encore valides du produit qui ont du stock (ou, à défaut, le seul lot actif). */
function lotsOf(s: AppState, p: Product) {
  const today = todayISO()
  const active = s.lots.filter((l) => l.productId === p.id && l.status === 'active' && !isExpired(l, today))
  const withStock = active.filter((l) => s.balances.some((b) => b.lotId === l.id && b.quantityBase > 0))
  return withStock.length ? withStock : active.length === 1 ? active : []
}

/**
 * Péremption : un seul lot → la date se corrige ici. Aucun lot → date du stock qu'on va ajouter (mémorisée pour la case Stock).
 * Plusieurs lots → renvoi vers la fiche (une seule case serait trompeuse).
 */
export function ExpiryCell({ s, p, editable, pending, setPending, onOpen }: {
  s: AppState; p: Product; editable: boolean; pending: string; setPending: (v: string) => void; onOpen: () => void
}) {
  const lots = lotsOf(s, p)
  if (lots.length > 1) {
    const first = [...lots].sort((a, b) => a.expiryDate.localeCompare(b.expiryDate))[0]
    return <button onClick={(e) => { stop(e); onOpen() }} className="inline-flex items-center gap-1 text-sm text-primary hover:underline whitespace-nowrap" title="Plusieurs lots : modifiez-les sur la fiche du produit">
      {lots.length} lots · dès {dateFr(first.expiryDate)} <ExternalLink className="size-3.5" /></button>
  }
  if (lots.length === 1) {
    const l = lots[0]
    if (!editable) return <span className="text-sm text-slate-600 whitespace-nowrap">{dateFr(l.expiryDate)}</span>
    return <CommitInput type="date" min={todayISO()} max={maxExpiryISO()} value={l.expiryDate} aria-label={`Péremption de ${p.name}`} className="w-36 min-w-36"
      onCommit={(v) => v ? act((d, ctx) => { updateLotInfo(d, ctx, l.id, { expiryDate: v }); return true }, { success: 'Péremption modifiée.' }) ?? false : false} />
  }
  if (!editable) return <span className="text-xs text-slate-400">—</span>
  return <input type="date" min={todayISO()} max={maxExpiryISO()} value={pending} onClick={stop} onChange={(e) => setPending(e.target.value)} aria-label={`Péremption du stock à ajouter pour ${p.name}`}
    title="Pas encore de lot : date du stock que vous allez ajouter" className={cx(cell, 'w-36 min-w-36 text-slate-500', pending && 'text-navy')} />
}

/** Stock vendable (en unités de base) : la différence devient un ajustement tracé. */
export function StockCell({ s, p, qty, editable, pending, onOpen }: { s: AppState; p: Product; qty: number; editable: boolean; pending: string; onOpen: () => void }) {
  const locs = [...new Set(s.balances.filter((b) => b.productId === p.id && b.quantityBase > 0).map((b) => b.locationId))]
  if (!editable) return null
  if (locs.length > 1) return <button onClick={(e) => { stop(e); onOpen() }} title="Stock réparti sur plusieurs emplacements : corrigez-le sur la fiche" className="inline-flex items-center gap-1 text-sm text-primary hover:underline whitespace-nowrap">{qty} u. · {locs.length} emplac. <ExternalLink className="size-3.5" /></button>
  const locationId = locs[0] ?? s.settings.defaultSaleLocationId
  const base = (p.units.find((u) => u.factorToBaseUnit === 1) ?? p.units[0]).unitType
  return (
    <div className="min-w-32">
      <div className="flex items-center gap-1.5">
      <CommitInput value={String(qty)} inputMode="numeric" aria-label={`Stock vendable de ${p.name}`} className="w-20 min-w-20"
        onCommit={(v) => {
          const n = num(v)
          if (!Number.isInteger(n) || n < 0) { toast('Stock invalide : un nombre entier, 0 ou plus.', 'danger'); return false }
          if (n > qty && !lotsOf(s, p).length && !pending) { toast(`Indiquez d'abord la date de péremption de ${p.name} (case Péremption).`, 'danger'); return false }
          return act((d, ctx) => { setSellableStock(d, ctx, { productId: p.id, locationId, targetBase: n, reason: 'Correction depuis la liste des produits', expiryDate: pending || undefined }); return true },
            { success: 'Stock corrigé (ajustement enregistré).' }) ?? false
        }} />
      <span className="text-xs text-slate-500 whitespace-nowrap">{unitWord(p, base, 2)}</span>
      </div>
      {qty > 0 && p.units.length > 1 && <p className="mt-0.5 text-[11px] text-slate-400 whitespace-nowrap">{describeQty(p, qty)}</p>}
    </div>
  )
}

const NEW = '__new__'

/** Forme : liste déroulante des formes de la pharmacie, avec « + Nouvelle forme… » (ajoutée à la liste). */
export function FormCell({ s, p, editable }: { s: AppState; p: Product; editable: boolean }) {
  const forms = s.settings.forms ?? DEFAULT_FORMS
  const [adding, setAdding] = useState(false)
  if (!editable) return <span className="text-sm text-slate-600">{p.form}</span>
  const apply = (form: string, isNew: boolean) => act((d, ctx) => {
    if (isNew) { const fl = d.settings.forms ?? DEFAULT_FORMS; if (!fl.some((f) => normalize(f) === normalize(form))) saveCatalogLists(d, ctx, { forms: [...fl, form] }) }
    // Nom de l'unité suivi automatiquement s'il n'avait pas été personnalisé (comprimé, flacon, ampoule…)
    const unitName = !p.unitName || p.unitName === suggestUnitName(p.form) ? suggestUnitName(form) : p.unitName
    patchProduct(d, ctx, p.id, { form, unitName })
    return true
  }, { success: isNew ? 'Forme ajoutée.' : 'Forme modifiée.' })
  if (adding) return <CommitInput value="" autoFocus placeholder="Nouvelle forme" aria-label={`Nouvelle forme pour ${p.name}`} className="w-32 min-w-32"
    onBlur={() => setAdding(false)} onCommit={(v) => { const f = v.trim(); setAdding(false); if (f) apply(f, true) }} />
  return (
    <select value={p.form} onClick={stop} aria-label={`Forme de ${p.name}`} className={cx(cell, 'w-32 min-w-32')}
      onChange={(e) => { if (e.target.value === NEW) setAdding(true); else apply(e.target.value, false) }}>
      {[...new Set([...forms, p.form].filter(Boolean))].map((f) => <option key={f} value={f}>{f}</option>)}
      <option value={NEW}>+ Nouvelle forme…</option>
    </select>
  )
}

/** Unités d'un conditionnement type, en gardant l'unité de vente actuelle si elle existe encore. */
function presetUnits(k: PackagingPreset, def: UnitType): ProductUnit[] {
  const list: [UnitType, number][] = k.kind === 'single' ? [[k.single ?? 'unit', 1]]
    : k.kind === 'boxUnits' ? [['box', Math.max(1, k.perBox ?? 1)], ['unit', 1]]
    : [['box', Math.max(1, k.blisters ?? 1) * Math.max(1, k.perBlister ?? 1)], ['blister', Math.max(1, k.perBlister ?? 1)], ['unit', 1]]
  const d = list.some(([t]) => t === def) ? def : list[list.length > 1 ? 1 : 0][0]
  return list.map(([unitType, factorToBaseUnit]) => ({ unitType, factorToBaseUnit, isDefaultSaleUnit: unitType === d }))
}
const sameUnits = (a: ProductUnit[], b: ProductUnit[]) => a.length === b.length && a.every((u) => b.some((v) => v.unitType === u.unitType && v.factorToBaseUnit === u.factorToBaseUnit))
export const packLabel = (p: Pick<Product, 'unitName'>, units: ProductUnit[]) =>
  [...units].sort((x, y) => y.factorToBaseUnit - x.factorToBaseUnit).map((u) => `${unitTitle(p, u.unitType)}${u.factorToBaseUnit > 1 ? ' ×' + u.factorToBaseUnit : ''}`).join(' / ')

/**
 * Conditionnement (unités) : conditionnements types de la pharmacie, « Autre… » ouvre la fiche en fenêtre
 * (sans quitter la liste), « + Nouveau conditionnement… » ouvre la gestion des conditionnements.
 * Le stock existant est converti automatiquement si l'unité de base change.
 */
export function PackCell({ s, p, editable, onOther, onManage }: { s: AppState; p: Product; editable: boolean; onOther: () => void; onManage: () => void }) {
  const label = packLabel(p, p.units)
  if (!editable) return <span className="text-xs text-slate-500">{label}</span>
  const def = (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).unitType
  const presets = (s.settings.packagings ?? []).map((k) => ({ k, units: presetUnits(k, def) })).filter((x) => !sameUnits(x.units, p.units))
  return (
    <select value="" onClick={stop} aria-label={`Conditionnement de ${p.name}`} className={cx(cell, 'w-44 min-w-44')}
      onChange={(e) => {
        const v = e.target.value
        if (v === 'other') return onOther()
        if (v === NEW) return onManage()
        const x = presets.find((y) => y.k.id === v)
        if (x) act((d, ctx) => { patchProduct(d, ctx, p.id, { units: x.units }); return true }, { success: 'Conditionnement modifié (stock converti si besoin).' })
      }}>
      <option value="">{label}</option>
      {presets.map((x) => <option key={x.k.id} value={x.k.id}>{x.k.name} — {packLabel(p, x.units)}</option>)}
      <option value="other">Autre (ouvrir la fiche)…</option>
      <option value={NEW}>+ Nouveau conditionnement…</option>
    </select>
  )
}

/** Marge d'un prix de vente par rapport au prix d'achat (même unité). */
export function MarginTag({ sale, cost }: { sale: number; cost: number }) {
  if (!(sale > 0) || !(cost > 0)) return <span className="text-xs text-slate-400">—</span>
  const m = sale - cost, pct = Math.round((m / sale) * 100)
  return <span className={cx('text-xs font-medium tabular whitespace-nowrap', m <= 0 ? 'text-red-600' : pct < 15 ? 'text-orange-600' : 'text-emerald-700')} title="Marge sur le prix de vente normal">
    {m <= 0 ? 'Perte ' : '+'}{Math.round(Math.abs(m)).toLocaleString('fr-FR')} FC · {pct} %</span>
}

/** Prix d'achat (pour l'unité de vente affichée) : prix de référence modifiable ; vide = dernier lot reçu. */
export function PurchaseCell({ p, unit, cost, editable }: { p: Product; unit: UnitType; cost: number; editable: boolean }) {
  const f = p.units.find((u) => u.unitType === unit)?.factorToBaseUnit ?? 1
  const shown = cost > 0 ? String(Math.round(cost * f)) : ''
  const sale = Math.round(p.salePriceBase * f)
  if (!editable) return <div className="tabular"><p className="text-sm text-slate-700">{shown ? `${Number(shown).toLocaleString('fr-FR')} FC` : '—'}</p><MarginTag sale={sale} cost={cost * f} /></div>
  return (
    <div>
      <div className="flex items-center gap-1">
        <CommitInput value={shown} inputMode="decimal" placeholder="Inconnu" aria-label={`Prix d'achat de ${p.name}`} className="w-24 min-w-24"
          title={p.purchasePriceBase ? "Prix d'achat saisi" : "Prix du dernier lot reçu (modifiable)"}
          onCommit={(v) => {
            const n = v.trim() ? num(v) : 0
            if (!(n >= 0)) { toast("Prix d'achat invalide.", 'danger'); return false }
            return act((d, ctx) => { setPurchasePrice(d, ctx, p.id, n ? Math.round((n / f) * 10000) / 10000 : 0); return true }, { success: "Prix d'achat enregistré." }) ?? false
          }} />
        <span className="text-xs text-slate-400">FC</span>
      </div>
      <MarginTag sale={sale} cost={cost * f} />
    </div>
  )
}
