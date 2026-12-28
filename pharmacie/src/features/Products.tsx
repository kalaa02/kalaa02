import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ProductForm, productDraft } from './ProductForm'
import { Camera, Check, Download, Eraser, FileSpreadsheet, GitMerge, ImagePlus, Lock, Package, PencilLine, Plus, Search, Tags, Trash2 } from 'lucide-react'
import { CategoryCell, DiscountCell, ExpiryCell, FormCell, PackCell, PriceCell, PurchaseCell, StockCell } from './QuickEdit'
import { DeleteProductsModal, MergeProductsModal } from './MergeProducts'
import { CatalogSettings } from './CatalogSettings'
import { TableImport } from './TableImport'
import { ResetStockModal, SelectionBar } from './ResetStock'
import { CameraScanner } from '../components/CameraScanner'
import { findByCode } from '../domain/gs1'
import { act, getState, toast } from '../data/store'
import { setProductPhoto } from '../data/services'
import { shrinkPhoto } from '../domain/productAssist'
import { PhotoCapture } from '../components/PhotoCapture'
import { OVERSTOCK_FACTOR, stockLevel } from '../domain/urgency'
import { Badge, Button, Card, UrgencyBadge, UrgencyLegend, cx, Empty, Input, PageHeader, Progress, Select, Table, Tabs } from '../components/ui'
import { useStore } from '../data/store'
import { productLabel, useCan, usePurchaseCosts, useStockMap } from '../data/selectors'
import { duplicateGroups, searchScore } from '../domain/productMatch'
import { DuplicateWizard } from './DuplicateWizard'
import { unitTitle, unitWord, describeQty, normalize, unitPrice, discountUnitPrice, todayISO } from '../domain/rules'
import { money } from '../domain/format'
import type { Product } from '../domain/types'
import { downloadBlob } from '../utils/export'
import { lastUpdateMap, stockWorkbook } from '../data/stockExport'
import { dateTimeFr } from '../domain/format'

type Filter = 'all' | 'perime' | 'rupture' | 'peremption' | 'seuil' | 'bientot' | 'surstock' | 'controle' | 'inactif' | 'doublons'

