// Groupes « même molécule » : principe actif + dosage + forme, spécialités (marques d'origine, souvent
// européennes) à part des génériques. Sert au seuil d'alerte commun : une petite pharmacie n'a pas tous les
// noms commerciaux, l'important est qu'il reste assez de la molécule.
import type { Product } from './types'
import { FORM_LABEL, analyzeProduct, canonText, phon } from './productMatch'

/** Principes actifs courants (nom affiché). Repérés dans le nom, même mal orthographiés. */
const DCI = [
  'Paracétamol', 'Ibuprofène', 'Diclofénac', 'Indométacine', 'Kétoprofène', 'Piroxicam', 'Tramadol', 'Acide acétylsalicylique',
  'Amoxicilline', 'Amoxicilline + acide clavulanique', 'Ampicilline', 'Cloxacilline', 'Phénoxyméthylpénicilline', 'Benzathine benzylpénicilline', 'Benzylpénicilline',
  'Ceftriaxone', 'Céfotaxime', 'Céfixime', 'Céfuroxime', 'Céfalexine', 'Cefadroxil', 'Azithromycine', 'Érythromycine', 'Clarithromycine',
  'Gentamicine', 'Kanamycine', 'Lincomycine', 'Tétracycline', 'Doxycycline', 'Ciprofloxacine', 'Ofloxacine', 'Norfloxacine', 'Lévofloxacine',
  'Cotrimoxazole', 'Métronidazole', 'Tinidazole', 'Secnidazole', 'Chloramphénicol', 'Nitrofurantoïne',
  'Artésunate', 'Artéméther', 'Artéméther + luméfantrine', 'Quinine', 'Sulfadoxine + pyriméthamine', 'Amodiaquine', 'Dihydroartémisinine + pipéraquine',
  'Albendazole', 'Mébendazole', 'Praziquantel', 'Ivermectine', 'Nystatine', 'Fluconazole', 'Kétoconazole', 'Clotrimazole', 'Miconazole', 'Griséofulvine',
  'Dexaméthasone', 'Prednisolone', 'Prednisone', 'Hydrocortisone', 'Bétaméthasone',
  'Prométhazine', 'Chlorphénamine', 'Cétirizine', 'Loratadine', 'Cyproheptadine', 'Chlorpromazine', 'Halopéridol', 'Diazépam', 'Bromazépam', 'Phénobarbital', 'Valproate de sodium', 'Carbamazépine',
  'Kétamine', 'Lidocaïne', 'Papavérine', 'Butylscopolamine', 'Métoclopramide', 'Dompéridone', 'Lopéramide',
  'Oméprazole', 'Ésoméprazole', 'Pantoprazole', 'Cimétidine', 'Ranitidine',
  'Furosémide', 'Hydrochlorothiazide', 'Amlodipine', 'Nifédipine', 'Captopril', 'Énalapril', 'Méthyldopa', 'Digoxine', 'Métformine', 'Glibenclamide', 'Gliclazide', 'Glimépiride',
  'Salbutamol', 'Aminophylline', 'Ambroxol', 'Carbocistéine', 'Bromhexine', 'Dextrométhorphane',
  'Progestérone', 'Dydrogestérone', 'Testostérone', 'Ocytocine', 'Misoprostol',
  'Piracétam', 'Vitamine B12', 'Vitamine K1', 'Vitamine C', 'Vitamine B complexe', 'Multivitamines', 'Acide folique', 'Fer', 'Calcium', 'Zinc', 'Thiamine',
  'Gluconate de calcium', 'Chlorure de potassium', 'Glucose', 'Chlorure de sodium', 'Sels de réhydratation orale', 'Eau pour préparation injectable',
]

