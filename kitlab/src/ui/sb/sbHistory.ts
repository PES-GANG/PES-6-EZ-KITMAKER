/** History of the Scoreboards editor (undo, redo and the history panel), like the kit editor's. */
import { useState } from 'react'

/** `where` = the screen the step was made on; `swap` = an import, whose files are swapped when the step is crossed. */
export interface Step<T> { snap: T; label: string; time: number; where: string; swap?: { folder: string; id: string } }

/** Filled while the editor is open: the app's undo / redo shortcuts go to it. */
export const sbHooks: { undo?: () => void; redo?: () => void } = {}

export function useSbHistory<T>(start: T): { now: T; steps: Step<T>[]; at: number; record: (label: string, where: string, fn: (p: T) => T, swap?: Step<T>['swap']) => void; go: (i: number) => void } {
  const [h, setH] = useState<{ steps: Step<T>[]; at: number }>(() => ({ steps: [{ snap: start, label: 'Início', time: 0, where: '' }], at: 0 }))
  const record = (label: string, where: string, fn: (p: T) => T, swap?: Step<T>['swap']): void => setH((p) => {
    const cur = p.steps[p.at], time = Date.now()
    // a quick run of the same change (dragging the opacity) is one step; up to 300 steps
    const merge = p.at > 0 && !swap && !cur.swap && cur.label === label && cur.where === where && time - cur.time < 400
    const steps = [...p.steps.slice(0, merge ? p.at : p.at + 1), { snap: fn(cur.snap), label, time, where, swap }].slice(-301)
    return { steps, at: steps.length - 1 }
  })
  return { now: h.steps[h.at].snap, steps: h.steps, at: h.at, record, go: (i) => setH((p) => ({ ...p, at: i })) }
}
