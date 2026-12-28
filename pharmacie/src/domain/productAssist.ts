// Aides à la saisie d'un produit (reprises du formulaire « Saisie Excel Médicaments ») :
// catégorie proposée automatiquement, produits au même principe actif, lecture du texte d'une boîte.
import { normalize, similarity } from './rules'
import { parseExpiryText, parseGs1 } from './gs1'
import type { AppState, Product } from './types'

/** Mots-clés par famille : servent quand aucun produit semblable n'est encore classé. */
const KEYWORDS: { cat: string[]; keys: string[] }[] = [
  { cat: ['antalgique', 'analgesique', 'douleur'], keys: ['paracetamol', 'doliprane', 'efferalgan', 'dafalgan', 'tramadol', 'aspirine', 'codeine', 'morphine', 'nefopam', 'cadimol'] },
  { cat: ['anti-inflammatoire', 'anti inflammatoire', 'ains'], keys: ['ibuprofene', 'advil', 'diclofenac', 'voltarene', 'naproxene', 'ketoprofene', 'meloxicam', 'celecoxib', 'piroxicam', 'prednisone', 'prednisolone', 'dexamethasone', 'betamethasone'] },
  { cat: ['antibiotique'], keys: ['amoxicilline', 'amoxicillin', 'augmentin', 'azithromycine', 'ciprofloxacine', 'ceftriaxone', 'ceftriaxon', 'cefixime', 'metronidazole', 'doxycycline', 'clarithromycine', 'erythromycine', 'cloxacilline', 'penicilline', 'ampicilline', 'bactrim', 'cotrimoxazole', 'gentamicine', 'norfloxacine'] },
  { cat: ['antipaludique', 'paludisme'], keys: ['artemether', 'lumefantrine', 'coartem', 'artesunate', 'quinine', 'amodiaquine', 'mefloquine', 'primaquine', 'sulfadoxine', 'fansidar'] },
  { cat: ['vitamine', 'complement', 'supplement'], keys: ['vitamine', 'vitamin', 'ascorbique', 'zinc', 'fer ', 'ferreux', 'calcium', 'magnesium', 'folique', 'multivitamine', 'b12', 'b6', 'bien manger'] },
  { cat: ['digestif', 'gastro', 'antiparasitaire', 'vermifuge'], keys: ['omeprazole', 'esomeprazole', 'pantoprazole', 'loperamide', 'smecta', 'maalox', 'spasfon', 'phloroglucinol', 'domperidone', 'metoclopramide', 'albendazole', 'albendazol', 'mebendazole', 'laxatif', 'gaviscon', 'ranitidine'] },
  { cat: ['respiratoire', 'antitussif', 'allergie', 'antihistaminique'], keys: ['salbutamol', 'ventoline', 'carbocisteine', 'ambroxol', 'toux', 'cetirizine', 'loratadine', 'chlorpheniramine', 'promethazine', 'budesonide', 'montelukast'] },
  { cat: ['dermatologie', 'dermato', 'peau'], keys: ['pommade', 'creme', 'cream', 'ketoconazole', 'miconazole', 'clotrimazole', 'betadine', 'fucidine', 'hydrocortisone', 'betasol', 'chlorhexidine'] },
  { cat: ['cardio', 'hypertension', 'cardiovasculaire'], keys: ['amlodipine', 'nifedipine', 'captopril', 'enalapril', 'lisinopril', 'losartan', 'hydrochlorothiazide', 'furosemide', 'atenolol', 'propranolol', 'metformine', 'glibenclamide'] },
  { cat: ['hygiene', 'pansement', 'materiel'], keys: ['compresse', 'seringue', 'gant', 'coton', 'bande', 'sparadrap', 'alcool', 'perfuseur'] },
]

/** Catégorie proposée : d'abord apprise des produits déjà classés (même principe actif, puis même premier mot), sinon par mots-clés. */
export function suggestCategory(s: AppState, name: string, ingredient = '', excludeId?: string): string | undefined {
  const text = normalize(`${name} ${ingredient}`)
  if (text.trim().length < 3) return undefined
  const unclassified = new Set(s.categories.filter((c) => normalize(c.name).includes('classer')).map((c) => c.id))
  const scores = new Map<string, number>()
  const first = normalize(name).split(/\s+/)[0] ?? ''
  for (const p of s.products) {
    if (p.id === excludeId || p.deletedAt || unclassified.has(p.categoryId)) continue
    if (ingredient && p.activeIngredient && similarity(ingredient, p.activeIngredient) > 0.85) scores.set(p.categoryId, (scores.get(p.categoryId) ?? 0) + 3)
    else if (first.length >= 4 && normalize(p.name).split(/\s+/)[0] === first) scores.set(p.categoryId, (scores.get(p.categoryId) ?? 0) + 1)
  }
  if (scores.size) return [...scores.entries()].sort((a, b) => b[1] - a[1])[0][0]
  const live = s.categories.filter((c) => !c.archived)
  for (const rule of KEYWORDS) {
    if (!rule.keys.some((k) => text.includes(k))) continue
    const c = live.find((x) => rule.cat.some((w) => normalize(x.name).includes(w)))
    if (c) return c.id
  }
  return undefined
}

