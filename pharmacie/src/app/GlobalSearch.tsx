import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Boxes, CornerDownLeft, PackagePlus, FileText, Package, Receipt, Search, Truck, type LucideIcon } from 'lucide-react'
import { useStore } from '../data/store'
import { normalize } from '../domain/rules'
import { searchProducts } from '../domain/productMatch'
import { findByCode } from '../domain/gs1'
import { productLabel, useCan, useStockMap } from '../data/selectors'
import { dateFr, money } from '../domain/format'
import { Badge, cx } from '../components/ui'

interface Hit { id: string; group: string; icon: LucideIcon; title: string; sub: string; to: string; badge?: { tone: 'danger' | 'warning' | 'success' | 'neutral'; text: string } }

export function GlobalSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const ref = useRef<HTMLInputElement>(null)
  const nav = useNavigate()
  const s = useStore((x) => x)
  const stock = useStockMap()

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => ref.current?.focus(), 10) } }, [open])

  const hits = useMemo<Hit[]>(() => {
    const n = normalize(q)
    if (!n) return s.products.filter((p) => p.active).slice(0, 6).map((p) => productHit(p.id))
    const words = n.split(/\s+/)
    const match = (hay: string) => { const h = normalize(hay); return words.every((w) => h.includes(w)) }
    const out: Hit[] = []
    const byCode = q.trim().length >= 6 ? findByCode(s.products, q) : undefined
    if (byCode) out.push(productHit(byCode.id))
    for (const p of searchProducts(s.products.filter((x) => !x.deletedAt && x.id !== byCode?.id), q)) out.push(productHit(p.id))
    for (const l of s.lots) {
      if (l.batchNumber && match(l.batchNumber)) {
        const p = s.products.find((x) => x.id === l.productId)
        out.push({ id: l.id, group: 'Lots', icon: Boxes, title: `Lot ${l.batchNumber}`, sub: `${p ? productLabel(p) : ''} · exp. ${dateFr(l.expiryDate)}`, to: `/produits/${l.productId}` })
      }
    }
    for (const sup of s.suppliers) if (match(`${sup.name} ${sup.phone} ${sup.contactName ?? ''}`))
      out.push({ id: sup.id, group: 'Fournisseurs', icon: Truck, title: sup.name, sub: sup.phone, to: `/achats?fournisseur=${sup.id}` })
    for (const inv of s.invoices) if (match(inv.invoiceNumber))
      out.push({ id: inv.id, group: 'Factures', icon: FileText, title: `Facture ${inv.invoiceNumber}`, sub: `${s.suppliers.find((x) => x.id === inv.supplierId)?.name ?? ''} · ${money(inv.total)}`, to: `/achats/${inv.id}` })
    for (const sale of s.sales.slice(0, 2000)) if (match(sale.number))
      out.push({ id: sale.id, group: 'Ventes', icon: Receipt, title: `Vente ${sale.number}`, sub: `${dateFr(sale.createdAt)} · ${money(sale.total)}`, to: `/ventes?id=${sale.id}` })
    return out.slice(0, 40)

    function productHit(id: string): Hit {
      const p = s.products.find((x) => x.id === id)!
      const q = stock.get(id) ?? 0
      return {
        id, group: 'Produits', icon: Package, title: productLabel(p), sub: `${p.form} · ${s.categories.find((c) => c.id === p.categoryId)?.name ?? ''}`, to: `/produits/${id}`,
        badge: !p.active ? { tone: 'neutral', text: 'Inactif' } : q <= 0 ? { tone: 'danger', text: 'Rupture' } : q <= p.threshold ? { tone: 'warning', text: `${q} u.` } : { tone: 'success', text: `${q} u.` },
      }
    }
  }, [q, s, stock])

  const canAdd = useCan()('catalog.edit')
  if (!open) return null
  const go = (h: Hit) => { nav(h.to); onClose() }
  let lastGroup = ''

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-3 sm:pt-[12vh]" role="dialog" aria-modal>
      <div className="absolute inset-0 bg-navy-900/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="anim-pop relative w-full max-w-2xl rounded-3xl bg-white shadow-2xl overflow-hidden">
        <div className="flex items-center gap-3 px-5 h-16 border-b border-slate-100">
          <Search className="size-5 text-primary" />
          <input ref={ref} value={q} onChange={(e) => { setQ(e.target.value); setSel(0) }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((x) => Math.min(hits.length - 1, x + 1)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setSel((x) => Math.max(0, x - 1)) }
              if (e.key === 'Enter' && hits[sel]) go(hits[sel])
            }}
            placeholder="Nom, alias, code-barres, n° de lot, facture, vente…"
            className="flex-1 bg-transparent text-base outline-none placeholder:text-slate-400" />
          <kbd className="text-[11px] rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-500">Échap</kbd>
        </div>
        <div className="max-h-[60vh] overflow-y-auto scrollbar-thin p-2">
          {hits.length === 0 && q.trim() && <div className="py-8 text-center">
            <p className="text-sm text-slate-500">Aucun produit trouvé pour « {q.trim()} »</p>
            {canAdd && <button type="button" onClick={() => { nav(`/produits?nouveau=${encodeURIComponent(q.trim())}`); onClose() }}
              className="mt-3 inline-flex h-10 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-white hover:bg-primary/90"><PackagePlus className="size-4" /> Ajouter « {q.trim()} » au catalogue</button>}
          </div>}
          {hits.map((h, i) => {
            const header = h.group !== lastGroup ? (lastGroup = h.group) : null
            return (
              <div key={h.group + h.id}>
                {header && <p className="px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{header}</p>}
                <button onMouseEnter={() => setSel(i)} onClick={() => go(h)}
                  className={cx('w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition', sel === i ? 'bg-primary-50' : 'hover:bg-slate-50')}>
                  <span className={cx('grid size-9 place-items-center rounded-lg', sel === i ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500')}><h.icon className="size-4" /></span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-navy truncate">{h.title}</span>
                    <span className="block text-xs text-slate-500 truncate">{h.sub}</span>
                  </span>
                  {h.badge && <Badge tone={h.badge.tone}>{h.badge.text}</Badge>}
                  {sel === i && <CornerDownLeft className="size-4 text-primary" />}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
