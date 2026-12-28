// Cahier de caisse manuscrit → ventes. La photo est lue sur le téléphone, puis chaque ligne
// est vérifiée et corrigée par l'utilisateur avant d'être ajoutée aux ventes du jour du cahier.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Camera, Check, FolderOpen, Keyboard, Loader2, NotebookPen, Plus, ScanText, Trash2 } from 'lucide-react'
import { Badge, Button, Card, CardHeader, Empty, Field, Input, PageHeader, Progress, Select, Textarea, cx } from '../components/ui'
import { act, useStore } from '../data/store'
import { createJournalSale, previewSale } from '../data/services'
import { productLabel, useCan } from '../data/selectors'
import { matchProduct, parseJournal } from '../domain/journalText'
import { unitTitle, dayOf, todayISO, unitPrice } from '../domain/rules'
import { dateFr, money, uid } from '../domain/format'
import type { Product, UnitType } from '../domain/types'
import { readInvoiceFiles } from '../utils/ocr'

interface Row { key: string; raw?: string; productId: string; unit: UnitType; qty: number; amount: number; readConfidence?: number; matchScore?: number }

const defaultUnit = (p?: Product): UnitType => p?.units.find((u) => u.isDefaultSaleUnit)?.unitType ?? p?.units[0]?.unitType ?? 'unit'

