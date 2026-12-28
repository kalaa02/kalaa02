import { useEffect, useState } from 'react'
import { Camera, CalendarClock, ImageUp, Plus, ScanLine, Trash2 } from 'lucide-react'
import { Badge, Button, Field, Input, Modal, Select, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { act, getState, toast, useStore } from '../data/store'
import { addBarcode, applyExpiryScan, type ExpiryScanResult } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { describeQty, unitWord, maxExpiryISO, todayISO } from '../domain/rules'
import { dateFr } from '../domain/format'
import { findByCode, parseExpiryText, parseGs1, productCode } from '../domain/gs1'
import type { Product, UnitType } from '../domain/types'

interface Row { id: string; productId: string; expiryDate: string; batch: string; qty: number; unit: UnitType }
interface Saved { locationId: string; rows: Row[]; unknown: Record<string, { e: string; b: string }[]> }

const KEY = 'pharmaflow.expiryScan'
const bigUnit = (p: Product) => p.units.reduce((a, u) => (u.factorToBaseUnit > a.factorToBaseUnit ? u : a), p.units[0]).unitType
const rid = () => Math.random().toString(36).slice(2, 9)

/**
 * Scan des péremptions : on scanne les boîtes (DataMatrix GS1 = produit + date + lot), l'application compte
 * les boîtes par date, puis répartit le stock existant sur ces dates. Une boîte sans DataMatrix : la date se tape
 * ou se lit sur une photo de la mention « EXP ». La session est gardée sur l'appareil jusqu'à l'enregistrement.
 */
export function ExpiryScan({ onClose }: { onClose: () => void }) {
  const s = useStore((x) => x)
  const can = useCan()
  const [st, setSt] = useState<Saved>(() => {
    try { const v = JSON.parse(localStorage.getItem(KEY) ?? '') as Saved; if (v?.rows) return v } catch { /* nouvelle session */ }
    return { locationId: s.settings.defaultSaleLocationId, rows: [], unknown: {} }
  })
  useEffect(() => { localStorage.setItem(KEY, JSON.stringify(st)) }, [st])
  const [scan, setScan] = useState(false)
  const [opts, setOpts] = useState({ addMissing: false, removeUnscanned: false })
  const [ocrRow, setOcrRow] = useState<string | null>(null)
  const [addPid, setAddPid] = useState('')
  const canAdjust = can('stock.adjust')
  const prod = (id: string) => s.products.find((p) => p.id === id)

  const upRow = (id: string, patch: Partial<Row>) => setSt((x) => ({ ...x, rows: x.rows.map((r) => (r.id === id ? { ...r, ...patch } : r)) }))
  const addRow = (p: Product, expiryDate: string, batch: string, n = 1) => setSt((x) => {
    const i = x.rows.findIndex((r) => r.productId === p.id && r.expiryDate === expiryDate && r.batch === batch && r.unit === bigUnit(p))
    if (i >= 0) return { ...x, rows: x.rows.map((r, k) => (k === i ? { ...r, qty: r.qty + n } : r)) }
    return { ...x, rows: [...x.rows, { id: rid(), productId: p.id, expiryDate, batch, qty: n, unit: bigUnit(p) }] }
  })

  const onCode = (raw: string): string => {
    const p = findByCode(getState().products, raw)
    const g = parseGs1(raw)
    if (!p) {
      const code = productCode(raw)
      setSt((x) => ({ ...x, unknown: { ...x.unknown, [code]: [...(x.unknown[code] ?? []), { e: g?.expiry ?? '', b: g?.batch ?? '' }] } }))
      return `Code ${code} inconnu — à associer à un produit`
    }
    addRow(p, g?.expiry ?? '', g?.batch ?? '')
    return g?.expiry ? `${productLabel(p)} · exp. ${dateFr(g.expiry)}${g.batch ? ` · lot ${g.batch}` : ''}` : `${productLabel(p)} · date à saisir (pas de DataMatrix)`
  }

  const readPhoto = async (rowId: string, file?: File) => {
    if (!file) return
    setOcrRow(rowId)
    try {
      const { readImageText } = await import('../utils/ocr')
      const text = await readImageText(file)
      const d = parseExpiryText(text)
      if (d) { upRow(rowId, { expiryDate: d }); toast(`Date lue : ${dateFr(d)}. Vérifiez-la.`, 'success') }
      else toast('Date non trouvée sur la photo : rapprochez-vous de la mention « EXP » ou tapez la date.', 'danger')
    } catch { toast('Lecture de la photo impossible (la 1re fois, Internet est nécessaire).', 'danger') }
    setOcrRow(null)
  }

  const linkUnknown = (code: string, productId: string) => {
    const p = prod(productId)
    if (!p || act((d, c) => addBarcode(d, c, productId, code), { success: `Code associé à ${productLabel(p)}.` }) === undefined) return
    const boxes = st.unknown[code] ?? []
    setSt((x) => { const u = { ...x.unknown }; delete u[code]; return { ...x, unknown: u } })
    for (const { e, b } of boxes) addRow(p, e, b)
  }

  const groups = [...new Set(st.rows.map((r) => r.productId))].map((pid) => ({ p: prod(pid)!, rows: st.rows.filter((r) => r.productId === pid) })).filter((g) => g.p)
  const missingDate = st.rows.filter((r) => r.qty > 0 && !r.expiryDate).length
  const factor = (p: Product, u: UnitType) => p.units.find((x) => x.unitType === u)?.factorToBaseUnit ?? 1
  const atLoc = (pid: string) => s.balances.filter((b) => b.productId === pid && b.locationId === st.locationId && b.quantityBase > 0)
    .map((b) => ({ b, lot: s.lots.find((l) => l.id === b.lotId)! })).filter((x) => x.lot?.status === 'active').sort((a, z) => a.lot.expiryDate.localeCompare(z.lot.expiryDate))

  const apply = () => {
    const done: ExpiryScanResult = { moved: 0, added: 0, removed: 0, shortfall: 0, unscanned: 0 }
    const ok = act((d, c) => {
      for (const g of groups) {
        const entries = g.rows.filter((r) => r.qty > 0 && r.expiryDate).map((r) => ({ expiryDate: r.expiryDate, batchNumber: r.batch || undefined, quantityBase: Math.round(r.qty * factor(g.p, r.unit)) }))
        if (!entries.length) continue
        const r = applyExpiryScan(d, c, { productId: g.p.id, locationId: st.locationId, entries, ...(canAdjust ? opts : {}) })
        for (const k of Object.keys(done) as (keyof ExpiryScanResult)[]) done[k] += r[k]
      }
      return true
    })
    if (!ok) return
    toast('Péremptions enregistrées.', 'success', [
      done.moved && `${done.moved} u. placées sur les dates scannées`, done.added && `${done.added} u. ajoutées`, done.removed && `${done.removed} u. retirées`,
      done.shortfall && `${done.shortfall} u. scannées en plus du stock (non ajoutées)`, done.unscanned && `${done.unscanned} u. non scannées gardent leur date`,
    ].filter(Boolean).join(' · '))
    localStorage.removeItem(KEY)
    onClose()
  }

  return (
    <Modal open onClose={onClose} size="lg" title="Scanner les péremptions"
      subtitle="Scannez chaque boîte : avec le code carré (DataMatrix), le produit, la date et le lot sont lus d'un coup. Les boîtes sont comptées par date."
      footer={<>
        {st.rows.length > 0 && <Button variant="ghost" className="mr-auto" onClick={() => { if (confirm('Effacer tout ce qui a été scanné ?')) setSt({ ...st, rows: [], unknown: {} }) }}>Tout effacer</Button>}
        <Button variant="secondary" onClick={onClose}>Plus tard</Button>
        <Button icon={CalendarClock} disabled={!groups.length || missingDate > 0} onClick={apply}>Enregistrer les péremptions</Button>
      </>}>
      <div className="flex flex-wrap items-end gap-3">
        <Button size="lg" icon={Camera} onClick={() => setScan(true)}>Scanner</Button>
        <Field label="Emplacement" className="w-44"><Select value={st.locationId} onChange={(e) => setSt({ ...st, locationId: e.target.value })}>{s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Field label="Ajouter sans scanner" className="flex-1 min-w-48">
          <div className="flex gap-2">
            <Select value={addPid} onChange={(e) => setAddPid(e.target.value)}><option value="">— Produit —</option>{s.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}</Select>
            <Button variant="secondary" icon={Plus} disabled={!addPid} onClick={() => { const p = prod(addPid); if (p) setSt((x) => ({ ...x, rows: [...x.rows, { id: rid(), productId: p.id, expiryDate: '', batch: '', qty: 1, unit: bigUnit(p) }] })); setAddPid('') }}>Ajouter</Button>
          </div>
        </Field>
      </div>

      {Object.keys(st.unknown).length > 0 && (
        <div className="mt-4 rounded-xl bg-amber-50 ring-1 ring-amber-200 p-3 text-sm">
          <p className="font-medium text-amber-900">Codes inconnus</p>
          {Object.entries(st.unknown).map(([code, boxes]) => (
            <div key={code} className="mt-2 flex flex-wrap items-center gap-2">
              <span className="font-mono text-xs">{code}</span><Badge tone="warning">{boxes.length} boîte{boxes.length > 1 ? 's' : ''}</Badge>
              {can('catalog.edit') ? (
                <Select className="!w-64" value="" onChange={(e) => e.target.value && linkUnknown(code, e.target.value)} aria-label={`Associer ${code}`}>
                  <option value="">Associer à un produit…</option>{s.products.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{productLabel(p)}</option>)}
                </Select>
              ) : <span className="text-xs text-amber-900">Demandez au Responsable d'associer ce code.</span>}
              <button type="button" className="text-xs text-slate-500 underline" onClick={() => setSt((x) => { const u = { ...x.unknown }; delete u[code]; return { ...x, unknown: u } })}>ignorer</button>
            </div>
          ))}
        </div>
      )}

      {groups.length === 0 ? (
        <div className="mt-6 flex flex-col items-center text-center gap-2 py-8 text-slate-500">
          <ScanLine className="size-10 text-slate-300" />
          <p className="text-sm max-w-sm">Rien de scanné pour l'instant. Une douchette fonctionne aussi : touchez « Scanner » puis « Taper le code ».</p>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {groups.map(({ p, rows }) => {
            const cur = atLoc(p.id)
            const curQty = cur.reduce((a, x) => a + x.b.quantityBase, 0)
            const scanned = rows.reduce((a, r) => a + Math.round(r.qty * factor(p, r.unit)), 0)
            return (
              <div key={p.id} className="rounded-2xl ring-1 ring-slate-200 p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <p className="font-semibold text-navy">{productLabel(p)}</p>
                  <p className={cx('text-xs', scanned > curQty ? 'text-warning' : 'text-slate-500')}>Scanné {describeQty(p, scanned)} · en stock ici {describeQty(p, curQty)}</p>
                </div>
                {cur.length > 0 && <p className="text-xs text-slate-400">Dates actuelles : {cur.map((x) => `${dateFr(x.lot.expiryDate)} (${describeQty(p, x.b.quantityBase)})`).join(' · ')}</p>}
                <div className="mt-2 space-y-2">
                  {rows.map((r) => (
                    <div key={r.id} className="flex flex-wrap items-center gap-2">
                      <Input type="date" min={todayISO()} max={maxExpiryISO()} value={r.expiryDate} onChange={(e) => upRow(r.id, { expiryDate: e.target.value })} className={cx('!w-40', !r.expiryDate && 'ring-red-300')} aria-label={`Péremption ${productLabel(p)}`} />
                      {!r.expiryDate && (
                        <label className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-xs font-medium ring-1 ring-slate-200 cursor-pointer hover:bg-slate-50">
                          <ImageUp className="size-4" /> {ocrRow === r.id ? 'Lecture…' : 'Photo de la date'}
                          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { readPhoto(r.id, e.target.files?.[0]); e.target.value = '' }} />
                        </label>
                      )}
                      <Input value={r.batch} onChange={(e) => upRow(r.id, { batch: e.target.value })} placeholder="Lot" className="!w-28 font-mono text-xs" aria-label="N° de lot" />
                      <Input inputMode="numeric" value={r.qty || ''} onChange={(e) => upRow(r.id, { qty: Math.max(0, parseInt(e.target.value) || 0) })} className="!w-16 tabular" aria-label="Quantité" />
                      <Select value={r.unit} onChange={(e) => upRow(r.id, { unit: e.target.value as UnitType })} className="!w-32">{p.units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(p, u.unitType, 2)}</option>)}</Select>
                      <Button variant="ghost" aria-label="Retirer" onClick={() => setSt((x) => ({ ...x, rows: x.rows.filter((y) => y.id !== r.id) }))}><Trash2 className="size-4" /></Button>
                    </div>
                  ))}
                  <button type="button" className="text-xs font-medium text-primary" onClick={() => setSt((x) => ({ ...x, rows: [...x.rows, { id: rid(), productId: p.id, expiryDate: '', batch: '', qty: 1, unit: bigUnit(p) }] }))}>+ une autre date</button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {groups.length > 0 && (
        <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600 space-y-2">
          <p>À l'enregistrement, le stock déjà présent est placé sur les dates scannées. Ce qui n'a pas été scanné garde sa date actuelle.</p>
          {canAdjust ? <>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary" checked={opts.addMissing} onChange={(e) => setOpts({ ...opts, addMissing: e.target.checked })} /> Si j'ai scanné plus que le stock, ajouter la différence au stock</label>
            <label className="flex items-center gap-2"><input type="checkbox" className="accent-primary" checked={opts.removeUnscanned} onChange={(e) => setOpts({ ...opts, removeUnscanned: e.target.checked })} /> J'ai tout scanné : retirer le stock non scanné de ces produits (comme un comptage)</label>
          </> : <p>Ajouter ou retirer du stock demande le droit « Corriger le stock ».</p>}
          {missingDate > 0 && <p className="text-danger font-medium">{missingDate} ligne(s) sans date : tapez la date ou prenez la mention « EXP » en photo.</p>}
        </div>
      )}
      <CameraScanner open={scan} continuous title="Scanner les boîtes" onClose={() => setScan(false)} onCode={onCode} />
    </Modal>
  )
}
