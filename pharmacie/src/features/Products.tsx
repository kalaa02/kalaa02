import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Download, Lock, Package, Plus, Search, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Progress, Select, Table, Tabs, cx } from '../components/ui'
import { act, getState, useStore } from '../data/store'
import { findDuplicates, saveProduct, type ProductInput } from '../data/services'
import { productLabel, useCan, useStockMap } from '../data/selectors'
import { UNIT_LABEL, describeQty, normalize, unitPrice } from '../domain/rules'
import { money } from '../domain/format'
import type { Product, UnitType } from '../domain/types'
import { downloadCsv } from '../utils/export'

type Filter = 'all' | 'rupture' | 'seuil' | 'controle' | 'inactif'

export function Products() {
  const s = useStore((x) => x)
  const can = useCan()
  const nav = useNavigate()
  const stock = useStockMap()
  const [params] = useSearchParams()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [filter, setFilter] = useState<Filter>((params.get('filtre') as Filter) ?? 'all')
  const [editing, setEditing] = useState<Product | 'new' | null>(null)

  const counts = useMemo(() => ({
    all: s.products.filter((p) => p.active).length,
    rupture: s.products.filter((p) => p.active && (stock.get(p.id) ?? 0) <= 0).length,
    seuil: s.products.filter((p) => p.active && (stock.get(p.id) ?? 0) > 0 && (stock.get(p.id) ?? 0) <= p.threshold).length,
    controle: s.products.filter((p) => p.controlled).length,
    inactif: s.products.filter((p) => !p.active).length,
  }), [s.products, stock])

  const list = useMemo(() => {
    const words = normalize(q).split(/\s+/).filter(Boolean)
    return s.products.filter((p) => {
      const st = stock.get(p.id) ?? 0
      if (filter === 'inactif' ? p.active : !p.active) return false
      if (filter === 'rupture' && st > 0) return false
      if (filter === 'seuil' && !(st > 0 && st <= p.threshold)) return false
      if (filter === 'controle' && !p.controlled) return false
      if (cat && p.categoryId !== cat) return false
      const hay = normalize(`${p.name} ${p.dosage} ${p.form} ${p.aliases.join(' ')} ${p.barcodes.join(' ')}`)
      return words.every((w) => hay.includes(w))
    }).sort((a, b) => a.name.localeCompare(b.name))
  }, [s.products, stock, q, cat, filter])

  return (
    <div>
      <PageHeader title="Produits" subtitle={`${counts.all} produits actifs au catalogue`} icon={Package}
        actions={<>
          <Button variant="secondary" icon={Download} onClick={() => downloadCsv('catalogue', ['Produit', 'Dosage', 'Forme', 'Catégorie', 'Prix unité (FC)', 'Stock vendable', 'Seuil', 'Contrôlé', 'Codes-barres'],
            list.map((p) => [p.name, p.dosage, p.form, s.categories.find((c) => c.id === p.categoryId)?.name ?? '', p.salePriceBase, stock.get(p.id) ?? 0, p.threshold, p.controlled ? 'oui' : 'non', p.barcodes.join(' ')]))}>Exporter</Button>
          {can('catalog.edit') && <Button icon={Plus} onClick={() => setEditing('new')}>Nouveau produit</Button>}
        </>} />
      <Card>
        <div className="flex flex-col lg:flex-row gap-3 p-4 border-b border-slate-100">
          <Tabs value={filter} onChange={setFilter} items={[
            { value: 'all', label: 'Tous', count: counts.all },
            { value: 'rupture', label: 'Ruptures', count: counts.rupture },
            { value: 'seuil', label: 'Sous seuil', count: counts.seuil },
            { value: 'controle', label: 'Contrôlés', count: counts.controle },
            { value: 'inactif', label: 'Inactifs', count: counts.inactif },
          ]} />
          <div className="flex gap-2 lg:ml-auto">
            <div className="relative flex-1 lg:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, alias, code…" className="pl-9" />
            </div>
            <Select value={cat} onChange={(e) => setCat(e.target.value)} className="!w-auto">
              <option value="">Catégories</option>
              {s.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </div>
        </div>
        {list.length === 0 ? <Empty icon={Package} title="Aucun produit" text="Modifiez les filtres ou créez un produit." /> : (
          <Table head={['Produit', 'Catégorie', 'Prix', 'Stock vendable', 'Statut']}>
            {list.map((p) => {
              const st = stock.get(p.id) ?? 0
              const c = s.categories.find((x) => x.id === p.categoryId)
              const def = (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).unitType
              const tone = st <= 0 ? 'danger' : st <= p.threshold ? 'warning' : 'success'
              return (
                <tr key={p.id} className="hover:bg-slate-50 cursor-pointer" onClick={() => nav(`/produits/${p.id}`)}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid size-10 place-items-center rounded-xl text-white font-bold text-sm shrink-0" style={{ background: `linear-gradient(135deg, ${c?.color ?? '#16697A'}, #12344D)` }}>{p.name[0]}</span>
                      <div className="min-w-0">
                        <p className="font-medium text-navy flex items-center gap-1.5">{productLabel(p)} {p.controlled && <Lock className="size-3.5 text-violet-500" />}</p>
                        <p className="text-xs text-slate-500">{p.form} · {p.units.map((u) => `${UNIT_LABEL[u.unitType]}${u.factorToBaseUnit > 1 ? ' ×' + u.factorToBaseUnit : ''}`).join(' / ')}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3"><span className="inline-flex items-center gap-1.5 text-slate-600"><span className="size-2 rounded-full" style={{ background: c?.color }} />{c?.name}</span></td>
                  <td className="px-4 py-3 tabular whitespace-nowrap">{p.salePriceBase > 0 ? <><span className="font-semibold text-navy">{money(unitPrice(p, def))}</span><span className="text-xs text-slate-400"> /{UNIT_LABEL[def].toLowerCase()}</span></> : <Badge tone="warning">Prix à définir</Badge>}</td>
                  <td className="px-4 py-3 w-56">
                    <div className="flex justify-between text-xs mb-1"><span className="font-semibold text-navy tabular">{st} u.</span><span className="text-slate-400">{describeQty(p, st)}</span></div>
                    <Progress value={(st / Math.max(1, p.threshold * 3)) * 100} tone={tone} />
                  </td>
                  <td className="px-4 py-3"><Badge tone={tone} dot>{st <= 0 ? 'Rupture' : st <= p.threshold ? 'Sous seuil' : 'En stock'}</Badge></td>
                </tr>
              )
            })}
          </Table>
        )}
      </Card>
      {editing && <ProductForm product={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} onSaved={(id) => nav(`/produits/${id}`)} />}
    </div>
  )
}

export function ProductForm({ product, onClose, onSaved }: { product?: Product; onClose: () => void; onSaved?: (id: string) => void }) {
  const s = useStore((x) => x)
  const [f, setF] = useState<ProductInput>(() => product ? {
    name: product.name, dosage: product.dosage, form: product.form, categoryId: product.categoryId, salePriceBase: product.salePriceBase,
    threshold: product.threshold, controlled: product.controlled, barcodes: [...product.barcodes], aliases: [...product.aliases],
    units: product.units.map((u) => ({ ...u })),
  } : {
    name: '', dosage: '', form: 'Comprimé', categoryId: s.categories[0].id, salePriceBase: 0, threshold: 20, controlled: false,
    barcodes: [''], aliases: [], units: [{ unitType: 'box', factorToBaseUnit: 20, isDefaultSaleUnit: false }, { unitType: 'blister', factorToBaseUnit: 10, isDefaultSaleUnit: true }, { unitType: 'unit', factorToBaseUnit: 1, isDefaultSaleUnit: false }],
  })
  const [ack, setAck] = useState(false)
  const dups = useMemo(() => (f.name.length > 2 ? findDuplicates(getState(), `${f.name} ${f.dosage}`, f.barcodes.filter(Boolean), product?.id) : []), [f.name, f.dosage, f.barcodes, product?.id])
  const up = (patch: Partial<ProductInput>) => setF((x) => ({ ...x, ...patch }))
  const hasUnit = (t: UnitType) => f.units.some((u) => u.unitType === t)

  const save = () => {
    const units = f.units.map((u) => (u.unitType === 'unit' ? { ...u, factorToBaseUnit: 1 } : u))
    const p = act((d, c) => saveProduct(d, c, { ...f, units, aliases: f.aliases.filter(Boolean) }, product?.id), { success: product ? 'Produit mis à jour.' : 'Produit créé.' })
    if (p) { onClose(); onSaved?.(p.id) }
  }

  return (
    <Modal open onClose={onClose} title={product ? 'Modifier le produit' : 'Nouveau produit'} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button onClick={save} disabled={!f.name.trim() || (dups.length > 0 && !product && !ack)}>Enregistrer</Button></>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Nom (DCI ou commercial)" className="sm:col-span-2"><Input value={f.name} onChange={(e) => up({ name: e.target.value })} placeholder="Ex. : Paracétamol" /></Field>
        {dups.length > 0 && (
          <div className="sm:col-span-2 rounded-xl bg-amber-50 ring-1 ring-amber-200 p-3 text-sm text-amber-900">
            <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4" /> Doublon potentiel</p>
            <ul className="mt-1 ml-6 list-disc">{dups.map((d) => <li key={d.id}><Link to={`/produits/${d.id}`} onClick={onClose} className="underline">{productLabel(d)}</Link></li>)}</ul>
            {!product && <label className="mt-2 flex items-center gap-2"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} className="accent-primary" /> Je confirme qu'il s'agit d'un produit différent</label>}
          </div>
        )}
        <Field label="Dosage"><Input value={f.dosage} onChange={(e) => up({ dosage: e.target.value })} placeholder="500 mg" /></Field>
        <Field label="Forme"><Input value={f.form} onChange={(e) => up({ form: e.target.value })} list="forms" />
          <datalist id="forms">{['Comprimé', 'Gélule', 'Sirop', 'Sachet', 'Injectable', 'Pommade', 'Flacon', 'Suppositoire'].map((x) => <option key={x} value={x} />)}</datalist></Field>
        <Field label="Catégorie"><Select value={f.categoryId} onChange={(e) => up({ categoryId: e.target.value })}>{s.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
        <Field label="Prix de vente par unité (FC)" hint={f.units.filter((u) => u.unitType !== 'unit').map((u) => `${UNIT_LABEL[u.unitType]} : ${money(f.salePriceBase * u.factorToBaseUnit)}`).join(' · ')}>
          <Input type="number" min={0} value={f.salePriceBase || ''} onChange={(e) => up({ salePriceBase: Number(e.target.value) })} />
        </Field>
        <Field label="Seuil d'alerte (unités)"><Input type="number" min={0} value={f.threshold} onChange={(e) => up({ threshold: Number(e.target.value) })} /></Field>
        <div className="flex items-end pb-2">
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.controlled} onChange={(e) => up({ controlled: e.target.checked })} className="size-4 accent-violet-600" /> <Lock className="size-4 text-violet-500" /> Produit contrôlé (traçabilité renforcée)</label>
        </div>

        <div className="sm:col-span-2">
          <p className="mb-2 text-sm font-medium text-slate-700">Conditionnements <span className="text-slate-400 font-normal">— facteur vers l'unité canonique</span></p>
          <div className="grid sm:grid-cols-3 gap-2">
            {(['box', 'blister', 'unit'] as UnitType[]).map((t) => {
              const u = f.units.find((x) => x.unitType === t)
              return (
                <div key={t} className={cx('rounded-xl p-3 ring-1', u ? 'ring-primary/40 bg-primary-50/40' : 'ring-slate-200')}>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" disabled={t === 'unit'} checked={!!u} className="accent-primary"
                      onChange={(e) => up({ units: e.target.checked ? [...f.units, { unitType: t, factorToBaseUnit: t === 'box' ? 20 : 10, isDefaultSaleUnit: false }] : f.units.filter((x) => x.unitType !== t) })} />
                    {UNIT_LABEL[t]}
                  </label>
                  {u && (
                    <div className="mt-2 flex items-center gap-2">
                      <span className="text-xs text-slate-500">×</span>
                      <Input type="number" min={1} disabled={t === 'unit'} value={t === 'unit' ? 1 : u.factorToBaseUnit} className="h-8"
                        onChange={(e) => up({ units: f.units.map((x) => (x.unitType === t ? { ...x, factorToBaseUnit: Math.max(1, parseInt(e.target.value) || 1) } : x)) })} />
                      <label className="text-xs flex items-center gap-1 whitespace-nowrap"><input type="radio" name="def" checked={u.isDefaultSaleUnit} className="accent-primary"
                        onChange={() => up({ units: f.units.map((x) => ({ ...x, isDefaultSaleUnit: x.unitType === t })) })} /> défaut</label>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {product && <p className="mt-1 text-xs text-slate-500">Les transactions déjà validées conservent leurs quantités converties (RG-004).</p>}
          {!hasUnit('unit') && <p className="text-xs text-danger">L'unité canonique est obligatoire.</p>}
        </div>

        <div className="sm:col-span-2">
          <p className="mb-2 text-sm font-medium text-slate-700">Codes-barres</p>
          <div className="space-y-2">
            {f.barcodes.map((b, i) => (
              <div key={i} className="flex gap-2">
                <Input value={b} onChange={(e) => up({ barcodes: f.barcodes.map((x, k) => (k === i ? e.target.value : x)) })} placeholder="Scannez ou saisissez" className="font-mono" />
                <Button variant="ghost" onClick={() => up({ barcodes: f.barcodes.filter((_, k) => k !== i) })} aria-label="Supprimer"><Trash2 className="size-4" /></Button>
              </div>
            ))}
            <Button size="sm" variant="secondary" icon={Plus} onClick={() => up({ barcodes: [...f.barcodes, ''] })}>Ajouter un code</Button>
          </div>
        </div>
        <Field label="Alias de recherche" hint="Séparés par des virgules (noms commerciaux, symptômes…)" className="sm:col-span-2">
          <Input value={f.aliases.join(', ')} onChange={(e) => up({ aliases: e.target.value.split(',').map((x) => x.trimStart()) })} />
        </Field>
      </div>
    </Modal>
  )
}