/** Autres produits au même principe actif (pour éviter les doublons sous un autre nom commercial). */
export function sameIngredient(s: AppState, ingredient: string, excludeId?: string): Product[] {
  const q = normalize(ingredient).trim()
  if (q.length < 4) return []
  return s.products.filter((p) => p.id !== excludeId && !p.deletedAt && p.activeIngredient && similarity(q, p.activeIngredient) > 0.85).slice(0, 5)
}

export interface BoxReading { name: string; dosage: string; expiry: string; batch: string }

/** Lecture du texte d'une boîte (photo) : nom, dosage, péremption (MM/AAAA → dernier jour du mois), lot. */
export function parseBoxText(raw: string): BoxReading {
  const text = String(raw || '').replace(/\r/g, '\n')
  let expiry = ''
  const exp = text.match(/(?:EXP|EXPIRY|PER|PEREMP|VAL|USE BY|DLU)[^0-9\n]{0,8}(0?[1-9]|1[0-2])\s*[/\-.\s]\s*(20\d{2}|\d{2})\b/i)
    ?? text.match(/\b(0?[1-9]|1[0-2])\s*[/\-.]\s*(20[2-4]\d)\b/)
  if (exp) {
    const y = Number(exp[2].length === 2 ? `20${exp[2]}` : exp[2]), m = Number(exp[1])
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
    expiry = `${y}-${String(m).padStart(2, '0')}-${String(last).padStart(2, '0')}`
  }
  const dose = text.match(/\b(\d+(?:[.,]\d+)?(?:\s*\/\s*\d+(?:[.,]\d+)?)?)\s*(mg|g|ml|mcg|µg|ui|%)(?![a-z])/i)
  const dosage = dose ? `${dose[1].replace(/\s+/g, '')} ${dose[2].toLowerCase()}` : ''
  const batch = text.match(/\b(?:LOT|BATCH|B\.?N\.?|BN)\s*(?:N[O°.]?)?\s*[:.]?\s*([A-Z0-9-]{3,15})/i)?.[1] ?? ''
  const lines = text.split('\n').map((l) => l.replace(/[^\p{L}\p{N} +\-/.,%]/gu, ' ').replace(/\s+/g, ' ').trim()).filter((l) => l.length >= 4)
  const name = (lines.find((l) => !/\b(EXP|LOT|FAB|BN|MFG|DATE|PRIX|CODE|BATCH|MANUFACTURED|COMPOSITION|EACH|CHAQUE)\b/i.test(l) && /\p{L}{4,}/u.test(l)) ?? '')
    .replace(dose?.[0] ?? '\u0000', '').trim().slice(0, 48)
  return { name, dosage, expiry, batch }
}

/** Réduit une photo (JPEG ~ 200 px) pour qu'elle reste légère dans la base et la synchronisation. */
export async function shrinkPhoto(file: Blob, max = 200): Promise<string> {
  const bmp = await createImageBitmap(file)
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k)
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
  return c.toDataURL('image/jpeg', 0.72)
}

/** Ce qu'on retient de plusieurs photos d'une même boîte (faces différentes). */
export interface BoxFill {
  name: string; dosage: string; ingredient: string; form: string; expiry: string; batch: string; barcode: string
  /** conditionnement lu : « 3 x 10 » (plaquettes × unités) ou « boîte de 20 » */
  pack?: { blisters: number; perBlister: number } | { perBox: number }
}
export interface FaceReading { text: string; title: string; h: number }

