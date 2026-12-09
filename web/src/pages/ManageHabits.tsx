import { ArchiveRestore, ArrowDown, ArrowUp, Plus } from 'lucide-react'
import { TopBar } from '../components/Shell'
import { type LocalHabit, plain } from '../db/db'
import { archiveHabit, reorderHabits, saveHabit } from '../db/repo'
import type { Habit } from '../engine/types'
import { useModel } from '../hooks/useData'
import { describeSchedule } from '../lib/format'
import { Link } from '../lib/router'
import { toast } from '../lib/toast'

export function ManageHabits() {
  const model = useModel()
  if (!model) return null
  const active = model.active
  const archived = model.habits.filter((h) => h.archivedOn).sort((a, b) => (a.archivedOn! < b.archivedOn! ? 1 : -1))

  const move = async (index: number, delta: -1 | 1) => {
    const next = [...active]
    const target = index + delta
    ;[next[index], next[target]] = [next[target], next[index]]
    const id = active[index].id
    await reorderHabits(next)
    // Moving a list item drops focus in most browsers; put it back on the
    // same control so keyboard users can keep moving the habit.
    requestAnimationFrame(() => {
      const again = document.querySelector<HTMLButtonElement>(`[data-move="${delta < 0 ? 'up' : 'down'}-${id}"]`)
      ;(again && !again.disabled ? again : document.querySelector<HTMLButtonElement>(`[data-move="${delta < 0 ? 'down' : 'up'}-${id}"]`))?.focus()
    })
  }

  const restore = async (h: LocalHabit) => {
    const before = plain(h) as Habit
    await archiveHabit(before, null)
    toast(`${h.name} is back on Today`, { action: { label: 'Undo', run: () => saveHabit(before) } })
  }

  return (
    <>
      <TopBar
        showBack
        right={
          <Link className="btn btn--small" to="/habits/new">
            <Plus size={16} aria-hidden /> New habit
          </Link>
        }
      />
      <h1 className="page-title">Your habits</h1>
      <p className="muted page-lead">The order here is the order on Today. Archived habits keep their history and can come back anytime.</p>

      {active.length ? (
        <ul className="manage" aria-label="Active habits">
          {active.map((h, i) => (
            <li key={h.id}>
              <Link to={`/habits/${h.id}`} className="manage__body">
                <span className="manage__emoji" aria-hidden>
                  {h.emoji || '•'}
                </span>
                <span>
                  <strong>{h.name}</strong>
                  <span className="muted small">
                    {h.kind === 'quit' ? 'Quit · ' : ''}
                    {describeSchedule(h.schedule)}
                  </span>
                </span>
              </Link>
              <div className="manage__order">
                <button className="icon-btn icon-btn--soft" data-move={`up-${h.id}`} disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${h.name} up`}>
                  <ArrowUp size={18} aria-hidden />
                </button>
                <button className="icon-btn icon-btn--soft" data-move={`down-${h.id}`} disabled={i === active.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${h.name} down`}>
                  <ArrowDown size={18} aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <section className="empty">
          <h2>No active habits</h2>
          <p>Create one, or restore an archived habit below.</p>
          <div className="row-actions">
            <Link className="btn btn--primary" to="/habits/new">
              <Plus size={18} aria-hidden /> New habit
            </Link>
          </div>
        </section>
      )}

      <section className="section">
        <div className="section__head">
          <h2>Archived</h2>
          <p>{archived.length ? `${archived.length} habit${archived.length === 1 ? '' : 's'}` : 'None yet'}</p>
        </div>
        {archived.length ? (
          <ul className="manage" aria-label="Archived habits">
            {archived.map((h) => (
              <li key={h.id} data-archived>
                <Link to={`/habits/${h.id}`} className="manage__body">
                  <span className="manage__emoji" aria-hidden>
                    {h.emoji || '•'}
                  </span>
                  <span>
                    <strong>{h.name}</strong>
                    <span className="muted small">{describeSchedule(h.schedule)}</span>
                  </span>
                </Link>
                <button className="btn btn--small" onClick={() => restore(h)}>
                  <ArchiveRestore size={16} aria-hidden /> Restore
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">Archive a habit from its page to pause tracking without losing its history.</p>
        )}
      </section>
    </>
  )
}
