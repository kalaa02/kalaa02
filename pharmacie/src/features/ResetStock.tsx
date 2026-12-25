import { useState } from 'react'
import { Eraser, X } from 'lucide-react'
import { Button, Field, Input, Modal } from '../components/ui'
import { act, useStore } from '../data/store'
import { resetStock } from '../data/services'
import { productLabel } from '../data/selectors'
import { describeQty } from '../domain/rules'
import { dateFr, money } from '../domain/format'

export interface ResetTarget { all?: boolean; productIds?: string[]; lines?: { lotId: string; locationId: string }[] }

/** Barre affichée quand des lignes sont cochées. */
export function SelectionBar({ count, onReset, onClear, children }: { count: number; onReset?: () => void; onClear: () => void; children?: React.ReactNode }) {
  if (!count) return null
  return (
    <div className="sticky top-2 z-10 mx-4 my-3 flex flex-wrap items-center gap-3 rounded-xl bg-navy px-4 py-2.5 text-white shadow-lift">
      <span className="text-sm font-medium">{count} sélectionné{count > 1 ? 's' : ''}</span>
      {children}
      {onReset && <Button size="sm" variant="danger" icon={Eraser} onClick={onReset}>Remettre le stock à zéro</Button>}
      <button type="button" onClick={onClear} className="ml-auto inline-flex items-center gap-1 text-sm text-white/70 hover:text-white"><X className="size-4" /> Désélectionner</button>
    </div>
  )
}

/** Confirmation : liste exactement les quantités qui vont sortir du stock. */
export function ResetStockModal({ target, onClose, onDone }: { target: ResetTarget; onClose: () => void; onDone: () => void }) {
  const s = useStore((x) => x)
  const [reason, setReason] = useState('')
  const products = new Set(target.productIds ?? [])
  const lines = new Set((target.lines ?? []).map((l) => l.lotId + '|' + l.locationId))
  const [confirmAll, setConfirmAll] = useState('')
  const hit = s.balances.filter((b) => b.quantityBase > 0 && (target.all || products.has(b.productId) || lines.has(b.lotId + '|' + b.locationId)))
  const lot = (id: string) => s.lots.find((l) => l.id === id)
  const value = hit.reduce((a, b) => a + b.quantityBase * (lot(b.lotId)?.purchasePriceBase ?? 0), 0)

  return (
    <Modal open onClose={onClose} title={target.all ? 'Remettre tout le stock à zéro' : 'Remettre à zéro les quantités sélectionnées'}
      subtitle={target.all ? 'Seules les quantités sont effacées : produits, prix, catégories, factures, ventes et historique sont conservés.' : "Seules les lignes ci-dessous sortent du stock. Le reste n'est pas touché."}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Annuler</Button>
        <Button variant="danger" icon={Eraser} disabled={!hit.length || reason.trim().length < 3 || (!!target.all && confirmAll.trim().toUpperCase() !== 'ZERO')}
          onClick={() => { if (act((d, c) => resetStock(d, c, { ...target, reason }), { success: 'Quantités remises à zéro.' }) !== undefined) onDone() }}>
          Remettre {hit.length} ligne{hit.length > 1 ? 's' : ''} à zéro
        </Button>
      </>}>
      {hit.length === 0 ? <p className="text-sm text-slate-500">Les lignes sélectionnées n'ont déjà plus de stock.</p> : (
        <div className="max-h-72 overflow-y-auto rounded-xl ring-1 ring-slate-200 divide-y divide-slate-100 text-sm">
          {hit.map((b) => {
            const p = s.products.find((x) => x.id === b.productId)!
            const l = lot(b.lotId)
            return (
              <div key={b.lotId + b.locationId} className="flex items-center justify-between gap-3 px-3 py-2">
                <div className="min-w-0"><p className="font-medium text-navy truncate">{productLabel(p)}</p>
                  <p className="text-xs text-slate-500">{l && `Pér. ${dateFr(l.expiryDate)}`}{l?.batchNumber && ` · lot ${l.batchNumber}`} · {s.locations.find((x) => x.id === b.locationId)?.name}</p></div>
                <span className="text-right whitespace-nowrap"><b className="text-danger tabular">−{b.quantityBase}</b><span className="block text-xs text-slate-400">{describeQty(p, b.quantityBase)}</span></span>
              </div>
            )
          })}
        </div>
      )}
      {hit.length > 0 && <p className="mt-2 text-xs text-slate-500">Valeur au coût d'achat : {money(value)}. Chaque sortie est enregistrée dans le journal (Ajustement) avec votre nom et le motif.</p>}
      <Field label="Motif (obligatoire)" className="mt-4">
        <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex. erreur d'import, stock recompté, produits cassés…" autoFocus />
      </Field>
      {target.all && hit.length > 0 && (
        <Field label={<>Pour confirmer, tapez <b>ZERO</b></>} className="mt-3">
          <Input value={confirmAll} onChange={(e) => setConfirmAll(e.target.value)} placeholder="ZERO" className="font-mono uppercase" aria-label="Confirmation" />
        </Field>
      )}
    </Modal>
  )
}