/** Fichier « État du stock » (Excel), partagé sur l'APK, téléchargé sur ordinateur. */
export async function exportStock(s: ReturnType<typeof getState>) {
  try { downloadBlob(`etat_du_stock_${new Date().toISOString().slice(0, 10)}.xlsx`, await stockWorkbook(s), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') }
  catch (e) { console.error(e); toast('Création du fichier impossible.', 'danger') }
}

export function Products() {
  const s = useStore((x) => x)
  const can = useCan()
  const nav = useNavigate()
  const stock = useStockMap()
  const costs = usePurchaseCosts()
  const [params, setParams] = useSearchParams()
  const [q, setQ] = useState('')
  const [cat, setCat] = useState('')
  const [depot, setDepot] = useState('')
  const [filter, setFilter] = useState<Filter>((params.get('filtre') as Filter) ?? 'all')
  // fiche « nouveau produit » interrompue (Android a fermé l'application) : rouverte au retour
  const [editing, setEditing] = useState<Product | 'new' | null>(() => (productDraft() && can('catalog.edit') ? 'new' : null))
  const [importing, setImporting] = useState(false)
  const [catalog, setCatalog] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [newCode, setNewCode] = useState<string | undefined>()
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [resetting, setResetting] = useState<false | 'sel' | 'all'>(false)
  const canReset = can('stock.adjust')
  const canCatalog = can('catalog.edit')
  const canSelect = canReset || canCatalog
  const [merging, setMerging] = useState(false)
  const [wizard, setWizard] = useState(false)
  const [photoFor, setPhotoFor] = useState<Product | null>(null)
  const [newName, setNewName] = useState<string | undefined>()
  const [deleting, setDeleting] = useState(false)
  const canQuick = can('catalog.edit') || can('stock.adjust') || can('lot.edit')
  // Mode « Modifier dans la liste » : mémorisé sur cet appareil, désactivé par défaut (pas de changement par erreur).
  const [quick, setQuickRaw] = useState(() => localStorage.getItem('pharmaflow.quickEdit') === '1')
  const setQuick = (v: boolean) => { setQuickRaw(v); localStorage.setItem('pharmaflow.quickEdit', v ? '1' : '0') }
  const editMode = quick && canQuick
  const [pendingExpiry, setPendingExpiry] = useState<Record<string, string>>({})
  // Recherche sans résultat : « Ajouter … » ouvre la fiche avec le nom (ou le code-barres) tapé
  const addFromSearch = (text: string) => {
    const t = text.trim(), code = /^\d{6,}$/.test(t)
    setNewCode(code ? t : undefined); setNewName(code ? undefined : t); setEditing('new')
  }
  // arrivée depuis la recherche globale : /produits?nouveau=<nom>
  useEffect(() => {
    const n = params.get('nouveau')
    if (n !== null && canCatalog) { addFromSearch(n); setParams((p) => { p.delete('nouveau'); return p }, { replace: true }) }
  }, [params]) // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n) }

  const live = useMemo(() => s.products.filter((p) => !p.deletedAt), [s.products])
  // dernière mise à jour : fiche, stock ou vente de chaque produit
  const lastUp = useMemo(() => lastUpdateMap(s), [s.products, s.movements]) // eslint-disable-line react-hooks/exhaustive-deps
  const lastAll = useMemo(() => [...lastUp.values()].reduce((a, x) => (x > a ? x : a), ''), [lastUp])
  // Lots encore en stock : périmés (rouge) ou qui périment bientôt (orange), par produit
  const lotState = useMemo(() => {
    const today = todayISO(), limit = todayISO(new Date(Date.now() + s.settings.expiryAlertDays * 86400000))
    const qty = new Map<string, number>()
    for (const b of s.balances) if (b.quantityBase > 0) qty.set(b.lotId, (qty.get(b.lotId) ?? 0) + b.quantityBase)
    const m = new Map<string, { expired: number; soon: number }>()
    for (const l of s.lots) {
      if (l.status !== 'active' || !qty.get(l.id)) continue
      const e = m.get(l.productId) ?? { expired: 0, soon: 0 }
      if (l.expiryDate < today) e.expired += 1; else if (l.expiryDate <= limit) e.soon += 1
      m.set(l.productId, e)
    }
    return m
  }, [s.lots, s.balances, s.settings.expiryAlertDays])
  // doublons probables : même produit écrit autrement (à vérifier puis fusionner)
  const dupGroup = useMemo(() => duplicateGroups(live.filter((p) => p.active)), [live])
  const counts = useMemo(() => ({
    doublons: dupGroup.size,
    all: live.filter((p) => p.active).length,
    perime: live.filter((p) => p.active && (lotState.get(p.id)?.expired ?? 0) > 0).length,
    peremption: live.filter((p) => p.active && (lotState.get(p.id)?.soon ?? 0) > 0).length,
    rupture: live.filter((p) => p.active && (stock.get(p.id) ?? 0) <= 0).length,
    seuil: live.filter((p) => p.active && (stock.get(p.id) ?? 0) > 0 && (stock.get(p.id) ?? 0) <= p.threshold).length,
    bientot: live.filter((p) => p.active && stockLevel(stock.get(p.id) ?? 0, p.threshold) === 'near_low').length,
    surstock: live.filter((p) => p.active && stockLevel(stock.get(p.id) ?? 0, p.threshold) === 'overstock').length,
    controle: live.filter((p) => p.controlled).length,
    inactif: live.filter((p) => !p.active).length,
  }), [live, stock, lotState, dupGroup])

  const list = useMemo(() => {
    const query = q.trim()
    const score = new Map<string, number>()
    return live.filter((p) => {
      const st = stock.get(p.id) ?? 0
      if (filter === 'inactif' ? p.active : !p.active) return false
      if (filter === 'rupture' && st > 0) return false
      if (filter === 'seuil' && !(st > 0 && st <= p.threshold)) return false
      if (filter === 'bientot' && stockLevel(st, p.threshold) !== 'near_low') return false
      if (filter === 'surstock' && stockLevel(st, p.threshold) !== 'overstock') return false
      if (filter === 'controle' && !p.controlled) return false
      if (filter === 'doublons' && !dupGroup.has(p.id)) return false
      if (filter === 'perime' && !lotState.get(p.id)?.expired) return false
      if (filter === 'peremption' && !lotState.get(p.id)?.soon) return false
      if (cat && p.categoryId !== cat) return false
      if (depot && p.supplierId !== depot) return false
      if (!query) return true
      // recherche intelligente : abréviations, fautes, dosage écrit autrement, principe actif, autres noms
      const sc = searchScore(p, query)
      if (sc > 0) score.set(p.id, sc)
      return sc > 0
    }).sort((a, b) => (filter === 'doublons' ? (dupGroup.get(a.id) ?? 0) - (dupGroup.get(b.id) ?? 0) : 0) || (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0) || a.name.localeCompare(b.name))
  }, [live, stock, q, cat, depot, filter, lotState, dupGroup])

  return (
    <div>
      <PageHeader title="Produits" subtitle={`${counts.all} produits actifs au catalogue${lastAll ? ` · dernière mise à jour le ${dateTimeFr(lastAll)}` : ''}`} icon={Package}
        actions={<>
          <Button variant="secondary" icon={Download} onClick={() => void exportStock(getState())} title="Fichier Excel : quantités, forme à la vente, PAU, PAT, PVU, PVT, expiration, catégorie, observation, dernière mise à jour">État du stock (Excel)</Button>
          {canReset && <Button variant="secondary" icon={Eraser} onClick={() => setResetting('all')}>Tout le stock à zéro</Button>}
          {can('catalog.edit') && <Button variant="secondary" icon={Tags} onClick={() => setCatalog(true)}>Catégories & conditionnements</Button>}
          {can('catalog.edit') && <Button variant="secondary" icon={FileSpreadsheet} onClick={() => setImporting(true)}>Importer Excel</Button>}
          <Button variant="secondary" icon={Camera} onClick={() => setScanning(true)}>Scanner</Button>
          {canQuick && <Button variant={editMode ? 'primary' : 'secondary'} icon={editMode ? Check : PencilLine} onClick={() => setQuick(!editMode)}
            title="Modifier catégorie, prix, péremption et stock directement dans la liste">{editMode ? 'Terminer les modifications' : 'Modifier dans la liste'}</Button>}
          {can('catalog.edit') && <Button icon={Plus} onClick={() => { setNewCode(undefined); setNewName(undefined); setEditing('new') }}>Nouveau produit</Button>}
        </>} />
      <Card>
        <div className="flex flex-col lg:flex-row gap-3 p-4 border-b border-slate-100">
          <Tabs value={filter} onChange={(v) => setFilter(v as Filter)} items={[
            { value: 'all', label: 'Tous', count: counts.all },
            { value: 'perime', label: 'Périmés', count: counts.perime },
            { value: 'rupture', label: 'Ruptures', count: counts.rupture },
            { value: 'peremption', label: 'Péremption proche', count: counts.peremption },
            { value: 'seuil', label: 'Sous seuil', count: counts.seuil },
            { value: 'bientot', label: 'Bientôt au seuil', count: counts.bientot },
            { value: 'surstock', label: 'Surstock', count: counts.surstock },
            { value: 'controle', label: 'Contrôlés', count: counts.controle },
            { value: 'inactif', label: 'Inactifs', count: counts.inactif },
            ...(counts.doublons ? [{ value: 'doublons', label: 'Doublons ?', count: counts.doublons }] : []),
          ]} />
          <div className="flex gap-2 lg:ml-auto">
            <div className="relative flex-1 lg:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nom, principe actif, code…" className="pl-9" />
            </div>
            <Select value={cat} onChange={(e) => setCat(e.target.value)} className="!w-auto">
              <option value="">Catégories</option>
              {s.categories.filter((c) => !c.archived).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
            {s.products.some((p) => p.supplierId) && <Select value={depot} onChange={(e) => setDepot(e.target.value)} className="!w-auto" aria-label="Dépôt">
              <option value="">Dépôts</option>
              {s.suppliers.filter((x) => s.products.some((p) => p.supplierId === x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>}
          </div>
        </div>
        <UrgencyLegend className="px-4 py-2 border-b border-slate-100" />
        {filter === 'doublons' && canCatalog && <div className="flex flex-wrap items-center gap-3 border-b border-amber-100 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <span>Produits qui semblent identiques (écrits autrement). Examinez-les deux par deux :</span>
          <Button size="sm" icon={GitMerge} onClick={() => setWizard(true)}>Fusion guidée</Button></div>}
        {editMode && <p className="px-4 py-2.5 text-sm bg-amber-50 text-amber-800 border-b border-amber-100">
          Modification rapide : chaque case est enregistrée quand vous la quittez (ou avec Entrée) ; Échap annule. Un changement de stock crée un ajustement visible dans l'historique.
          Pour un produit sans lot, choisissez d'abord la péremption, puis tapez le stock.</p>}
        {list.length === 0 ? <div className="pb-8">
          <Empty icon={Package} title={q.trim() ? `Aucun produit trouvé pour « ${q.trim()} »` : 'Aucun produit'} text={q.trim() ? "Vérifiez l'orthographe, ou ajoutez-le au catalogue." : 'Modifiez les filtres ou créez un produit.'} />
          {q.trim() && canCatalog && <div className="-mt-4 flex justify-center"><Button icon={Plus} onClick={() => addFromSearch(q)}>Ajouter « {q.trim()} »</Button></div>}
        </div> : (
          <>
          {canSelect && <SelectionBar count={sel.size} onReset={canReset ? () => setResetting('sel') : undefined} onClear={() => setSel(new Set())}>
            {canCatalog && <Button size="sm" variant="secondary" icon={GitMerge} disabled={sel.size < 2} title={sel.size < 2 ? 'Cochez au moins deux produits identiques' : undefined} onClick={() => setMerging(true)}>Fusionner</Button>}
            {canCatalog && <Button size="sm" variant="secondary" icon={Trash2} onClick={() => setDeleting(true)}>Supprimer</Button>}
          </SelectionBar>}
          <Table className={editMode ? '[&_td]:!px-2 [&_th]:!px-2 [&_td]:!py-2' : undefined} head={[...(canSelect ? [<input key="all" type="checkbox" className="size-4 accent-primary align-middle" aria-label="Tout sélectionner"
            checked={list.length > 0 && list.every((p) => sel.has(p.id))}
            onChange={(e) => setSel(e.target.checked ? new Set([...sel, ...list.map((p) => p.id)]) : new Set([...sel].filter((id) => !list.some((p) => p.id === id))))} />] : []), 'Produit', ...(editMode ? ['Forme', 'Conditionnement'] : []), 'Catégorie', 'Prix', ...(editMode ? ['Prix au rabais'] : []), 'Prix d’achat · marge', ...(editMode ? ['Péremption'] : []), 'Stock vendable', 'Statut']}>
            {list.map((p) => {
              const st = stock.get(p.id) ?? 0
              const c = s.categories.find((x) => x.id === p.categoryId)
              const def = (p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]).unitType
              const level = stockLevel(st, p.threshold)
              const tone = ({ out_of_stock: 'purple', low_stock: 'yellow', near_low: 'lime', overstock: 'indigo' } as const)[level as 'out_of_stock'] ?? 'success'
              const ls = lotState.get(p.id)
              return (
                <tr key={p.id} className={cx('hover:bg-slate-50', !editMode && 'cursor-pointer')} onClick={() => { if (!editMode) nav(`/produits/${p.id}`) }}>
                  {canSelect && <td className="pl-4 pr-0 py-3 w-8" onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" className="size-4 accent-primary" aria-label={`Sélectionner ${productLabel(p)}`} checked={sel.has(p.id)} onChange={() => toggle(p.id)} /></td>}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {p.photo ? <img src={p.photo} alt="" className="size-10 rounded-xl object-cover shrink-0 ring-1 ring-slate-200" />
                        : canCatalog ? <button type="button" onClick={(e) => { e.stopPropagation(); setPhotoFor(p) }} title="Ajouter une photo" aria-label={`Ajouter une photo de ${productLabel(p)}`}
                            className="grid size-10 shrink-0 place-items-center rounded-xl border border-dashed border-primary/40 bg-primary-50/60 text-primary hover:bg-primary-50"><ImagePlus className="size-4" /><span className="sr-only">Ajouter une photo</span></button>
                        : <span className="grid size-10 place-items-center rounded-xl text-white font-bold text-sm shrink-0" style={{ background: `linear-gradient(135deg, ${c?.color ?? '#16697A'}, #12344D)` }}>{p.name[0]}</span>}
                      <div className="min-w-0">
                        <p className={cx('font-medium text-navy flex items-center gap-1.5', editMode && 'hover:underline cursor-pointer')} onClick={() => { if (editMode) nav(`/produits/${p.id}`) }}>{productLabel(p)} {p.controlled && <Lock className="size-3.5 text-violet-500" />}</p>
                        {!editMode && p.activeIngredient && normalize(p.activeIngredient) !== normalize(p.name) && <p className="text-xs text-violet-700">{p.activeIngredient}</p>}
                        {!editMode && lastUp.get(p.id) && <p className="text-[11px] text-slate-400">Mis à jour le {dateTimeFr(lastUp.get(p.id)!)}</p>}
                        {!editMode && <p className="text-xs text-slate-500">{p.form} · {p.units.map((u) => `${unitTitle(p, u.unitType)}${u.factorToBaseUnit > 1 ? ' ×' + u.factorToBaseUnit : ''}`).join(' / ')}</p>}
                      </div>
                    </div>
                  </td>
                  {editMode && <td className="px-4 py-3"><FormCell s={s} p={p} editable={canCatalog} /></td>}
                  {editMode && <td className="px-4 py-3"><PackCell s={s} p={p} editable={canCatalog} onOther={() => setEditing(p)} onManage={() => setCatalog(true)} /></td>}
                  <td className="px-4 py-3"><CategoryCell s={s} p={p} editable={editMode && can('catalog.edit')} onManage={() => setCatalog(true)} /></td>
                  <td className="px-4 py-3 tabular whitespace-nowrap">{editMode ? <PriceCell p={p} unit={def} editable={can('catalog.edit')} /> : p.salePriceBase > 0 ? <><span className="font-semibold text-navy">{money(unitPrice(p, def))}</span><span className="text-xs text-slate-400"> /{unitWord(p, def)}</span>
                    {discountUnitPrice(p, def) > 0 && <span className="block text-xs text-amber-700">rabais {money(discountUnitPrice(p, def))}</span>}</> : <Badge tone="warning">Prix à définir</Badge>}</td>
                  {editMode && <td className="px-4 py-3"><DiscountCell p={p} unit={def} editable={can('catalog.edit')} /></td>}
                  <td className="px-4 py-3"><PurchaseCell p={p} unit={def} cost={costs.get(p.id) ?? 0} editable={editMode && can('catalog.edit')} /></td>
                  {editMode && <td className="px-4 py-3"><ExpiryCell s={s} p={p} editable={can('lot.edit') || can('stock.adjust')} pending={pendingExpiry[p.id] ?? ''}
                    setPending={(v) => setPendingExpiry((x) => ({ ...x, [p.id]: v }))} onOpen={() => nav(`/produits/${p.id}`)} /></td>}
                  <td className={cx('px-4 py-3', !editMode && 'w-56')}>
                    {editMode && can('stock.adjust') ? <StockCell s={s} p={p} qty={st} editable pending={pendingExpiry[p.id] ?? ''} onOpen={() => nav(`/produits/${p.id}`)} /> : <>
                    <div className="flex justify-between text-xs mb-1"><span className="font-semibold text-navy tabular">{st} u.</span><span className="text-slate-400">{describeQty(p, st)}</span></div>
                    <Progress value={(st / Math.max(1, p.threshold * OVERSTOCK_FACTOR)) * 100} tone={tone} /></>}
                  </td>
                  <td className="px-4 py-3"><div className="flex flex-col items-start gap-1">
                    {ls?.expired ? <UrgencyBadge kind="expired">Périmé{ls.expired > 1 ? ` · ${ls.expired} lots` : ''}</UrgencyBadge> : null}
                    <UrgencyBadge kind={level} />
                    {ls?.soon ? <UrgencyBadge kind="expiry">Péremption proche{ls.soon > 1 ? ` · ${ls.soon} lots` : ''}</UrgencyBadge> : null}
                  </div></td>
                </tr>
              )
            })}
          </Table>
          </>
        )}
      </Card>
      <CameraScanner open={scanning} title="Scanner un produit" onClose={() => setScanning(false)} onCode={(c) => {
        const p = findByCode(getState().products, c)
        if (p) { nav(`/produits/${p.id}`); return }
        if (can('catalog.edit')) { setNewCode(c); setEditing('new'); toast('Code inconnu : nouvelle fiche produit.', 'info') }
        else toast("Ce code n'est associé à aucun produit.", 'danger')
      }} />
      {resetting && <ResetStockModal target={resetting === 'all' ? { all: true } : { productIds: [...sel] }} onClose={() => setResetting(false)} onDone={() => { setResetting(false); setSel(new Set()) }} />}
      {wizard && <DuplicateWizard onClose={() => setWizard(false)} />}
      <PhotoCapture open={!!photoFor} title={photoFor ? `Photo : ${productLabel(photoFor)}` : ''} onClose={() => setPhotoFor(null)}
        onPhoto={async (b) => { const id = photoFor!.id; try { const ph = await shrinkPhoto(b); act((d, c) => setProductPhoto(d, c, id, ph), { success: 'Photo ajoutée.' }) } catch { toast('Photo illisible.', 'danger') } }} />
      {merging && <MergeProductsModal ids={[...sel]} onClose={() => setMerging(false)} onDone={() => { setMerging(false); setSel(new Set()) }} />}
      {deleting && <DeleteProductsModal ids={[...sel]} onClose={() => setDeleting(false)} onDone={() => { setDeleting(false); setSel(new Set()) }} />}
      {catalog && <CatalogSettings onClose={() => setCatalog(false)} />}
      {importing && <TableImport kind="products" onClose={() => setImporting(false)} />}
      {editing && <ProductForm product={editing === 'new' ? undefined : editing} initialBarcode={editing === 'new' ? newCode : undefined} initialName={editing === 'new' ? newName : undefined} onClose={() => setEditing(null)} onSaved={(id, again) => { if (!again && !editMode) nav(`/produits/${id}?cree=1`) }} />}
    </div>
  )
}

export { ProductForm }
