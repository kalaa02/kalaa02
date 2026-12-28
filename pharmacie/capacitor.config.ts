import type { CapacitorConfig } from '@capacitor/cli'

// Application Android (APK) : le même code que la version web, embarqué dans l'APK (fonctionne hors ligne dès l'installation).
const config: CapacitorConfig = {
  appId: 'cd.pharmaflow.app',
  appName: 'PharmaFlow',
  webDir: 'dist',
  android: { allowMixedContent: false },
  // Connexion Google native (sélecteur de compte Android) : seul le fournisseur Google est embarqué.
  // Mise à jour sans réinstaller : gérée par l'app (src/app/liveUpdate.ts) depuis GitHub Pages, sans service externe.
  plugins: { CapacitorUpdater: { autoUpdate: false, appReadyTimeout: 15000, statsUrl: '', resetWhenUpdate: true }, SocialLogin: { providers: { google: true, facebook: false, apple: false, twitter: false }, logLevel: 1 } },
}

export default config
