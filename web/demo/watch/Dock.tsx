// The watch under the phone's screen, so both can be seen at once.
import { RotateCw, Watch as WatchIcon, X } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { WatchFace, Wristwatch } from '../../src/components/Wristwatch'
import { plural } from '../../src/lib/format'
import { navigate } from '../../src/lib/router'
import { closeSheet } from '../../src/lib/ui'
import { onOpenWatch, setWatchState } from '../../src/watch/link'
import { watch } from './sample-watch'

export function WatchDock() {
  const [open, setOpen] = useState(false)
  const { wrist, scene, inRange, waiting } = useSyncExternalStore(watch.subscribe, () => watch.shown)

  useEffect(() => onOpenWatch(() => setOpen(true)) && undefined, [])
  useEffect(() => {
    document.documentElement.toggleAttribute('data-watch', open)
    if (!open) return
    watch.open()
    closeSheet()
    navigate('/')
    window.scrollTo(0, 0)
  }, [open])
  useEffect(() => {
    const t = setInterval(() => watch.input('tick'), 250)
    return () => clearInterval(t)
  }, [])

  if (!open) {
    return (
      <button className="trywatch" onClick={() => setOpen(true)}>
        <WatchIcon size={20} aria-hidden /> Try the watch
      </button>
    )
  }
  return (
    <section className="wristdock" aria-label="Sample watch">
      <header>
        <p role="status">
          <strong>{inRange ? 'In range' : 'Out of range'}</strong>
          <span>{waiting ? `${plural(waiting, 'change')} waiting` : inRange ? 'In sync with the phone' : 'The watch keeps working'}</span>
        </p>
        <label className="wristdock__range">
          <input
            type="checkbox"
            role="switch"
            checked={inRange}
            aria-label="In range of the phone"
            onChange={(e) => {
              watch.setRange(e.target.checked)
              setWatchState({ connected: e.target.checked })
            }}
          />
        </label>
        <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Put the watch away">
          <X size={24} aria-hidden />
        </button>
      </header>
      <Wristwatch label="Watch" onTurn={(by) => watch.input({ turn: by })}>
        <WatchFace wrist={wrist} scene={scene} onInput={watch.input} />
      </Wristwatch>
      <p className="wristdock__help">
        <RotateCw size={16} aria-hidden /> Turn the bezel, tap to log, hold for more
      </p>
    </section>
  )
}
