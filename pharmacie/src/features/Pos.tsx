import { findByCode, parseGs1, productCode } from '../domain/gs1'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Camera, Minus, Mic, MicOff, Plus, Printer, ScanBarcode, Search, Share2, ShieldAlert, ShoppingCart, Trash2, Check, WifiOff, X, Lock, Link2, PackagePlus } from 'lucide-react'
import { Badge, Button, Card, Empty, Field, Input, Modal, Select, Textarea, cx } from '../components/ui'
import { CameraScanner } from '../components/CameraScanner'
import { act, getState, toast, useOnline, useStore } from '../data/store'
import { addBarcode, createSale, previewSale, type CartLine } from '../data/services'
import { matchProduct, parseSaleQuery } from '../domain/journalText'
import { ProductForm } from './ProductForm'
import { productLabel, useCan, useMe } from '../data/selectors'
import { UNIT_LABEL, unitTitle, unitWord, normalize, sellableQty, unitPrice, describeQty } from '../domain/rules'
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
  const [unknown, setUnknown] = useState<string | null>(null)
  const [creating, setCreating] = useState<{ name?: string; barcode?: string } | null>(null)
  const [listening, setListening] = useState(false)
  const recRef = useRef<SpeechRec | null>(null)
  const parsed = useMemo(() => parseSaleQuery(q), [q])

  // Produits les plus vendus (30 jours) affichés en premier quand la recherche est vide
  const popularity = useMemo(() => {
    const since = new Date(Date.now() - 30 * 864e5).toISOString()
    const m = new Map<string, number>()
    for (const sale of s.sales) { if (sale.createdAt < since) break; if (sale.status !== 'validated') continue; for (const it of sale.items) m.set(it.productId, (m.get(it.productId) ?? 0) + 1) }
    return m
  }, [s.sales])

  const stockAt = useCallback((pid: string) => sellableQty(pid, s.balances, s.lots, locationId), [s.balances, s.lots, locationId])

  const { results, fuzzy } = useMemo(() => {
    const n = normalize(parsed.text)
    const list = s.products.filter((p) => p.active)
    if (!n) return { fuzzy: false, results: list.slice().sort((a, b) => (popularity.get(b.id) ?? 0) - (popularity.get(a.id) ?? 0) || a.name.localeCompare(b.name)) }
    const words = n.split(/\s+/)
    const exact = list.filter((p) => {
      const hay = normalize(`${p.name} ${p.dosage} ${p.form} ${p.aliases.join(' ')} ${p.barcodes.join(' ')}`)
      return words.every((w) => hay.includes(w))
    })
    if (exact.length || n.length < 3 || /^\d+$/.test(n)) return { fuzzy: false, results: exact }
    // Faute de frappe ou de dictée : propositions les plus proches
    const near = list.map((p) => ({ p, sc: matchProduct([p], parsed.text).score })).filter((x) => x.sc >= 0.4).sort((a, b) => b.sc - a.sc).slice(0, 8).map((x) => x.p)
    return { fuzzy: true, results: near }
  }, [parsed.text, s.products, popularity])

  const preview = useMemo(() => { try { return previewSale(s, cart, locationId) } catch { return [] } }, [s, cart, locationId])
  const total = cart.reduce((a, l) => a + unitPrice(s.products.find((p) => p.id === l.productId)!, l.unit) * l.qty, 0)
  const missing = preview.filter((p) => p.missing > 0)
  const change = Number(received) - total

  const add = useCallback((productId: string, unit?: UnitType, qty = 1) => {
    const p = getState().products.find((x) => x.id === productId)!
    const u = unit && p.units.some((x) => x.unitType === unit) ? unit : (p.units.find((x) => x.isDefaultSaleUnit) ?? p.units[0]).unitType
    setCart((c) => {
      const i = c.findIndex((l) => l.productId === productId && l.unit === u)
      if (i >= 0) return c.map((l, k) => (k === i ? { ...l, qty: l.qty + qty } : l))
      return [...c, { productId, unit: u, qty }]
    })
    return p
  }, [])

  const onCode = useCallback((code: string) => {
    const p = findByCode(getState().products, code)
    if (p) { add(p.id); return `${productLabel(p)} ajouté` }
    setScan(false)
    setUnknown(productCode(code))
    return `Code ${code} inconnu`
  }, [add])

  /** Valide la recherche : code-barres exact, sinon produit unique (avec la quantité tapée ou dictée). */
  const submitQuery = useCallback((text: string) => {
    const st = getState()
    const code = text.trim()
    const exact = code ? findByCode(st.products, code) : undefined
    if (exact) { add(exact.id); setQ(''); return true }
    if (/^\d{6,}$/.test(code) || parseGs1(code)) { setUnknown(productCode(code)); setQ(''); return true }
    return false
  }, [add])

  const dictate = () => {
    if (listening) { recRef.current?.stop(); return }
    const Ctor = (window as unknown as { SpeechRecognition?: SpeechRecCtor; webkitSpeechRecognition?: SpeechRecCtor }).SpeechRecognition
      ?? (window as unknown as { webkitSpeechRecognition?: SpeechRecCtor }).webkitSpeechRecognition
    if (!Ctor) { toast('La dictée n’est pas disponible sur ce navigateur (essayez Chrome).', 'danger'); return }
    const rec = new Ctor()
    rec.lang = 'fr-FR'; rec.interimResults = false; rec.maxAlternatives = 1
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript.replace(/[.?!]$/, '')
      setQ(said)
      const pq = parseSaleQuery(said)
      const n = normalize(pq.text)
      const list = getState().products.filter((p) => p.active && normalize(`${p.name} ${p.dosage} ${p.aliases.join(' ')}`).includes(n))
      const best = list.length === 1 ? { product: list[0], score: 1 } : matchProduct(getState().products, pq.text)
      if (best.product && best.score >= 0.8) { add(best.product.id, pq.unit, pq.qty); toast(`${pq.qty} × ${productLabel(best.product)} ajouté`, 'success'); setQ('') }
    }
    rec.onerror = (e) => { if (e.error === 'not-allowed') toast('Autorisez le micro pour dicter.', 'danger'); else if (e.error === 'network') toast('La dictée a besoin d’Internet.', 'danger') }
    rec.onend = () => setListening(false)
    recRef.current = rec
    setListening(true)
    rec.start()
  }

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
                if (submitQuery(q)) return
                if (results.length === 1 && !fuzzy) { const p = add(results[0].id, parsed.unit, parsed.qty); toast(`${parsed.qty} × ${productLabel(p)} ajouté`, 'success'); setQ('') }
              }}
              placeholder="Nom, code-barres ou « 2 plq paracétamol »…"
              className="w-full h-14 rounded-2xl bg-white pl-12 pr-4 text-base shadow-card ring-1 ring-slate-200 focus:outline-none focus:ring-2 focus:ring-primary" />
          </div>
          <Button size="lg" variant="secondary" className={cx('h-14 px-4', listening && '!bg-red-50 !text-danger ring-red-200 animate-pulse')} onClick={dictate} aria-label="Dicter le produit" title="Dicter (ex. « deux plaquettes de paracétamol »)">{listening ? <MicOff className="size-5" /> : <Mic className="size-5" />}</Button>
          <Button size="lg" variant="secondary" className="h-14 px-4" onClick={() => setScan(true)} aria-label="Scanner avec la caméra" title="Scanner les codes-barres avec la caméra"><Camera className="size-5" /></Button>
        </div>
        {(parsed.qty > 1 || parsed.unit) && parsed.text && (
          <p className="-mt-2 mb-3 text-xs text-primary">Quantité : <b>{parsed.qty}</b>{parsed.unit ? ` ${UNIT_LABEL[parsed.unit].toLowerCase()}${parsed.qty > 1 ? 's' : ''}` : ''} — touchez un produit ou appuyez sur Entrée</p>
        )}
        {fuzzy && results.length > 0 && <p className="-mt-2 mb-3 text-xs text-slate-500">Aucun résultat exact. Vouliez-vous dire :</p>}
        {!q && results.length > 0 && popularity.size > 0 && <p className="-mt-2 mb-3 text-xs text-slate-500">Les plus vendus en premier</p>}
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin -mx-1 px-1 pb-2">
          {results.length === 0 ? (
            <div>
              <Empty icon={ScanBarcode} title={s.products.length === 0 ? 'Aucun produit au catalogue' : 'Aucun produit trouvé'} text={s.products.length === 0 ? 'Ajoutez vos produits (ou importez un tableau Excel) pour commencer à vendre.' : "Vérifiez l'orthographe ou scannez le code-barres."} />
              {can('catalog.edit') && <div className="flex justify-center -mt-4"><Button icon={PackagePlus} onClick={() => setCreating({ name: /^\d{6,}$/.test(q.trim()) ? '' : parsed.text, barcode: /^\d{6,}$/.test(q.trim()) ? q.trim() : undefined })}>{parsed.text && !/^\d{6,}$/.test(q.trim()) ? `Créer « ${parsed.text} »` : 'Nouveau produit'}</Button></div>}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {results.map((p) => {
                const st = stockAt(p.id)
                const elsewhere = st <= 0 ? sellableQty(p.id, s.balances, s.lots) : 0
                const cat = s.categories.find((c) => c.id === p.categoryId)
                const def = (p.units.find((x) => x.isDefaultSaleUnit) ?? p.units[0]).unitType
                const lineIdx = cart.findIndex((l) => l.productId === p.id)
                const inCart = lineIdx >= 0
                const line = cart[lineIdx]
                const tap = () => { add(p.id, parsed.unit, parsed.qty); if (parsed.qty > 1 || parsed.unit) setQ('') }
                const bump = (d: number) => setCart((c) => c.flatMap((x, k) => (k !== lineIdx ? [x] : x.qty + d <= 0 ? [] : [{ ...x, qty: x.qty + d }])))
                return (
                  <div key={p.id} role="button" tabIndex={0} onClick={tap} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); tap() } }}
                    className={cx('group relative cursor-pointer select-none text-left rounded-2xl bg-white p-3.5 shadow-card ring-1 transition hover:-translate-y-0.5 hover:shadow-lift',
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
                        <p className="text-[11px] text-slate-400">/ {unitWord(p, def)}</p>
                      </div>
                      <Badge tone={st <= 0 ? (elsewhere > 0 ? 'warning' : 'danger') : st <= p.threshold ? 'warning' : 'success'}>{st <= 0 ? (elsewhere > 0 ? 'Autre empl.' : 'Rupture') : `${st}`}</Badge>
                    </div>
                    {inCart ? (
                      <div className="mt-2.5 flex items-center justify-between rounded-xl bg-primary-50 ring-1 ring-primary/20" onClick={(e) => e.stopPropagation()}>
                        <button type="button" className="grid size-9 place-items-center text-primary" onClick={() => bump(-1)} aria-label={`Un de moins : ${productLabel(p)}`}>{line.qty <= 1 ? <Trash2 className="size-4" /> : <Minus className="size-4" />}</button>
                        <span className="text-sm font-bold text-navy tabular">{line.qty} <span className="text-[11px] font-normal text-slate-500">{unitWord(p, line.unit, line.qty)}</span></span>
                        <button type="button" className="grid size-9 place-items-center text-primary" onClick={() => bump(1)} aria-label={`Un de plus : ${productLabel(p)}`}><Plus className="size-4" /></button>
                      </div>
                    ) : <span className="absolute right-3 top-3 grid size-7 place-items-center rounded-full bg-primary text-white opacity-0 group-hover:opacity-100 transition"><Plus className="size-4" /></span>}
                  </div>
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
                    <p className="text-xs text-slate-500">{money(unitPrice(p, l.unit))} / {unitWord(p, l.unit)}</p>
                  </div>
                  <p className="font-semibold text-sm tabular text-navy">{money(unitPrice(p, l.unit) * l.qty)}</p>
                  <button onClick={() => setCart((c) => c.filter((_, k) => k !== i))} className="p-1 text-slate-300 hover:text-danger" aria-label="Retirer"><Trash2 className="size-4" /></button>
                </div>
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex rounded-lg bg-slate-100 p-0.5">
                    {p.units.map((u) => (
                      <button key={u.unitType} onClick={() => setCart((c) => c.map((x, k) => (k === i ? { ...x, unit: u.unitType } : x)))}
                        className={cx('px-2 h-7 rounded-md text-xs font-medium', l.unit === u.unitType ? 'bg-white shadow-sm text-navy' : 'text-slate-500')}>
                        {unitTitle(p, u.unitType)}{u.factorToBaseUnit > 1 && <span className="opacity-50"> ×{u.factorToBaseUnit}</span>}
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

      <CameraScanner open={scan} onClose={() => setScan(false)} onCode={onCode} continuous title="Scanner les articles" />
      {unknown && <UnknownCodeModal code={unknown} canEdit={can('catalog.edit')} onClose={() => setUnknown(null)}
        onCreate={() => { setCreating({ barcode: unknown }); setUnknown(null) }}
        onLinked={(pid) => { add(pid); setUnknown(null) }} />}
      {creating && <ProductForm initialName={creating.name} initialBarcode={creating.barcode} onClose={() => setCreating(null)}
        onSaved={(id) => { const p = getState().products.find((x) => x.id === id); setQ(''); if (p && p.salePriceBase > 0) add(id) }} />}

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

interface SpeechRec { lang: string; interimResults: boolean; maxAlternatives: number; start(): void; stop(): void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
type SpeechRecCtor = new () => SpeechRec

/** Code-barres scanné qui n'existe pas encore : créer le produit ou associer le code à un produit existant. */
function UnknownCodeModal({ code, canEdit, onClose, onCreate, onLinked }: { code: string; canEdit: boolean; onClose: () => void; onCreate: () => void; onLinked: (productId: string) => void }) {
  const products = useStore((x) => x.products)
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const words = normalize(q).split(/\s+/).filter(Boolean)
    return products.filter((p) => p.active && words.every((w) => normalize(`${p.name} ${p.dosage} ${p.aliases.join(' ')}`).includes(w))).slice(0, 30)
  }, [q, products])
  return (
    <Modal open onClose={onClose} title="Code-barres inconnu" subtitle={<span className="font-mono">{code}</span>}>
      {!canEdit ? <p className="text-sm text-slate-600">Ce code n'est associé à aucun produit. Cherchez le produit par son nom, et demandez au Responsable d'enregistrer ce code.</p> : (
        <div className="space-y-4">
          <Button className="w-full" icon={PackagePlus} onClick={onCreate}>Créer un nouveau produit avec ce code</Button>
          <div>
            <p className="text-sm font-medium text-slate-700 mb-1.5 flex items-center gap-1.5"><Link2 className="size-4" /> Ou associer le code à un produit existant</p>
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher le produit…" />
            <div className="mt-2 max-h-64 overflow-y-auto scrollbar-thin divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
              {list.map((p) => (
                <button key={p.id} className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => { if (act((d, c) => addBarcode(d, c, p.id, code), { success: `Code associé à ${productLabel(p)}.` }) !== undefined) onLinked(p.id) }}>
                  <span className="font-medium text-navy">{productLabel(p)}</span>{p.barcodes.length > 0 && <span className="ml-2 text-xs text-slate-400">{p.barcodes.length} code(s)</span>}
                </button>
              ))}
              {list.length === 0 && <p className="px-3 py-4 text-sm text-slate-500 text-center">Aucun produit.</p>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

export function ReceiptModal({ sale, onClose, seller }: { sale: Sale | null; onClose: () => void; seller?: string }) {
  const s = useStore((x) => x)
  if (!sale) return null
  const author = seller ?? s.users.find((u) => u.id === sale.createdBy)?.displayName
  const text = [
    `*${s.settings.pharmacyName}*`, `Reçu ${sale.number} — ${dateTimeFr(sale.createdAt)}`, '',
    ...sale.items.map((i) => { const p = s.products.find((x) => x.id === i.productId)!; return `${i.saleQty} ${unitWord(p, i.saleUnit, i.saleQty)} ${productLabel(p)} : ${money(i.lineTotal)}` }),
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

