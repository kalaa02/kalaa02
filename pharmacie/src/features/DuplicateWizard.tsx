// Fusion guidée des doublons : les produits probablement identiques sont présentés deux par deux.
import { useMemo, useState } from 'react'
import { CheckCircle2, GitMerge, SkipForward, Split } from 'lucide-react'
import { Badge, Button, Empty, Modal, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { markDistinct, mergeProducts } from '../data/services'
import { productLabel } from '../data/selectors'
import { describeQty, sellableQty, unitTitle } from '../domain/rules'
import { duplicateGroups } from '../domain/productMatch'
import type { Product } from '../domain/types'

export function DuplicateWizard({ onClose }: { onClose: () => void }) {
  const s = useStore((x) => x)
  const [skipped, setSkipped] = useState<string[]>([])
  const [done, setDone] = useState(0)
  const live = useMemo(() => s.products.filter((p) => !p.deletedAt && p.active), [s.products])
  const groups = useMemo(() => {
    const g = duplicateGroups(live)
    const m = new Map<number, Product[]>()
    for (const p of live) { const n = g.get(p.id); if (n) m.set(n, [...(m.get(n) ?? []), p]) }
    return [...m.values()]
  }, [live])
  const pairKey = (a: Product, b: Product) => [a.id, b.id].sort().join('|')
  // première paire du premier groupe non passée
  const pair = useMemo(() => {
    for (const g of groups) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const a = g[i], b = g[j]
      if (a.distinctFrom?.includes(b.id) || b.distinctFrom?.includes(a.id) || skipped.includes(pairKey(a, b))) continue
      return [a, b] as const
    }
    return null
  }, [groups, skipped])
  const remaining = groups.length

  const keep = (k: Product, d: Product) => { if (act((x, c) => { mergeProducts(x, c, k.id, d.id); return true }, { success: `« ${d.name} » fusionné dans « ${k.name} ».` })) setDone(done + 1) }
  const distinct = (a: Product, b: Product) => { if (act((x, c) => { markDistinct(x, c, [a.id, b.id]); return true }, { success: 'Gardés séparés : ils ne seront plus proposés.' })) setDone(done + 1) }

  return (
    <Modal open onClose={onClose} size="lg" title="Fusion guidée des doublons" subtitle={pair ? `${remaining} groupe(s) restant(s) · ${done} traité(s)` : undefined}
      footer={pair ? <>
        <Button variant="ghost" icon={SkipForward} onClick={() => setSkipped([...skipped, pairKey(pair[0], pair[1])])}>Passer</Button>
        <Button variant="secondary" icon={Split} onClick={() => distinct(pair[0], pair[1])}>Produits différents</Button>
      </> : <Button onClick={onClose}>Fermer</Button>}>
      {!pair ? <Empty icon={CheckCircle2} title="Plus de doublon à examiner" text={done ? `${done} paire(s) traitée(s).` : undefined} /> : (() => {
        const [a, b] = pair
        const sameUnits = a.units.map((u) => `${u.unitType}${u.factorToBaseUnit}`).sort().join() === b.units.map((u) => `${u.unitType}${u.factorToBaseUnit}`).sort().join()
        return (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">Est-ce le même produit ? Choisissez <b>celui à garder</b> : l'autre y est fusionné (stock, historique, factures), et son nom devient un autre nom pour la recherche.</p>
            {!sameUnits && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800 ring-1 ring-amber-200">Conditionnements différents : vérifiez la taille des boîtes. Gardez de préférence celui dont le conditionnement est juste.</p>}
            <div className="grid gap-3 md:grid-cols-2">
              {[a, b].map((p, i) => <ProductSide key={p.id} p={p} other={i === 0 ? b : a} onKeep={() => keep(p, i === 0 ? b : a)} />)}
            </div>
          </div>
        )
      })()}
    </Modal>
  )
}

function ProductSide({ p, other, onKeep }: { p: Product; other: Product; onKeep: () => void }) {
  const s = useStore((x) => x)
  const st = sellableQty(p.id, s.balances, s.lots)
  const def = p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]
  const invCount = s.invoices.filter((i) => i.lines.some((l) => l.productId === p.id)).length
  const units = [...p.units].sort((x, y) => y.factorToBaseUnit - x.factorToBaseUnit).map((u) => `${unitTitle(p, u.unitType)}${u.factorToBaseUnit > 1 ? ` ×${u.factorToBaseUnit}` : ''}`).join(' / ')
  const row = (k: string, v: React.ReactNode, diff = false) => <div className={cx('flex justify-between gap-2 py-1', diff && 'text-amber-700')}><span className="text-slate-500">{k}</span><span className="text-right">{v}</span></div>
  return (
    <div className="flex flex-col rounded-xl p-4 ring-1 ring-slate-200">
      <p className="font-semibold text-navy">{productLabel(p)}</p>
      {p.aliases.length > 0 && <p className="text-xs text-slate-500">aussi : {p.aliases.slice(0, 3).join(' · ')}</p>}
      <div className="mt-2 flex-1 divide-y divide-slate-100 text-sm">
        {row('Forme', p.form || '—', p.form !== other.form)}
        {row('Conditionnement', units)}
        {row('Prix de vente', p.salePriceBase > 0 ? `${Math.round(p.salePriceBase * def.factorToBaseUnit)} FC / ${unitTitle(p, def.unitType).toLowerCase()}` : '—')}
        {row("Prix d'achat", p.purchasePriceBase ? `${Math.round(p.purchasePriceBase)} FC / ${unitTitle(p, 'unit').toLowerCase()}` : '—')}
        {row('Stock', st ? describeQty(p, st) : '0')}
        {row('Dépôt', s.suppliers.find((x) => x.id === p.supplierId)?.name ?? '—')}
        {row('Factures', invCount ? <Badge>{invCount}</Badge> : '0')}
      </div>
      <Button className="mt-3" icon={GitMerge} onClick={onKeep}>Garder celui-ci</Button>
    </div>
  )
}
