/// <reference types="vite/client" />

declare const __APP_VERSION__: string

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
}

// A Fontsource package is CSS only; Vite resolves it through its export map.
declare module '@fontsource-variable/sofia-sans'
/** True only in the sample-data build (npm run build:demo). */
declare const __DEMO__: boolean
/** True only in the build that goes into the Android app (npm run build:android). */
declare const __ANDROID__: boolean
