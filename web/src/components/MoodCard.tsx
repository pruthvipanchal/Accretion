import { Zap } from 'lucide-react'
import { clearMood, setMood } from '../db/repo'
import { type Day, formatDay } from '../engine/date'
import type { Mood } from '../engine/types'
import { useModel } from '../hooks/useData'
import { useNote } from '../hooks/useNote'
import { relativeDay } from '../lib/format'
import { buzz, openSheet } from '../lib/ui'
import { ENERGY_LABELS, Face, MOOD_LABELS } from './Faces'
import { Sheet } from './Sheet'

export function moodOn(moods: readonly Mood[], day: Day): Mood | undefined {
  const date = formatDay(day)
  return moods.find((m) => m.date === date)
}

function FacePicker({ value, onPick, size, label }: { value?: number; onPick: (m: number) => void; size: number; label: string }) {
  return (
    <div className="faces" role="group" aria-label={label}>
      {[1, 2, 3, 4, 5].map((m) => (
        <button key={m} type="button" aria-pressed={value === m} onClick={() => onPick(m)}>
          <Face mood={m} size={size} />
          <span>{MOOD_LABELS[m]}</span>
        </button>
      ))}
    </div>
  )
}

/** One tap records how the day feels; the rest is optional. */
export function MoodCard({ day, today, mood }: { day: Day; today: Day; mood?: Mood }) {
  if (!mood) {
    return (
      <section className="card mood">
        <h2 className="mood__ask">{day === today ? 'How does today feel?' : `How did ${relativeDay(day, today)} feel?`}</h2>
        <FacePicker
          size={36}
          label="Mood"
          onPick={(m) => {
            buzz()
            void setMood(day, { mood: m })
          }}
        />
      </section>
    )
  }
  return (
    <button className="card mood mood--set" onClick={() => openSheet({ kind: 'mood', day })} aria-haspopup="dialog">
      <Face mood={mood.mood} size={36} />
      <span className="mood__text">
        <strong>{day === today ? `Feeling ${MOOD_LABELS[mood.mood].toLowerCase()}` : `Felt ${MOOD_LABELS[mood.mood].toLowerCase()}`}</strong>
        <span className="muted small">{mood.note || (mood.energy ? `Energy: ${ENERGY_LABELS[mood.energy].toLowerCase()}` : 'Add energy or a note')}</span>
      </span>
      {mood.energy ? <Bolts value={mood.energy} /> : null}
    </button>
  )
}

function Bolts({ value }: { value: number }) {
  return (
    <span className="bolts" role="img" aria-label={`Energy ${value} of 5`}>
      {[1, 2, 3, 4, 5].map((e) => (
        <Zap key={e} size={14} data-on={e <= value || undefined} aria-hidden />
      ))}
    </span>
  )
}

export function MoodSheet({ day, onClose }: { day: Day; onClose: () => void }) {
  const model = useModel()
  const mood = model ? moodOn(model.moods, day) : undefined
  const [note, typeNote] = useNote(mood?.note ?? '', (text) => void setMood(day, { note: text }))
  if (!model) return null

  return (
    <Sheet title={day === model.today ? 'How does today feel?' : 'How did it feel?'} subtitle={relativeDay(day, model.today) === 'today' ? undefined : relativeDay(day, model.today)} onClose={onClose}>
      <FacePicker
        size={48}
        label="Mood"
        value={mood?.mood}
        onPick={(m) => {
          buzz()
          void setMood(day, { mood: m })
        }}
      />
      <div className="field">
        <span id="energy">Energy {mood?.energy ? <span className="muted">{ENERGY_LABELS[mood.energy]}</span> : null}</span>
        <div className="energy" role="group" aria-labelledby="energy">
          {[1, 2, 3, 4, 5].map((e) => (
            <button key={e} type="button" disabled={!mood} aria-pressed={mood?.energy === e} data-on={(mood?.energy ?? 0) >= e || undefined} aria-label={ENERGY_LABELS[e]} onClick={() => setMood(day, { energy: mood?.energy === e ? 0 : e })}>
              <Zap size={22} aria-hidden />
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span>Note</span>
        <textarea className="input" value={note} onChange={(e) => typeNote(e.target.value)} maxLength={2000} placeholder="What made it that way?" disabled={!mood} />
        <small>Notes stay in your own data. The AI coach only ever sees averages.</small>
      </label>
      {mood ? (
        <div className="row-actions">
          <button
            className="btn btn--ghost"
            onClick={() => {
              typeNote(null)
              void clearMood(day)
            }}
          >
            Clear this check-in
          </button>
        </div>
      ) : null}
    </Sheet>
  )
}
