import { useState } from 'react'
import { Check, Pencil, Plus, Trash2 } from 'lucide-react'
import { Button, Confirm, Field, Input, Modal, Select, Tabs, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { removeCategory, saveCatalogLists, saveCategory } from '../data/services'
import { CATEGORY_COLORS, DEFAULT_FORMS, unitWord } from '../domain/rules'
import { uid } from '../domain/format'
import type { PackagingPreset } from '../domain/types'

type Tab = 'categories' | 'forms' | 'packs'

export const packDescription = (k: Pick<PackagingPreset, 'kind' | 'blisters' | 'perBlister' | 'perBox' | 'single' | 'unitName'>) =>
  k.kind === 'boxBlister' ? `Boîte de ${k.blisters} plaquette(s) × ${k.perBlister} = ${(k.blisters ?? 0) * (k.perBlister ?? 0)} ${unitWord(k, 'unit', 2)}`
    : k.kind === 'boxUnits' ? `Boîte de ${k.perBox} ${unitWord(k, 'unit', 2)}`
      : k.single === 'box' ? 'Vendu à la boîte' : `Vendu à l'unité (${unitWord(k, 'unit')})`

export function Swatches({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {CATEGORY_COLORS.map((c) => (
        <button key={c} type="button" onClick={() => onChange(c)} aria-label={`Couleur ${c}`}
          className={cx('size-6 rounded-full ring-2 ring-offset-1', value === c ? 'ring-navy' : 'ring-transparent')} style={{ background: c }} />
      ))}
    </div>
  )
}

/** Gestion des listes du catalogue : catégories, formes et conditionnements. */
export function CatalogSettings({ onClose, initialTab = 'categories' }: { onClose: () => void; initialTab?: Tab }) {
  const [tab, setTab] = useState<Tab>(initialTab)
  return (
    <Modal open onClose={onClose} size="lg" title="Catégories, formes et conditionnements"
      subtitle="Ces listes sont proposées à la création et à la modification des produits."
      footer={<Button variant="secondary" onClick={onClose}>Fermer</Button>}>
      <div className="mb-4"><Tabs value={tab} onChange={setTab} items={[
        { value: 'categories', label: 'Catégories' }, { value: 'forms', label: 'Formes' }, { value: 'packs', label: 'Conditionnements' },
      ]} /></div>
      {tab === 'categories' && <CategoriesTab />}
      {tab === 'forms' && <FormsTab />}
      {tab === 'packs' && <PacksTab />}
    </Modal>
  )
}

function CategoriesTab() {
  const s = useStore((x) => x)
  const cats = s.categories.filter((c) => !c.archived)
  const count = (id: string) => s.products.filter((p) => !p.deletedAt && p.categoryId === id).length
  const [add, setAdd] = useState({ name: '', color: CATEGORY_COLORS[cats.length % CATEGORY_COLORS.length] })
  const [edit, setEdit] = useState<{ id: string; name: string; color: string } | null>(null)
  const [del, setDel] = useState<{ id: string; moveTo: string } | null>(null)
  const delCat = del && s.categories.find((c) => c.id === del.id)
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4 space-y-3">
        <div className="flex gap-2">
          <Input value={add.name} onChange={(e) => setAdd({ ...add, name: e.target.value })} placeholder="Nouvelle catégorie (ex. : Antidiabétiques)" />
          <Button icon={Plus} disabled={!add.name.trim()} onClick={() => {
            if (act((d, c) => saveCategory(d, c, add), { success: 'Catégorie ajoutée.' })) setAdd({ name: '', color: CATEGORY_COLORS[(cats.length + 1) % CATEGORY_COLORS.length] })
          }}>Ajouter</Button>
        </div>
        <Swatches value={add.color} onChange={(color) => setAdd({ ...add, color })} />
      </div>
      <ul className="divide-y divide-slate-100">
        {cats.map((c) => edit?.id === c.id ? (
          <li key={c.id} className="py-3 space-y-2">
            <div className="flex gap-2">
              <Input value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} autoFocus />
              <Button icon={Check} onClick={() => { if (act((d, x) => saveCategory(d, x, edit, c.id), { success: 'Catégorie modifiée.' })) setEdit(null) }}>OK</Button>
              <Button variant="secondary" onClick={() => setEdit(null)}>Annuler</Button>
            </div>
            <Swatches value={edit.color} onChange={(color) => setEdit({ ...edit, color })} />
          </li>
        ) : (
          <li key={c.id} className="flex items-center gap-3 py-2.5">
            <span className="size-3 rounded-full shrink-0" style={{ background: c.color }} />
            <span className="flex-1 font-medium text-navy">{c.name}</span>
            <span className="text-xs text-slate-400">{count(c.id)} produit(s)</span>
            <Button size="sm" variant="ghost" title="Modifier" onClick={() => setEdit({ id: c.id, name: c.name, color: c.color })}><Pencil className="size-4" /></Button>
            <Button size="sm" variant="ghost" title="Supprimer" disabled={cats.length < 2}
              onClick={() => setDel({ id: c.id, moveTo: cats.find((x) => x.id !== c.id && x.name === 'À classer')?.id ?? cats.find((x) => x.id !== c.id)!.id })}><Trash2 className="size-4" /></Button>
          </li>
        ))}
      </ul>
      <Confirm open={!!del} onClose={() => setDel(null)} danger title={`Supprimer « ${delCat?.name ?? ''} » ?`} confirmLabel="Supprimer"
        text={del && count(del.id) ? `Ses ${count(del.id)} produit(s) seront déplacés dans la catégorie choisie.` : 'Cette catégorie ne contient aucun produit.'}
        onConfirm={() => { if (del && act((d, c) => removeCategory(d, c, del.id, del.moveTo), { success: 'Catégorie supprimée.' })) setDel(null) }}>
        {del && count(del.id) > 0 && (
          <Field label="Déplacer ses produits vers"><Select value={del.moveTo} onChange={(e) => setDel({ ...del, moveTo: e.target.value })}>
            {cats.filter((x) => x.id !== del.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </Select></Field>
        )}
      </Confirm>
    </div>
  )
}

function FormsTab() {
  const s = useStore((x) => x)
  const initial = s.settings.forms ?? DEFAULT_FORMS
  const [rows, setRows] = useState(() => initial.map((name) => ({ from: name as string | null, name })))
  const used = (name: string) => s.products.filter((p) => !p.deletedAt && p.form === name).length
  const save = () => {
    const renameForms = Object.fromEntries(rows.filter((r) => r.from && r.from !== r.name.trim()).map((r) => [r.from!, r.name]))
    act((d, c) => saveCatalogLists(d, c, { forms: rows.map((r) => r.name), renameForms }), { success: 'Formes enregistrées.' })
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">Renommer une forme met aussi à jour les produits qui l'utilisent.</p>
      {rows.map((r, i) => (
        <div key={i} className="flex items-center gap-2">
          <Input value={r.name} onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
          <span className="w-24 text-xs text-slate-400 shrink-0">{r.from ? `${used(r.from)} produit(s)` : 'nouvelle'}</span>
          <Button size="sm" variant="ghost" title="Retirer de la liste" onClick={() => setRows(rows.filter((_, k) => k !== i))}><Trash2 className="size-4" /></Button>
        </div>
      ))}
      <div className="flex gap-2 pt-2">
        <Button variant="secondary" icon={Plus} onClick={() => setRows([...rows, { from: null, name: '' }])}>Ajouter une forme</Button>
        <Button icon={Check} onClick={save}>Enregistrer</Button>
      </div>
      <p className="text-xs text-slate-400">Retirer une forme de la liste ne modifie pas les produits existants.</p>
    </div>
  )
}

function PacksTab() {
  const s = useStore((x) => x)
  const [rows, setRows] = useState<PackagingPreset[]>(() => (s.settings.packagings ?? []).map((k) => ({ ...k })))
  const set = (i: number, patch: Partial<PackagingPreset>) => setRows(rows.map((x, k) => (k === i ? { ...x, ...patch } : x)))
  const n = (v: string) => Math.max(0, parseInt(v.replace(/\D/g, '')) || 0)
  return (
    <div className="space-y-4">
      <div className="text-sm text-slate-500">
        <p>Toujours proposés : <b>Boîte de plaquettes</b>, <b>Boîte d'unités</b>, <b>Une seule unité</b>.</p>
        <p>Ajoutez vos conditionnements fréquents (ex. « Boîte 10 ampoules », « Boîte 2 × 10 comprimés ») pour les choisir en un geste.</p>
      </div>
      {rows.map((k, i) => (
        <div key={k.id} className="rounded-2xl ring-1 ring-slate-200 p-4 space-y-3">
          <div className="flex gap-2">
            <Input value={k.name} onChange={(e) => set(i, { name: e.target.value })} placeholder="Nom (ex. : Boîte 10 ampoules)" />
            <Button size="sm" variant="ghost" title="Supprimer" onClick={() => setRows(rows.filter((_, x) => x !== i))}><Trash2 className="size-4" /></Button>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Type" className="w-52"><Select value={k.kind} onChange={(e) => set(i, { kind: e.target.value as PackagingPreset['kind'] })}>
              <option value="boxBlister">Boîte de plaquettes</option><option value="boxUnits">Boîte d'unités</option><option value="single">Une seule unité</option>
            </Select></Field>
            {k.kind === 'boxBlister' && <>
              <Field label="Plaquettes / boîte" className="w-32"><Input inputMode="numeric" value={k.blisters || ''} onChange={(e) => set(i, { blisters: n(e.target.value) })} /></Field>
              <Field label="Unités / plaquette" className="w-32"><Input inputMode="numeric" value={k.perBlister || ''} onChange={(e) => set(i, { perBlister: n(e.target.value) })} /></Field>
            </>}
            {k.kind === 'boxUnits' && <Field label="Unités / boîte" className="w-32"><Input inputMode="numeric" value={k.perBox || ''} onChange={(e) => set(i, { perBox: n(e.target.value) })} /></Field>}
            {k.kind === 'single' && <Field label="Vendu comme" className="w-40"><Select value={k.single ?? 'unit'} onChange={(e) => set(i, { single: e.target.value as 'unit' | 'box' })}><option value="unit">Unité</option><option value="box">Boîte</option></Select></Field>}
          </div>
          {!(k.kind === 'single' && k.single === 'box') && (
            <Field label="Nom de l'unité (facultatif)" className="max-w-60"><Input value={k.unitName ?? ''} onChange={(e) => set(i, { unitName: e.target.value })} placeholder="ampoule, comprimé, flacon…" /></Field>
          )}
          <p className="text-xs text-slate-500">{packDescription(k)}</p>
        </div>
      ))}
      <div className="flex gap-2">
        <Button variant="secondary" icon={Plus} onClick={() => setRows([...rows, { id: uid('pk_'), name: '', kind: 'boxUnits', perBox: 10 }])}>Ajouter un conditionnement</Button>
        <Button icon={Check} onClick={() => act((d, c) => saveCatalogLists(d, c, { packagings: rows }), { success: 'Conditionnements enregistrés.' })}>Enregistrer</Button>
      </div>
    </div>
  )
}

