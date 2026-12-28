// Fenêtres des lots (péremption, lot, séparation) et actions de stock, partagées par la fiche, le stock et les factures.
import {  useState } from 'react'
import {  CalendarClock, Pencil } from 'lucide-react'
import { Badge, Button, Field, Input, Modal, Select, Tabs, Textarea } from '../components/ui'
import { act, useStore } from '../data/store'
import {  adjustStock, splitLot, supplierReturn, transferStock, updateLotInfo } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { maxExpiryISO, todayISO } from '../domain/rules'
import {  unitWord, daysUntil, describeQty, isExpired } from '../domain/rules'
import { dateFr, relativeDays } from '../domain/format'

export function LotInfoModal({ lotId, onClose, initialMode = 'edit' }: { lotId: string; onClose: () => void; initialMode?: 'edit' | 'split' }) {
  const s = useStore((x) => x)
  const lot = s.lots.find((l) => l.id === lotId)!
  const p = s.products.find((x) => x.id === lot.productId)!
  const bals = s.balances.filter((b) => b.lotId === lot.id && b.quantityBase > 0)
  const qty = bals.reduce((a, b) => a + b.quantityBase, 0)
  const [mode, setMode] = useState<'edit' | 'split'>(initialMode)
  const [f, setF] = useState({ expiryDate: lot.expiryDate, batchNumber: lot.batchNumber ?? '' })
  const [sp, setSp] = useState({ qty: '', unit: (p.units.find((u) => u.factorToBaseUnit === 1) ?? p.units[0]).unitType, locationId: bals[0]?.locationId ?? '', expiryDate: '', batchNumber: '' })
  const factor = p.units.find((u) => u.unitType === sp.unit)?.factorToBaseUnit ?? 1
  const spBase = (parseInt(sp.qty) || 0) * factor
  const spMax = bals.find((b) => b.locationId === sp.locationId)?.quantityBase ?? 0
  const submit = () => {
    const ok = mode === 'edit'
      ? act((d, c) => updateLotInfo(d, c, lot.id, f), { success: 'Lot mis à jour.' })
      : act((d, c) => splitLot(d, c, { lotId: lot.id, locationId: sp.locationId, quantityBase: spBase, expiryDate: sp.expiryDate, batchNumber: sp.batchNumber }), { success: 'Lot séparé : deux dates de péremption.' })
    if (ok) onClose()
  }
  const can = useCan()
  const splitInvalid = !sp.expiryDate || spBase <= 0 || spBase > spMax
  return (
    <Modal open onClose={onClose} size="sm" title="Date de péremption" subtitle={`${productLabel(p)} · lot ${lot.batchNumber ?? '—'} · ${qty} u. (${describeQty(p, qty)})`}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button icon={CalendarClock} onClick={submit} disabled={mode === 'edit' ? !f.expiryDate : splitInvalid}>{mode === 'edit' ? 'Enregistrer' : 'Séparer'}</Button></>}>
      <div className="space-y-4">
        {qty > 0 && can('lot.edit') && (
          <Tabs value={mode} onChange={setMode} items={[{ value: 'edit', label: 'Tout ce lot' }, { value: 'split', label: 'Une partie a une autre date' }]} />
        )}
        {mode === 'edit' ? <>
          <Field label="Date de péremption"><Input type="date" min={todayISO()} max={maxExpiryISO()} value={f.expiryDate} onChange={(e) => setF({ ...f, expiryDate: e.target.value })} /></Field>
          <Field label="N° de lot" hint="Facultatif"><Input value={f.batchNumber} onChange={(e) => setF({ ...f, batchNumber: e.target.value })} className="font-mono" /></Field>
          {lot.invoiceId && <p className="text-xs text-slate-500">La ligne de la facture d'origine est mise à jour aussi.</p>}
        </> : <>
          <p className="text-sm text-slate-600">Ex. : sur 10 boîtes, 4 périment en <b>mars</b> et 6 en <b>juin</b>. Indiquez la partie qui a l'<b>autre</b> date ; elle devient un lot séparé, le reste garde le {dateFr(lot.expiryDate)}.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quantité" error={spBase > spMax ? `max. ${describeQty(p, spMax)}` : undefined}><Input inputMode="numeric" value={sp.qty} onChange={(e) => setSp({ ...sp, qty: e.target.value.replace(/\D/g, '') })} autoFocus /></Field>
            <Field label="En"><Select value={sp.unit} onChange={(e) => setSp({ ...sp, unit: e.target.value as typeof sp.unit })}>{p.units.map((u) => <option key={u.unitType} value={u.unitType}>{unitWord(p, u.unitType, 2)}</option>)}</Select></Field>
          </div>
          {bals.length > 1 && <Field label="Emplacement"><Select value={sp.locationId} onChange={(e) => setSp({ ...sp, locationId: e.target.value })}>{bals.map((b) => <option key={b.locationId} value={b.locationId}>{s.locations.find((l) => l.id === b.locationId)?.name} ({b.quantityBase} u.)</option>)}</Select></Field>}
          <Field label="Son autre date de péremption"><Input type="date" min={todayISO()} max={maxExpiryISO()} value={sp.expiryDate} onChange={(e) => setSp({ ...sp, expiryDate: e.target.value })} /></Field>
          <Field label="N° de lot" hint="Facultatif"><Input value={sp.batchNumber} onChange={(e) => setSp({ ...sp, batchNumber: e.target.value })} className="font-mono" /></Field>
          {spBase > 0 && sp.expiryDate && spBase <= spMax && <p className="rounded-xl bg-primary-50 p-3 text-xs text-navy">Résultat : {describeQty(p, qty - spBase)} au {dateFr(lot.expiryDate)} et {describeQty(p, spBase)} au {dateFr(sp.expiryDate)}. À la vente, le lot qui périme le plus tôt part en premier.</p>}
        </>}
      </div>
    </Modal>
  )
}

