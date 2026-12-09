import type { CSSProperties } from 'react'

/** A one-shot spray of dust from the core, for a perfect day. CSS-only; skipped under reduced motion. */
export function Burst() {
  return (
    <div className="burst" aria-hidden>
      {Array.from({ length: 20 }, (_, i) => (
        <i key={i} style={{ '--angle': `${i * 18 + (i % 2) * 7}deg`, '--dist': `${64 + (i % 4) * 22}px`, '--delay': `${(i % 5) * 35}ms` } as CSSProperties} />
      ))}
    </div>
  )
}
