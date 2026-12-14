import { useCallback, useRef } from 'react'

/** A function whose identity never changes but that always runs the latest version (so memo'd children are not re-rendered by it). */
export function useStable<A extends unknown[], R>(fn: (...a: A) => R): (...a: A) => R {
  const ref = useRef(fn)
  ref.current = fn
  return useCallback((...a: A) => ref.current(...a), [])
}
