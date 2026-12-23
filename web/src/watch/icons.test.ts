/// <reference types="node" />
// The Android apps draw the same line icons and mood faces, from a file made
// here. After a change that is meant: make fixtures.
import { readFileSync, writeFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Face } from '../components/Faces'
import { ICONS } from '../lib/icons'

const FILE = new URL('../../../android/common/src/main/res/raw/icons.json', import.meta.url)

/**
 * Android's path reader wants every number apart, also the two flags of an arc
 * ("a2 2 0 012 2"). Shapes are joined, so none may start where the last one ended.
 */
const spaced = (d: string) =>
  [...d.matchAll(/([a-z])([^a-z]*)/gi)]
    .map(([, command, rest], i) => {
      const numbers: string[] = []
      for (let text = rest.replace(/^[\s,]+/, ''); text; text = text.replace(/^[\s,]+/, '')) {
        const flag = /a/i.test(command) && [3, 4].includes(numbers.length % 7)
        const n = flag ? text[0] : /^[-+]?(\d+\.?\d*|\.\d+)/.exec(text)![0]
        numbers.push(n)
        text = text.slice(n.length)
      }
      if (i || command !== 'm') return command + numbers.join(' ')
      const [x, y, ...lines] = numbers
      return `M${x} ${y}${lines.length ? `l${lines.join(' ')}` : ''}`
    })
    .join('')

/** Every shape of a drawing as one path. */
function pathOf(svg: string, only?: string): string {
  const shapes = [...svg.matchAll(/<(path|circle|rect|line|polyline)\b([^>]*)>/g)].map(([, kind, text]) => {
    const all = Object.fromEntries([...text.matchAll(/([a-z\d]+)="([^"]*)"/g)].map(([, k, v]) => [k, v]))
    const [cx, cy, r, x, y, w, h, x1, y1, x2, y2] = ['cx', 'cy', 'r', 'x', 'y', 'width', 'height', 'x1', 'y1', 'x2', 'y2'].map((k) => Number(all[k] ?? 0))
    if (only && kind !== only) return ''
    if (kind === 'path') return spaced(all.d)
    if (kind === 'circle') return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`
    if (kind === 'line') return `M${x1} ${y1}L${x2} ${y2}`
    if (kind === 'polyline') return `M${spaced(`l${all.points}`).slice(1)}`
    const c = Number(all.rx ?? all.ry ?? 0)
    return `M${x + c} ${y}h${w - 2 * c}a${c} ${c} 0 0 1 ${c} ${c}v${h - 2 * c}a${c} ${c} 0 0 1 ${-c} ${c}h${2 * c - w}a${c} ${c} 0 0 1 ${-c} ${-c}v${2 * c - h}a${c} ${c} 0 0 1 ${c} ${-c}z`
  })
  return shapes.join('')
}

it('matches the drawings of the Android apps', () => {
  const drawings: Record<string, string> = {}
  for (const { id, Icon } of ICONS) drawings[id] = pathOf(renderToStaticMarkup(createElement(Icon)))
  for (const mood of [1, 2, 3, 4, 5]) drawings[`mood-${mood}`] = pathOf(renderToStaticMarkup(createElement(Face, { mood })), 'path')
  const text = `${JSON.stringify(drawings, null, 1)}\n`
  if (process.env.UPDATE_FIXTURES) writeFileSync(FILE, text)
  expect(readFileSync(FILE, 'utf8'), 'run make fixtures').toBe(text)
  expect(Object.values(drawings).every((d) => /^M/.test(d) && !d.includes('NaN'))).toBe(true)
})
