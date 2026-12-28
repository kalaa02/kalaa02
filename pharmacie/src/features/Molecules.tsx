// Molécules : seuil d'alerte commun aux noms commerciaux d'un même principe actif (+ dosage + forme),
// spécialités à part des génériques ; principes actifs proposés pour les produits déjà enregistrés ;
// minimum de produits en stock par catégorie.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Atom, Calculator, CheckCircle2, RotateCcw, Save, Search } from 'lucide-react'
import { Badge, Button, Card, Empty, Input, PageHeader, Table, Tabs, UrgencyBadge, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { applyGroupThresholds, categoryInStock, groupThreshold, setCategoryMin, setGroupThreshold, setIngredients } from '../data/services'
import { productLabel, useCan, useStockMap } from '../data/selectors'
import { guessIngredient, guessSpecialty, moleculeGroups } from '../domain/molecule'
import { normalize, unitWord } from '../domain/rules'
import { stockLevel } from '../domain/urgency'
import type { Product } from '../domain/types'

type Tab = 'groupes' | 'confirmer' | 'categories'
const baseName = (p: Product, n: number) => unitWord(p, (p.units.find((u) => u.factorToBaseUnit === 1) ?? p.units[p.units.length - 1]).unitType, n)

export function Molecules() {
  const s = useStore((x) => x)
  const can = useCan()
  const edit = can('catalog.edit')
  const stock = useStockMap()
  const groups = useMemo(() => moleculeGroups(s.products), [s.products])
  const todo = useMemo(() => s.products.filter((p) => !p.deletedAt && p.active && (!p.activeIngredient?.trim() || (p.specialty === undefined && guessSpecialty(p))))
    .map((p) => ({ p, guess: p.activeIngredient?.trim() || guessIngredient(p) || '', spec: p.specialty ?? guessSpecialty(p) }))
    .sort((a, b) => Number(!a.guess) - Number(!b.guess) || a.p.name.localeCompare(b.p.name)), [s.products])
  const [tab, setTab] = useState<Tab>(todo.some((t) => t.guess) ? 'confirmer' : 'groupes')
  const multi = groups.filter((g) => g.products.length >= 2)
  const days = s.settings.thresholdDays ?? 10

  return (
    <div>
      <PageHeader title="Molécules" icon={Atom}
        subtitle="Seuil d'alerte commun aux noms commerciaux d'une même molécule (principe actif + dosage + forme). Les spécialités sont comptées à part des génériques."
        actions={edit && <Button icon={Calculator} onClick={() => act((d, c) => applyGroupThresholds(d, c, days), { success: `Seuils des molécules calculés sur ${days} jours de consommation.` })}>Calculer les seuils ({days} jours)</Button>} />
      <div className="mb-4">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'groupes', label: 'Molécules à plusieurs noms', count: multi.length },
          { value: 'confirmer', label: 'Principes actifs à confirmer', count: todo.length },
          { value: 'categories', label: 'Par catégorie' },
        ]} />
      </div>
      {tab === 'groupes' && <GroupsTab groups={groups} stock={stock} edit={edit} />}
      {tab === 'confirmer' && <ConfirmTab todo={todo} edit={edit} onDone={() => setTab('groupes')} />}
      {tab === 'categories' && <CategoriesTab edit={edit} />}
    </div>
  )
}

