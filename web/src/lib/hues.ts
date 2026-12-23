// Each habit has one colour, used wherever the habit appears: its piece of the
// dial, its row, its page, its charts and the watch. Three shades cover every
// role on white and on black: `hex` draws rings (3:1 on white), `bright` is the
// dark theme and the watch, `deep` is text on white and carries white text.
import type { CSSProperties } from 'react'
import type { Habit } from '../engine/types'
import { iconOf } from './icons'

export interface Hue {
  id: string
  name: string
  /** What a habit stores, and what the server checks: #rrggbb. */
  hex: string
  bright: string
  deep: string
}

export const HUES: readonly Hue[] = [
  { id: 'violet', name: 'Violet', hex: '#7a5af8', bright: '#a48afb', deep: '#6a4bea' },
  { id: 'orange', name: 'Orange', hex: '#ef6820', bright: '#ff934a', deep: '#b8420a' },
  { id: 'blue', name: 'Blue', hex: '#1f70f5', bright: '#5c9dff', deep: '#1a5fd6' },
  { id: 'green', name: 'Green', hex: '#12a150', bright: '#3fd07c', deep: '#0b7a3c' },
  { id: 'pink', name: 'Pink', hex: '#dd2590', bright: '#f670c7', deep: '#c11574' },
  { id: 'cyan', name: 'Cyan', hex: '#0694c4', bright: '#2bbbea', deep: '#086f95' },
  { id: 'gold', name: 'Gold', hex: '#b7791f', bright: '#e6ac45', deep: '#946012' },
  { id: 'red', name: 'Red', hex: '#d92f3c', bright: '#ff6f78', deep: '#c0232f' },
  { id: 'teal', name: 'Teal', hex: '#0b8f86', bright: '#2fd6c8', deep: '#08756e' },
  { id: 'plum', name: 'Plum', hex: '#a32fbf', bright: '#dd88ee', deep: '#9127ab' },
  { id: 'lime', name: 'Lime', hex: '#6b9100', bright: '#b4d63a', deep: '#567500' },
  { id: 'slate', name: 'Slate', hex: '#5a6780', bright: '#9aa6bd', deep: '#4c5870' },
]

const byId = new Map(HUES.map((h) => [h.id, h]))
export const hue = (id: string): Hue => byId.get(id) ?? HUES[0]

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** The palette colour a stored one stands for. Other apps' colours go to the nearest. */
export function hueFrom(hex: string): Hue {
  const exact = HUES.find((h) => h.hex === hex.toLowerCase())
  if (exact) return exact
  const want = channels(hex)
  const far = (h: Hue) => channels(h.hex).reduce((s, c, i) => s + (c - want[i]) ** 2, 0)
  return HUES.reduce((best, h) => (far(h) < far(best) ? h : best))
}

/** The colour a watch was told to draw a habit in. */
export const hueOnWatch = (bright: string): Hue => HUES.find((h) => h.bright === bright) ?? hue('slate')

type Coloured = Pick<Habit, 'emoji' | 'color'>

/** The colour a new habit gets: the one its icon suggests, unless another habit has it. */
export function freeHue(draft: Coloured, used: Iterable<Hue>): Hue {
  if (draft.color) return hueFrom(draft.color)
  const taken = new Set([...used].map((h) => h.id))
  const own = hue(iconOf(draft)?.hue ?? 'slate')
  return taken.has(own.id) ? (HUES.find((h) => !taken.has(h.id)) ?? own) : own
}

/**
 * A colour for every habit. Habits made before colours existed get theirs here,
 * oldest first, so every device works out the same ones.
 */
export function assignHues(habits: readonly Habit[]): Map<string, Hue> {
  const out = new Map<string, Hue>()
  const oldest = [...habits].sort((a, b) => (a.id < b.id ? -1 : 1))
  for (const h of oldest) if (h.color) out.set(h.id, hueFrom(h.color))
  const live = (h: Habit) => (h.archivedOn ? 1 : 0)
  for (const h of oldest.sort((a, b) => live(a) - live(b))) if (!h.color) out.set(h.id, freeHue(h, out.values()))
  return out
}

// Phones that haven't been updated since early 2024 don't know light-dark(). In
// the stylesheets the build replaces it with these two variables, of which one
// is always empty, so colours set from here can use them too.
const themed = (light: string, dark: string): string =>
  globalThis.CSS?.supports?.('color', 'light-dark(red, red)') ? `light-dark(${light}, ${dark})` : `var(--lightningcss-light, ${light}) var(--lightningcss-dark, ${dark})`

/** Puts a colour on an element and everything in it, for both themes. */
export const paint = (h: Hue): CSSProperties => ({ ['--c' as string]: themed(h.hex, h.bright), ['--c-ink' as string]: themed(h.deep, h.bright), ['--c-deep' as string]: h.deep })
