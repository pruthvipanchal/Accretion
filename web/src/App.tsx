import { useEffect, useState } from 'react'
import { Crash } from './components/Crash'
import { FocusBar } from './components/FocusSheet'
import { SheetHost, ToastHost, useCelebrations } from './components/Overlays'
import { TabBar } from './components/Shell'
import { ModelContext, useLiveModel } from './hooks/useData'
import { match, navigate, useLocation } from './lib/router'
import { openSheet } from './lib/ui'
import { Account } from './pages/Account'
import { Arrange } from './pages/Arrange'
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
    <div className="toast">
      A new version is ready
      <button onClick={() => worker.postMessage({ type: 'SKIP_WAITING' })}>Reload</button>
    </div>
  )
}

function Page({ path, query }: { path: string; query: URLSearchParams }) {
  let params: Record<string, string> | null
  if (path === '/insights') return <Insights />
  if (path === '/coach') return <Coach />
  if (path === '/profile') return <Profile />
  if (path === '/account') return <Account />
  if (path === '/habits') return <Arrange />
  if (path === '/habits/new') return <HabitEditor text={query.get('q') ?? ''} />
  if ((params = match('/habits/:id/edit', path))) return <HabitEditor key={params.id} id={params.id} />
  if ((params = match('/habits/:id', path))) return <HabitDetail key={params.id} id={params.id} />
  return <Today />
}

function Pages() {
  const { path, query } = useLocation()
  const model = useLiveModel()
  useCelebrations(model)

  // Reminder notifications open "/?habit=<id>"; the app icon's shortcut opens "/?add".
  useEffect(() => {
    if (path !== '/') return
    const id = query.get('habit')
    if (id) navigate(`/habits/${encodeURIComponent(id)}`, { replace: true })
    else if (query.has('add')) {
      navigate('/', { replace: true })
      openSheet({ kind: 'add' })
    }
  }, [path, query])

  // Forms get the whole screen on a phone.
  const form = path === '/habits/new' || path.endsWith('/edit')
  return (
    <ModelContext value={model}>
      <main className={form ? 'shell shell--form' : 'shell'} key={path}>
        <Page path={path} query={query} />
      </main>
      <div className="dock">
        <FocusBar />
        <TabBar path={path} />
      </div>
      <SheetHost />
      <ToastHost>
        <UpdateToast />
      </ToastHost>
    </ModelContext>
  )
}

export const App = () => (
  <Crash>
    <Pages />
  </Crash>
)
