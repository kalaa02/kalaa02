import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { getState } from './data/store'
import { applyTextSize } from './app/textSize'

applyTextSize()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Appareil synchronisé : reprise de la synchronisation en ligne (chargée à la demande)
if (getState().cloud?.connected) import('./data/cloud').then((m) => m.resume()).catch((e) => console.error(e))

// Application Android : mise à jour sans réinstaller l'APK
import('./app/liveUpdate').then((m) => m.initLiveUpdate()).catch(() => {})

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      // Vérifie les mises à jour quand l'app revient au premier plan.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}) })
    }).catch(() => {})
  })
}
