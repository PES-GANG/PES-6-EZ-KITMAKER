/** 3D thumbnails of the drafts (the cards of Teams and Recent kits). */
import type { DraftInfo } from '@shared/ipc'
import type { TeamInfo } from '@shared/types'
import { composeKit } from './compositor/compose'
import { diskThumb, diskThumbCached, shirtThumbBytes, THUMB_V } from './previews'
import { migrateProject, type TeamProject } from './model/design'

/** how many drafts the Recent kits screen shows */
export const RECENT_MAX = 12

export const draftKey = (d: DraftInfo): string => `${d.teamId}:${d.savedAt}:${d.exportedAt ?? ''}`
const upgraded = new Map<string, Promise<Record<string, string>>>()
/** the finished ones, so a card that mounts after the work is done shows them at once */
export const draftThumbsDone = new Map<string, Record<string, string>>()

/** Thumbnails of a draft in 3D. Drafts saved before keep flat ones in the file: those are never shown, the kits are drawn again from the saved project and kept in the disk cache (the draft file stays as it is). */
export function upgradedThumbs(d: DraftInfo): Promise<Record<string, string>> {
  const key = draftKey(d)
  let p = upgraded.get(key)
  if (!p) {
    p = (async () => {
      const stamp = `${d.savedAt}|${d.exportedAt ?? ''}|${THUMB_V}`
      const name = (slot: string): string => `d_${d.teamId}_${slot}`
      const slots = Object.keys(d.thumbs)
      const hits = await Promise.all(slots.map((s) => diskThumbCached(name(s), stamp)))
      if (slots.length && hits.every(Boolean)) return Object.fromEntries(slots.map((s, i) => [s, hits[i]!]))
      // the ones saved by this version are 512×576 (the shirt fills the tile); older ones are flat or square: drawn again
      const sizes = await Promise.all(Object.values(d.thumbs).map(async (u) => { const im = new Image(); im.src = u; await im.decode().catch(() => undefined); return [im.naturalWidth, im.naturalHeight] }))
      if (sizes.length && sizes.every(([w, h]) => w >= 400 && h > w * 1.05)) return d.thumbs
      const j = await window.kc.loadDraft(d.teamId)
      if (!j) return {}
      const proj = migrateProject(JSON.parse(j)) as TeamProject
      const out: Record<string, string> = {}
      for (const k of proj.kits) out[k.slot] = await diskThumb(name(k.slot), stamp, async () => shirtThumbBytes(await composeKit(k, proj.assets, { scale: 0.5 }), Number(k.config.Collar) || 66)).catch(() => '')
      return out
    })().catch(() => ({}))
    p.then((t) => draftThumbsDone.set(key, t))
    upgraded.set(key, p)
  }
  return p
}

/** At start-up: the 3D thumbnails of the drafts of the Recent kits screen, drawn (or read from the disk cache) before the app shows. */
export async function warmRecentThumbs(drafts: DraftInfo[], teams: TeamInfo[], progress: (m: string) => void): Promise<void> {
  const ids = new Set(teams.map((t) => t.id))
  const recent = [...drafts].sort((a, b) => b.savedAt.localeCompare(a.savedAt)).filter((d) => ids.has(d.teamId)).slice(0, RECENT_MAX)
  const run = async (): Promise<void> => {
    progress('A preparar as previews em 3D…')
    for (const d of recent) await upgradedThumbs(d)
  }
  // never hold the start-up for more than two minutes (the cards draw the rest when they show)
  await Promise.race([run(), new Promise<void>((r) => setTimeout(r, 120000))])
  progress('')
}