/** Noms commerciaux courants → principe actif (premier mot du nom). */
const BRANDS: Record<string, string> = {
  DOLIPRANE: 'Paracétamol', EFFERALGAN: 'Paracétamol', PARALGAN: 'Paracétamol', PANADOL: 'Paracétamol', TEMPAR: 'Paracétamol', PANAL: 'Paracétamol',
  IBU: 'Ibuprofène', IBUCAP: 'Ibuprofène', BRUFEN: 'Ibuprofène', ADVIL: 'Ibuprofène', VOLTARENE: 'Diclofénac', TRAMASIF: 'Tramadol', TRAMAL: 'Tramadol',
  AMOXY: 'Amoxicilline', AMOXYL: 'Amoxicilline', CLAMOXYL: 'Amoxicilline', MOXYCLAV: 'Amoxicilline + acide clavulanique', AUGMENTIN: 'Amoxicilline + acide clavulanique',
  CXONE: 'Ceftriaxone', CXON: 'Ceftriaxone', CEFEX: 'Ceftriaxone', CERAXON: 'Ceftriaxone', ROCEPHINE: 'Ceftriaxone', TRIAXON: 'Ceftriaxone',
  PROTAX: 'Céfotaxime', CEFATAX: 'Céfotaxime', CLAFORAN: 'Céfotaxime', ZINNAT: 'Céfuroxime', AZISIF: 'Azithromycine', ZITHROMAX: 'Azithromycine',
  PENV: 'Phénoxyméthylpénicilline', PENIV: 'Phénoxyméthylpénicilline', OSPEN: 'Phénoxyméthylpénicilline', EXTENCILLINE: 'Benzathine benzylpénicilline',
  BACTRIM: 'Cotrimoxazole', FLAGYL: 'Métronidazole', METRO: 'Métronidazole', TINIZOL: 'Tinidazole', FASIGYN: 'Tinidazole',
  ARTESET: 'Artésunate', MALASU: 'Artésunate', ARTESUN: 'Artésunate', COARTEM: 'Artéméther + luméfantrine', LUFART: 'Artéméther + luméfantrine', FANSIDAR: 'Sulfadoxine + pyriméthamine', MALADOX: 'Sulfadoxine + pyriméthamine', FALCIDOX: 'Sulfadoxine + pyriméthamine',
  TANZOL: 'Albendazole', WORMEX: 'Albendazole', ZENTEL: 'Albendazole', VERMOX: 'Mébendazole', NYSTIN: 'Nystatine', MYCOSTATINE: 'Nystatine', KETAZOL: 'Kétoconazole', DIFLUCAN: 'Fluconazole',
  CELESTENE: 'Bétaméthasone', SOLUMEDROL: 'Méthylprednisolone', PHENERGAN: 'Prométhazine', LARGACTIL: 'Chlorpromazine', VALIUM: 'Diazépam', HALDOL: 'Halopéridol', LEXOTAN: 'Bromazépam', DEPAKINE: 'Valproate de sodium', TEGRETOL: 'Carbamazépine',
  CYPLA: 'Cyproheptadine', CYPOMEX: 'Cyproheptadine', CYPRO: 'Cyproheptadine', PERIACTINE: 'Cyproheptadine',
  BUSCOPAN: 'Butylscopolamine', PRIMPERAN: 'Métoclopramide', MOTILIUM: 'Dompéridone', IMODIUM: 'Lopéramide',
  ESOMEX: 'Ésoméprazole', NEXIUM: 'Ésoméprazole', PH4: 'Pantoprazole', MOPRAL: 'Oméprazole', LASIX: 'Furosémide', AMLOR: 'Amlodipine', ADALATE: 'Nifédipine', GLUCOPHAGE: 'Métformine', DAONIL: 'Glibenclamide', GLIBEN: 'Glibenclamide', DIAMICRON: 'Gliclazide',
  VENTOLINE: 'Salbutamol', SEKROL: 'Ambroxol', MUCOSOLVAN: 'Ambroxol', FLUDITEC: 'Carbocistéine', BRONCHOKOD: 'Carbocistéine',
  DUPHASTON: 'Dydrogestérone', NOTRISIF: 'Piracétam', NOOTROPYL: 'Piracétam', BENERVA: 'Thiamine', TOTHEMA: 'Fer', TOT: 'Fer', TARDYFERON: 'Fer', CALBONE: 'Calcium', CEZINC: 'Zinc', SRO: 'Sels de réhydratation orale', KCL: 'Chlorure de potassium',
}

