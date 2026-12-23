/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
}

// Fontsource packages are CSS-only; Vite resolves them through their export maps.
declare module '@fontsource-variable/big-shoulders-display'
declare module '@fontsource/atkinson-hyperlegible-next/*'
/** True only in the sample-data build (npm run build:demo). */
declare const __DEMO__: boolean
