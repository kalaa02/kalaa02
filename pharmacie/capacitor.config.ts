import type { CapacitorConfig } from '@capacitor/cli'

// Application Android (APK) : le même code que la version web, embarqué dans l'APK (fonctionne hors ligne dès l'installation).
const config: CapacitorConfig = {
  appId: 'cd.pharmaflow.app',
  appName: 'PharmaFlow',
  webDir: 'dist',
  android: { allowMixedContent: false },
}

export default config
