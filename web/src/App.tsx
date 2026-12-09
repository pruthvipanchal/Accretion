import { useEffect, useState } from 'react'
import { TabBar } from './components/Shell'
import { match, navigate, useLocation } from './lib/router'
import { Account } from './pages/Account'
import { Coach } from './pages/Coach'
import { HabitDetail } from './pages/HabitDetail'
import { HabitEditor } from './pages/HabitEditor'
import { Insights } from './pages/Insights'
import { Profile } from './pages/Profile'
import { Today } from './pages/Today'

function UpdateToast() {
  const [worker, setWorker] = useState<ServiceWorker | null>(null)
  useEffect(() => {
    const on = (e: Event) => setWorker((e as CustomEvent<ServiceWorker>).detail)
    window.addEventListener('accretion:update', on)
    return () => window.removeEventListener('accretion:update', on)
  }, [])
  if (!worker) return null
  return (
    <div className="toast" role="status">
      A new version is ready
      <button onClick={() => worker.postMessage({ type: 'SKIP_WAITING' })}>Reload</button>
    </div>
  )
}

export function App() {
  const { path, query } = useLocation()

  // Reminder notifications open "/?habit=<id>".
  useEffect(() => {
    const id = query.get('habit')
    if (path === '/' && id) navigate(`/habits/${encodeURIComponent(id)}`, { replace: true })
  }, [path, query])

  let page
  let tabs = true
  let params: Record<string, string> | null
  if (path === '/') page = <Today />
  else if (path === '/insights') page = <Insights />
  else if (path === '/coach') page = <Coach />
  else if (path === '/profile') page = <Profile />
  else if (path === '/account') page = <Account />
  else if (path === '/habits/new') {
    page = <HabitEditor />
    tabs = false
  } else if ((params = match('/habits/:id/edit', path))) {
    page = <HabitEditor id={params.id} />
    tabs = false
  } else if ((params = match('/habits/:id', path))) page = <HabitDetail id={params.id} />
  else page = <Today />

  return (
    <>
      <main className="shell">{page}</main>
      {tabs ? <TabBar path={path} /> : null}
      <UpdateToast />
    </>
  )
}
