import { GuidedCount } from './GuidedCount'
import { findByCode, parseGs1 } from '../domain/gs1'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ClipboardCheck, EyeOff, Lock, Plus, ScanBarcode, CheckCircle2, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Confirm, Empty, Field, Input, Modal, PageHeader, Progress, Select, Table, Tabs, cx } from '../components/ui'
import { act, toast, useStore } from '../data/store'
import { closeInventory, countInventory, deleteInventory, startInventory } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { describeQty, normalize } from '../domain/rules'
import { dateFr, dateTimeFr } from '../domain/format'
import type { InventorySession } from '../domain/types'

/** Inventaires : comptage guidé produit par produit, ou sessions par emplacement / catégorie, sur une seule page. */
export function Inventories() {
  const [params, setParams] = useSearchParams()
  const mode = params.get('mode') === 'sessions' ? 'sessions' : 'guide'
  const open = useStore((x) => x.inventories.filter((i) => !i.deletedAt && i.status !== 'closed').length)
  return (
    <div>
      <div className="mb-4"><Tabs value={mode} onChange={(v) => setParams(v === 'guide' ? {} : { mode: v }, { replace: true })}
        items={[{ value: 'guide', label: 'Produit par produit' }, { value: 'sessions', label: 'Par session', ...(open ? { count: open } : {}) }]} /></div>
      {mode === 'guide' ? <GuidedCount embedded /> : <InventorySessions />}
    </div>
  )
}

function InventorySessions() {
  const s = useStore((x) => x)
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const can = useCan()
  const [del, setDel] = useState<InventorySession | null>(null)
  const list = s.inventories.filter((x) => !x.deletedAt)
  return (
    <div>
      <PageHeader title="Inventaires" subtitle="Comptage manuel ou par scan · écarts justifiés avant clôture" icon={ClipboardCheck} actions={<><Button icon={Plus} onClick={() => setOpen(true)}>Nouvel inventaire</Button></>} />
      {list.length === 0 ? <Card><Empty icon={ClipboardCheck} title="Aucun inventaire" text="Lancez une session par emplacement, catégorie ou sur tout le stock." action={<Button icon={Plus} onClick={() => setOpen(true)}>Démarrer</Button>} /></Card> : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
          {list.map((inv) => {
            const done = inv.items.filter((i) => i.countedQty !== null).length
            const gaps = inv.items.filter((i) => i.countedQty !== null && i.countedQty !== i.theoreticalQty).length
            return (
              <div key={inv.id} role="button" tabIndex={0} onClick={() => nav(`/inventaires/${inv.id}`)} onKeyDown={(e) => e.key === 'Enter' && nav(`/inventaires/${inv.id}`)} className="text-left rounded-2xl bg-white p-5 shadow-card ring-1 ring-slate-900/5 hover:shadow-lift transition cursor-pointer">
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-semibold text-navy">{inv.name}</p><p className="text-xs text-slate-500">{dateTimeFr(inv.startedAt)} · {s.users.find((u) => u.id === inv.startedBy)?.displayName}</p></div>
                  <div className="flex items-center gap-1">
                    {inv.status === 'closed' ? <Badge tone="success"><Lock className="size-3" /> Clôturé</Badge> : <Badge tone="primary" dot>En cours</Badge>}
                    {can('inventory.close') && <Button size="sm" variant="ghost" title="Supprimer l'inventaire" aria-label={`Supprimer ${inv.name}`} onClick={(e) => { e.stopPropagation(); setDel(inv) }}><Trash2 className="size-4" /></Button>}
                  </div>
                </div>
                <div className="mt-4"><div className="flex justify-between text-xs mb-1"><span className="text-slate-500">{done}/{inv.items.length} lignes comptées</span>{gaps > 0 && <span className="text-warning font-medium">{gaps} écart(s)</span>}</div><Progress value={(done / inv.items.length) * 100} tone={inv.status === 'closed' ? 'success' : 'primary'} /></div>
                {inv.blind && <p className="mt-3 text-xs text-slate-500 flex items-center gap-1"><EyeOff className="size-3.5" /> Comptage aveugle</p>}
              </div>
            )
          })}
        </div>
      )}
      {open && <NewInventory onClose={() => setOpen(false)} />}
      {del && <DeleteInventory inv={del} onClose={() => setDel(null)} />}
    </div>
  )
}

