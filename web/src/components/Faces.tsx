// Five drawn faces, so a check-in looks the same on every phone.
export const MOOD_LABELS = ['', 'Rough', 'Low', 'Okay', 'Good', 'Great']
export const ENERGY_LABELS = ['', 'Drained', 'Tired', 'Steady', 'Lively', 'Charged']

const MOUTHS = ['', 'M10 22.5 Q16 15.5 22 22.5', 'M11 21.5 Q16 18.2 21 21.5', 'M11 20.5 H21', 'M10.5 18.8 Q16 24 21.5 18.8']

export function Face({ mood, size = 32 }: { mood: number; size?: number }) {
  return (
    <svg className="face" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <circle cx={16} cy={16} r={14.5} className="face__skin" />
      {mood === 1 ? <path d="M8.2 11.2 L12 9.2 M23.8 11.2 L20 9.2" className="face__line" /> : null}
      <circle cx={11.2} cy={mood === 1 ? 14.4 : 13} r={1.7} className="face__eye" />
      <circle cx={20.8} cy={mood === 1 ? 14.4 : 13} r={1.7} className="face__eye" />
      {mood === 5 ? <path d="M9.4 17.6 H22.6 Q21.8 25 16 25 Q10.2 25 9.4 17.6 Z" className="face__eye" /> : <path d={MOUTHS[mood]} className="face__line" />}
    </svg>
  )
}
