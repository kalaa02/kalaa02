import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Minus, Plus, Printer, ScanBarcode, Search, Share2, ShieldAlert, ShoppingCart, Trash2, Check, WifiOff, X, Lock } from 'lucide-react'
import { Badge, Button, Card, Empty, Field, Modal, Select, Textarea, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { act, getState, toast, useOnline, useStore } from '../data/store'
import { createSale, previewSale, type CartLine } from '../data/services'
import { productLabel, useCan, useMe } from '../data/selectors'
import { UNIT_LABEL, normalize, sellableQty, unitPrice, describeQty } from '../domain/rules'
import { dateTimeFr, money, uid } from '../domain/format'
import type { Sale, UnitType } from '../domain/types'

export function Pos() {
  const s = useStore((x) => x)
  const me = useMe()!
  const can = useCan()
  const online = useOnline()
  const [q, setQ] = useState('')
  const [cart, setCart] = useState<CartLine[]>([])
  const [locationId, setLocationId] = useState(s.settings.defaultSaleLocationId)
  const [received, setReceived] = useState('')
  const [scan, setScan] = useState(false)
  const [exception, setException] = useState<{ open: boolean; text: string }>({ open: false, text: '' })
  const [receipt, setReceipt] = useState<Sale | null>(null)
  const [opId, setOpId] = useState(() => uid('op_'))
  const searchRef = useRef<HTMLInputElement>(null)

  const stockAt = useCallback((pid: string) => sellableQty(pid, s.balances, s.lots, locationId), [s.balances, s.lots, locationId])

  const results = useMemo(() => {
    const n = normalize(q)
    const list = s.products.filter((p) => p.active)
    if (!n) return list.slice().sort((a, b) => a.name.localeCompare(b.name))
    const words = n.split(/\s+/)
    return list.filter((p) => {
      const hay = normalize(`${p.name} ${p.dosage} ${p.form} ${p.aliases.join(' ')} ${p.barcodes.join(' ')}`)
      return words.every((w) => hay.includes(w))
    })
  }, [q, s.products])

  const preview = useMemo(() => { try { return previewSale(s, cart, locationId) } catch { return [] } }, [s, cart, locationId])
  const total = cart.reduce((a, l) => a + unitPrice(s.products.find((p) => p.id === l.productId)!, l.unit) * l.qty, 0)
  const missing = preview.filter((p) => p.missing > 0)
  const change = Number(received) - total

  const add = useCallback((productId: string, unit?: UnitType) => {
    const p = getState().products.find((x) => x.id === productId)!
    const u = unit ?? (p.units.find((x) => x.isDefaultSaleUnit) ?? p.units[0]).unitType
    setCart((c) => {
      const i = c.findIndex((l) => l.productId === productId && l.unit === u)
      if (i >= 0) return c.map((l, k) => (k === i ? { ...l, qty: l.qty + 1 } : l))
      return [...c, { productId, unit: u, qty: 1 }]
    })
  }, [])

  const onCode = useCallback((code: string) => {
    const p = getState().products.find((x) => x.barcodes.includes(code.trim()))
    if (p) { add(p.id); toast(`${productLabel(p)} ajouté`, 'success') }
    else toast(`Code « ${code} » inconnu.`, 'danger')
  }, [add])

  // Raccourcis clavier : / pour la recherche, F9 pour valider
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement?.tagName !== 'INPUT') { e.preventDefault(); searchRef.current?.focus() }
      if (e.key === 'F9') { e.preventDefault(); document.getElementById('validate-sale')?.click() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const validate = (justification?: string) => {
    const sale = act((d, ctx) => createSale(d, ctx, { lines: cart, locationId, operationId: opId, exceptionJustification: justification }))
    if (sale) {
      setReceipt(sale)
      setCart([])
      setReceived('')
      setQ('')
      setOpId(uid('op_'))
      setException({ open: false, text: '' })
    }
  }

  const onValidate = () => {
    if (missing.length) {
      if (can('sale.noStock')) setException({ open: true, text: '' })
      else toast('Stock vendable insuffisant. Faites appel au responsable.', 'danger', 'STOCK_INSUFFICIENT')
      return
    }
    validate()
  }

  return (
    <div className="grid lg:grid-cols-[1fr_420px] gap-4 sm:gap-6 lg:h-[calc(100vh-8rem)]">
      {/* Catalogue */}
      <div className="flex flex-col min-h-0">
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-navy">Nouvelle vente</h1>
            <p className="text-sm text-slate-500">Lots sélectionnés automatiquement (FEFO) · <kbd className="text-[11px] bg-slate-100 rounded px-1">/</kbd> rechercher · <kbd className="text-[11px] bg-slate-100 rounded px-1">F9</kbd> valider</p>
          </div>
          <Badge tone={online ? 'success' : 'warning'} dot>{online ? 'En ligne' : 'Hors ligne'}</Badge>
        </div>
        <div className="flex gap-2 mb-4">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 size-5 text-slate-400" />
            <input ref={searchRef} autoFocus value={q} onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return
                const exact = s.products.find((p) => p.barcodes.includes(q.trim()))
                if (exact) { add(exact.id); setQ(''); return }
                if (results.length === 1) { add(results[0].id); setQ('') }
              }}
              placeholder="Scanner (douchette) ou rechercher un produit…"
              className="w-full h-14 rounded-2xl bg-white pl-12 pr-4 text-base shadow-card ring-1 ring-slate-200 focus:outline-none focus:ring-2 focus:ring-primary" />
          </div>
          <Button size="lg" variant="secondary" className="h-14 px-4" onClick={() => setScan(true)} aria-label="Scanner avec la caméra"><Camera className="size-5" /></Button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin -mx-1 px-1 pb-2">
          {results.length === 0 ? <Empty icon={ScanBarcode} title="Aucun produit trouvé" text="Vérifiez l'orthographe ou scannez le code-barres." /> : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {results.map((p) => {
                const st = stockAt(p.id)
                const elsewhere = st <= 0 ? sellableQty(p.id, s.balances, s.lots) : 0
                const cat = s.categories.find((c) => c.id === p.categoryId)
                const def = (p.units.find((x) => x.isDefaultSaleUnit) ?? p.units[0]).unitType
                const inCart = cart.filter((l) => l.productId === p.id).length > 0
                return (
                  <button key={p.id} onClick={() => add(p.id)}
                    className={cx('group relative text-left rounded-2xl bg-white p-3.5 shadow-card ring-1 transition hover:-translate-y-0.5 hover:shadow-lift',
                      inCart ? 'ring-2 ring-primary' : 'ring-slate-900/5', st <= 0 && 'opacity-60')}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="size-2 rounded-full" style={{ background: cat?.color }} />
                      {p.controlled && <Lock className="size-3.5 text-violet-500" />}
                    </div>
                    <p className="mt-2 font-semibold text-navy text-sm leading-tight line-clamp-2 min-h-[2.5em]">{p.name}</p>
                    <p className="text-xs text-slate-500">{p.dosage} · {p.form}</p>
                    <div className="mt-3 flex items-end justify-between gap-1">
                      <div>
                        <p className="text-sm font-bold text-primary tabular">{p.salePriceBase > 0 ? money(unitPrice(p, def)) : <span className="text-warning text-xs">Prix à définir</span>}</p>
                        <p className="text-[11px] text-slate-400">/ {UNIT_LABEL[def].toLowerCase()}</p>
                      </div>
                      <Badge tone={st <= 0 ? (elsewhere > 0 ? 'warning' : 'danger') : st <= p.threshold ? 'warning' : 'success'}>{st <= 0 ? (elsewhere > 0 ? 'Autre empl.' : 'Rupture') : `${st}`}</Badge>
                    </div>
                    <span className="absolute right-3 top-3 grid size-7 place-items-center rounded-full bg-primary text-white opacity-0 group-hover:opacity-100 transition"><Plus className="size-4" /></span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Raccourci panier (mobile) */}
      {cart.length > 0 && (
        <button onClick={() => document.getElementById('cart')?.scrollIntoView({ behavior: 'smooth' })}
          className="lg:hidden fixed z-20 left-4 right-4 bottom-24 flex items-center justify-between rounded-2xl bg-navy text-white px-5 h-14 shadow-2xl anim-fade-up">
          <span className="flex items-center gap-2 font-medium"><ShoppingCart className="size-5" /> Panier · {cart.length}</span>
          <span className="font-bold tabular">{money(total)}</span>
        </button>
      )}

      {/* Panier */}
      <Card id="cart" className="scroll-mt-20 flex flex-col min-h-[480px] lg:min-h-0 overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <ShoppingCart className="size-5 text-primary" />
            <h2 className="font-semibold text-navy">Panier</h2>
            {cart.length > 0 && <Badge tone="primary">{cart.length}</Badge>}
          </div>
          <Select value={locationId} onChange={(e) => setLocationId(e.target.value)} className="!w-auto h-9 text-xs">
            {s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Select>
        </div>
        <div className="flex-1 overflow-y-auto scrollbar-thin px-3 py-2">
          {cart.length === 0 ? <Empty icon={ShoppingCart} title="Panier vide" text="Touchez un produit ou scannez son code-barres." /> : cart.map((l, i) => {
            const p = s.products.find((x) => x.id === l.productId)!
            const pv = preview[i]
            return (
              <div key={l.productId + l.unit} className="anim-fade-up rounded-xl px-2 py-3 border-b border-slate-100 last:border-0">
                <div className="flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="font-medium text-sm text-navy truncate">{productLabel(p)}</p>
                    <p className="text-xs text-slate-500">{money(unitPrice(p, l.unit))} / {UNIT_LABEL[l.unit].toLowerCase()}</p>
                  </div>
                  <p className="font-semibold text-sm tabular text-navy">{money(unitPrice(p, l.unit) * l.qty)}</p>
                  <button onClick={() => setCart((c) => c.filter((_, k) => k !== i))} className="p-1 text-slate-300 hover:text-danger" aria-label="Retirer"><Trash2 className="size-4" /></button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex rounded-lg bg-slate-100 p-0.5">
                    {p.units.map((u) => (
                      <button key={u.unitType} onClick={() => setCart((c) => c.map((x, k) => (k === i ? { ...x, unit: u.unitType } : x)))}
                        className={cx('px-2 h-7 rounded-md text-xs font-medium', l.unit === u.unitType ? 'bg-white shadow-sm text-navy' : 'text-slate-500')}>
                        {UNIT_LABEL[u.unitType]}{u.factorToBaseUnit > 1 && <span className="opacity-50"> ×{u.factorToBaseUnit}</span>}
                      </button>
                    ))}
                  </div>
                  <div className="ml-auto flex items-center rounded-lg ring-1 ring-slate-200">
                    <button className="grid size-8 place-items-center text-slate-500 hover:text-navy" onClick={() => setCart((c) => c.map((x, k) => (k === i ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))} aria-label="Moins"><Minus className="size-3.5" /></button>
                    <input value={l.qty} inputMode="numeric" onChange={(e) => { const v = parseInt(e.target.value) || 1; setCart((c) => c.map((x, k) => (k === i ? { ...x, qty: Math.max(1, v) } : x))) }}
                      className="w-10 text-center text-sm font-semibold tabular outline-none bg-transparent" aria-label="Quantité" />
                    <button className="grid size-8 place-items-center text-slate-500 hover:text-navy" onClick={() => setCart((c) => c.map((x, k) => (k === i ? { ...x, qty: x.qty + 1 } : x)))} aria-label="Plus"><Plus className="size-3.5" /></button>
                  </div>
                </div>
                {pv && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {pv.allocations.map((a) => {
                      const lot = s.lots.find((x) => x.id === a.lotId)
                      return <span key={a.lotId} className="text-[11px] rounded-md bg-primary-50 text-primary-700 px-1.5 py-0.5">Lot {lot?.batchNumber ?? '—'} · {a.quantityBase} u. · exp. {lot?.expiryDate.slice(5).split('-').reverse().join('/')}/{lot?.expiryDate.slice(2, 4)}</span>
                    })}
                    {pv.missing > 0 && <span className="text-[11px] rounded-md bg-red-50 text-danger px-1.5 py-0.5 font-medium">Manque {describeQty(p, pv.missing)}</span>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
        <div className="border-t border-slate-100 bg-slate-50/70 p-5 space-y-3">
          {missing.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-red-50 ring-1 ring-red-100 px-3 py-2 text-xs text-danger">
              <ShieldAlert className="size-4 shrink-0" />
              {can('sale.noStock') ? 'Stock insuffisant : la validation demandera une justification (exception responsable).' : 'Stock insuffisant : retirez la ligne ou faites appel au responsable.'}
            </div>
          )}
          <div className="flex items-center gap-2">
            <label className="text-sm text-slate-600 flex-1">Montant reçu</label>
            <input value={received} onChange={(e) => setReceived(e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="0"
              className="w-36 h-9 rounded-lg bg-white px-3 text-right text-sm font-semibold tabular ring-1 ring-slate-200 focus:outline-none focus:ring-2 focus:ring-primary" />
          </div>
          {received && <div className="flex justify-between text-sm"><span className="text-slate-600">Rendu monnaie</span><span className={cx('font-semibold tabular', change < 0 ? 'text-danger' : 'text-success')}>{money(change)}</span></div>}
          <div className="flex items-end justify-between pt-1">
            <span className="text-sm font-medium text-slate-500">TOTAL</span>
            <span className="text-3xl font-bold tracking-tight text-navy tabular">{money(total)}</span>
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <Button variant="secondary" size="lg" onClick={() => setCart([])} disabled={!cart.length} aria-label="Annuler"><X className="size-5" /></Button>
            <Button id="validate-sale" size="lg" onClick={onValidate} disabled={!cart.length} icon={Check} variant={missing.length && can('sale.noStock') ? 'danger' : 'primary'}>
              {missing.length && can('sale.noStock') ? 'Vendre sans stock…' : 'Valider la vente'}
            </Button>
          </div>
          {!online && <p className="text-xs text-amber-700 flex items-center gap-1.5"><WifiOff className="size-3.5" /> La vente sera mise en file et synchronisée automatiquement.</p>}
        </div>
      </Card>

      <CameraScanner open={scan} onClose={() => setScan(false)} onCode={onCode} />

      <Modal open={exception.open} onClose={() => setException({ open: false, text: '' })} title="Vente sans stock" subtitle="Exception réservée au responsable — tracée dans le journal d'audit."
        footer={<><Button variant="secondary" onClick={() => setException({ open: false, text: '' })}>Annuler</Button><Button variant="danger" disabled={!exception.text.trim()} onClick={() => validate(exception.text)}>Autoriser et valider</Button></>}>
        <ul className="mb-4 space-y-1 text-sm">
          {missing.map((m) => <li key={m.product.id} className="flex justify-between"><span>{productLabel(m.product)}</span><span className="text-danger font-medium">manque {describeQty(m.product, m.missing)}</span></li>)}
        </ul>
        <Field label="Justification obligatoire"><Textarea value={exception.text} onChange={(e) => setException((x) => ({ ...x, text: e.target.value }))} placeholder="Ex. : stock physique présent, réception non encore saisie" /></Field>
      </Modal>

      <ReceiptModal sale={receipt} onClose={() => { setReceipt(null); searchRef.current?.focus() }} seller={me.displayName} />
    </div>
  )
}

export function ReceiptModal({ sale, onClose, seller }: { sale: Sale | null; onClose: () => void; seller?: string }) {
  const s = useStore((x) => x)
  if (!sale) return null
  const author = seller ?? s.users.find((u) => u.id === sale.createdBy)?.displayName
  const text = [
    `*${s.settings.pharmacyName}*`, `Reçu ${sale.number} — ${dateTimeFr(sale.createdAt)}`, '',
    ...sale.items.map((i) => { const p = s.products.find((x) => x.id === i.productId)!; return `${i.saleQty} ${UNIT_LABEL[i.saleUnit].toLowerCase()} ${productLabel(p)} : ${money(i.lineTotal)}` }),
    '', `*TOTAL : ${money(sale.total)}*`, `Servi par ${author}`,
  ].join('\n')
  return (
    <Modal open onClose={onClose} title={sale.reversalOf ? 'Contre-opération' : 'Vente validée'} size="sm"
      footer={<>
        <Button variant="secondary" icon={Share2} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank')}>WhatsApp</Button>
        <Button variant="secondary" icon={Printer} onClick={() => window.print()}>Imprimer</Button>
        <Button onClick={onClose} data-autofocus>Nouvelle vente</Button>
      </>}>
      <div className="print-area">
        <div className="flex flex-col items-center text-center mb-4 no-print">
          <span className="grid size-14 place-items-center rounded-full bg-emerald-50 text-success ring-8 ring-emerald-50/50 mb-2"><Check className="size-7" strokeWidth={3} /></span>
          {sale.offline && <Badge tone="warning"><WifiOff className="size-3" /> enregistrée hors ligne</Badge>}
        </div>
        <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-4 font-mono text-[13px]">
          <p className="text-center font-bold font-sans text-navy">{s.settings.pharmacyName}</p>
          <p className="text-center text-xs text-slate-500 font-sans">{s.settings.address} · {s.settings.phone}</p>
          <div className="my-3 border-t border-dashed border-slate-300" />
          <p className="flex justify-between text-xs text-slate-500"><span>{sale.number}</span><span>{dateTimeFr(sale.createdAt)}</span></p>
          <div className="my-3 border-t border-dashed border-slate-300" />
          {sale.items.map((i, k) => {
            const p = s.products.find((x) => x.id === i.productId)!
            return (
              <div key={k} className="mb-1.5">
                <p className="text-slate-800">{productLabel(p)}</p>
                <p className="flex justify-between text-slate-500"><span>{i.saleQty} × {money(i.unitPrice)} ({UNIT_LABEL[i.saleUnit].toLowerCase()})</span><span className="text-slate-800">{money(i.lineTotal)}</span></p>
              </div>
            )
          })}
          <div className="my-3 border-t border-dashed border-slate-300" />
          <p className="flex justify-between font-bold text-base text-navy"><span>TOTAL</span><span>{money(sale.total)}</span></p>
          <p className="mt-3 text-center text-xs text-slate-500 font-sans">Servi par {author} · Merci de votre visite</p>
        </div>
      </div>
    </Modal>
  )
}

