// Codes couleur d'urgence, les mêmes partout (liste des produits, alertes, tableau de bord, notifications).
// Du plus urgent au moins urgent : périmé (rouge), rupture (violet), péremption proche (orange),
// sous le seuil (jaune), dette fournisseur (bleu), réquisition (bleu-vert), en stock (vert).

export type Urgency = 'expired' | 'out_of_stock' | 'expiry' | 'low_stock' | 'debt' | 'requisition' | 'anomaly' | 'ok'

export const URGENCY: Record<Urgency, { label: string; rank: number; badge: string; dot: string; hint: string }> = {
  expired: { label: 'Périmé en stock', rank: 0, badge: 'bg-red-600 text-white ring-red-700', dot: 'bg-red-600 ring-red-100', hint: 'Lot périmé encore en stock : à retirer de la vente' },
  out_of_stock: { label: 'Rupture', rank: 1, badge: 'bg-violet-600 text-white ring-violet-700', dot: 'bg-violet-600 ring-violet-100', hint: 'Plus rien à vendre' },
  expiry: { label: 'Péremption proche', rank: 2, badge: 'bg-orange-100 text-orange-800 ring-orange-300', dot: 'bg-orange-500 ring-orange-100', hint: 'Lot qui périme bientôt' },
  low_stock: { label: 'Sous le seuil', rank: 3, badge: 'bg-yellow-100 text-yellow-800 ring-yellow-300', dot: 'bg-yellow-400 ring-yellow-100', hint: 'Stock bas : à commander' },
  debt: { label: 'Dette fournisseur', rank: 4, badge: 'bg-sky-100 text-sky-800 ring-sky-300', dot: 'bg-sky-500 ring-sky-100', hint: 'Facture impayée depuis plus de 30 jours' },
  requisition: { label: 'Réquisition', rank: 5, badge: 'bg-teal-100 text-teal-800 ring-teal-300', dot: 'bg-teal-500 ring-teal-100', hint: 'Liste des produits à commander' },
  anomaly: { label: 'Anomalie', rank: 6, badge: 'bg-slate-200 text-slate-700 ring-slate-300', dot: 'bg-slate-500 ring-slate-100', hint: 'À vérifier' },
  ok: { label: 'En stock', rank: 7, badge: 'bg-emerald-50 text-emerald-800 ring-emerald-200', dot: 'bg-emerald-500 ring-emerald-100', hint: 'Rien à signaler' },
}

export const LEGEND: Urgency[] = ['expired', 'out_of_stock', 'expiry', 'low_stock', 'ok']
