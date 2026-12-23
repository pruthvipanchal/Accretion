// The sample keeps its data in memory: it needs no storage, which a page
// inside a page may not have, and starts fresh on every visit. This has to be
// imported before anything that opens the database.
import 'fake-indexeddb/auto'

// fake-indexeddb spends one task per request. Where timers are held to 4 ms,
// as in Safari, loading the sample would take seconds, so give it a faster one.
const jobs: Array<() => void> = []
const { port1, port2 } = new MessageChannel()
port1.onmessage = () => jobs.shift()?.()
Object.assign(globalThis, {
  setImmediate: (job: () => void) => {
    jobs.push(job)
    port2.postMessage(null)
  },
})
