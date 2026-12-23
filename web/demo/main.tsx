// The whole app running on made-up data, with no server and no storage.
import './memory'
import '../src/look'
import './demo.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../src/App'
import { addMissing, onLocalChange } from '../src/db/repo'
import { localDay } from '../src/engine/date'
import { createBackup } from '../src/lib/backup'
import { connect, setWatchState } from '../src/watch/link'
import { type Sample, sample } from './sample'
import { WatchDock } from './watch/Dock'
import { watch } from './watch/sample-watch'

/** A host such as claude.ai reloads the page for a new version and can carry state across. */
interface Host {
  snapshot(read: () => unknown): void
  ready?(start: (kept: Partial<Sample>) => void): void
  data?: Partial<Sample>
}
const host = (window as { claude?: { hot?: Host } }).claude?.hot

async function start(kept: Partial<Sample> = {}) {
  const { habits, entries = [], moods = [] } = kept
  await addMissing(habits ? { habits, entries, moods } : sample(localDay()))
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
      <WatchDock />
    </StrictMode>,
  )
  connect(watch.air)
  setWatchState({ available: true, installed: true, connected: true, name: 'Sample watch' })
  if (!host) return
  let now: Partial<Sample> = kept
  let wait: ReturnType<typeof setTimeout> | undefined
  onLocalChange(() => {
    clearTimeout(wait)
    wait = setTimeout(async () => {
      const { habits, entries, moods } = await createBackup()
      now = { habits, entries, moods }
    }, 300)
  })
  host.snapshot(() => now)
}

if (host?.ready) host.ready((kept) => void start(kept))
else void start(host?.data)
