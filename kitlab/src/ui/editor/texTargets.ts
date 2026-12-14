/**
 * What the 2D select tool moves on the Logos, Numbers and Armband tabs (the other tabs move layers, see select2d.ts).
 * Every box is in texture px; a change is a project update computed from the values at the start of the drag.
 */
import { NUMBER_DEFAULTS as ND, type KitDesign, type LogoPlacement, type Logos, type TeamProject } from '../../model/design'
import { logoBoxes } from '../../compositor/compose'
import { SEAM } from '../../compositor/uv'
import type { Box } from '../select2d'

export type Change = (p: TeamProject) => TeamProject
export interface TexItem {
  id: string
  box: Box
  move: (dx: number, dy: number) => Change
  scale: (k: number) => Change
  rotate?: (deg: number) => Change
}

const clamp = (v: number, a: number, b: number): number => Math.max(a, Math.min(b, v))
const onKit = (slot: string, fn: (k: KitDesign) => KitDesign): Change => (p) => ({ ...p, kits: p.kits.map((k) => (k.slot === slot ? fn(k) : k)) })

export async function logoItems(kit: KitDesign, project: TeamProject): Promise<TexItem[]> {
  const found = await logoBoxes(kit, project.assets)
  return found.flatMap(({ lp, boxes }, n) => {
    const put = (patch: Partial<LogoPlacement>): Change => onKit(kit.slot, (k) => ({
      ...k, logos: Object.fromEntries(Object.entries(kit.logos).map(([key, v]) => [key, v === lp ? { ...lp, ...patch } : Array.isArray(v) ? v.map((x) => (x === lp ? { ...lp, ...patch } : x)) : v])) as unknown as Logos
    }))
    return boxes.map(({ spot, ...box }, i): TexItem => ({
      id: `logo:${n}:${i}`, box,
      move: (dx, dy) => {
        // back from texture px into the logo's own upright frame (see logoPassesOne)
        const c = Math.cos(-spot.rot), s = Math.sin(-spot.rot)
        return put({ dx: Math.round(lp.dx + (spot.flipDx ? -1 : 1) * (dx * c - dy * s)), dy: Math.round(lp.dy + (dx * s + dy * c) / (spot.ky ?? 1)) })
      },
      scale: (k) => put({ size: Math.round(clamp(lp.size * k, 10, 900)) }),
      rotate: (deg) => put({ rot: ((((lp.rot ?? 0) + (spot.flipDx ? -deg : deg) + 540) % 360) - 180) })
    }))
  })
}

export function numberItems(kit: KitDesign, name: string, number: string): TexItem[] {
  const cfg = (k: keyof typeof ND | string, d: number): number => { const v = Number(kit.config[k]); return kit.config[k] !== undefined && Number.isFinite(v) ? v : d }
  const put = (patch: Record<string, number>): Change => onKit(kit.slot, (k) => ({ ...k, config: { ...k.config, ...patch } }))
  const step = (v: number, max: number, min = 0): number => Math.round(clamp(v, min, max))
  const digits = Math.max(1, number.length)
  const out: TexItem[] = []
  // one item per thing the game draws: the formulas are the ones of compositor/decorate.ts
  const add = (id: string, box: Box, sizeKey: string, size: number, base: number, per: number, max: number, move: TexItem['move']): void => {
    out.push({ id, box, move, scale: (k) => put({ [sizeKey]: step(((base + size * per) * k - base) / per, max, id === 'num:chest' || id === 'num:shorts' ? 1 : 0) }) })
  }
  {
    const size = cfg('BackNumberSize', ND.BackNumberSize), y = cfg('BackNumberY', ND.BackNumberY)
    const h = 108 + size * 9.33
    add('num:back', { cx: 1024, cy: SEAM - (455 - y * 13.35 + h / 2), w: h * 0.62 * digits, h, rot: 0 }, 'BackNumberSize', size, 108, 9.33, 28,
      (_dx, dy) => put({ BackNumberY: step(y + dy / 13.35, 29) }))
  }
  if (cfg('Name', 0) === 0 && name) {
    const size = cfg('NameSize', ND.NameSize), y = cfg('NameY', ND.NameY)
    const h = 60 + size * 4
    add('num:name', { cx: 1024, cy: SEAM - (855 - y * 19.3), w: Math.min(560, name.length * h * 0.62), h, rot: 0 }, 'NameSize', size, 60, 4, 20,
      (_dx, dy) => put({ NameY: step(y + dy / 19.3, 39) }))
  }
  const chest = cfg('ChestNumberSize', 14)
  if (chest > 0) {
    const x = cfg('ChestNumberX', 15), y = cfg('ChestNumberY', 15)
    const h = 30 + chest * 5
    add('num:chest', { cx: 1024 + (x - 15) * 14, cy: 1600 - y * 17.25, w: h * 0.62 * digits, h, rot: 0 }, 'ChestNumberSize', chest, 30, 5, 28,
      (dx, dy) => put({ ChestNumberX: step(x + dx / 14, 29), ChestNumberY: step(y - dy / 17.25, 29) }))
  }
  const shorts = cfg('ShortsNumberSize', ND.ShortsNumberSize)
  if (shorts > 0) {
    const left = cfg('ShortsNumberSide', ND.ShortsNumberSide) === 0
    const x = cfg('ShortsNumberX', ND.ShortsNumberX), y = cfg('ShortsNumberY', ND.ShortsNumberY)
    const h = 68 + shorts * 3.6, up = (y - 7) * 13, aside = (x - 7) * 8.4, dir = left ? -1 : 1
    add('num:shorts', { cx: left ? 1875 - up : 173 + up, cy: 1774 - aside, w: h, h: h * 0.62 * digits, rot: 0 }, 'ShortsNumberSize', shorts, 68, 3.6, 28,
      (dx, dy) => put({ ShortsNumberY: step(y + (dir * dx) / 13, 27), ShortsNumberX: step(x - dy / 8.4, 28) }))
  }
  return out
}

/** The armband's picture (the text and the crest have fixed places). */
export function armbandItems<A extends NonNullable<KitDesign['armband']>>(ab: A, setAb: (kitPatch: Partial<A>) => Change, dims: { w: number; h: number } | undefined): TexItem[] {
  if (!ab.image || ab.imageMode === 'uv') return []
  const size = ab.imageSize ?? 100, dx0 = ab.imageDx ?? 0, dy0 = ab.imageDy ?? 0
  const free = ab.imageMode === 'free', box = (128 * size) / 100
  const r = free && dims ? Math.min(box / dims.w, box / dims.h) : 0
  const w = r ? dims!.w * r : free ? box : (512 * size) / 100, h = r ? dims!.h * r : (128 * size) / 100
  return [{
    id: 'ab:image', box: { cx: 256 + dx0, cy: 64 + dy0, w, h, rot: 0 },
    move: (dx, dy) => setAb({ imageDx: Math.round(clamp(dx0 + dx, -256, 256)), imageDy: Math.round(clamp(dy0 + dy, -64, 64)) } as Partial<A>),
    scale: (k) => setAb({ imageSize: Math.round(clamp(size * k, 20, 400)) } as Partial<A>)
  }]
}
