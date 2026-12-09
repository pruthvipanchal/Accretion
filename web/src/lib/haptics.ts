// A light tap of haptic feedback where the platform supports it (Android
// browsers). Silent elsewhere, and off when the user prefers reduced motion.
const reduce = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null

export function haptic(pattern: number | number[] = 12): void {
  if (reduce?.matches || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return
  try {
    navigator.vibrate(pattern)
  } catch {
    // Some browsers throw without a user gesture; feedback is optional.
  }
}
