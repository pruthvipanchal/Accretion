// What the Android app offers the page inside it (android/phone, Bridge.kt).
// Calls return at once. What takes longer ends in an event on the window:
//
//   accretion:log        a log may have changed
//   accretion:watch      the watch came, went, or got the app
//   accretion:reminders  someone answered the question about notifications
//
// The other way round, Android's back button calls window.accretionBack.
export interface Android {
  /** Hands over the newest plan, for the watch and for reminders. */
  send(plan: string): void
  /** The logs of the watch and of this phone's own notifications, as one JSON list. */
  logs(): string
  /** `{ installed, connected, name }` of the watch, as JSON. */
  watch(): string
  /** Whether reminders come: "on", "off", or "blocked" in Android's settings. */
  reminders(): string
  /** Turns them on or off. Where they are blocked, it opens the settings. */
  remind(on: boolean): void
  /** Rings at a time (in milliseconds) if the app isn't on screen by then. 0 takes it back. */
  ring(at: number, title: string, text: string): void
  /** Lets someone choose where a file goes. */
  save(name: string, type: string, text: string): void
  /** Whether the page is dark, so that Android's own bars match. */
  bars(dark: boolean): void
}

declare global {
  interface Window {
    AccretionAndroid?: Android
    accretionBack?: () => boolean
  }
}

/** Undefined in a browser, and then no trace of it is left in the build. */
export const android: Android | undefined = __ANDROID__ ? window.AccretionAndroid : undefined