function NewInventory({ onClose }: { onClose: () => void }) {
  const s = useStore((x) => x)
  const nav = useNavigate()
  const [scope, setScope] = useState<InventorySession['scope']>('location')
  const [locationId, setLoc] = useState(s.locations[0].id)
  const [categoryId, setCat] = useState((s.categories.find((c) => !c.archived) ?? s.categories[0]).id)
  const [blind, setBlind] = useState(s.settings.blindCount)
  const name = scope === 'full' ? 'Inventaire complet' : scope === 'location' ? `Inventaire — ${s.locations.find((l) => l.id === locationId)?.name}` : `Inventaire — ${s.categories.find((c) => c.id === categoryId)?.name}`
  return (
    <Modal open onClose={onClose} title="Nouvel inventaire" footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button onClick={() => {
      const inv = act((d, c) => startInventory(d, c, { name: `${name} du ${dateFr(new Date().toISOString())}`, scope, locationId: scope === 'location' ? locationId : undefined, categoryId: scope === 'category' ? categoryId : undefined, blind }), { success: 'Inventaire démarré.' })
      if (inv) nav(`/inventaires/${inv.id}`)
    }}>Démarrer</Button></>}>
      <div className="space-y-4">
        <Tabs value={scope} onChange={setScope} items={[{ value: 'location', label: 'Emplacement' }, { value: 'category', label: 'Catégorie' }, { value: 'full', label: 'Complet' }]} />
        {scope === 'location' && <Field label="Emplacement"><Select value={locationId} onChange={(e) => setLoc(e.target.value)}>{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>}
        {scope === 'category' && <Field label="Catégorie"><Select value={categoryId} onChange={(e) => setCat(e.target.value)}>{s.categories.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>}
        <label className="flex items-start gap-3 rounded-xl ring-1 ring-slate-200 p-3"><input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} className="mt-0.5 size-4 accent-primary" />
          <span><span className="text-sm font-medium flex items-center gap-1.5"><EyeOff className="size-4" /> Comptage aveugle</span><span className="text-xs text-slate-500">Les quantités théoriques sont masquées aux opérateurs pendant le comptage.</span></span></label>
      </div>
    </Modal>
  )
}

export function InventorySessionPage() {
  const { id } = useParams()
  const s = useStore((x) => x)
  const can = useCan()
  const inv = s.inventories.find((x) => x.id === id && !x.deletedAt)
  const [scan, setScan] = useState('')
  const [filter, setFilter] = useState<'all' | 'todo' | 'gaps'>('all')
  const [confirm, setConfirm] = useState(false)
  const [focus, setFocus] = useState<number | null>(null)

  const rows = useMemo(() => inv?.items.map((it, idx) => ({ it, idx, p: s.products.find((p) => p.id === it.productId)!, lot: s.lots.find((l) => l.id === it.lotId) })) ?? [], [inv, s.products, s.lots])
  if (!inv) return <Empty icon={ClipboardCheck} title="Inventaire introuvable" />
  const showTheory = !inv.blind || can('inventory.close')
  const closed = inv.status === 'closed'
  const done = inv.items.filter((i) => i.countedQty !== null).length
  const gaps = inv.items.filter((i) => i.countedQty !== null && i.countedQty !== i.theoreticalQty)
  const list = rows.filter(({ it }) => filter === 'all' || (filter === 'todo' ? it.countedQty === null : it.countedQty !== null && it.countedQty !== it.theoreticalQty))

  const onScan = () => {
    const n = normalize(scan)
    // DataMatrix GS1 : produit + lot + péremption → la ligne exacte du lot si elle existe
    const g = parseGs1(scan)
    const prod = findByCode(rows.map(({ p }) => p), scan)
    const hit = (prod && (rows.find(({ p, lot }) => p.id === prod.id && !!g && ((!!g.batch && lot?.batchNumber === g.batch) || (!!g.expiry && lot?.expiryDate === g.expiry))) ?? rows.find(({ p }) => p.id === prod.id)))
      ?? rows.find(({ lot }) => normalize(lot?.batchNumber ?? '') === n) ?? rows.find(({ p }) => normalize(p.name).includes(n))
    if (!hit) return toast('Aucune ligne ne correspond dans ce périmètre.', 'danger')
    setFocus(hit.idx)
    setFilter('all')
    setScan('')
    setTimeout(() => { const el = document.getElementById(`cnt-${hit.idx}`) as HTMLInputElement | null; el?.focus(); el?.select(); el?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }, 30)
  }

  return (
    <div>
      <Link to="/inventaires?mode=sessions" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Inventaires</Link>
      <PageHeader title={inv.name} subtitle={closed ? `Clôturé le ${dateTimeFr(inv.closedAt!)} par ${s.users.find((u) => u.id === inv.closedBy)?.displayName}` : `${done}/${inv.items.length} lignes comptées${inv.blind ? ' · comptage aveugle' : ''}`} icon={ClipboardCheck}
        actions={!closed && can('inventory.close') ? <Button icon={Lock} onClick={() => setConfirm(true)} disabled={done < inv.items.length}>Clôturer l'inventaire</Button> : undefined} />
      <Card>
        <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-100">
          <Tabs value={filter} onChange={setFilter} items={[{ value: 'all', label: 'Tout', count: inv.items.length }, { value: 'todo', label: 'À compter', count: inv.items.length - done }, ...(showTheory ? [{ value: 'gaps' as const, label: 'Écarts', count: gaps.length }] : [])]} />
          {!closed && (
            <div className="ml-auto flex gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-72"><ScanBarcode className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                <Input value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onScan()} placeholder="Scanner code-barres ou n° de lot" className="pl-9" /></div>
            </div>
          )}
        </div>
        <div className="px-4 pt-3"><Progress value={(done / inv.items.length) * 100} tone={closed ? 'success' : 'primary'} /></div>
        {list.length === 0 ? <Empty icon={CheckCircle2} title="Rien à afficher" /> : (
          <Table head={['Produit', 'Lot', 'Emplacement', ...(showTheory ? ['Théorique'] : []), 'Compté', ...(showTheory ? ['Écart', 'Justification'] : [])]}>
            {list.map(({ it, idx, p, lot }) => {
              const gap = it.countedQty !== null ? it.countedQty - it.theoreticalQty : null
              return (
                <tr key={idx} className={cx(focus === idx && 'bg-primary-50/60', gap !== null && gap !== 0 && showTheory && 'bg-amber-50/40')}>
                  <td className="px-4 py-2.5 font-medium text-navy">{productLabel(p)}</td>
                  <td className="px-4 py-2.5 font-mono text-xs">{lot?.batchNumber}</td>
                  <td className="px-4 py-2.5 text-slate-600">{s.locations.find((l) => l.id === it.locationId)?.name}</td>
                  {showTheory && <td className="px-4 py-2.5 tabular text-slate-500">{it.theoreticalQty}</td>}
                  <td className="px-4 py-2.5">
                    <input id={`cnt-${idx}`} type="number" min={0} disabled={closed} value={it.countedQty ?? ''} placeholder="—"
                      onChange={(e) => act((d, c) => countInventory(d, c, inv.id, idx, e.target.value === '' ? null : parseInt(e.target.value)), { silent: true })}
                      className="w-24 h-9 rounded-lg bg-white px-2 text-right tabular font-semibold ring-1 ring-slate-200 focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-transparent disabled:ring-0" />
                    {it.countedQty !== null && <p className="text-[10px] text-slate-400 mt-0.5">{describeQty(p, it.countedQty)}</p>}
                  </td>
                  {showTheory && <td className="px-4 py-2.5">{gap === null ? '—' : gap === 0 ? <Badge tone="success">OK</Badge> : <Badge tone="danger">{gap > 0 ? '+' : ''}{gap}</Badge>}</td>}
                  {showTheory && <td className="px-4 py-2.5">{gap !== null && gap !== 0 && (
                    <input disabled={closed} defaultValue={it.justification ?? ''} placeholder="Motif de l'écart…"
                      onBlur={(e) => act((d, c) => countInventory(d, c, inv.id, idx, it.countedQty, e.target.value), { silent: true })}
                      className={cx('w-56 h-9 rounded-lg bg-white px-2 text-sm ring-1 focus:outline-none focus:ring-2 focus:ring-primary disabled:bg-transparent disabled:ring-0', !it.justification ? 'ring-red-300' : 'ring-slate-200')} />
                  )}</td>}
                </tr>
              )
            })}
          </Table>
        )}
      </Card>
      <Confirm open={confirm} onClose={() => setConfirm(false)} title="Clôturer l'inventaire ?" confirmLabel="Clôturer et ajuster"
        text={`${gaps.length} écart(s) généreront des mouvements d'ajustement. L'inventaire ne pourra plus être modifié.`}
        onConfirm={() => { act((d, c) => closeInventory(d, c, inv.id), { success: 'Inventaire clôturé.' }); setConfirm(false) }} />
    </div>
  )
}

