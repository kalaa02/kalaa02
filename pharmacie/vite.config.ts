import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Version affichée dans l'app : date et heure de construction (heure de Lubumbashi).
const version = new Date().toLocaleString('fr-FR', { timeZone: 'Africa/Lubumbashi', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(',', '')

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(version), __BUILD_ID__: JSON.stringify(process.env.BUILD_ID || `dev-${Date.now()}`) },
  plugins: [react(), tailwindcss()],
  test: { environment: 'node' },
} as never)
