import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, ClipboardPaste, Download, Info, FileSpreadsheet, TriangleAlert, Upload, XCircle } from 'lucide-react'
import { Badge, Button, Field, Input, Modal, Select, Tabs, Textarea, cx } from '../components/ui'
import { act, toast, useStore } from '../data/store'
import { useCan } from '../data/selectors'
import { FORMAT_RULES, KINDS, TEMPLATES, applyImport, autoMap, buildPreview, cellText, findHeaderRow, guessKind, invoiceChecks, readInvoiceHeader, type InvoiceImportMode, type Cell, type InvoiceHeader, type ImportResult, type Mapping, type PreviewRow, type TableKind } from '../data/tableImport'
import { downloadTemplate, parseDelimited, readTableFile, type Sheet } from '../utils/sheet'
import { money } from '../domain/format'
import { UNIT_LABEL } from '../domain/rules'

/**
 * Import d'un tableau (Excel, CSV ou copier-coller) : produits, ventes, factures, dépenses.
 * Étapes : choisir le fichier → vérifier les colonnes et chaque ligne → importer.
 */
export function TableImport({ kind: initialKind, onClose }: { kind: TableKind; onClose: () => void }) {
  const s = useStore((x) => x)
  const can = useCan()
  const allowed = (Object.keys(KINDS) as TableKind[]).filter((k) =>
    k === 'products' ? can('catalog.edit') : k === 'sales' ? can('sale.create') : k === 'invoices' ? can('users.manage') : can('expense.create'))
  const [kind, setKind] = useState<TableKind>(allowed.includes(initialKind) ? initialKind : allowed[0])
  const [sheets, setSheets] = useState<Sheet[] | null>(null)
  const [sheetIdx, setSheetIdx] = useState(0)
  const [fileName, setFileName] = useState('')
  const [paste, setPaste] = useState('')
  const [busy, setBusy] = useState(false)
  const [headerRow, setHeaderRow] = useState(0)
  const [map, setMap] = useState<Mapping>({})
  const [overrides, setOverrides] = useState<Record<number, string | null>>({})
  const [excluded, setExcluded] = useState<Set<number>>(new Set())
  const [locationId, setLocationId] = useState(s.settings.defaultSaleLocationId)
  const [mode, setMode] = useState<InvoiceImportMode>('draft')
  const [paid, setPaid] = useState(true)
  const [useMargin, setUseMargin] = useState(true)
  const [margin, setMargin] = useState('30')
  const [result, setResult] = useState<ImportResult | null>(null)
  const [filter, setFilter] = useState<'all' | 'problems'>('all')
  const [allSheets, setAllSheets] = useState(false)
  const nav = useNavigate()
  const [head, setHead] = useState<InvoiceHeader | null>(null)
  const [showRules, setShowRules] = useState(false)

  const rows: Cell[][] = useMemo(() => sheets?.[sheetIdx]?.rows ?? [], [sheets, sheetIdx])
  const def = KINDS[kind]

  const prepare = (list: Sheet[], name: string, k = kind) => {
    if (!list.length || !list[0].rows.length) { toast('Le tableau est vide.', 'danger'); return }
    // Choisit la feuille et le type de tableau d'après les en-têtes
    let idx = 0, kk = k
    for (let i = 0; i < list.length; i++) {
      const h = findHeaderRow(list[i].rows, k)
      const g = guessKind(list[i].rows[h] ?? [], k)
      if (g === k && !(k === 'products' && /factur|invoice|\bbl\b/i.test(name) && allowed.includes('invoices') && guessKind(list[i].rows[findHeaderRow(list[i].rows, 'invoices')] ?? [], 'invoices') === 'invoices')) { idx = i; kk = k; break }
      // fichier nommé « Facture… » : lu comme une facture fournisseur
      if (/factur|invoice|\bbl\b/i.test(name) && allowed.includes('invoices') && guessKind(list[i].rows[findHeaderRow(list[i].rows, 'invoices')] ?? [], 'invoices') === 'invoices') { idx = i; kk = 'invoices'; break }
      if (i === 0 && g && allowed.includes(g)) kk = g
    }
    // Plusieurs feuilles du même type : la plus détaillée (ex. « Toutes les lignes » plutôt qu'un résumé par produit)
    let bestFit = -1
    list.forEach((sh, i) => { const h = findHeaderRow(sh.rows, kk); if (guessKind(sh.rows[h] ?? [], kk) !== kk) return; const f = sheetFit(sh.rows[h] ?? [], kk); if (f > bestFit) { bestFit = f; idx = i } })
    setSheets(list); setFileName(name); setSheetIdx(idx); setKind(kk)
    remap(list[idx].rows, kk)
  }
  const remap = (rs: Cell[][], k: TableKind) => {
    const h = findHeaderRow(rs, k)
    setHeaderRow(h); setMap(autoMap(rs[h] ?? [], k)); setOverrides({}); setExcluded(new Set())
  }

  const onFile = async (f?: File) => {
    if (!f) return
    setBusy(true)
    try { prepare(await readTableFile(f), f.name) } catch (e) { console.error(e); toast('Fichier illisible. Enregistrez-le en .xlsx ou .csv puis réessayez.', 'danger') }
    setBusy(false)
  }

  const headers = rows[headerRow] ?? []
  const colCount = Math.max(0, ...rows.slice(headerRow, headerRow + 50).map((r) => r.length))
  const colName = (c: number) => cellText(headers[c]) || `Colonne ${String.fromCharCode(65 + (c % 26))}`
  const missing = def.fields.filter((f) => f.required && map[f.key] === undefined)

  // Feuilles qui ressemblent au même type de tableau (pour « Toutes les feuilles »)
  // feuilles de même structure (mêmes colonnes reconnues) : un résumé n'est jamais ajouté aux lignes détaillées
  const sameSheets = useMemo(() => {
    const keys = (r: Cell[]) => Object.keys(autoMap(r, kind)).sort().join()
    const cur = sheets?.[sheetIdx] ? keys(sheets[sheetIdx].rows[findHeaderRow(sheets[sheetIdx].rows, kind)] ?? []) : ''
    return (sheets ?? []).map((sh, i) => ({ sh, i, h: findHeaderRow(sh.rows, kind) })).filter(({ sh, h }) => guessKind(sh.rows[h] ?? [], kind) === kind && keys(sh.rows[h] ?? []) === cur)
  }, [sheets, kind, sheetIdx])
  const multi = allSheets && sameSheets.length > 1
  // En-tête de facture lu dans le fichier (au-dessus et en dessous du tableau), modifiable
  useEffect(() => { setHead(kind === 'invoices' && sheets ? readInvoiceHeader(s, rows, headerRow, fileName) : null) }, [kind, rows, headerRow, fileName]) // eslint-disable-line react-hooks/exhaustive-deps
  const needHead = kind === 'invoices' && (map.supplier === undefined || map.number === undefined || map.date === undefined)
  const preview = useMemo((): PreviewRow[] => {
    if (!sheets || missing.length) return []
    if (!multi) return buildPreview(s, kind, rows, headerRow, map, { locationId, overrides, excluded, header: head ?? undefined })
    // chaque feuille garde ses propres colonnes ; numéros de ligne décalés pour rester uniques (feuille n → n × 100 000)
    return sameSheets.flatMap(({ sh, i, h }) => {
      const off = i * 100000
      const ov = Object.fromEntries(Object.entries(overrides).filter(([k]) => Math.floor(Number(k) / 100000) === i).map(([k, v]) => [Number(k) - off, v]))
      const ex = new Set([...excluded].filter((l) => Math.floor(l / 100000) === i).map((l) => l - off))
      return buildPreview(s, kind, sh.rows, h, i === sheetIdx ? map : autoMap(sh.rows[h] ?? [], kind), { locationId, overrides: ov, excluded: ex, header: kind !== 'invoices' ? undefined : i === sheetIdx ? head ?? undefined : readInvoiceHeader(s, sh.rows, h, `${fileName} ${sh.name}`) })
        .map((r) => ({ ...r, line: r.line + off, sheet: sh.name }))
    })
  }, [s, kind, rows, headerRow, map, locationId, overrides, excluded, sheets, missing.length, multi, sameSheets, sheetIdx, head, fileName])
  const checks = useMemo(() => (kind === 'invoices' ? invoiceChecks(preview) : []), [kind, preview])
  const counts = { ok: preview.filter((r) => r.status === 'ok').length, warn: preview.filter((r) => r.status === 'warn').length, error: preview.filter((r) => r.status === 'error').length }
  const selected = preview.filter((r) => r.include && r.status !== 'error')
  const totalAmount = selected.reduce((a, r) => a + (r.amount ?? 0), 0)
  const shown = (filter === 'problems' ? preview.filter((r) => r.status !== 'ok') : preview).slice(0, 300)

  const doImport = () => {
    const marginPct = useMargin && Number(margin.replace(',', '.')) > 0 ? Number(margin.replace(',', '.')) : undefined
    const r = act((d, c) => applyImport(d, c, kind, preview, { locationId, mode, paid, marginPct }), { success: kind === 'invoices' && mode === 'draft' ? 'Facture enregistrée en brouillon : vérifiez-la, corrigez si besoin, puis validez.' : 'Import terminé.' })
    if (!r) return
    // Une seule facture en brouillon : on l'ouvre directement pour la vérifier avant validation
    if (kind === 'invoices' && mode === 'draft' && r.invoiceIds?.length === 1) { onClose(); nav(`/achats/${r.invoiceIds[0]}`); return }
    setResult(r)
  }

  const productCol = kind === 'sales' || kind === 'invoices' || kind === 'products'
  const activeProducts = useMemo(() => s.products.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name)), [s.products])

  // ---------- Résultat ----------
  const drafts = (result?.invoiceIds ?? []).filter((id) => s.invoices.find((x) => x.id === id)?.status === 'draft')
  if (result) return (
    <Modal open onClose={onClose} title="Import terminé" footer={<Button onClick={onClose}>Fermer</Button>}>
      <div className="flex flex-col items-center text-center gap-3 py-2">
        <span className="grid size-14 place-items-center rounded-full bg-emerald-50 text-success"><CheckCircle2 className="size-7" /></span>
        <p className="font-medium text-navy">{result.lines} ligne(s) importée(s)</p>
        <ul className="text-sm text-slate-600 space-y-1">{result.detail.map((d, i) => <li key={i}>{d}</li>)}</ul>
        {kind === 'invoices' && drafts.length > 0 && <p className="text-xs text-slate-500">Les brouillons sont dans Achats : vérifiez chaque facture, complétez les dates de péremption et les prix de vente, puis validez pour entrer le stock.</p>}
        {kind === 'invoices' && drafts.length > 0 && drafts.length <= 8 && <div className="flex flex-wrap justify-center gap-2">{drafts.map((id) => { const inv = s.invoices.find((x) => x.id === id); return <Button key={id} size="sm" variant="secondary" onClick={() => { onClose(); nav(`/achats/${id}`) }}>Vérifier la facture {inv?.invoiceNumber}</Button> })}</div>}
        {kind === 'products' && <p className="text-xs text-slate-500">Les produits sans prix affichent « Prix à définir » et ne peuvent pas être vendus.</p>}
      </div>
    </Modal>
  )

  // ---------- Choix du fichier ----------
  if (!sheets) return (
    <Modal open onClose={onClose} title="Importer un tableau" subtitle="Excel (.xlsx, .xls), LibreOffice (.ods), CSV, ou copier-coller depuis Excel" size="lg">
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Que contient le tableau ?</p>
          <Tabs value={kind} onChange={setKind} items={allowed.map((k) => ({ value: k, label: KINDS[k].label }))} />
          <p className="mt-2 text-sm text-slate-500">{def.text}</p>
          <Rules kind={kind} />
          <Button size="sm" variant="secondary" icon={Download} className="mt-3" onClick={() => downloadTemplate(`modele-${kind}.xlsx`, TEMPLATES[kind].headers, TEMPLATES[kind].rows)}>Télécharger un modèle Excel</Button>
        </div>
        <label className={cx('flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-slate-200 py-8 cursor-pointer hover:border-primary hover:bg-primary-50/30 transition', busy && 'opacity-60')}>
          <span className="grid size-12 place-items-center rounded-2xl bg-emerald-50 text-success"><FileSpreadsheet className="size-6" /></span>
          <span className="font-medium text-navy">{busy ? 'Lecture…' : 'Choisir un fichier'}</span>
          <span className="text-xs text-slate-500">.xlsx · .xls · .ods · .csv</span>
          <input type="file" className="hidden" accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = '' }} />
        </label>
        <div>
          <p className="mb-1.5 text-sm font-medium text-slate-700 flex items-center gap-1.5"><ClipboardPaste className="size-4" /> Ou collez les cellules copiées dans Excel</p>
          <Textarea value={paste} onChange={(e) => setPaste(e.target.value)} rows={4} placeholder={TEMPLATES[kind].headers.join('\t') + '\n' + TEMPLATES[kind].rows[0].join('\t')} className="font-mono text-xs" />
          <Button size="sm" className="mt-2" icon={Upload} disabled={!paste.trim()} onClick={() => prepare([{ name: 'Collé', rows: parseDelimited(paste) }], 'Texte collé')}>Utiliser ce texte</Button>
        </div>
      </div>
    </Modal>
  )

  // ---------- Vérification ----------
  return (
    <Modal open onClose={onClose} size="xl" title={`Importer : ${def.label.toLowerCase()}`} subtitle={`${fileName}${sheets.length > 1 ? ` · feuille « ${sheets[sheetIdx].name} »` : ''} · ${Math.max(0, rows.length - headerRow - 1)} ligne(s)`}
      footer={<>
        <Button variant="secondary" onClick={() => { setSheets(null); setResult(null) }}>Changer de fichier</Button>
        <Button onClick={doImport} disabled={!selected.length || missing.length > 0}>Importer {selected.length} ligne(s){totalAmount > 0 && kind !== 'products' ? ` · ${money(totalAmount)}` : ''}</Button>
      </>}>
      <div className="space-y-5">
        <div className="flex flex-wrap gap-3 items-end">
          <Field label="Type de tableau" className="w-56"><Select value={kind} onChange={(e) => { const k = e.target.value as TableKind; setKind(k); remap(rows, k) }}>{allowed.map((k) => <option key={k} value={k}>{KINDS[k].label}</option>)}</Select></Field>
          {sameSheets.length > 1 && <label className="flex h-10 items-center gap-2 rounded-xl px-3 text-sm ring-1 ring-slate-200"><input type="checkbox" checked={allSheets} onChange={(e) => setAllSheets(e.target.checked)} className="accent-primary" /> Toutes les feuilles ({sameSheets.length})</label>}
          {sheets.length > 1 && !multi && <Field label="Feuille" className="w-48"><Select value={sheetIdx} onChange={(e) => { const i = Number(e.target.value); setSheetIdx(i); remap(sheets[i].rows, kind) }}>{sheets.map((sh, i) => <option key={i} value={i}>{sh.name}</option>)}</Select></Field>}
          <Field label="Ligne des titres" className="w-36"><Select value={headerRow} onChange={(e) => { const h = Number(e.target.value); setHeaderRow(h); setMap(autoMap(rows[h] ?? [], kind)) }}>{rows.slice(0, 15).map((_, i) => <option key={i} value={i}>Ligne {i + 1}</option>)}</Select></Field>
          {(kind === 'sales' || kind === 'products' || kind === 'invoices') && s.locations.filter((l) => l.active).length > 1 && (
            <Field label={kind === 'sales' ? 'Stock sorti de' : 'Stock entré dans'} className="w-48"><Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>{s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
          )}
        </div>

        <div>
          <button type="button" onClick={() => setShowRules(!showRules)} className="flex items-center gap-1.5 text-sm font-medium text-primary"><Info className="size-4" /> {showRules ? 'Masquer' : 'Voir'} le format attendu du fichier</button>
          {showRules && <Rules kind={kind} />}
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Colonnes{multi ? ` (feuille « ${sheets[sheetIdx].name} » ; les autres feuilles sont associées automatiquement)` : ''}</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
            {def.fields.map((f) => (
              <Field key={f.key} label={<span className={cx(f.required && map[f.key] === undefined && 'text-danger')}>{f.label}{f.required ? ' *' : ''}</span>}>
                <Select value={map[f.key] ?? ''} onChange={(e) => setMap({ ...map, [f.key]: e.target.value === '' ? undefined : Number(e.target.value) })} className={cx('h-9 text-xs', map[f.key] !== undefined && 'ring-primary/40 bg-primary-50/40')}>
                  <option value="">— aucune —</option>
                  {Array.from({ length: colCount }, (_, c) => <option key={c} value={c}>{colName(c)}</option>)}
                </Select>
              </Field>
            ))}
          </div>
          {missing.length > 0 && <p className="mt-2 text-sm text-danger">Choisissez la colonne : {missing.map((f) => f.label).join(', ')}.</p>}
        </div>

        {kind === 'invoices' && head && map.number === undefined && (needHead || head.total || head.discountPct || head.vat) && (
          <div className="rounded-xl bg-violet-50/50 p-3 ring-1 ring-violet-200">
            <p className="text-sm font-medium text-navy">En-tête de la facture <span className="font-normal text-slate-500">— lu dans le fichier, à vérifier (utilisé quand l'information n'est pas dans une colonne)</span></p>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              <Field label="Fournisseur"><Input value={head.supplier} list="ti-suppliers" onChange={(e) => setHead({ ...head, supplier: e.target.value })} className={cx('h-9 text-sm', !head.supplier && 'ring-red-300')} /></Field>
              <datalist id="ti-suppliers">{s.suppliers.map((x) => <option key={x.id} value={x.name} />)}</datalist>
              <Field label="N° facture"><Input value={head.number} onChange={(e) => setHead({ ...head, number: e.target.value })} className="h-9 text-sm" /></Field>
              <Field label="Date"><Input type="date" value={head.date} onChange={(e) => setHead({ ...head, date: e.target.value })} className="h-9 text-sm" /></Field>
              <Field label="Total écrit (FC)"><Input inputMode="decimal" value={head.total} onChange={(e) => setHead({ ...head, total: e.target.value })} className="h-9 text-sm" /></Field>
              <Field label="Remise %"><Input inputMode="decimal" value={head.discountPct} onChange={(e) => setHead({ ...head, discountPct: e.target.value })} className="h-9 text-sm" /></Field>
              <Field label="TVA %"><Input inputMode="decimal" value={head.vat} onChange={(e) => setHead({ ...head, vat: e.target.value })} className="h-9 text-sm" /></Field>
            </div>
          </div>
        )}
        {kind === 'invoices' && (
          <div className="rounded-xl ring-1 ring-slate-200 p-3 text-sm space-y-2">
            <p className="font-medium text-navy">Comment enregistrer ces factures ?</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {([
                ['draft', 'Brouillon à vérifier', "Rien n'entre en stock. Vous ouvrez chaque facture, corrigez, puis validez."],
                ['history', 'Historique, sans stock', 'Factures anciennes : prix d\'achat, fournisseurs et totaux enregistrés ; le stock ne bouge pas (il sera compté par inventaire).'],
                ['stock', 'Valider et entrer en stock', 'Factures complètes (avec péremption) validées tout de suite ; les autres restent en brouillon.'],
              ] as const).map(([k, t, d]) => (
                <label key={k} className={cx('flex cursor-pointer items-start gap-2 rounded-lg p-2 ring-1', mode === k ? 'bg-primary/5 ring-primary' : 'ring-slate-200')}>
                  <input type="radio" name="ti-mode" checked={mode === k} onChange={() => setMode(k)} className="mt-0.5 accent-primary" />
                  <span><b className="block">{t}</b><span className="text-xs text-slate-500">{d}</span></span>
                </label>
              ))}
            </div>
            {mode === 'history' && (
              <label className="flex items-center gap-2"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} className="accent-primary" />
                <span>Déjà payées <span className="text-xs text-slate-500">(paiement au jour de la facture, sans dépense ; décoché = dettes fournisseurs)</span></span></label>
            )}
          </div>
        )}
        {(kind === 'invoices' || (kind === 'products' && map.cost !== undefined)) && (
          <label className="flex flex-wrap items-center gap-2 rounded-xl ring-1 ring-slate-200 p-3 text-sm">
            <input type="checkbox" checked={useMargin} onChange={(e) => setUseMargin(e.target.checked)} className="accent-primary" />
            <span>Prix de vente des <b>nouveaux produits</b> sans prix = prix d'achat +</span>
            <Input value={margin} onChange={(e) => setMargin(e.target.value)} inputMode="decimal" disabled={!useMargin} className="h-8 !w-16 text-sm text-right" aria-label="Marge" /> %
            <span className="text-xs text-slate-500">(arrondi à 50 FC, ou 10 FC sous 500 FC ; modifiable ensuite)</span>
          </label>
        )}

        {checks.length > 0 && (
          <div>
            <p className="mb-2 text-sm font-medium text-slate-700">{checks.length} facture(s) dans le fichier · contrôle des totaux</p>
            <div className="overflow-x-auto rounded-xl ring-1 ring-slate-200">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500"><tr>{['Fournisseur', 'N°', 'Date', 'Lignes', 'Total lignes', 'Remise', 'TVA', 'Total calculé', 'Total écrit', 'Écart'].map((h) => <th key={h} className="px-2 py-2 text-left font-medium whitespace-nowrap">{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {checks.map((c) => (
                    <tr key={c.key} className={cx(c.declared > 0 && Math.abs(c.diff) > 1 && 'bg-red-50/50')}>
                      <td className="px-2 py-1.5 font-medium text-navy">{c.supplier}</td><td className="px-2 py-1.5">{c.number}</td>
                      <td className="px-2 py-1.5 tabular">{c.date.split('-').reverse().join('/')}</td><td className="px-2 py-1.5 tabular">{c.lines}</td>
                      <td className="px-2 py-1.5 tabular">{money(c.gross)}</td><td className="px-2 py-1.5 tabular">{c.discount ? `− ${money(c.discount)}` : '—'}</td>
                      <td className="px-2 py-1.5 tabular">{c.vatPct ? `${c.vatPct} %` : '—'}</td><td className="px-2 py-1.5 tabular font-semibold">{money(c.total)}</td>
                      <td className="px-2 py-1.5 tabular">{c.declared ? money(c.declared) : '—'}</td>
                      <td className="px-2 py-1.5 tabular font-semibold">{!c.declared ? <span className="text-slate-400">non écrit</span> : Math.abs(c.diff) <= 1 ? <span className="text-success">OK</span> : <span className="text-danger">{c.diff > 0 ? '+' : ''}{money(c.diff)}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {checks.some((c) => c.declared && Math.abs(c.diff) > 1) && <p className="mt-1 text-xs text-danger">Écart entre le total écrit et le calcul : la facture sera importée en brouillon, à corriger avant validation.</p>}
          </div>
        )}

        {!missing.length && (
          <div>
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <Badge tone="success" dot>{counts.ok} correcte(s)</Badge>
              {counts.warn > 0 && <Badge tone="warning" dot>{counts.warn} à vérifier</Badge>}
              {counts.error > 0 && <Badge tone="danger" dot>{counts.error} en erreur (non importée{counts.error > 1 ? 's' : ''})</Badge>}
              <div className="ml-auto"><Tabs value={filter} onChange={setFilter} items={[{ value: 'all', label: 'Toutes' }, { value: 'problems', label: 'À vérifier', count: counts.warn + counts.error }]} /></div>
            </div>
            <div className="overflow-x-auto scrollbar-thin rounded-xl ring-1 ring-slate-200 max-h-[45vh]">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 sticky top-0 z-10">
                  <tr>
                    <th className="px-2 py-2 w-8"></th><th className="px-2 py-2 text-left">Ligne</th>
                    {kind === 'products' && <><th className="px-2 py-2 text-left">Produit</th><th className="px-2 py-2 text-right">Prix</th><th className="px-2 py-2 text-right">Stock</th></>}
                    {kind === 'sales' && <><th className="px-2 py-2 text-left">Date</th><th className="px-2 py-2 text-left">Écrit</th><th className="px-2 py-2 text-left">Produit du catalogue</th><th className="px-2 py-2 text-right">Qté</th><th className="px-2 py-2 text-right">Montant</th></>}
                    {kind === 'invoices' && <><th className="px-2 py-2 text-left">Facture</th><th className="px-2 py-2 text-left">Écrit</th><th className="px-2 py-2 text-left">Produit du catalogue</th><th className="px-2 py-2 text-right">Qté</th><th className="px-2 py-2 text-right">Prix achat</th><th className="px-2 py-2 text-left">Péremption</th></>}
                    {kind === 'expenses' && <><th className="px-2 py-2 text-left">Date</th><th className="px-2 py-2 text-left">Motif</th><th className="px-2 py-2 text-left">Catégorie</th><th className="px-2 py-2 text-right">Montant</th></>}
                    <th className="px-2 py-2 text-left">Contrôle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {shown.map((r) => (
                    <tr key={r.line} className={cx(!r.include && 'opacity-50', r.status === 'error' && 'bg-red-50/40', r.status === 'warn' && 'bg-amber-50/40')}>
                      <td className="px-2 py-1.5"><input type="checkbox" checked={r.include} disabled={r.status === 'error'} className="accent-primary" aria-label="Importer cette ligne"
                        onChange={() => setExcluded((x) => { const n = new Set(x); if (n.has(r.line)) n.delete(r.line); else n.add(r.line); return n })} /></td>
                      <td className="px-2 py-1.5 text-slate-400 tabular whitespace-nowrap">{r.sheet ? <span className="text-slate-500">{r.sheet} · </span> : null}{r.line % 100000}</td>
                      {kind === 'products' && <>
                        <td className="px-2 py-1.5 font-medium text-navy">{cellText(r.v.name)} <span className="text-slate-400 font-normal">{cellText(r.v.dosage)}</span>{r.isNew ? <Badge tone="primary" className="ml-1">nouveau</Badge> : <Badge className="ml-1">mise à jour</Badge>}
                          {r.isNew && r.suggestId && <SameButton onClick={() => setOverrides({ ...overrides, [r.line]: r.suggestId! })} />}
                          {!r.isNew && overrides[r.line] && <button type="button" className="ml-1 text-xs text-slate-500 underline" onClick={() => setOverrides({ ...overrides, [r.line]: null })}>produit différent</button>}</td>
                        <td className="px-2 py-1.5 text-right tabular">{r.unitPrice ? money(r.unitPrice) : '—'}{cellText(r.v.saleUnit) && <span className="text-slate-400"> /{cellText(r.v.saleUnit)}</span>}</td>
                        <td className="px-2 py-1.5 text-right tabular">{r.qty ? `${r.qty} ${cellText(r.v.stockUnit)}` : '—'}</td>
                      </>}
                      {kind === 'expenses' && <>
                        <td className="px-2 py-1.5 tabular">{r.date?.split('-').reverse().join('/') ?? cellText(r.v.date)}</td>
                        <td className="px-2 py-1.5">{cellText(r.v.note)}</td><td className="px-2 py-1.5 text-slate-500">{cellText(r.v.category) || 'Divers'}</td>
                        <td className="px-2 py-1.5 text-right tabular font-medium">{r.amount && r.amount > 0 ? money(r.amount) : cellText(r.v.amount)}</td>
                      </>}
                      {(kind === 'sales' || kind === 'invoices') && <>
                        <td className="px-2 py-1.5 tabular whitespace-nowrap">{kind === 'sales' ? (r.date?.split('-').reverse().join('/') ?? cellText(r.v.date)) : <>{cellText(r.v.supplier)} <span className="text-slate-400">{cellText(r.v.number)}</span></>}</td>
                        <td className="px-2 py-1.5 text-slate-500 max-w-40 truncate" title={cellText(r.v.name)}>{cellText(r.v.name)}</td>
                        <td className="px-2 py-1 min-w-48">
                          <Select value={r.isNew ? '__new' : r.productId ?? ''} className={cx('h-8 text-xs', !r.productId && !r.isNew && 'ring-red-300')}
                            onChange={(e) => setOverrides({ ...overrides, [r.line]: e.target.value === '__new' ? null : e.target.value || undefined as never })}>
                            {kind === 'invoices' ? <option value="__new">➕ Nouveau produit</option> : <option value="">— choisir —</option>}
                            {activeProducts.map((p) => <option key={p.id} value={p.id}>{p.name} {p.dosage}</option>)}
                          </Select>
                          {r.isNew && r.suggestId && <SameButton onClick={() => setOverrides({ ...overrides, [r.line]: r.suggestId! })} />}
                        </td>
                        <td className="px-2 py-1.5 text-right tabular">{r.qty}{r.unit ? ` ${UNIT_LABEL[r.unit].toLowerCase()}` : ''}</td>
                        <td className="px-2 py-1.5 text-right tabular font-medium">{kind === 'sales' ? (r.amount ? money(r.amount) : '—') : r.unitPrice !== undefined ? money(r.unitPrice) : '—'}</td>
                        {kind === 'invoices' && <td className="px-2 py-1.5 tabular">{r.expiry?.split('-').reverse().join('/') ?? '—'}</td>}
                      </>}
                      <td className="px-2 py-1.5 min-w-48">
                        {r.status === 'ok' && !r.messages.length && <CheckCircle2 className="size-4 text-success" />}
                        {r.messages.map((m, i) => (
                          <p key={i} className={cx('flex items-start gap-1', r.status === 'error' ? 'text-danger' : r.status === 'warn' ? 'text-amber-700' : 'text-slate-500')}>
                            {r.status === 'error' ? <XCircle className="size-3.5 shrink-0 mt-px" /> : r.status === 'warn' ? <TriangleAlert className="size-3.5 shrink-0 mt-px" /> : null}{m}
                          </p>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.length === 0 && <p className="p-6 text-center text-sm text-slate-500">Aucune ligne de données sous la ligne des titres.</p>}
            </div>
            {preview.length > 300 && <p className="mt-1 text-xs text-slate-500">Seules les 300 premières lignes sont affichées ; toutes seront importées.</p>}
            {productCol && kind === 'sales' && <p className="mt-2 text-xs text-slate-500">Une vente est créée par jour, au montant du tableau. Le stock est sorti automatiquement (premiers périmés, premiers sortis).</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

/** Modalités du fichier : colonnes attendues (obligatoires en gras) et règles de saisie. */
function Rules({ kind }: { kind: TableKind }) {
  const def = KINDS[kind]
  return (
    <div className="mt-3 rounded-xl bg-slate-50 p-3 text-xs text-slate-600 ring-1 ring-slate-200">
      <p className="font-semibold text-navy">Format du fichier à importer</p>
      <p className="mt-1">Première ligne : les titres des colonnes, puis une ligne par élément. Colonnes : {def.fields.map((f, i) => <span key={f.key}>{i ? ' · ' : ''}<span className={cx(f.required ? 'font-semibold text-slate-800' : '')}>{f.label}{f.required ? ' *' : ''}</span>{f.hint ? <span className="text-slate-400"> ({f.hint})</span> : null}</span>)}</p>
      <ul className="mt-2 list-disc space-y-0.5 pl-4">{FORMAT_RULES[kind].map((r) => <li key={r}>{r}</li>)}</ul>
      <p className="mt-2 text-slate-500">* obligatoire. Les titres peuvent être un peu différents (ex. « Qté », « PU ») : vous pourrez associer les colonnes à l'étape suivante. Fichiers acceptés : .xlsx, .xls, .ods, .csv.</p>
    </div>
  )
}

/** Doublon probable : un clic pour dire « c'est le même produit ». */
function SameButton({ onClick }: { onClick: () => void }) {
  return <button type="button" onClick={onClick} className="mt-1 inline-flex items-center rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-200">C'est le même produit</button>
}

/** Ressemblance d'une feuille au type de tableau : colonnes reconnues, moins les colonnes de résumé (min, max, nombre d'achats…). */
function sheetFit(headers: Cell[], kind: TableKind): number {
  const summary = headers.filter((h) => /\b(min|max|moyenne|nb|nombre d|part)\b/i.test(String(h ?? ''))).length
  return Object.keys(autoMap(headers, kind)).length - 2 * summary
}
