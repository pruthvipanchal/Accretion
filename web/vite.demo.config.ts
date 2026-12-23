// Builds the app with sample data into dist-demo: a few files with relative
// paths that work from any folder, or inside another page's frame.
import react from '@vitejs/plugin-react'
import { type Plugin, defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

/** A frame may have no origin, and then a browser refuses to load modules. */
const classicScript: Plugin = {
  name: 'classic-script',
  enforce: 'post',
  transformIndexHtml: { order: 'post', handler: (html) => html.replace('type="module" crossorigin', 'defer').replaceAll(' crossorigin', '') },
}

export default defineConfig({
  root: 'demo',
  base: './',
  publicDir: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __DEMO__: true, __ANDROID__: false },
  plugins: [react(), classicScript],
  build: {
    outDir: '../dist-demo',
    emptyOutDir: true,
    cssCodeSplit: false, // else the styles arrive with the script, after the first paint
    chunkSizeWarningLimit: 800,
    // Fonts are refused for the same reason, so the ones in use travel inside the stylesheet.
    assetsInlineLimit: (file) => file.endsWith('.woff2') && /-latin-(wght|\d+)-/.test(file),
    rollupOptions: { output: { format: 'iife', entryFileNames: 'assets/app.js', assetFileNames: 'assets/[name][extname]' } },
  },
})
