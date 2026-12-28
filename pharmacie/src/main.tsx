import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { getState } from './data/store'
import { applyTextSize, watchScreenSize } from './app/textSize'

applyTextSize()
watchScreenSize()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Appareil synchronisé : reprise de la synchronisation en ligne (chargée à la demande)
if (getState().cloud?.connected) import('./data/cloud').then((m) => m.resume()).catch((e) => console.error(e))

// Application Android : mise à jour sans réinstaller l'APK
import('./app/liveUpdate').then((m) => m.initLiveUpdate()).catch(() => {})

// Service worker : site web seulement. Dans l'APK, il servirait l'ancienne version gardée en cache
// au lieu de la version installée par la mise à jour : on le retire, avec son cache.
const nativeApp = !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.()
if (nativeApp && 'serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => void r.unregister())).catch(() => {})
  if ('caches' in window) caches.keys().then((ks) => ks.forEach((k) => void caches.delete(k))).catch(() => {})
}
if ('serviceWorker' in navigator && import.meta.env.PROD && !nativeApp) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      // Vérifie les mises à jour quand l'app revient au premier plan.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}) })
    }).catch(() => {})
  })
}
