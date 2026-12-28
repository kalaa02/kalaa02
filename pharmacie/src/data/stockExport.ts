// « État du stock » en Excel : une ligne par lot (date d'expiration), quantités dans l'unité de vente,
// prix d'achat et de vente unitaires et totaux (PAU, PAT, PVU, PVT), catégorie pour trier, observation
// automatique et date de dernière mise à jour. Filtres Excel sur l'en-tête pour trier.
import type { AppState, Product } from '../domain/types'
import { daysUntil, describeQty, todayISO, unitWord } from '../domain/rules'
import { purchaseCost, productLabel } from './selectors'
import { moleculeKey, moleculeLabel } from '../domain/molecule'
import { UNIT_NAME, formClass } from '../domain/productMatch'
import { groupThreshold } from './services'

export const STOCK_HEADERS = ['N°', 'Produit', 'Principe actif', 'Dosage', 'Forme', 'Catégorie', 'Dépôt (fournisseur)', 'N° de lot', "Date d'expiration", 'Jours restants',
  'Quantité', 'Forme à la vente', 'Quantité détaillée', 'PAU (FC)', 'PAT (FC)', 'PVU (FC)', 'PVT (FC)', 'Marge (FC)', 'Marge %', 'Seuil', 'Molécule', 'Seuil molécule', 'Statut', 'Observation', 'Dernière mise à jour']

/** Dernière modification d'un produit : fiche, entrée/sortie de stock, vente… */
export function lastUpdateMap(s: AppState): Map<string, string> {
  const m = new Map<string, string>()
  const bump = (id: string, at?: string) => { if (at && at > (m.get(id) ?? '')) m.set(id, at) }
  for (const p of s.products) bump(p.id, p.updatedAt || p.createdAt)
  for (const mv of s.movements) bump(mv.productId, mv.createdAt)
  return m
}

export type StockRow = (string | number | Date)[]

export function stockRows(s: AppState, today = todayISO()): { rows: StockRow[]; totals: { pat: number; pvt: number; lines: number } } {
  const last = lastUpdateMap(s)
  const rows: StockRow[] = []
  let pat = 0, pvt = 0
  const cat = (p: Product) => s.categories.find((c) => c.id === p.categoryId)?.name ?? ''
  const sup = (p: Product) => s.suppliers.find((x) => x.id === p.supplierId)?.name ?? ''
  const products = s.products.filter((p) => !p.deletedAt && p.active)
    .sort((a, b) => cat(a).localeCompare(cat(b)) || a.name.localeCompare(b.name))
  for (const p of products) {
    const def = p.units.find((u) => u.isDefaultSaleUnit) ?? p.units[0]
    const f = def.factorToBaseUnit
    const named = p.unitName ? p : { ...p, unitName: UNIT_NAME[formClass(p.form)] }
    const saleForm = `${unitWord(named, def.unitType, 1)}${f > 1 ? ` de ${f} ${unitWord(named, 'unit', f)}` : ''}`
    const total = s.balances.filter((b) => b.productId === p.id).reduce((a, b) => a + b.quantityBase, 0)
    const lots = s.lots.filter((l) => l.productId === p.id && l.status === 'active')
      .map((l) => ({ l, q: s.balances.filter((b) => b.lotId === l.id).reduce((a, b) => a + b.quantityBase, 0) }))
      .filter((x) => x.q > 0).sort((a, b) => a.l.expiryDate.localeCompare(b.l.expiryDate))
    const key = moleculeKey(p)
    const gth = key ? groupThreshold(s, key) : 0
    const status = total <= 0 ? 'Rupture' : total <= p.threshold ? 'Sous le seuil' : 'En stock'
    const lines = lots.length ? lots : [{ l: undefined, q: 0 }]
    for (const { l, q } of lines) {
      const costBase = l?.purchasePriceBase || purchaseCost(s, p)
      const pau = Math.round(costBase * f), pvu = Math.round(p.salePriceBase * f)
      const qty = Math.round((q / f) * 100) / 100
      const lpat = Math.round(costBase * q), lpvt = Math.round(p.salePriceBase * q)
      pat += lpat; pvt += lpvt
      const days = l ? daysUntil(l.expiryDate, today) : ''
      const obs: string[] = []
      if (l && typeof days === 'number') { if (days < 0) obs.push('Périmé : à retirer de la vente'); else if (days <= s.settings.expiryAlertDays) obs.push(`Expire dans ${days} j`) }
      if (total <= 0) obs.push('À commander'); else if (total <= p.threshold) obs.push('Sous le seuil : à commander')
      if (!(p.salePriceBase > 0)) obs.push('Prix de vente à fixer')
      if (!(costBase > 0)) obs.push("Prix d'achat inconnu")
      if (p.salePriceBase > 0 && costBase > 0 && p.salePriceBase < costBase) obs.push('Vendu à perte')
      if (p.controlled) obs.push('Produit contrôlé')
      const up = last.get(p.id)
      rows.push([rows.length + 1, productLabel(p), p.activeIngredient ?? '', p.dosage, p.form, cat(p), sup(p), l?.batchNumber ?? '',
        l ? new Date(`${l.expiryDate}T12:00:00Z`) : '', days, qty, saleForm, q ? describeQty(p, q) : '0',
        pau || '', lpat || '', pvu || '', lpvt || '', lpvt && lpat ? lpvt - lpat : '', pau && pvu ? Math.round(((pvu - pau) / pau) * 100) : '',
        Math.round((p.threshold / f) * 100) / 100 || '', key ? moleculeLabel(p) : '', gth ? Math.round((gth / f) * 100) / 100 : '', status, obs.join(' · '),
        up ? new Date(up) : ''])
    }
  }
  return { rows, totals: { pat, pvt, lines: rows.length } }
}

