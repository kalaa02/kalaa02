import type { User } from '../domain/types'

// Fiche « nouveau produit » en cours, gardée le temps de la session : si Android ferme l'application
// (photo, appel, manque de mémoire), la fiche est rouverte telle quelle au retour.
export const DRAFT_KEY = 'pharmaflow.productDraft'
export type Draft = { at: number; f: unknown; price: string; stock: unknown }
export function productDraft(): Draft | null {
  try { const d = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null') as Draft | null; return d && Date.now() - d.at < 2 * 3600e3 ? d : null } catch { return null }
}
export const clearProductDraft = () => sessionStorage.removeItem(DRAFT_KEY)

/** Fiche utilisée : choix fait par le Responsable pour la personne, sinon selon le rôle (Responsable : ancienne, Opérateur : nouvelle). */
export const productFormStyle = (u?: Pick<User, 'role' | 'productForm'> | null): 'classic' | 'steps' => u?.productForm ?? (u?.role === 'manager' ? 'classic' : 'steps')