function DeleteInventory({ inv, onClose }: { inv: InventorySession; onClose: () => void }) {
  const s = useStore((x) => x)
  const moves = s.movements.filter((m) => m.sourceType === 'inventory' && m.sourceId === inv.id && m.type === 'inventory_adjustment')
  const [revert, setRevert] = useState(true)
  const go = () => {
    const n = act((d, c) => deleteInventory(d, c, inv.id, { revert: inv.status === 'closed' && moves.length > 0 && revert }), { success: 'Inventaire supprimé.' })
    if (n !== undefined) onClose()
  }
  return (
    <Confirm open onClose={onClose} onConfirm={go} danger confirmLabel="Supprimer" title={`Supprimer « ${inv.name} » ?`}
      text={inv.status === 'open' ? 'Le comptage en cours sera abandonné. Le stock ne change pas.' : moves.length ? `Cet inventaire clôturé a corrigé le stock de ${moves.length} lot(s).` : 'Cet inventaire clôturé n’a modifié aucun stock.'}>
      {inv.status === 'closed' && moves.length > 0 && (
        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm"><input type="radio" className="mt-1 accent-primary" checked={revert} onChange={() => setRevert(true)} /> <span><b>Annuler aussi ses corrections de stock</b><br /><span className="text-xs text-slate-500">Le stock revient à ce qu’il était avant la clôture (mouvements inverses tracés).</span></span></label>
          <label className="flex items-start gap-2 text-sm"><input type="radio" className="mt-1 accent-primary" checked={!revert} onChange={() => setRevert(false)} /> <span><b>Garder le stock tel quel</b><br /><span className="text-xs text-slate-500">Seule la fiche d’inventaire disparaît de la liste.</span></span></label>
        </div>
      )}
    </Confirm>
  )
}
