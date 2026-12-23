import { ChevronRight, RefreshCw, Sparkles } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { badge } from '../components/HabitCard'
import { Markdown } from '../components/Markdown'
import { addHabit } from '../components/QuickAdd'
import { TopBar } from '../components/Shell'
import { setKV } from '../db/db'
import { rules } from '../engine/coach'
import { parseDay, shortLabel } from '../engine/date'
import { useKV, useModel, useUser } from '../hooks/useData'
import { actionFor } from '../lib/coachActions'
import { describeSchedule } from '../lib/format'
import { Link } from '../lib/router'
import { type Review, type Suggestion, fetchReview, suggestHabits } from '../lib/server'
import { ApiError } from '../sync/api'
import { sync } from '../sync/engine'

function explain(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.code === 'ai_disabled') return 'The AI coach is not set up on this server yet. Ask the admin to add an Anthropic API key.'
    if (e.code === 'rate_limited') return 'You have used today’s AI requests. Try again tomorrow.'
    if (e.status === 0) return 'You are offline. The coach needs a connection.'
    return e.message
  }
  return 'Something went wrong. Try again.'
}

export function Coach() {
  const model = useModel()
  const user = useUser()
  if (!model) return null
  return (
    <>
      <TopBar title="Coach" />
      <p className="lead muted">Worked out on this device, from your own days.</p>
      <ul className="insights">
        {rules(model.analytics, model.profile).map((i) => {
          const action = actionFor(i, model)
          const habit = model.habits.find((h) => h.id === i.habitId)
          return (
            <li key={i.id} className="card insight">
              <span className="insight__icon" aria-hidden>
                {i.icon}
              </span>
              <div>
                <h2>{i.title}</h2>
                <p>{i.body}</p>
                {action ? (
                  <button className="btn btn--small" onClick={() => action.run()}>
                    {action.label}
                  </button>
                ) : null}
              </div>
              {habit ? (
                <Link className="icon-btn" to={`/habits/${habit.id}`} aria-label={`Open ${habit.name}`}>
                  <ChevronRight size={20} aria-hidden />
                </Link>
              ) : null}
            </li>
          )
        })}
      </ul>
      <div className="columns">
        <WeeklyReview signedIn={!!user} />
        <Designer signedIn={!!user} />
      </div>
    </>
  )
}

function WeeklyReview({ signedIn }: { signedIn: boolean }) {
  const review = useKV<Review | null>('review', null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const write = async () => {
    setBusy(true)
    setError(null)
    try {
      await sync.syncNow() // the coach reads the server's copy of your data
      const res = await fetchReview(!!review)
      await setKV('review', res.review)
    } catch (e) {
      setError(explain(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card">
      <header className="card__head">
        <div>
          <h2>Weekly review</h2>
          <p>{review ? `Week of ${shortLabel(parseDay(review.weekStart)).slice(4)}` : 'Written by the AI coach'}</p>
        </div>
      </header>
      {!signedIn ? (
        <p className="muted">
          <Link to="/account">Sign in</Link> to get a written review of your week. Your habits sync first, so the coach sees what you see.
        </p>
      ) : (
        <>
          {review ? (
            <div className="review">
              <Markdown source={review.content} />
            </div>
          ) : (
            <p className="muted">A short, specific read on your week: what’s working, and three concrete moves for next week.</p>
          )}
          <div className="row-actions">
            <button className="btn btn--primary" onClick={write} disabled={busy}>
              {busy ? <RefreshCw className="spin" size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}
              {busy ? 'Writing your review' : review ? 'Write a fresh review' : 'Write my weekly review'}
            </button>
          </div>
        </>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}

function Designer({ signedIn }: { signedIn: boolean }) {
  const model = useModel()!
  const [goal, setGoal] = useState('')
  const [ideas, setIdeas] = useState<Suggestion[]>([])
  const [added, setAdded] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const ask = async (e: FormEvent) => {
    e.preventDefault()
    if (goal.trim().length < 3) return
    setBusy(true)
    setError(null)
    try {
      setIdeas(await suggestHabits(goal.trim()))
      setAdded(new Set())
    } catch (err) {
      setError(explain(err))
    } finally {
      setBusy(false)
    }
  }

  const add = async ({ reason, emoji, unit, ...s }: Suggestion) => {
    await addHabit(model.habits, { ...s, ...(emoji ? { emoji } : {}), ...(unit ? { unit } : {}), ...(reason ? { description: reason } : {}) })
    setAdded((prev) => new Set(prev).add(s.name))
  }

  return (
    <section className="card">
      <header className="card__head">
        <div>
          <h2>Habits for a goal</h2>
          <p>Suggested by the AI coach</p>
        </div>
      </header>
      {!signedIn ? (
        <p className="muted">
          <Link to="/account">Sign in</Link> to turn a goal like “sleep better” into a few small habits you can add in one tap.
        </p>
      ) : (
        <form onSubmit={ask}>
          <label className="field">
            <span>What do you want to change?</span>
            <input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Sleep better and wake up with energy" maxLength={200} />
          </label>
          <div className="row-actions">
            <button className="btn btn--primary" type="submit" disabled={busy || goal.trim().length < 3}>
              {busy ? 'Thinking' : 'Suggest habits'}
            </button>
          </div>
        </form>
      )}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {ideas.length ? (
        <ul className="ideas">
          {ideas.map((s) => (
            <li key={s.name}>
              <span aria-hidden>{badge(s)}</span>
              <div>
                <strong>{s.name}</strong>
                <p className="muted small">
                  {describeSchedule(s.schedule)}
                  {s.measure !== 'check' ? `, ${s.target} ${s.unit || 'min'}` : ''}. {s.reason}
                </p>
              </div>
              <button className="btn btn--small" onClick={() => add(s)} disabled={added.has(s.name)}>
                {added.has(s.name) ? 'Added' : 'Add'}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}
