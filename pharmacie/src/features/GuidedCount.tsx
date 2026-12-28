// Inventaire guidé : compter le stock produit par produit (lettre, dépôt, catégorie), au scanner ou sur papier.
// Chaque produit compté reçoit exactement le stock compté, une ligne par date de péremption.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowLeft, CheckCircle2, ClipboardList, FileSpreadsheet, Plus, Printer, RotateCcw, ScanBarcode, Search, Trash2 } from 'lucide-react'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Progress, Select, Tabs, cx } from '../components/ui'
import { act, toast, useStore } from '../data/store'
import { addBarcode, recordStockCount } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { describeQty, sellableQty, unitTitle } from '../domain/rules'
import { findByCode, parseGs1, productCode } from '../domain/gs1'
import { searchProducts, searchScore } from '../domain/productMatch'
import { downloadTemplate } from '../utils/sheet'
import type { Product } from '../domain/types'

const SINCE_KEY = 'pharmaflow.countSince'
type Show = 'todo' | 'done' | 'all'

/** Dernier jour du mois (« 2027-06 » → « 2027-06-30 »). */
const monthEnd = (ym: string) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}` }
const letterOf = (p: Product) => { const c = p.name.trim()[0]?.toUpperCase() ?? '#'; return /[A-Z]/.test(c.normalize('NFD')[0]) ? c.normalize('NFD')[0] : '#' }

export function GuidedCount({ embedded = false }: { embedded?: boolean }) {
  const s = useStore((x) => x)
  const can = useCan()
  const [since, setSince] = useState(() => localStorage.getItem(SINCE_KEY) ?? '')
  const [locationId, setLoc] = useState(s.settings.defaultSaleLocationId)
  const [show, setShow] = useState<Show>('todo')
  const [letter, setLetter] = useState('')
  const [depot, setDepot] = useState('')
  const [cat, setCat] = useState('')
  const [q, setQ] = useState('')
  const [scan, setScan] = useState('')
  const [counting, setCounting] = useState<{ id: string; expiry?: string; batch?: string } | null>(null)
  const [unknown, setUnknown] = useState<string | null>(null)
  const scanRef = { get current() { return document.getElementById('gc-scan') as HTMLInputElement | null } }

  const live = useMemo(() => s.products.filter((p) => !p.deletedAt && p.active).sort((a, b) => a.name.localeCompare(b.name)), [s.products])
  const done = (p: Product) => !!p.lastCountedAt && p.lastCountedAt >= since
  const base = useMemo(() => live.filter((p) => (!depot || p.supplierId === depot) && (!cat || p.categoryId === cat)), [live, depot, cat])
  const list = useMemo(() => {
    let l = base.filter((p) => (show === 'all' || (show === 'done') === done(p)) && (!letter || letterOf(p) === letter))
    if (q.trim()) l = l.filter((p) => searchScore(p, q) > 0)
    return l
  }, [base, show, letter, q, since]) // eslint-disable-line react-hooks/exhaustive-deps
  const doneCount = base.filter(done).length
  const letters = useMemo(() => [...new Set(base.map(letterOf))].sort(), [base])

  const restart = () => { const n = new Date().toISOString(); localStorage.setItem(SINCE_KEY, n); setSince(n); setShow('todo'); toast('Nouveau comptage : tous les produits sont à recompter.') }

  const onScan = () => {
    const raw = scan.trim(); if (!raw) return
    const g = parseGs1(raw)
    const p = findByCode(live, raw)
    setScan('')
    if (p) { setCounting({ id: p.id, expiry: g?.expiry, batch: g?.batch }); return }
    const hits = searchProducts(live, raw)
    if (!/^\d{6,}$/.test(productCode(raw)) && hits.length === 1) { setCounting({ id: hits[0].id }); return }
    if (!/^\d{6,}$/.test(productCode(raw)) && hits.length) { setQ(raw); setShow('all'); return }
    setUnknown(raw)
  }
  const next = (fromId: string) => {
    const i = list.findIndex((p) => p.id === fromId)
    const n = list.slice(i + 1).find((p) => !done(p) || show !== 'todo')
    setCounting(n ? { id: n.id } : null)
    if (!n) setTimeout(() => scanRef.current?.focus(), 50)
  }

  const sheetRows = list
  const printSheet = () => {
    const w = window.open('', '_blank'); if (!w) return toast('Autorisez les fenêtres pour imprimer.', 'danger')
    const esc = (t: string) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!))
    let lastL = ''
    const rows = sheetRows.map((p) => {
      const L = letterOf(p); const head = L !== lastL ? `<tr class="l"><td colspan="6">${L}</td></tr>` : ''; lastL = L
      const units = [...p.units].sort((a, b) => b.factorToBaseUnit - a.factorToBaseUnit).map((u) => unitTitle(p, u.unitType)).join(' / ')
      return `${head}<tr><td>${esc(productLabel(p))}</td><td class="s">${esc(units)}</td><td></td><td></td><td></td><td></td></tr>`
    }).join('')
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Feuille de comptage</title><style>
      body{font:12px system-ui,sans-serif;margin:16px}h1{font-size:16px;margin:0 0 4px}p{margin:0 0 10px;color:#555}
      table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:5px 6px;text-align:left}th{background:#eee}
      td:nth-child(n+3){width:12%}.s{color:#555;font-size:11px}.l td{background:#f3f3f3;font-weight:bold}tr{page-break-inside:avoid}
    </style></head><body><h1>${esc(s.settings.pharmacyName)} — feuille de comptage</h1>
    <p>${esc(s.locations.find((l) => l.id === locationId)?.name ?? '')} · ${sheetRows.length} produits · ${new Date().toLocaleDateString('fr-FR')} · compté par : ____________</p>
    <table><thead><tr><th>Produit</th><th>Conditionnement</th><th>Boîtes</th><th>Plaq. / unités</th><th>Péremption (MM/AAAA)</th><th>Lot</th></tr></thead><tbody>${rows}</tbody></table>
    <script>window.onload=()=>window.print()</script></body></html>`)
    w.document.close()
  }
  const excelSheet = () => downloadTemplate('feuille-de-comptage.xlsx', ['Produit', 'Dosage', 'Stock actuel', 'Stock compté en', 'Péremption', 'N° de lot', 'Dépôt'],
    sheetRows.map((p) => [p.name, p.dosage, '', 'boîte', '', '', s.suppliers.find((x) => x.id === p.supplierId)?.name ?? '']))

  const cp = counting ? s.products.find((p) => p.id === counting.id) : undefined
  return (
    <div>
      {!embedded && <Link to="/inventaires" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Inventaires</Link>}
      <PageHeader title="Inventaire guidé" subtitle="Produit par produit : nombre de boîtes et date de péremption. Le stock devient celui compté." icon={ClipboardList}
        actions={<>
          <Button variant="secondary" icon={Printer} onClick={printSheet}>Feuille à imprimer</Button>
          <Button variant="secondary" icon={FileSpreadsheet} onClick={excelSheet} title="À remplir puis importer dans Produits → Importer Excel (ajoute le stock)">Feuille Excel</Button>
          <Button variant="secondary" icon={RotateCcw} onClick={restart}>Nouveau comptage</Button>
        </>} />
      <Card>
        <div className="grid gap-3 border-b border-slate-100 p-4 lg:grid-cols-[1fr_auto]">
          <div className="relative">
            <ScanBarcode className="absolute left-3 top-1/2 size-5 -translate-y-1/2 text-primary" />
            <Input id="gc-scan" autoFocus value={scan} onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && onScan()}
              placeholder="Scannez une boîte (ou tapez son nom puis Entrée)" className="h-12 pl-11 text-base" aria-label="Scanner" />
          </div>
          <div className="flex flex-wrap gap-2">
            <Select value={locationId} onChange={(e) => setLoc(e.target.value)} className="!w-auto" aria-label="Emplacement">{s.locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select>
            <Select value={depot} onChange={(e) => setDepot(e.target.value)} className="!w-auto" aria-label="Dépôt"><option value="">Tous les dépôts</option>{s.suppliers.filter((x) => live.some((p) => p.supplierId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
            <Select value={cat} onChange={(e) => setCat(e.target.value)} className="!w-auto" aria-label="Catégorie"><option value="">Toutes catégories</option>{s.categories.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select>
          </div>
        </div>
        <div className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <Tabs value={show} onChange={setShow} items={[{ value: 'todo', label: 'À compter', count: base.length - doneCount }, { value: 'done', label: 'Comptés', count: doneCount }, { value: 'all', label: 'Tous', count: base.length }]} />
            <div className="relative ml-auto w-full sm:w-64"><Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher…" className="pl-9" /></div>
          </div>
          <Progress value={base.length ? (doneCount / base.length) * 100 : 0} tone={doneCount === base.length && base.length ? 'success' : 'primary'} />
          <div className="flex flex-wrap gap-1">
            <button type="button" onClick={() => setLetter('')} className={cx('h-8 min-w-8 rounded-lg px-2 text-sm font-medium', !letter ? 'bg-primary text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>Tout</button>
            {letters.map((l) => <button key={l} type="button" onClick={() => setLetter(l === letter ? '' : l)} className={cx('h-8 min-w-8 rounded-lg px-2 text-sm font-medium', letter === l ? 'bg-primary text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200')}>{l}</button>)}
          </div>
        </div>
        {list.length === 0 ? <Empty icon={CheckCircle2} title={show === 'todo' ? 'Tout est compté ici' : 'Aucun produit'} text={show === 'todo' ? 'Changez de lettre, de dépôt ou de catégorie, ou regardez « Comptés ».' : undefined} /> : (
          <ul className="divide-y divide-slate-100">
            {list.slice(0, 400).map((p) => {
              const st = sellableQty(p.id, s.balances, s.lots, locationId)
              return (
                <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-navy">{productLabel(p)}</p>
                    <p className="text-xs text-slate-500">{s.suppliers.find((x) => x.id === p.supplierId)?.name ?? '—'} · en stock : {st ? describeQty(p, st) : '0'}</p>
                  </div>
                  {done(p) && <Badge tone="success" dot>compté</Badge>}
                  <Button size="sm" variant={done(p) ? 'secondary' : 'primary'} onClick={() => setCounting({ id: p.id })} disabled={!can('stock.adjust') && !can('catalog.edit')}>{done(p) ? 'Recompter' : 'Compter'}</Button>
                </li>
              )
            })}
          </ul>
        )}
        {list.length > 400 && <p className="p-3 text-center text-xs text-slate-500">400 premiers affichés : choisissez une lettre ou un dépôt.</p>}
      </Card>
      {cp && <CountModal key={cp.id} p={cp} locationId={locationId} expiry={counting?.expiry} batch={counting?.batch} onClose={() => { setCounting(null); setTimeout(() => scanRef.current?.focus(), 50) }} onNext={() => next(cp.id)} />}
      {unknown && <UnknownCode code={unknown} products={live} onClose={() => setUnknown(null)} onPick={(id) => { act((d, c) => addBarcode(d, c, id, unknown), { success: 'Code associé au produit.' }); setUnknown(null); setCounting({ id }) }} />}
    </div>
  )
}

interface Row { qty: Record<string, string>; month: string; batch: string }

function CountModal({ p, locationId, expiry, batch, onClose, onNext }: { p: Product; locationId: string; expiry?: string; batch?: string; onClose: () => void; onNext: () => void }) {
  const units = [...p.units].sort((a, b) => b.factorToBaseUnit - a.factorToBaseUnit)
  const s = useStore((x) => x)
  const current = sellableQty(p.id, s.balances, s.lots, locationId)
  const [rows, setRows] = useState<Row[]>([{ qty: {}, month: expiry ? expiry.slice(0, 7) : '', batch: batch ?? '' }])
  const baseOf = (r: Row) => units.reduce((a, u) => a + (parseInt(r.qty[u.unitType] || '0') || 0) * u.factorToBaseUnit, 0)
  const total = rows.reduce((a, r) => a + baseOf(r), 0)
  const save = (zero: boolean, goNext: boolean) => {
    const entries = zero ? [] : rows.filter((r) => baseOf(r) > 0).map((r) => ({ quantityBase: baseOf(r), expiryDate: r.month ? monthEnd(r.month) : '', batchNumber: r.batch.trim() || undefined }))
    if (!zero && !entries.length) return toast('Indiquez une quantité, ou « Rien en rayon ».', 'danger')
    if (entries.some((e) => !e.expiryDate)) return toast('Indiquez la péremption (mois et année) de chaque quantité.', 'danger')
    const ok = act((d, c) => recordStockCount(d, c, { productId: p.id, locationId, entries }), { success: zero ? `${p.name} : rien en rayon.` : `${p.name} : ${describeQty(p, total)} enregistré(s).` })
    if (ok !== undefined) { if (goNext) onNext(); else onClose() }
  }
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  return (
    <Modal open onClose={onClose} title={productLabel(p)} subtitle={`En stock actuellement : ${current ? describeQty(p, current) : '0'} · le stock deviendra celui compté`}
      footer={<>
        <Button variant="secondary" onClick={() => save(true, true)}>Rien en rayon</Button>
        <Button variant="secondary" onClick={() => save(false, false)}>Enregistrer</Button>
        <Button onClick={() => save(false, true)}>Enregistrer et suivant</Button>
      </>}>
      <div className="space-y-3" onKeyDown={(e) => { if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') { e.preventDefault(); save(false, true) } }}>
        {rows.map((r, i) => (
          <div key={i} className="rounded-xl p-3 ring-1 ring-slate-200">
            <div className="grid grid-cols-3 gap-2">
              {units.map((u, k) => (
                <Field key={u.unitType} label={`${unitTitle(p, u.unitType, 2)}${u.factorToBaseUnit > 1 ? ` (×${u.factorToBaseUnit})` : ''}`}>
                  <Input autoFocus={i === 0 && k === 0} inputMode="numeric" value={r.qty[u.unitType] ?? ''} onChange={(e) => set(i, { qty: { ...r.qty, [u.unitType]: e.target.value.replace(/\D/g, '') } })} className="text-right text-lg tabular" placeholder="0" />
                </Field>
              ))}
            </div>
            <div className="mt-2 grid grid-cols-[1fr_1fr_auto] items-end gap-2">
              <Field label="Péremption"><Input type="month" value={r.month} onChange={(e) => set(i, { month: e.target.value })} /></Field>
              <Field label="Lot (facultatif)"><Input value={r.batch} onChange={(e) => set(i, { batch: e.target.value })} /></Field>
              {rows.length > 1 && <Button variant="ghost" aria-label="Retirer" onClick={() => setRows(rows.filter((_, j) => j !== i))}><Trash2 className="size-4" /></Button>}
            </div>
            {baseOf(r) > 0 && <p className="mt-1 text-xs text-slate-500">= {describeQty(p, baseOf(r))}</p>}
          </div>
        ))}
        <Button variant="secondary" size="sm" icon={Plus} onClick={() => setRows([...rows, { qty: {}, month: '', batch: '' }])}>Autre date de péremption</Button>
        {total > 0 && <p className="text-sm font-medium text-navy">Total compté : {describeQty(p, total)}</p>}
      </div>
    </Modal>
  )
}

function UnknownCode({ code, products, onClose, onPick }: { code: string; products: Product[]; onClose: () => void; onPick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const hits = useMemo(() => (q.trim() ? searchProducts(products, q) : []).slice(0, 12), [q, products])
  return (
    <Modal open onClose={onClose} title="Code-barres inconnu" subtitle={`${code} : choisissez le produit, le code lui sera associé pour les prochains scans.`}>
      <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom du produit, principe actif…" />
      <ul className="mt-2 max-h-80 divide-y divide-slate-100 overflow-auto">
        {hits.map((p) => <li key={p.id}><button type="button" onClick={() => onPick(p.id)} className="w-full px-2 py-2 text-left text-sm hover:bg-slate-50">{productLabel(p)}</button></li>)}
        {q.trim() && !hits.length && <li className="p-3 text-sm text-slate-500">Aucun produit trouvé.</li>}
      </ul>
    </Modal>
  )
}
