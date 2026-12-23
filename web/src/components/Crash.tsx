// If something fails to draw, say so and offer a way on, not a blank page.
import { Component, type ReactNode } from 'react'
import { localDay } from '../engine/date'
import { backupName, createBackup, download } from '../lib/backup'
import { navigate } from '../lib/router'
import { closeSheet } from '../lib/ui'

export class Crash extends Component<{ children: ReactNode }, { error: unknown }> {
  state = { error: null as unknown }

  static getDerivedStateFromError(error: unknown) {
    return { error }
  }

  restart = () => {
    closeSheet()
    navigate('/', { replace: true })
    this.setState({ error: null })
  }

  backup = async () => download(backupName(localDay(), 'json'), 'application/json', JSON.stringify(await createBackup(), null, 2))

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <main className="shell">
        <div className="empty" role="alert">
          <h1>Something went wrong</h1>
          <p>What you logged is still saved on this device.</p>
          <div className="actions actions--center">
            <button className="btn btn--primary" onClick={this.restart}>
              Back to Today
            </button>
            {__DEMO__ ? null : (
              <button className="btn" onClick={this.backup}>
                Save a backup
              </button>
            )}
          </div>
          <p className="small">{error instanceof Error ? error.message : String(error)}</p>
        </div>
      </main>
    )
  }
}
