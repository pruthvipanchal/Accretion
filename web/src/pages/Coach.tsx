import { RefreshCw, Sparkles } from 'lucide-react'
import { type FormEvent, useState } from 'react'
import { Markdown } from '../components/Markdown'
import { TopBar } from '../components/Shell'
import { setKV } from '../db/db'
import { newHabit, saveHabit } from '../db/repo'
import { rules } from '../engine/coach'
import { shortLabel, parseDay } from '../engine/date'
import { useKV, useModel, useUser } from '../hooks/useData'
import { describeSchedule } from '../lib/format'
import { Link, navigate } from '../lib/router'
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
  const review = useKV<Review | null>('review', null)
  const [reviewBusy, setReviewBusy] = useState(false)
  const [reviewError, setReviewError] = useState<string | null>(null)
  const [goal, setGoal] = useState('')
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [added, setAdded] = useState<Set<string>>(new Set())
  const [suggestBusy, setSuggestBusy] = useState(false)
  const [suggestError, setSuggestError] = useState<string | null>(null)
  if (!model) return null

  const insights = rules(model.analytics, model.profile)

  const writeReview = async (refresh: boolean) => {
    setReviewBusy(true)
    setReviewError(null)
    try {
      await sync.syncNow() // the coach reads the server's copy of your data
      const res = await fetchReview(refresh)
      await setKV('review', res.review)
    } catch (e) {
      setReviewError(explain(e))
    } finally {
      setReviewBusy(false)
    }
  }

  const ask = async (e: FormEvent) => {
    e.preventDefault()
    if (goal.trim().length < 3) return
    setSuggestBusy(true)
    setSuggestError(null)
    try {
      setSuggestions(await suggestHabits(goal.trim()))
      setAdded(new Set())
    } catch (err) {
      setSuggestError(explain(err))
    } finally {
      setSuggestBusy(false)
    }
  }

  const add = async (s: Suggestion) => {
    const maxOrder = Math.max(0, ...model.habits.map((h) => h.sortOrder))
    const habit = newHabit(
      { name: s.name, emoji: s.emoji || undefined, kind: s.kind, measure: s.measure, target: s.target, unit: s.unit || undefined, schedule: s.schedule, description: s.reason || undefined },
      maxOrder + 1,
    )
    for (const k of Object.keys(habit) as (keyof typeof habit)[]) if (habit[k] === undefined) delete habit[k]
    await saveHabit(habit)
    setAdded((prev) => new Set(prev).add(s.name))
  }

  return (
    <>
      <TopBar title="Coach" />

      <section className="section" style={{ marginTop: 16 }}>
        <div className="section__head">
          <h2>Right now</h2>
          <p>From your own data, on this device</p>
        </div>
        <ul className="list" style={{ borderTop: '1px solid var(--hairline)' }}>
          {insights.map((i) => (
            <li key={i.id} className="insight" style={{ padding: '16px 0' }}>
              <span className="insight__icon" aria-hidden>
                {i.icon}
              </span>
              <div>
                <h3>{i.title}</h3>
                <p>{i.body}</p>
                {i.habitId ? (
                  <p style={{ marginTop: 6 }}>
                    <Link to={`/habits/${i.habitId}`} className="small">
                      Open habit
                    </Link>
                  </p>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Weekly review</h2>
          {review ? <p>Week of {shortLabel(parseDay(review.weekStart))}</p> : null}
        </div>
        {!user ? (
          <p className="muted">
            <Link to="/account">Sign in</Link> to get a written review of your week from the AI coach. Your habits sync first, so the coach sees what you see.
          </p>
        ) : (
          <>
            {review ? (
              <div className="review">
                <Markdown source={review.content} />
              </div>
            ) : (
              <p className="muted">A short, specific read on your week: what's working, and three concrete moves for next week.</p>
            )}
            <div className="row-actions">
              <button className="btn btn--primary" onClick={() => writeReview(!!review)} disabled={reviewBusy}>
                {reviewBusy ? <RefreshCw size={16} aria-hidden /> : <Sparkles size={16} aria-hidden />}
                {reviewBusy ? 'Writing your review' : review ? 'Write a fresh review' : 'Write my weekly review'}
              </button>
            </div>
            {reviewError ? (
              <p className="error" role="alert">
                {reviewError}
              </p>
            ) : null}
          </>
        )}
      </section>

      <section className="section">
        <div className="section__head">
          <h2>Design habits for a goal</h2>
        </div>
        {!user ? (
          <p className="muted">
            <Link to="/account">Sign in</Link> to turn a goal like “sleep better” into a few small habits you can add in one tap.
          </p>
        ) : (
          <>
            <form onSubmit={ask} style={{ display: 'grid', gap: 10 }}>
              <label className="field" style={{ marginTop: 0 }}>
                <span>What do you want to change?</span>
                <input className="input" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="Sleep better and wake up with energy" maxLength={200} />
              </label>
              <div>
                <button className="btn btn--primary" type="submit" disabled={suggestBusy || goal.trim().length < 3}>
                  {suggestBusy ? 'Thinking' : 'Suggest habits'}
                </button>
              </div>
            </form>
            {suggestError ? (
              <p className="error" role="alert">
                {suggestError}
              </p>
            ) : null}
            {suggestions.length ? (
              <ul className="list" style={{ marginTop: 16 }}>
                {suggestions.map((s) => (
                  <li key={s.name} className="suggestion">
                    <div>
                      <strong>
                        {s.emoji} {s.name}
                      </strong>
                      <p className="muted small">
                        {describeSchedule(s.schedule)}
                        {s.measure !== 'check' ? `, ${s.target} ${s.unit || 'min'}` : ''}. {s.reason}
                      </p>
                    </div>
                    {added.has(s.name) ? (
                      <button className="btn btn--ghost" onClick={() => navigate('/')}>
                        Added
                      </button>
                    ) : (
                      <button className="btn" onClick={() => add(s)}>
                        Add
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        )}
      </section>
    </>
  )
}
