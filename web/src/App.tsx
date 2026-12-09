import { useEffect } from 'react'
import { DialogHost } from './components/DialogHost'
import { SideNav, TabBar } from './components/Shell'
import { Toaster } from './components/Toaster'
import { match, navigate, useLocation } from './lib/router'
import { Account } from './pages/Account'
import { Coach } from './pages/Coach'
import { HabitDetail } from './pages/HabitDetail'
import { HabitEditor } from './pages/HabitEditor'
import { Insights } from './pages/Insights'
import { ManageHabits } from './pages/ManageHabits'
import { Profile } from './pages/Profile'
import { Today } from './pages/Today'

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
  else if (path === '/habits') page = <ManageHabits />
  else if (path === '/habits/new') {
    page = <HabitEditor />
    tabs = false
  } else if ((params = match('/habits/:id/edit', path))) {
    page = <HabitEditor id={params.id} />
    tabs = false
  } else if ((params = match('/habits/:id', path))) page = <HabitDetail id={params.id} />
  else page = <Today />

  return (
    <div className="app" data-tabs={tabs}>
      <SideNav path={path} />
      <main className="shell" key={path}>
        {page}
      </main>
      {tabs ? <TabBar path={path} /> : null}
      <Toaster />
      <DialogHost />
    </div>
  )
}
