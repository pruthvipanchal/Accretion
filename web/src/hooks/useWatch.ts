import { useSyncExternalStore } from 'react'
import { subscribeWatch, watchState } from '../watch/link'

export const useWatch = () => useSyncExternalStore(subscribeWatch, watchState)