/** Classeur Excel : feuille « Stock » (filtres sur l'en-tête) et feuille « Résumé » par catégorie. */
export async function stockWorkbook(s: AppState): Promise<ArrayBuffer> {
  const XLSX = await import('xlsx')
  const { rows, totals } = stockRows(s)
  const now = new Date()
  const title = [[`État du stock — ${s.settings.pharmacyName}`], [`Généré le ${now.toLocaleString('fr-FR')} · ${totals.lines} ligne(s) · valeur d'achat ${totals.pat.toLocaleString('fr-FR')} FC · valeur de vente ${totals.pvt.toLocaleString('fr-FR')} FC`], []]
  const ws = XLSX.utils.aoa_to_sheet([...title, STOCK_HEADERS, ...rows], { cellDates: true })
  const top = title.length
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: top, c: 0 }, e: { r: top + rows.length, c: STOCK_HEADERS.length - 1 } }) }
  ws['!cols'] = [5, 34, 20, 10, 12, 18, 20, 12, 13, 9, 9, 22, 22, 10, 12, 10, 12, 11, 8, 8, 34, 10, 13, 40, 17].map((wch) => ({ wch }))
  const fmt: Record<number, string> = { 8: 'dd/mm/yyyy', 13: '#,##0', 14: '#,##0', 15: '#,##0', 16: '#,##0', 17: '#,##0', 24: 'dd/mm/yyyy hh:mm' }
  for (let r = top + 1; r <= top + rows.length; r++) for (const [c, z] of Object.entries(fmt)) {
    const cell = ws[XLSX.utils.encode_cell({ r, c: Number(c) })]
    if (cell && cell.v !== '') cell.z = z
  }
  // Résumé par catégorie
  const byCat = new Map<string, { n: Set<string>; pat: number; pvt: number; out: number; low: number; exp: number }>()
  for (const r of rows) {
    const c = String(r[5] || 'Sans catégorie')
    const x = byCat.get(c) ?? { n: new Set(), pat: 0, pvt: 0, out: 0, low: 0, exp: 0 }
    x.n.add(String(r[1])); x.pat += Number(r[14]) || 0; x.pvt += Number(r[16]) || 0
    if (r[22] === 'Rupture') x.out++; if (r[22] === 'Sous le seuil') x.low++; if (String(r[23]).startsWith('Périmé')) x.exp++
    byCat.set(c, x)
  }
  const sum = [['Catégorie', 'Produits', 'Valeur d’achat (FC)', 'Valeur de vente (FC)', 'Marge (FC)', 'Lignes en rupture', 'Lignes sous le seuil', 'Lots périmés'],
    ...[...byCat.entries()].map(([c, x]) => [c, x.n.size, x.pat, x.pvt, x.pvt - x.pat, x.out, x.low, x.exp]),
    ['TOTAL', [...byCat.values()].reduce((a, x) => a + x.n.size, 0), totals.pat, totals.pvt, totals.pvt - totals.pat, '', '', '']]
  const ws2 = XLSX.utils.aoa_to_sheet(sum)
  ws2['!cols'] = [24, 10, 18, 18, 16, 16, 18, 12].map((wch) => ({ wch }))
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Stock')
  XLSX.utils.book_append_sheet(wb, ws2, 'Résumé')
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellDates: true }) as ArrayBuffer
}