function GroupsTab({ groups, stock, edit }: { groups: ReturnType<typeof moleculeGroups>; stock: Map<string, number>; edit: boolean }) {
  const s = useStore((x) => x)
  const [q, setQ] = useState('')
  const [single, setSingle] = useState(false)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const manual = new Set(s.settings.groupManual ?? [])
  const list = groups.filter((g) => (single || g.products.length >= 2) && (!q || normalize(`${g.label} ${g.products.map((p) => p.name).join(' ')}`).includes(normalize(q))))
  const save = (key: string) => {
    const v = draft[key]; if (v === undefined) return
    act((d, c) => setGroupThreshold(d, c, key, v.trim() === '' ? null : Math.max(0, parseInt(v) || 0)), { success: v.trim() === '' ? 'Seuil remis en calcul automatique.' : 'Seuil de la molécule enregistré.' })
    setDraft(({ [key]: _, ...rest }) => rest)
  }
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <div className="relative min-w-56 flex-1"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher une molécule ou un nom…" className="pl-9" /></div>
        <label className="flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} className="accent-primary" /> Afficher aussi les molécules à un seul nom</label>
      </div>
      <p className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
        Alerte « à commander » quand le <b>stock total du groupe</b> passe sous son seuil. Chaque nom garde son propre seuil (couleurs de la liste des produits).
        Laissez la case vide pour revenir au calcul automatique.</p>
      {list.length === 0 ? <Empty icon={Atom} title="Aucune molécule" text="Complétez les principes actifs dans l'onglet « Principes actifs à confirmer »." /> : (
        <Table head={['Molécule', 'Noms et stock', 'Stock total', 'Seuil du groupe', 'État']}>
          {list.map((g) => {
            const total = g.products.reduce((a, p) => a + (stock.get(p.id) ?? 0), 0)
            const th = groupThreshold(s, g.key)
            const p0 = g.products[0]
            return (
              <tr key={g.key} className="align-top hover:bg-slate-50">
                <td className="px-4 py-3"><p className="font-medium text-navy">{g.label}</p>{g.products.length < 2 && <p className="text-xs text-slate-400">un seul nom : seuil individuel</p>}</td>
                <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5">{g.products.map((p) => (
                  <Link key={p.id} to={`/produits/${p.id}`} className={cx('rounded-lg px-2 py-1 text-xs ring-1 hover:ring-primary', (stock.get(p.id) ?? 0) > 0 ? 'bg-white ring-slate-200 text-navy' : 'bg-slate-50 ring-slate-200 text-slate-400')}>
                    {productLabel(p)} <b className="tabular">{stock.get(p.id) ?? 0}</b></Link>))}</div></td>
                <td className="px-4 py-3 whitespace-nowrap tabular font-semibold text-navy">{total} <span className="text-xs font-normal text-slate-500">{baseName(p0, total)}</span></td>
                <td className="px-4 py-3">{g.products.length < 2 ? <span className="text-slate-400">—</span> : (
                  <div className="flex items-center gap-1.5">
                    <Input value={draft[g.key] ?? (manual.has(g.key) || th ? String(th) : '')} disabled={!edit} inputMode="numeric" placeholder="auto"
                      onChange={(e) => setDraft({ ...draft, [g.key]: e.target.value.replace(/\D/g, '') })} onBlur={() => save(g.key)} onKeyDown={(e) => { if (e.key === 'Enter') save(g.key) }}
                      className="!w-24 text-right tabular" aria-label={`Seuil de ${g.label}`} />
                    <Badge tone={manual.has(g.key) ? 'primary' : 'neutral'}>{manual.has(g.key) ? 'manuel' : 'auto'}</Badge>
                    {edit && manual.has(g.key) && <button type="button" title="Revenir au calcul automatique" onClick={() => act((d, c) => setGroupThreshold(d, c, g.key, null), { success: 'Seuil remis en calcul automatique (bouton « Calculer les seuils »).' })} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-navy"><RotateCcw className="size-4" /></button>}
                  </div>)}</td>
                <td className="px-4 py-3">{g.products.length >= 2 && th > 0 ? <UrgencyBadge kind={stockLevel(total, th)}>{total <= 0 ? 'Rupture' : total <= th ? 'À commander' : 'Suffisant'}</UrgencyBadge> : <span className="text-xs text-slate-400">pas de seuil</span>}</td>
              </tr>
            )
          })}
        </Table>
      )}
    </Card>
  )
}

