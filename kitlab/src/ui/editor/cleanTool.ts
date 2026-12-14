import { create } from 'zustand'

/** The "select what to erase" tool of the Logos tab: while on, the 2D view draws rectangles over the imported texture. */
export const useCleanTool = create<{ active: boolean; set: (a: boolean) => void }>((set) => ({ active: false, set: (active) => set({ active }) }))
