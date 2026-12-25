// Correction d'une vente par le Responsable : produit, unité, quantité et prix de chaque ligne.
import { useMemo, useState } from 'react'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button, Field, Input, Modal, Select, Textarea } from '../components/ui'
import { act, useStore } from '../data/store'
import { correctSale } from '../data/services'
import { productLabel } from '../data/selectors'
import { unitTitle, unitPrice } from '../domain/rules'
import { money } from '../domain/format'
import type { Sale, UnitType } from '../domain/types'

type Row = { key: number; productId: string; unit: UnitType; qty: string; price: string }
const num = (v: string) => Number(v.replace(/\s/g, '').replace(',', '.'))

export function CorrectSaleModal({ sale, onClose, onDone }: { sale: Sale; onClose: () => void; onDone: (newId: string) => void }) {
  const s = useStore((x) => x)
  const products = useMemo(() => s.products.filter((p) => p.active && !p.deletedAt || sale.items.some((i) => i.productId === p.id)).sort((a, b) => a.name.localeCompare(b.name)), [s.products, sale])
  const [rows, setRows] = useState<Row[]>(() => sale.items.map((i, k) => ({ key: k, productId: i.productId, unit: i.saleUnit, qty: String(i.saleQty), price: String(i.unitPrice) })))
  const [reason, setReason] = useState('')
  const up = (key: number, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)))
  const total = rows.reduce((a, r) => a + (num(r.qty) || 0) * (num(r.price) || 0), 0)
  const invalid = !reason.trim() || !rows.length || rows.some((r) => !r.productId || !(num(r.qty) > 0) || !Number.isInteger(num(r.qty)) || !(num(r.price) >= 0) || r.price.trim() === '')
  const save = () => {
    const res = act((d, c) => correctSale(d, c, { saleId: sale.id, reason, lines: rows.map((r) => ({ productId: r.productId, unit: r.unit, qty: num(r.qty), price: num(r.price) })) }),
      { success: 'Vente corrigée : stock et totaux du jour mis à jour.' })
    if (res) onDone(res.id)
  }
  return (
    <Modal open size="xl" title={`Corriger la vente ${sale.number}`} subtitle="Erreur du vendeur : changez le produit, l'unité, la quantité ou le prix. L'ancienne vente est annulée (stock réintégré) et remplacée, au même jour et au nom du même vendeur."
      onClose={onClose} footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button icon={Save} disabled={invalid} onClick={save}>Enregistrer la correction · {money(total)}</Button></>}>
      <div className="space-y-2">
        {rows.map((r) => {
          const p = s.products.find((x) => x.id === r.productId)
          return (
            <div key={r.key} className="grid grid-cols-12 gap-2 items-end rounded-xl p-2 ring-1 ring-slate-200">
              <Field label="Produit" className="col-span-12 sm:col-span-5">
                <Select value={r.productId} onChange={(e) => { const np = s.products.find((x) => x.id === e.target.value)!; const u = (np.units.find((x) => x.isDefaultSaleUnit) ?? np.units[0]).unitType; up(r.key, { productId: np.id, unit: u, price: String(unitPrice(np, u)) }) }}>
                  {products.map((x) => <option key={x.id} value={x.id}>{productLabel(x)}</option>)}
                </Select>
              </Field>
              <Field label="Unité" className="col-span-4 sm:col-span-2">
                <Select value={r.unit} onChange={(e) => { const u = e.target.value as UnitType; up(r.key, { unit: u, price: p ? String(unitPrice(p, u)) : r.price }) }}>
                  {p?.units.map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(p, u.unitType)}</option>)}
                </Select>
              </Field>
              <Field label="Quantité" className="col-span-3 sm:col-span-2"><Input inputMode="numeric" value={r.qty} onChange={(e) => up(r.key, { qty: e.target.value })} aria-label="Quantité" /></Field>
              <Field label="Prix unitaire (FC)" className="col-span-4 sm:col-span-2"><Input inputMode="decimal" value={r.price} onChange={(e) => up(r.key, { price: e.target.value })} aria-label="Prix unitaire" /></Field>
              <div className="col-span-1 flex justify-end pb-1"><button type="button" onClick={() => setRows((x) => x.filter((y) => y.key !== r.key))} className="p-2 text-slate-400 hover:text-danger" aria-label="Retirer la ligne"><Trash2 className="size-4" /></button></div>
              {p && num(r.price) >= 0 && r.price.trim() !== '' && Math.abs(num(r.price) - unitPrice(p, r.unit)) >= 1 && <p className="col-span-12 text-xs text-amber-700">Prix du catalogue : {money(unitPrice(p, r.unit))}</p>}
            </div>
          )
        })}
        <Button variant="secondary" size="sm" icon={Plus} onClick={() => { const p = products[0]; if (!p) return; const u = (p.units.find((x) => x.isDefaultSaleUnit) ?? p.units[0]).unitType; setRows((x) => [...x, { key: Date.now(), productId: p.id, unit: u, qty: '1', price: String(unitPrice(p, u)) }]) }}>Ajouter une ligne</Button>
        <Field label="Motif de la correction" className="pt-2"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. : le vendeur a saisi Amoxicilline au lieu d'Ampicilline" /></Field>
        <p className="text-xs text-slate-500">Avant : {money(sale.total)} · Après : <b className="text-navy">{money(total)}</b>. La correction apparaît dans l'historique (vente annulée + vente corrigée) et dans le journal.</p>
      </div>
    </Modal>
  )
}