const FORM_WORDS: [RegExp, string][] = [
  [/\b(comprim[eé]s?|tablets?|cps?)\b/i, 'comprimé'], [/\b(g[eé]lules?|capsules?|caps)\b/i, 'gélule'], [/\b(sirop|syrup)\b/i, 'sirop'],
  [/\b(suspension)\b/i, 'suspension'], [/\b(injectable|injection|ampoules?|inj)\b/i, 'injectable'], [/\b(suppositoires?|suppository)\b/i, 'suppositoire'],
  [/\b(pommade|ointment)\b/i, 'pommade'], [/\b(cr[eè]me|cream)\b/i, 'crème'], [/\b(collyre|eye drops?)\b/i, 'collyre'], [/\b(sachets?|poudre|powder)\b/i, 'sachet'],
]
const NOT_INGREDIENT = /^(comprim|tablet|g[eé]lule|capsule|chaque|each|contient|contains|sirop|boite|box|dose|pour|for|film|pellicul|enrob|coated|sec|usage)/i

/**
 * Fusionne la lecture de plusieurs faces : le nom vient de la face où il est écrit le plus gros,
 * la péremption et le lot du code carré GS1 s'il a été lu (plus fiable que le texte), sinon du texte.
 */
export function mergeBoxReadings(faces: FaceReading[], codes: string[], forms: string[] = []): BoxFill {
  const all = faces.map((x) => x.text).join('\n')
  const per = faces.map((x) => parseBoxText(x.text))
  const best = [...faces].filter((x) => x.title).sort((a, b) => b.h - a.h)[0]
  const name = best?.title || per.find((r) => r.name)?.name || ''
  const dosage = per.find((r) => r.dosage)?.dosage ?? ''
  // codes : GS1 (DataMatrix / QR) d'abord, puis EAN
  let expiry = '', batch = '', gtin = ''
  for (const c of codes) {
    const g = parseGs1(c)
    if (g) { gtin ||= g.gtin ?? ''; expiry ||= g.expiry ?? ''; batch ||= g.batch ?? '' }
  }
  // le code imprimé sous les barres (EAN) de préférence ; sinon le GTIN du code carré
  const barcode = codes.map((c) => c.trim()).find((c) => /^\d{8,13}$/.test(c)) ?? gtin
  expiry ||= per.find((r) => r.expiry)?.expiry || parseExpiryText(all) || ''
  batch ||= per.find((r) => r.batch)?.batch ?? ''
  // principe actif : après « composition / contient / contains », sinon le mot devant un dosage, s'il diffère du nom
  const lines = all.split('\n').map((l) => l.trim()).filter(Boolean)
  let ingredient = ''
  const comp = all.match(/(?:composition|contient|contains|principe actif|substance active|active ingredient|DCI)\s*[:\-]?\s*(?:[^\n]*?(?:contient|contains)\s*[:\-]?)?\s*\n?\s*([A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\- ]{3,40}?)\s*(?:\(|\d|\n|,|$)/i)
  if (comp && !NOT_INGREDIENT.test(comp[1].trim())) ingredient = comp[1].trim()
  if (!ingredient) {
    const firstName = normalize(name).split(/\s+/)[0] ?? ''
    for (const l of lines) {
      const m = l.match(/([A-Za-zÀ-ÿ]{4,}(?:\s+[A-Za-zÀ-ÿ]{4,})?)\s+\d+(?:[.,]\d+)?\s*(?:mg|g|ml|mcg|µg|ui)\b/i)
      if (m && !NOT_INGREDIENT.test(m[1]) && normalize(m[1]).split(/\s+/)[0] !== firstName) { ingredient = m[1]; break }
    }
  }
  // forme : premier mot reconnu, ramené à la liste des formes de la pharmacie
  let form = ''
  for (const [re, w] of FORM_WORDS) if (re.test(all)) { form = forms.find((f) => normalize(f).startsWith(normalize(w).slice(0, 5))) ?? ''; if (form) break }
  // conditionnement : « 3 x 10 », « 2 blisters de 10 », « boîte de 20 », « 30 comprimés »
  let pack: BoxFill['pack']
  const axb = all.match(/\b(\d{1,2})\s*(?:x|×|blisters?\s*(?:de|of)|plaquettes?\s*de)\s*(\d{1,3})\b/i)
  if (axb && +axb[1] >= 1 && +axb[1] <= 20 && +axb[2] >= 2 && +axb[2] <= 100) pack = { blisters: +axb[1], perBlister: +axb[2] }
  else {
    const n = all.match(/\b(?:bo[iî]te|box|pack|flacon)\s*(?:de|of)\s*(\d{1,3})\b/i) ?? all.match(/\b(\d{1,3})\s*(?:ampoules|sachets|suppositoires|comprim[eé]s|g[eé]lules|tablets|capsules)\b/i)
    if (n && +n[1] >= 2 && +n[1] <= 500) pack = { perBox: +n[1] }
  }
  return { name, dosage, ingredient: ingredient.replace(/\s+/g, ' '), form, expiry, batch, barcode, pack }
}