/** Toutes les péremptions d'un produit, pour les modifier en un endroit. */
export function ExpiryListModal({ productId, onClose }: { productId: string; onClose: () => void }) {
  const s = useStore((x) => x)
  const p = s.products.find((x) => x.id === productId)!
  const [edit, setEdit] = useState<{ id: string; mode: 'edit' | 'split' } | null>(null)
  const lots = s.lots.filter((l) => l.productId === productId && l.status === 'active')
    .map((l) => ({ l, qty: s.balances.filter((b) => b.lotId === l.id).reduce((a, b) => a + b.quantityBase, 0) }))
    .filter((x) => x.qty > 0).sort((a, b) => a.l.expiryDate.localeCompare(b.l.expiryDate))
  return (
    <Modal open onClose={onClose} size="sm" title="Dates de péremption" subtitle={productLabel(p)} footer={<Button variant="secondary" onClick={onClose}>Fermer</Button>}>
      {lots.length === 0 ? <p className="text-sm text-slate-500">Aucun stock pour ce produit. Les dates s'ajoutent avec la facture d'achat (ligne « Péremption »), ou par le Responsable via « Modifier → Stock vendable ».</p> : (
        <ul className="space-y-2">
          {lots.map(({ l, qty }) => (
            <li key={l.id} className="rounded-xl ring-1 ring-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <div><p className="font-semibold text-navy">{dateFr(l.expiryDate)} <Badge tone={isExpired(l) ? 'danger' : daysUntil(l.expiryDate) <= s.settings.expiryAlertDays ? 'warning' : 'success'}>{relativeDays(daysUntil(l.expiryDate))}</Badge></p>
                  <p className="text-xs text-slate-500">{describeQty(p, qty)} · lot {l.batchNumber ?? '—'}</p></div>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEdit({ id: l.id, mode: 'edit' })}>Changer la date</Button>
                <Button size="sm" variant="secondary" icon={CalendarClock} onClick={() => setEdit({ id: l.id, mode: 'split' })}>Une partie a une autre date</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {edit && <LotInfoModal lotId={edit.id} initialMode={edit.mode} onClose={() => setEdit(null)} />}
    </Modal>
  )
}

export type Action = { kind: 'transfer' | 'adjust' | 'return'; lotId: string; locationId: string } | null

export function StockActionModal({ action, onClose }: { action: NonNullable<Action>; onClose: () => void }) {
  const s = useStore((x) => x)
  const lot = s.lots.find((l) => l.id === action.lotId)!
  const p = s.products.find((x) => x.id === lot.productId)!
  const bal = s.balances.find((b) => b.lotId === lot.id && b.locationId === action.locationId)?.quantityBase ?? 0
  const [qty, setQty] = useState('')
  const [to, setTo] = useState(s.locations.find((l) => l.id !== action.locationId)?.id ?? '')
  const [reason, setReason] = useState('')
  const [sign, setSign] = useState<1 | -1>(-1)
  const title = { transfer: 'Transférer du stock', adjust: 'Ajustement manuel', return: 'Retour fournisseur' }[action.kind]
  const submit = () => {
    const n = parseInt(qty) || 0
    const ok = act((d, c) => {
      if (action.kind === 'transfer') transferStock(d, c, { lotId: lot.id, from: action.locationId, to, quantityBase: n })
      if (action.kind === 'adjust') adjustStock(d, c, { lotId: lot.id, locationId: action.locationId, delta: sign * n, reason })
      if (action.kind === 'return') supplierReturn(d, c, { lotId: lot.id, locationId: action.locationId, quantityBase: n, reason })
      return true
    }, { success: 'Opération enregistrée.' })
    if (ok) onClose()
  }
  return (
    <Modal open onClose={onClose} title={title} subtitle={`${productLabel(p)} · lot ${lot.batchNumber ?? '—'} · ${s.locations.find((l) => l.id === action.locationId)?.name} (${bal} u.)`}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button variant={action.kind === 'transfer' ? 'primary' : 'danger'} onClick={submit} disabled={!qty || (action.kind !== 'transfer' && !reason.trim())}>Confirmer</Button></>}>
      <div className="space-y-4">
        {action.kind === 'adjust' && (
          <Tabs value={sign === 1 ? 'plus' : 'minus'} onChange={(v) => setSign(v === 'plus' ? 1 : -1)} items={[{ value: 'minus', label: 'Retirer (casse, perte…)' }, { value: 'plus', label: 'Ajouter (trouvé…)' }]} />
        )}
        <Field label="Quantité (unités canoniques)" hint={qty ? describeQty(p, parseInt(qty) || 0) : `Disponible : ${describeQty(p, bal)}`}><Input type="number" min={1} value={qty} onChange={(e) => setQty(e.target.value)} /></Field>
        {action.kind === 'transfer' && (
          <Field label="Vers l'emplacement"><Select value={to} onChange={(e) => setTo(e.target.value)}>{s.locations.filter((l) => l.id !== action.locationId).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        )}
        {action.kind !== 'transfer' && <Field label="Motif obligatoire"><Textarea value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        {action.kind === 'transfer' && <p className="text-xs text-slate-500">Le transfert crée deux mouvements liés ; le stock global reste inchangé.</p>}
      </div>
    </Modal>
  )
}