function ConfirmTab({ todo, edit, onDone }: { todo: { p: Product; guess: string; spec: boolean }[]; edit: boolean; onDone: () => void }) {
  const [vals, setVals] = useState<Record<string, { ing: string; spec: boolean; on: boolean }>>({})
  const [filter, setFilter] = useState<'avec' | 'sans'>('avec')
  const v = (t: (typeof todo)[number]) => vals[t.p.id] ?? { ing: t.guess, spec: t.spec, on: !!t.guess }
  const set = (id: string, cur: ReturnType<typeof v>, patch: Partial<ReturnType<typeof v>>) => setVals({ ...vals, [id]: { ...cur, ...patch } })
  const shown = todo.filter((t) => (filter === 'avec' ? !!t.guess : !t.guess))
  const chosen = todo.filter((t) => { const x = v(t); return x.on && x.ing.trim() })
  const products = useStore((s) => s.products)
  const ingredients = useMemo(() => [...new Set(products.map((p) => p.activeIngredient).filter(Boolean))] as string[], [products])
  if (!todo.length) return <Card><Empty icon={CheckCircle2} title="Tout est classé" text="Chaque produit a son principe actif." /></Card>
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
        <Tabs value={filter} onChange={setFilter} items={[{ value: 'avec', label: 'Proposition trouvée', count: todo.filter((t) => t.guess).length }, { value: 'sans', label: 'À compléter', count: todo.filter((t) => !t.guess).length }]} />
        <p className="flex-1 text-xs text-slate-500">Vérifiez, corrigez si besoin, puis enregistrez. Cochez « Spécialité » pour une marque d'origine (Europe) : elle ne sera pas mélangée aux génériques. Le matériel (seringues, sparadrap…) peut rester sans principe actif.</p>
        {edit && <Button icon={Save} disabled={!chosen.length} onClick={() => { if (act((d, c) => setIngredients(d, c, chosen.map((t) => ({ productId: t.p.id, ingredient: v(t).ing, specialty: v(t).spec }))), { success: `${chosen.length} produit(s) classé(s).` }) !== undefined) { setVals({}); if (chosen.length === todo.length) onDone() } }}>Enregistrer {chosen.length} produit(s)</Button>}
      </div>
      <datalist id="mol-ings">{ingredients.map((x) => <option key={x} value={x} />)}</datalist>
      <Table head={['', 'Produit', 'Principe actif', 'Spécialité']}>
        {shown.map((t) => {
          const x = v(t)
          return (
            <tr key={t.p.id} className={cx(!x.on && 'opacity-60')}>
              <td className="w-8 py-2 pl-4"><input type="checkbox" checked={x.on} disabled={!edit} onChange={(e) => set(t.p.id, x, { on: e.target.checked })} className="size-4 accent-primary" aria-label={`Classer ${t.p.name}`} /></td>
              <td className="px-4 py-2"><Link to={`/produits/${t.p.id}`} className="font-medium text-navy hover:text-primary">{productLabel(t.p)}</Link><p className="text-xs text-slate-500">{t.p.form}</p></td>
              <td className="px-4 py-2"><Input value={x.ing} disabled={!edit} list="mol-ings" placeholder="Ex. : Paracétamol" onChange={(e) => set(t.p.id, x, { ing: e.target.value, on: !!e.target.value.trim() })} className="!min-w-48" /></td>
              <td className="px-4 py-2"><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={x.spec} disabled={!edit} onChange={(e) => set(t.p.id, x, { spec: e.target.checked, on: x.on || !!x.ing.trim() })} className="size-4 accent-primary" /> {x.spec ? 'Spécialité' : 'Générique'}</label></td>
            </tr>
          )
        })}
      </Table>
    </Card>
  )
}

function CategoriesTab({ edit }: { edit: boolean }) {
  const s = useStore((x) => x)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const cats = s.categories.filter((c) => !c.archived)
  const save = (id: string) => {
    const v = draft[id]; if (v === undefined) return
    act((d, c) => setCategoryMin(d, c, id, parseInt(v) || 0), { success: 'Minimum enregistré.' })
    setDraft(({ [id]: _, ...rest }) => rest)
  }
  return (
    <Card>
      <p className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
        Alerte quand une catégorie (ex. Antipaludiques) a moins de N produits différents en stock. Une molécule vendue sous plusieurs noms compte une fois. Vide = pas d'alerte.</p>
      <Table head={['Catégorie', 'Produits différents en stock', 'Minimum souhaité', 'État']}>
        {cats.map((c) => {
          const n = categoryInStock(s, c.id)
          const min = c.minInStock ?? 0
          return (
            <tr key={c.id}>
              <td className="px-4 py-3"><span className="flex items-center gap-2 font-medium text-navy"><span className="size-2.5 rounded-full" style={{ background: c.color }} />{c.name}</span></td>
              <td className="px-4 py-3 tabular font-semibold text-navy">{n}</td>
              <td className="px-4 py-3"><Input value={draft[c.id] ?? (min ? String(min) : '')} disabled={!edit} inputMode="numeric" placeholder="—" className="!w-24 text-right tabular"
                onChange={(e) => setDraft({ ...draft, [c.id]: e.target.value.replace(/\D/g, '') })} onBlur={() => save(c.id)} onKeyDown={(e) => { if (e.key === 'Enter') save(c.id) }} aria-label={`Minimum pour ${c.name}`} /></td>
              <td className="px-4 py-3">{min > 0 ? (n < min ? <Badge tone="warning">Peu fournie</Badge> : <Badge tone="success">OK</Badge>) : <span className="text-xs text-slate-400">pas d'alerte</span>}</td>
            </tr>
          )
        })}
      </Table>
    </Card>
  )
}
