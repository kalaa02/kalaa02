// Mise à jour de l'application Android sans réinstaller l'APK.
// L'APK embarque une copie de l'application web. À chaque publication, GitHub Pages publie aussi cette copie
// en zip (updates/latest.json + updates/web-<version>.zip). Au démarrage et au retour au premier plan,
// l'APK compare sa version à celle publiée, télécharge la nouvelle en arrière-plan et l'applique
// au prochain démarrage (ou tout de suite si l'utilisateur le demande). En cas de problème au lancement
// d'une nouvelle version, le module revient automatiquement à la précédente.
import { toast } from '../data/store'

const UPDATE_URL = 'https://kalaa02.github.io/kalaa02/updates/latest.json'
interface Latest { version: string; url: string; date?: string }

let busy = false
let pending: { id: string; version: string } | null = null
/** Nouvelle version téléchargée, prête à être appliquée (pour la bannière). */
export const updateReady = () => !!pending
export const UPDATE_READY_EVENT = 'pharmaflow:update-ready'
// Caisse avec un panier en cours : on n'interrompt pas la vente
const busyScreen = () => location.hash.startsWith('#/vente')

async function updater() {
  const { Capacitor } = await import('@capacitor/core')
  if (!Capacitor.isNativePlatform()) return null
  return (await import('@capgo/capacitor-updater')).CapacitorUpdater
}

/** À appeler au démarrage : confirme que la version lancée fonctionne, puis cherche une mise à jour. */
export async function initLiveUpdate() {
  const up = await updater().catch(() => null)
  if (!up) return
  await up.notifyAppReady().catch(() => {})
  void checkLiveUpdate(false)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void checkLiveUpdate(false)
    // Android ferme rarement l'application : la version téléchargée est appliquée quand elle passe en arrière-plan
    else if (pending && !busyScreen()) void applyNow()
  })
  // application restée ouverte toute la journée : nouvelle vérification toutes les 30 minutes
  setInterval(() => { if (document.visibilityState === 'visible') void checkLiveUpdate(false) }, 30 * 60e3)
}

/** Cherche, télécharge et prépare une mise à jour. `manual` : messages même s'il n'y a rien de nouveau. */
export async function checkLiveUpdate(manual: boolean): Promise<boolean> {
  const up = await updater().catch(() => null)
  if (!up) return false
  if (pending) { if (manual) applyNow(); return true }
  if (busy || !navigator.onLine) { if (manual && !navigator.onLine) toast('Pas de connexion Internet.', 'danger'); return false }
  busy = true
  try {
    const latest = (await (await fetch(`${UPDATE_URL}?t=${Date.now()}`, { cache: 'no-store' })).json()) as Latest
    if (!latest?.version || latest.version === __BUILD_ID__) { if (manual) toast('Vous avez déjà la dernière version.', 'success'); return false }
    // déjà téléchargée lors d'un lancement précédent ?
    const { bundles } = await up.list()
    const ready = bundles.find((b) => b.version === latest.version && b.status !== 'error')
    const b = ready ?? await up.download({ url: latest.url, version: latest.version })
    await up.next({ id: b.id })
    pending = { id: b.id, version: latest.version }
    window.dispatchEvent(new Event(UPDATE_READY_EVENT))
    if (manual) toast('Mise à jour téléchargée : redémarrage…', 'info')
    if (manual) setTimeout(applyNow, 800)
    return true
  } catch {
    if (manual) toast('Vérification impossible. Réessayez plus tard.', 'danger')
    return false
  } finally { busy = false }
}

/** Applique tout de suite la version téléchargée (l'application se recharge). */
export async function applyNow() {
  const up = await updater().catch(() => null)
  if (up && pending) await up.set({ id: pending.id }).catch(() => toast('Redémarrez l’application pour appliquer la mise à jour.', 'info'))
}

export const isNativeApp = async () => !!(await updater().catch(() => null))

/** Bouton « Rechercher une mise à jour » : APK (sans réinstaller) ou site web (rechargement). */
export async function checkUpdate() {
  // application Android : nouvelle version téléchargée depuis le site, sans réinstaller l'APK
  if (await isNativeApp()) { await checkLiveUpdate(true); return }
  if (!navigator.onLine) return toast('Pas de connexion Internet.', 'danger')
  try {
    const html = await (await fetch('./index.html', { cache: 'no-store' })).text()
    const current = [...document.scripts].map((x) => x.getAttribute('src')).find((x) => x?.includes('assets/index-'))
    if (current && html.includes(current.replace(/^\.\//, ''))) return toast('Vous avez déjà la dernière version.', 'success')
    const reg = await navigator.serviceWorker?.getRegistration()
    await reg?.update()
    toast('Nouvelle version trouvée : rechargement…', 'info')
    setTimeout(() => location.reload(), 800)
  } catch { toast('Vérification impossible. Réessayez plus tard.', 'danger') }
}
