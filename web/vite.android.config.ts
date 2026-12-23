// Builds the app for the Android shell, which serves dist-android from its own
// files. Everything is on the phone already, so there is no service worker.
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __DEMO__: false, __ANDROID__: true },
  plugins: [react()],
  build: { outDir: 'dist-android', emptyOutDir: true, chunkSizeWarningLimit: 800, target: 'chrome111' },
})
