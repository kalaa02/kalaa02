// Marges (prix de vente proposés) et seuils d'alerte automatiques : onglet « Réglages » de « Seuils & commandes ».
import { useState } from 'react'
import { Button, Card, Field, Input } from '../components/ui'
import { act, useStore } from '../data/store'
import { applyAutoThresholds, dailyConsumption, marginFor, priceProductsWithoutPrice, updateSettings } from '../data/services'
import { DEFAULT_FORMS, normalize } from '../domain/rules'
import { priceWithMargin } from '../domain/productMatch'
import { productLabel } from '../data/selectors'

/** Marges (prix de vente proposés) par forme et par catégorie, et seuils d'alerte automatiques. */
export function PricingCard() {
  const s = useStore((x) => x)
  const st = s.settings
  const [def, setDef] = useState(String(st.defaultMargin ?? 30))
  const [byForm, setByForm] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(st.marginByForm ?? {}).map(([k, v]) => [k, String(v)])))
  const [byCat, setByCat] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(st.marginByCategory ?? {}).map(([k, v]) => [k, String(v)])))
  const [days, setDays] = useState(String(st.thresholdDays ?? 10))
  const [onlyEmpty, setOnlyEmpty] = useState(true)
  const forms = st.forms ?? DEFAULT_FORMS
  const cats = s.categories.filter((c) => !c.archived)
  const num = (v: string) => { const n = Number(v.replace(',', '.')); return n > 0 ? n : undefined }
  const pack = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, num(v)]).filter(([, v]) => v !== undefined)) as Record<string, number>
  const live = s.products.filter((p) => !p.deletedAt && p.active)
  const noPrice = live.filter((p) => !(p.salePriceBase > 0) && (p.purchasePriceBase ?? 0) > 0).length
  const withData = live.filter((p) => (!onlyEmpty || !(p.threshold > 0)) && dailyConsumption(s, p.id) > 0).length
  const example = live.find((p) => (p.purchasePriceBase ?? 0) > 0)
  const save = () => act((d, c) => updateSettings(d, c, { defaultMargin: num(def) ?? 30, marginByForm: pack(byForm), marginByCategory: pack(byCat) }), { success: 'Marges enregistrées.' })
  const cell = (val: string | undefined, on: (v: string) => void, ph: string) => (
    <Input inputMode="decimal" value={val ?? ''} onChange={(e) => on(e.target.value)} placeholder={ph} className="h-8 !w-20 text-right text-sm" />
  )
  return (
    <Card className="lg:col-span-2 p-5 space-y-5">
      <div>
        <h3 className="font-semibold text-navy">Marges et prix de vente proposés</h3>
        <p className="text-xs text-slate-500">Prix proposé = prix d'achat + marge, arrondi à 50 FC (10 FC sous 500 FC). Ordre : la marge de la <b>catégorie</b>, sinon celle de la <b>forme</b>, sinon la marge par défaut. Utilisé à l'import des factures et des produits, et pour les produits sans prix.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Marge par défaut (%)">{cell(def, setDef, '30')}</Field>
        {example && <p className="pb-2 text-xs text-slate-500">Exemple : {productLabel(example)}, achat {Math.round(example.purchasePriceBase!)} FC → {priceWithMargin(example.purchasePriceBase!, marginFor({ settings: { ...st, defaultMargin: num(def), marginByForm: pack(byForm), marginByCategory: pack(byCat) } }, example))} FC</p>}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Par forme</p>
          <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {forms.map((f) => <div key={f} className="flex items-center justify-between px-3 py-1.5 text-sm"><span>{f} <span className="text-xs text-slate-400">({live.filter((p) => normalize(p.form) === normalize(f)).length})</span></span>{cell(byForm[f], (v) => setByForm({ ...byForm, [f]: v }), def || '30')}</div>)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Par catégorie <span className="font-normal text-slate-500">(prioritaire)</span></p>
          <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {cats.map((c) => <div key={c.id} className="flex items-center justify-between px-3 py-1.5 text-sm"><span>{c.name} <span className="text-xs text-slate-400">({live.filter((p) => p.categoryId === c.id).length})</span></span>{cell(byCat[c.id], (v) => setByCat({ ...byCat, [c.id]: v }), '—')}</div>)}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={!noPrice} onClick={() => { save(); act((d, c) => priceProductsWithoutPrice(d, c), { success: `Prix de vente proposés pour ${noPrice} produit(s).` }) }}>Fixer le prix des {noPrice} produit(s) sans prix</Button>
        <Button onClick={save}>Enregistrer les marges</Button>
      </div>
      <div className="border-t border-slate-100 pt-5">
        <h3 className="font-semibold text-navy">Seuils d'alerte automatiques</h3>
        <p className="text-xs text-slate-500">Seuil = consommation moyenne de N jours (ventes des 60 derniers jours, ou achats des 90 derniers jours si plus élevés), arrondi à l'unité de vente. À refaire de temps en temps quand l'activité grandit.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label="Jours de consommation">{cell(days, setDays, '10')}</Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="radio" checked={onlyEmpty} onChange={() => setOnlyEmpty(true)} className="accent-primary" /> Produits sans seuil</label>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="radio" checked={!onlyEmpty} onChange={() => setOnlyEmpty(false)} className="accent-primary" /> Tous les produits</label>
          <Button className="ml-auto" disabled={!withData || !num(days)} onClick={() => act((d, c) => applyAutoThresholds(d, c, { days: num(days)!, onlyEmpty }), { success: `Seuils calculés sur ${num(days)} jours.` })}>Calculer les seuils ({withData} produit(s))</Button>
        </div>
      </div>
    </Card>
  )
}
