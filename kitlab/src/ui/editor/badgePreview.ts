import { create } from 'zustand'

/** Preview of the competition badge on the sleeves (Logos tab), by team id: which badge (none = the kit's / the team's league one) and which sleeves show it (the right one at first). */
export const DEFAULT_SIDES = { left: false, right: true }
export const useBadgePreview = create<{
  code: Record<number, string>; sides: Record<number, { left: boolean; right: boolean }>
  set: (teamId: number, code: string) => void; setSide: (teamId: number, side: 'left' | 'right', on: boolean) => void
}>((set) => ({
  code: {}, sides: {},
  set: (teamId, code) => set((s) => ({ code: { ...s.code, [teamId]: code } })),
  setSide: (teamId, side, on) => set((s) => ({ sides: { ...s.sides, [teamId]: { ...(s.sides[teamId] ?? DEFAULT_SIDES), [side]: on } } }))
}))
