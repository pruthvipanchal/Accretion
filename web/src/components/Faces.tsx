// Five drawn faces, so a check-in looks the same on every phone.
export const MOOD_LABELS = ['', 'Rough', 'Low', 'Okay', 'Good', 'Great']
export const ENERGY_LABELS = ['', 'Drained', 'Tired', 'Steady', 'Lively', 'Charged']

const MOUTHS = ['', 'M10.5 22.5 Q16 16.5 21.5 22.5', 'M11 21.8 Q16 18.6 21 21.8', 'M11 20.8 H21', 'M10.5 19.2 Q16 24.4 21.5 19.2', 'M9.8 18 Q16 27.6 22.2 18 Z']

export function Face({ mood, size = 32 }: { mood: number; size?: number }) {
  return (
    <svg className="face" width={size} height={size} viewBox="0 0 32 32" aria-hidden>
      <circle cx={16} cy={16} r={14.2} className="face__skin" />
      <circle cx={11.4} cy={13.2} r={1.75} className="face__eye" />
      <circle cx={20.6} cy={13.2} r={1.75} className="face__eye" />
      <path d={MOUTHS[mood]} className={mood === 5 ? 'face__line face__line--open' : 'face__line'} />
    </svg>
  )
}