/** Marques d'origine (souvent européennes) : groupées à part des génériques. */
const SPECIALTY_BRANDS = new Set(['DOLIPRANE', 'EFFERALGAN', 'PANADOL', 'ADVIL', 'VOLTARENE', 'CLAMOXYL', 'AUGMENTIN', 'ROCEPHINE', 'CLAFORAN', 'ZINNAT', 'ZITHROMAX', 'EXTENCILLINE', 'BACTRIM', 'FLAGYL', 'FASIGYN', 'COARTEM', 'FANSIDAR', 'ZENTEL', 'VERMOX', 'MYCOSTATINE', 'DIFLUCAN', 'CELESTENE', 'SOLUMEDROL', 'PHENERGAN', 'LARGACTIL', 'VALIUM', 'HALDOL', 'LEXOTAN', 'DEPAKINE', 'TEGRETOL', 'PERIACTINE', 'BUSCOPAN', 'PRIMPERAN', 'MOTILIUM', 'IMODIUM', 'NEXIUM', 'MOPRAL', 'LASIX', 'AMLOR', 'ADALATE', 'GLUCOPHAGE', 'DAONIL', 'DIAMICRON', 'VENTOLINE', 'SEKROL', 'MUCOSOLVAN', 'FLUDITEC', 'BRONCHOKOD', 'DUPHASTON', 'NOOTROPYL', 'BENERVA', 'TOTHEMA', 'TARDYFERON', 'ROVIGON', 'DIGOXIN'])

// vitamines, sels et minéraux : reconnus seulement par des règles précises (pas de rapprochement approximatif)
const dciKeys = DCI.filter((d) => !/^(Vitamine|Multivitamines|Fer$|Calcium|Zinc|Glucose|Chlorure|Gluconate|Sels|Eau)/.test(d))
  .map((d) => ({ label: d, k: phon(canonText(d).replace(/[^A-Z0-9]/g, '')) }))
