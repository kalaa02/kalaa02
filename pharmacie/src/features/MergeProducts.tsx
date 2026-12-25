// Fusion de produits saisis en double, et suppression de fiches mal saisies (jamais utilisées).
import { useState } from 'react'
import { GitMerge, Trash2 } from 'lucide-react'
import { act, useStore } from '../data/store'
import { deleteProduct, mergeProducts, productUsed } from '../data/services'
import { productLabel, useStockMap } from '../data/selectors'
import { Button, Modal, cx } from '../components/ui'
import { packLabel } from './QuickEdit'

export function MergeProductsModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const s = useStore((x) => x)
  const stock = useStockMap()
  const list = ids.map((id) => s.products.find((p) => p.id === id)).filter((p) => p && !p.deletedAt) as NonNullable<ReturnType<typeof s.products.find>>[]
  // Par défaut, on garde celui qui a le plus d'historique (ventes + stock), puis un prix.
  const score = (id: string) => s.sales.reduce((n, x) => n + x.items.filter((it) => it.productId === id).length, 0) + (stock.get(id) ?? 0) + (s.products.find((p) => p.id === id)!.salePriceBase > 0 ? 1 : 0)
  const [keep, setKeep] = useState(() => [...list].sort((a, b) => score(b.id) - score(a.id))[0]?.id ?? '')
  const kept = list.find((p) => p.id === keep)
  const run = () => {
    const ok = act((d, c) => { for (const p of list) if (p.id !== keep) mergeProducts(d, c, keep, p.id); return true },
      { success: `${list.length - 1} produit(s) fusionné(s) dans « ${kept ? productLabel(kept) : ''} ».` })
    if (ok) onDone()
  }
  return (
    <Modal open title="Fusionner des produits en double" onClose={onClose} size="lg"
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button icon={GitMerge} disabled={list.length < 2 || !keep} onClick={run}>Fusionner dans le produit gardé</Button></>}>
      <p className="text-sm text-slate-600 mb-3">Choisissez le produit à <b>garder</b>. Le stock, les lots, les ventes, les factures et les codes-barres des autres passent sur lui ;
        leurs noms deviennent des noms alternatifs (la recherche les retrouve toujours). Les autres fiches disparaissent de la liste.</p>
      <div className="space-y-2">
        {list.map((p) => (
          <label key={p.id} className={cx('flex items-center gap-3 rounded-xl p-3 ring-1 cursor-pointer', keep === p.id ? 'ring-2 ring-primary bg-primary/5' : 'ring-slate-200')}>
            <input type="radio" name="keep" checked={keep === p.id} onChange={() => setKeep(p.id)} className="accent-primary size-4" />
            <div className="min-w-0 flex-1">
              <p className="font-medium text-navy">{productLabel(p)} {keep === p.id && <span className="ml-1 text-xs font-semibold text-primary">— gardé</span>}</p>
              <p className="text-xs text-slate-500">{p.form} · {packLabel(p, p.units)} · stock {stock.get(p.id) ?? 0} u. · {p.salePriceBase > 0 ? 'prix défini' : 'prix à définir'}{p.barcodes.length ? ` · ${p.barcodes.length} code(s)` : ''}</p>
            </div>
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">La fusion est enregistrée dans le journal. Si les conditionnements diffèrent, les quantités sont converties (ex. boîtes → unités).</p>
    </Modal>
  )
}

export function DeleteProductsModal({ ids, onClose, onDone }: { ids: string[]; onClose: () => void; onDone: () => void }) {
  const s = useStore((x) => x)
  const list = ids.map((id) => s.products.find((p) => p.id === id)).filter((p) => p && !p.deletedAt) as NonNullable<ReturnType<typeof s.products.find>>[]
  const free = list.filter((p) => !productUsed(s, p.id)), used = list.filter((p) => productUsed(s, p.id))
  const run = () => {
    const ok = act((d, c) => { for (const p of free) deleteProduct(d, c, p.id); return true }, { success: `${free.length} produit(s) supprimé(s).` })
    if (ok) onDone()
  }
  return (
    <Modal open title="Supprimer des produits mal saisis" onClose={onClose}
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button variant="danger" icon={Trash2} disabled={!free.length} onClick={run}>Supprimer {free.length || ''}</Button></>}>
      {free.length > 0 && <><p className="text-sm text-slate-600 mb-2">Ces fiches n'ont ni stock ni historique ; elles seront supprimées :</p>
        <ul className="mb-3 list-disc pl-5 text-sm text-navy">{free.map((p) => <li key={p.id}>{productLabel(p)}</li>)}</ul></>}
      {used.length > 0 && <div className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
        <p className="font-medium mb-1">Impossible de supprimer (déjà du stock, des ventes ou des factures) :</p>
        <ul className="list-disc pl-5">{used.map((p) => <li key={p.id}>{productLabel(p)}</li>)}</ul>
        <p className="mt-2">Si c'est un doublon, utilisez <b>Fusionner</b> avec le bon produit. Sinon, désactivez-le depuis sa fiche.</p></div>}
    </Modal>
  )
}
