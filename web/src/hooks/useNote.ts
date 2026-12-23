import { useEffect, useRef, useState } from 'react'

/**
 * A note that saves when its sheet closes, by any route. Until something is
 * typed it follows the stored text, so closing a sheet never puts an old note
 * back over one that synced in from another device meanwhile.
 */
export function useNote(stored: string, save: (text: string) => void): [string, (text: string | null) => void] {
  const [typed, type] = useState<string | null>(null)
  const leave = useRef(() => {})
  leave.current = () => {
    if (typed !== null && typed.trim() !== stored) save(typed)
  }
  useEffect(() => () => leave.current(), [])
  return [typed ?? stored, type]
}