const firstWord = (name: string) => canonText(name).replace(/([A-Z])-(?=[A-Z])/g, '$1').split(/[\s(-]/)[0].replace(/[^A-Z0-9]/g, '')

/** Principe actif reconnu dans un texte (nom, DCI entre parenthèses…) ; rien si incertain. */
export function matchDci(text: string): string | undefined {
  const words = canonText(text).split(/[\s()*/+,-]+/).filter((w) => w.length >= 4 && !/\d/.test(w))
  for (const w of words) {
    const k = phon(w)
    if (k.length < 5) continue
    const hit = dciKeys.find((d) => {
      const n = Math.min(k.length, d.k.length, 8)
      return n >= 5 && d.k.slice(0, n) === k.slice(0, n) && Math.abs(d.k.length - k.length) <= 4
    })
    if (hit) return hit.label
  }
  return undefined
}

/** Proposition de principe actif pour un produit (nom commercial connu, DCI dans le nom ou entre parenthèses). */
export function guessIngredient(p: Pick<Product, 'name' | 'dosage' | 'form'>): string | undefined {
  const fw = firstWord(p.name)
  if (BRANDS[fw]) return BRANDS[fw]
  const c = canonText(p.name)
  if (/\bCO.?TRIMOXAZOL/.test(c)) return 'Cotrimoxazole'
  if (/AMOX/.test(c) && /CLAV/.test(c)) return 'Amoxicilline + acide clavulanique'
  if (/ART[EH]+M[EÉ]TH?ER/.test(c) && /LUM[EÉ]FANTRIN/.test(c)) return 'Artéméther + luméfantrine'
  if (/\bPENI?\s*-?\s*V\b/.test(c)) return 'Phénoxyméthylpénicilline'
  if (/\bCALCIUM\s+GLUCONAT/.test(c)) return 'Gluconate de calcium'
  if (/\bTETRA\b/.test(c) && !/\bPACK\b/.test(c)) return 'Tétracycline'
  if (/\bCHLORA?M?PH?ENICOL/.test(c)) return 'Chloramphénicol'
  if (/\bSUPER\s*A\s*-?\s*PETI|\(CYPRO\)/.test(c)) return 'Cyproheptadine'
  if (/\b(TRIOSIF|TRIBEX)\b|VIT\s*B1\s*\+\s*VIT\s*B6/.test(c)) return 'Vitamines B1 + B6 + B12'
  if (/\bPENI(CILLINE)?\s*2[.,]4\s*MEGA/.test(c)) return 'Benzathine benzylpénicilline'
  if (/\b(SERUM|SOLUTION)\s+PHYSIO/.test(c)) return 'Chlorure de sodium'
  if (/\b(SERUM|SOLUTE)?\s*GLUCOS[EÉ]?\b/.test(c) && !/\bCALCIUM\b/.test(c)) return 'Glucose'
  const vit = c.match(/\bVITAMINE?\s+(B12|K1|C|B\s*COMP\w*)\b/)
  if (vit) return /COMP/.test(vit[1]) ? 'Vitamine B complexe' : `Vitamine ${vit[1]}`
  if (/\bMULTIVITAMIN/.test(c)) return 'Multivitamines'
  const a = analyzeProduct(p)
  // DCI entre parenthèses : « TANZOL (ALBENDAZOL) » ; mélanges (« PARA*DICLO… ») laissés à compléter
  if (a.ingredient) { const m = matchDci(a.ingredient); if (m) return m; if (/^[\p{L} ]{5,}$/u.test(a.ingredient)) return a.ingredient }
  return matchDci(p.name)
}

/** Spécialité (marque d'origine) : marquée « (EUROP) » sur les factures, ou marque connue. */
export function guessSpecialty(p: Pick<Product, 'name'>): boolean {
  return /\bEUROP?E?\b/.test(canonText(p.name)) || SPECIALTY_BRANDS.has(firstWord(p.name))
}

/** Clé du groupe : principe actif + dosage + forme + spécialité/générique. Vide sans principe actif. */
export function moleculeKey(p: Pick<Product, 'name' | 'dosage' | 'form' | 'activeIngredient' | 'specialty'>): string {
  if (!p.activeIngredient?.trim()) return ''
  const a = analyzeProduct(p)
  const dose = a.dosage ? canonText(a.dosage).replace(/\s+/g, '') : ''
  return [phon(canonText(p.activeIngredient).replace(/[^A-Z0-9+]/g, '')), dose, a.form || canonText(p.form), p.specialty ? 'S' : 'G'].join('|')
}

/** Libellé lisible d'un groupe : « Paracétamol 500 mg · Comprimé · générique ». */
export function moleculeLabel(p: Pick<Product, 'name' | 'dosage' | 'form' | 'activeIngredient' | 'specialty'>): string {
  const a = analyzeProduct(p)
  return `${p.activeIngredient?.trim()}${a.dosage ? ` ${a.dosage}` : ''} · ${FORM_LABEL[a.form] ?? p.form ?? ''} · ${p.specialty ? 'spécialité' : 'générique'}`
}

export interface MoleculeGroup { key: string; label: string; products: Product[] }

/** Groupes de produits actifs de même molécule (tous, y compris ceux d'un seul nom). */
export function moleculeGroups(products: Product[]): MoleculeGroup[] {
  const m = new Map<string, MoleculeGroup>()
  for (const p of products) {
    if (p.deletedAt || !p.active) continue
    const key = moleculeKey(p)
    if (!key) continue
    const g = m.get(key) ?? { key, label: moleculeLabel(p), products: [] }
    g.products.push(p)
    m.set(key, g)
  }
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label))
}