export function Journal() {
  const s = useStore((x) => x)
  const can = useCan()
  const [date, setDate] = useState(todayISO())
  const [locationId, setLocationId] = useState(s.settings.defaultSaleLocationId)
  const [rows, setRows] = useState<Row[]>([])
  const [declared, setDeclared] = useState('')
  const [thumb, setThumb] = useState<string | null>(null)
  const [busy, setBusy] = useState<{ msg: string; ratio: number } | null>(null)
  const [error, setError] = useState('')
  const [paste, setPaste] = useState<string | null>(null)
  const [ignored, setIgnored] = useState<string[]>([])
  const [done, setDone] = useState<{ number: string; total: number; date: string } | null>(null)

  const products = useMemo(() => s.products.filter((p) => p.active).sort((a, b) => a.name.localeCompare(b.name)), [s.products])
  const prod = (id: string) => s.products.find((p) => p.id === id)

  const fromText = (text: string) => {
    const r = parseJournal(text)
    if (r.date && r.date <= todayISO()) setDate(r.date)
    if (r.declaredTotal) setDeclared(String(r.declaredTotal))
    setIgnored(r.ignored)
    setRows((old) => [...old, ...r.lines.map((l) => {
      const m = matchProduct(s.products, l.name)
      const p = m.score >= 0.55 ? m.product : undefined
      const unit = p && l.unitHint && p.units.some((u) => u.unitType === l.unitHint) ? l.unitHint : defaultUnit(p)
      return { key: uid(), raw: l.raw, productId: p?.id ?? '', unit, qty: l.qty, amount: l.amount, readConfidence: l.confidence, matchScore: m.score }
    })])
  }

  const read = async (list: FileList | null) => {
    if (!list?.length) return
    setError(''); setDone(null)
    setBusy({ msg: 'Ouverture de la photo…', ratio: 0 })
    try {
      const pages = await readInvoiceFiles([...list], (msg, ratio) => setBusy({ msg: msg.replace('lecture du texte', 'lecture de l’écriture'), ratio }), (t) => parseJournal(t).lines.length, { table: false, passes: [{ img: 'gray', psm: '6' }, { img: 'bin', psm: '6' }] })
      if (pages[0]) setThumb(pages[0].thumb)
      const text = pages.map((p) => p.text).join('\n')
      const before = rows.length
      fromText(text)
      if (parseJournal(text).lines.length === 0 && before === 0)
        setError("Aucune ligne n'a pu être lue. Écriture trop difficile à reconnaître : saisissez les lignes à la main en vous aidant de la photo, ou reprenez la photo bien à plat, avec plus de lumière.")
    } catch (e) {
      console.error(e)
      setError('Lecture impossible. Vérifiez la connexion (le lecteur se télécharge la première fois) puis réessayez.')
    } finally { setBusy(null) }
  }

  const up = (k: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === k ? { ...r, ...patch } : r)))
  const addRow = () => setRows((rs) => [...rs, { key: uid(), productId: '', unit: 'unit', qty: 1, amount: 0 }])

  // Contrôles : ce que l'application demande de corriger ou confirmer
  const checks = useMemo(() => {
    const stockCheck = rows.filter((r) => r.productId && r.qty > 0)
    const prev = stockCheck.length ? previewSale(s, stockCheck.map((r) => ({ productId: r.productId, unit: r.unit, qty: r.qty })), locationId) : []
    return rows.map((r) => {
      const p = prod(r.productId)
      const issues: { level: 'error' | 'warn'; text: string }[] = []
      if (!p) issues.push({ level: 'error', text: 'Produit non reconnu : choisissez-le dans la liste.' })
      if (!(r.qty > 0) || !Number.isInteger(r.qty)) issues.push({ level: 'error', text: 'Quantité invalide.' })
      if (!(r.amount > 0)) issues.push({ level: 'error', text: 'Montant manquant.' })
      if (p && r.matchScore !== undefined && r.matchScore < 0.8) issues.push({ level: 'warn', text: `Est-ce bien « ${productLabel(p)} » ?` })
      if (r.readConfidence !== undefined && r.readConfidence < 0.75) issues.push({ level: 'warn', text: 'Quantité ou montant peu lisible : vérifiez sur la photo.' })
      const cat = p ? unitPrice(p, r.unit) * r.qty : 0
      if (p && cat > 0 && r.amount > 0 && Math.abs(r.amount - cat) / cat > 0.15)
        issues.push({ level: 'warn', text: `Montant écrit ${money(r.amount)} ≠ prix catalogue ${money(cat)} (${r.qty} × ${money(unitPrice(p, r.unit))}). Le montant écrit sera retenu.` })
      const pv = p ? prev[stockCheck.indexOf(r)] : undefined
      if (pv && pv.missing > 0) issues.push({ level: can('sale.noStock') ? 'warn' : 'error', text: `Stock enregistré insuffisant (manque ${pv.missing} u.).${can('sale.noStock') ? ' Sera enregistré comme vente sans stock.' : ''}` })
      return { row: r, issues, catalog: cat }
    })
  }, [rows, s, locationId, can]) // eslint-disable-line react-hooks/exhaustive-deps

  const total = rows.reduce((a, r) => a + (r.amount || 0), 0)
  const declaredN = Number(declared) || 0
  const gap = declaredN > 0 ? declaredN - total : 0
  const errors = checks.reduce((a, c) => a + c.issues.filter((i) => i.level === 'error').length, 0)
  const warnings = checks.reduce((a, c) => a + c.issues.filter((i) => i.level === 'warn').length, 0)
  const sameDay = s.sales.filter((x) => dayOf(x.createdAt) === date)
  const sameDayJournal = sameDay.filter((x) => x.source === 'journal')
  const closed = s.cashClosures.some((c) => c.date === date)

  const save = () => {
    const sale = act((d, c) => createJournalSale(d, c, {
      date, locationId, operationId: uid('jr_'), declaredTotal: declaredN || undefined,
      lines: rows.map((r) => ({ productId: r.productId, unit: r.unit, qty: r.qty, amount: r.amount, rawText: r.raw })),
    }), { success: 'Cahier ajouté aux ventes.' })
    if (sale) { setDone({ number: sale.number, total: sale.total, date }); setRows([]); setDeclared(''); setThumb(null); setIgnored([]) }
  }

  const btn = 'flex flex-col items-center justify-center gap-1.5 rounded-2xl ring-1 ring-slate-200 bg-white p-4 text-center cursor-pointer hover:ring-primary hover:bg-primary-50/40 transition text-sm font-medium text-slate-700'
  return (
    <div>
      <Link to="/ventes" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-primary mb-4"><ArrowLeft className="size-4" /> Historique des ventes</Link>
      <PageHeader title="Cahier de caisse" subtitle="Ajoutez aux ventes ce qui a été vendu sans le téléphone, à partir d'une photo du cahier" icon={NotebookPen} />

      {done && (
        <Card className="p-4 mb-6 bg-emerald-50/70 ring-emerald-200 flex flex-wrap items-center gap-3">
          <Check className="size-5 text-success" />
          <p className="text-sm text-emerald-900 flex-1">Vente <b>{done.number}</b> de <b>{money(done.total)}</b> ajoutée au {dateFr(done.date)}.</p>
          <Link to="/ventes" className="text-sm font-medium text-primary hover:underline">Voir les ventes</Link>
        </Card>
      )}

      <div className="grid xl:grid-cols-[1fr_340px] gap-6">
        <div className="space-y-6">
          <Card className="p-5 space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Date du cahier" hint={closed ? undefined : sameDay.length ? `Déjà ${sameDay.length} vente(s) ce jour-là, dont ${sameDayJournal.length} reprise(s) du cahier` : undefined}>
                <Input type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} className={cx(closed && 'ring-red-300')} />
              </Field>
              <Field label="Stock sorti de"><Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>{s.locations.filter((l) => l.active).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
            </div>
            {closed && <p className="flex gap-2 text-sm text-danger bg-red-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> La caisse de ce jour est clôturée : choisissez une autre date.</p>}
            {sameDayJournal.length > 0 && <p className="flex gap-2 text-sm text-amber-900 bg-amber-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> Un cahier a déjà été ajouté pour ce jour ({sameDayJournal.map((x) => `${x.number} : ${money(x.total)}`).join(', ')}). Attention à ne pas l'ajouter deux fois.</p>}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <label className={btn}><Camera className="size-6 text-primary" /> Photo du cahier
                <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { read(e.target.files); e.target.value = '' }} />
              </label>
              <label className={btn}><FolderOpen className="size-6 text-primary" /> Galerie / PDF
                <input type="file" multiple accept="image/*,application/pdf" className="hidden" onChange={(e) => { read(e.target.files); e.target.value = '' }} />
              </label>
              <button type="button" className={btn} onClick={addRow}><Keyboard className="size-6 text-primary" /> Saisir une ligne</button>
              <button type="button" className={btn} onClick={() => setPaste(paste === null ? '' : null)}><ScanText className="size-6 text-primary" /> Coller du texte</button>
            </div>
            {paste !== null && (
              <div className="space-y-2">
                <Textarea value={paste} onChange={(e) => setPaste(e.target.value)} className="min-h-32 font-mono text-xs" placeholder={'Une vente par ligne, par exemple :\nParacétamol 2 plq 1000\n3 Amoxi 4500\nTotal 5500'} />
                <Button size="sm" disabled={!paste.trim()} onClick={() => { fromText(paste); setPaste(null) }}>Analyser</Button>
              </div>
            )}
            {busy && (
              <div className="rounded-2xl bg-violet-50 p-4 ring-1 ring-violet-200">
                <p className="flex items-center gap-2 text-sm text-violet-800"><Loader2 className="size-4 animate-spin" /> {busy.msg}</p>
                <div className="mt-2"><Progress value={busy.ratio * 100} /></div>
              </div>
            )}
            {error && <p className="flex gap-2 text-sm text-danger bg-red-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> {error}</p>}
            <p className="text-xs text-slate-500">Conseils : une vente par ligne (produit, quantité, montant), chiffres bien séparés, total de la journée en bas. Photo bien à plat, à la lumière du jour.</p>
          </Card>

          <Card>
            <CardHeader title="Lignes à vérifier" subtitle="Corrigez ce qui est surligné, puis ajoutez aux ventes" action={<Button size="sm" icon={Plus} onClick={addRow}>Ligne</Button>} />
            {rows.length === 0 ? <Empty icon={NotebookPen} title="Aucune ligne" text="Prenez en photo une page du cahier, ou saisissez les lignes." /> : (
              <div className="px-4 pb-4 space-y-3">
                {checks.map(({ row: r, issues, catalog }) => {
                  const p = prod(r.productId)
                  const err = issues.some((i) => i.level === 'error')
                  return (
                    <div key={r.key} className={cx('rounded-2xl p-4 ring-1', err ? 'ring-red-300 bg-red-50/30' : issues.length ? 'ring-amber-300 bg-amber-50/50' : 'ring-slate-200')}>
                      {r.raw && <p className="mb-2 text-xs text-violet-700">Lu dans le cahier : « {r.raw} »</p>}
                      <div className="grid grid-cols-2 md:grid-cols-12 gap-2 items-end">
                        <Field label="Produit" className="col-span-2 md:col-span-4">
                          <Select value={r.productId} onChange={(e) => { const np = prod(e.target.value); up(r.key, { productId: e.target.value, unit: defaultUnit(np), matchScore: 1 }) }}>
                            <option value="">— Choisir —</option>
                            {products.map((x) => <option key={x.id} value={x.id}>{productLabel(x)}</option>)}
                          </Select>
                        </Field>
                        <Field label="Unité" className="md:col-span-3"><Select value={r.unit} onChange={(e) => up(r.key, { unit: e.target.value as UnitType })}>{(p?.units ?? [{ unitType: 'unit' as UnitType }]).map((u) => <option key={u.unitType} value={u.unitType}>{unitTitle(p, u.unitType)}</option>)}</Select></Field>
                        <Field label="Qté" className="md:col-span-2"><Input type="number" min={1} value={r.qty || ''} onChange={(e) => up(r.key, { qty: Number(e.target.value), readConfidence: 1 })} /></Field>
                        <Field label="Montant (FC)" className="md:col-span-2"><Input type="number" min={0} value={r.amount || ''} onChange={(e) => up(r.key, { amount: Number(e.target.value), readConfidence: 1 })} /></Field>
                        <div className="md:col-span-1 flex justify-end"><Button variant="ghost" onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} aria-label="Supprimer la ligne"><Trash2 className="size-4" /></Button></div>
                      </div>
                      {p && catalog > 0 && r.amount !== catalog && (
                        <button type="button" className="mt-2 text-xs text-primary underline" onClick={() => up(r.key, { amount: catalog })}>Utiliser le prix catalogue ({money(catalog)})</button>
                      )}
                      {issues.length > 0 && (
                        <ul className="mt-2 space-y-1">
                          {issues.map((i) => <li key={i.text} className={cx('flex gap-1.5 text-xs', i.level === 'error' ? 'text-danger' : 'text-amber-900')}><AlertTriangle className="size-3.5 shrink-0 mt-0.5" /> {i.text}</li>)}
                        </ul>
                      )}
                      {issues.length > 0 && !err && <button type="button" className="mt-1 text-xs font-medium text-success" onClick={() => up(r.key, { matchScore: 1, readConfidence: 1 })}>✓ C'est correct</button>}
                    </div>
                  )
                })}
              </div>
            )}
            {ignored.length > 0 && (
              <div className="mx-4 mb-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                <p className="font-medium mb-1">Texte lu mais non compris ({ignored.length} ligne(s)) — à saisir à la main si c'est une vente :</p>
                <ul className="list-disc pl-5 space-y-0.5">{ignored.slice(0, 12).map((x, i) => <li key={i} className="font-mono">{x}</li>)}</ul>
              </div>
            )}
          </Card>
        </div>

        <div className="space-y-4 xl:sticky xl:top-24 h-fit">
          {thumb && <Card className="p-3"><img src={thumb} alt="Page du cahier" className="rounded-xl w-full object-contain max-h-[420px] bg-slate-50" /></Card>}
          <Card className="p-5 space-y-4">
            <div className="flex justify-between text-sm"><span className="text-slate-500">Lignes</span><span className="font-medium">{rows.length}</span></div>
            <div className="flex justify-between items-end"><span className="text-sm text-slate-500">Total des lignes</span><span className="text-2xl font-bold text-navy tabular">{money(total)}</span></div>
            <Field label="Total écrit dans le cahier" hint="Pour vérifier qu'aucune ligne n'a été oubliée"><Input type="number" value={declared} onChange={(e) => setDeclared(e.target.value)} /></Field>
            {declaredN > 0 && (Math.abs(gap) >= 1
              ? <p className="flex gap-2 text-sm text-amber-900 bg-amber-50 rounded-xl p-3"><AlertTriangle className="size-4 shrink-0 mt-0.5" /> Écart de {money(gap)} avec le total écrit : {gap > 0 ? 'une ligne manque, ou' : 'une ligne est en trop, ou'} un montant ou le total a été mal lu. Comparez avec la photo et corrigez.</p>
              : <p className="flex gap-2 text-sm text-success bg-emerald-50 rounded-xl p-3"><Check className="size-4" /> Total conforme au cahier</p>)}
            <div className="flex flex-wrap gap-2">
              {errors > 0 && <Badge tone="danger">{errors} à corriger</Badge>}
              {warnings > 0 && <Badge tone="warning">{warnings} à confirmer</Badge>}
              {rows.length > 0 && errors === 0 && warnings === 0 && <Badge tone="success">Tout est vérifié</Badge>}
            </div>
            <Button className="w-full" icon={Check} disabled={!rows.length || errors > 0 || closed} onClick={save}>Ajouter aux ventes du {dateFr(date)}</Button>
            <p className="text-[11px] text-slate-400">Les lignes deviennent une vente datée du jour du cahier (marquée « cahier »), au montant écrit. Le stock est diminué. La lecture de l'écriture se fait sur le téléphone, gratuitement.</p>
          </Card>
        </div>
      </div>
    </div>
  )
}
