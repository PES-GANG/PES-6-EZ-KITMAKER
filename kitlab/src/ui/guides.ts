/**
 * Guide lines of the 2D texture view: the current set (kept between sessions), the ruler switch, and how they are
 * painted. Presets, colour and the Shift snap angle live in the app settings (KitCreatorData/settings.json).
 * While a project is open the set is also in `project.guides`, so changes go into the undo history.
 * Guides are preview only: drawn over the 2D view and into the 3D preview, never into the kit texture.
 */
import { create } from 'zustand'
import { useApp } from '../state'
import { REGIONS, S, TORSO, rect, type Pt } from '../compositor/uv'
import { askPrompt } from './dialogs'
import { uid } from '../model/design'
import { t } from '../i18n'
import type { Guide, GuidePart } from '@shared/ipc'

export type { Guide, GuidePart }
export const GUIDE_PARTS: [GuidePart, string][] = [['shirt', 'Camisola'], ['sleeves', 'Mangas'], ['shorts', 'Calções'], ['socks', 'Meias'], ['collar', 'Gola'], ['armband', 'Capitão']]
const SHORT = REGIONS.sleeves, LONG = REGIONS.longSleeves
const PART_POLYS: Record<GuidePart, Pt[][]> = {
  // the torso stops where the collar strip starts
  shirt: [rect(TORSO.x0, 0, TORSO.x1, 1866)], sleeves: [...SHORT, ...LONG],
  shorts: REGIONS.shorts, socks: REGIONS.socks, collar: REGIONS.collar, armband: REGIONS.armband
}
// the same place on the arm of the short and of the long sleeve (left islands; measured, see drawSleeveBadges in decorate.ts)
const toLong = (x: number): number => 691 - 0.93 * (762 - x)
const toShort = (x: number): number => 762 - (691 - x) / 0.93
const LONG_UP = 560

type Segs = [number, number][]
export interface GuideLine { pos: number; segs: Segs }

/** `a` without the stretches in `b` (both sorted). */
function minus(a: Segs, b: Segs): Segs {
  return a.flatMap(([from, to]) => {
    const out: Segs = []
    for (const [x, y] of b) {
      if (y <= from || x >= to) continue
      if (x > from) out.push([from, x])
      from = y
    }
    if (from < to) out.push([from, to])
    return out
  })
}

/** The stretches of a line (along its own axis, texture px) that lie on these polygons. */
function segmentsOn(axis: Guide['axis'], pos: number, polys: Pt[][]): Segs {
  const across = axis === 'h' ? 1 : 0, along = 1 - across
  const found: Segs = []
  for (const poly of polys) {
    const cuts: number[] = []
    poly.forEach((a, i) => {
      const b = poly[(i + 1) % poly.length]
      if ((a[across] <= pos) !== (b[across] <= pos)) cuts.push(a[along] + ((pos - a[across]) / (b[across] - a[across])) * (b[along] - a[along]))
    })
    cuts.sort((x, y) => x - y)
    for (let i = 0; i + 1 < cuts.length; i += 2) found.push([cuts[i], cuts[i + 1]])
  }
  const out: Segs = []
  for (const [a, b] of found.sort((x, y) => x[0] - y[0])) {
    const last = out[out.length - 1]
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b])
  }
  return out
}

/**
 * Where a guide is drawn: itself first, then its copies — the other sock / shorts leg / sleeve (mirrored) and the same
 * place on the other sleeve length. A vertical line left of x 420 (mirrored: right of 1628) is read as a long sleeve one.
 */
export function guideLines(g: Guide): GuideLine[] {
  const has = (p: GuidePart): boolean => !g.parts || g.parts.includes(p)
  const copies: GuideLine[] = []
  const copy = (pos: number, polys: Pt[][]): void => {
    if (Math.abs(pos - g.pos) < 0.5 || copies.some((c) => Math.abs(c.pos - pos) < 0.5 && c.segs.length === 0)) return
    const segs = segmentsOn(g.axis, pos, polys)
    if (segs.length) copies.push({ pos, segs })
  }
  const own = (g.parts ?? []).filter((p) => p !== 'sleeves').flatMap((p) => PART_POLYS[p] ?? [])
  let main: Segs = [[0, S]]
  if (g.axis === 'h') {
    // socks, shorts and both sleeves of a length share their y, so only the other sleeve length needs a copy
    if (has('sleeves')) {
      if (g.pos >= 684 && g.pos <= 1218) copy(g.pos - LONG_UP, LONG)
      if (g.pos >= 128 && g.pos <= 656) copy(g.pos + LONG_UP, SHORT)
    }
    if (g.parts) main = segmentsOn('h', g.pos, has('sleeves') ? [...own, ...PART_POLYS.sleeves] : own)
  } else {
    const u = g.pos < S / 2 ? g.pos : S - g.pos, short = u >= 420
    if (has('shorts')) copy(S - g.pos, REGIONS.shorts)
    if (has('socks')) copy(S - g.pos, REGIONS.socks)
    if (has('sleeves')) {
      copy(S - g.pos, short ? SHORT : LONG)
      const other = short ? toLong(u) : toShort(u)
      copy(other, short ? LONG : SHORT)
      copy(S - other, short ? LONG : SHORT)
    }
    if (g.parts) main = segmentsOn('v', g.pos, has('sleeves') ? [...own, ...(short ? SHORT : LONG)] : own)
    // a line on every texture leaves out the long sleeves when its place there is the copy's
    else if (short) {
      let from = 0
      main = []
      for (const [a, b] of segmentsOn('v', g.pos, LONG)) { main.push([from, a]); from = b }
      main.push([from, S])
    }
  }
  // the sleeve cap lies over the sides of the torso: a shirt guide without "Mangas" stops there
  if (g.parts?.includes('shirt') && !has('sleeves')) main = minus(main, segmentsOn(g.axis, g.pos, SHORT))
  return [{ pos: g.pos, segs: main }, ...copies]
}
export const GUIDE_COLOR = '#00e5ff'
export const PRESET_COLOR = '#39ff14'
/** Presets that come with the app (a saved preset of the same name takes their place). */
export const BUILTIN_PRESETS: { name: string; guides: Guide[] }[] = [
  { name: 'MAIN GUIDELINES', guides: [
    { id: 'main-0', axis: 'h', pos: 1567, label: 'lateral', parts: ['shorts'] },
    { id: 'main-1', axis: 'h', pos: 959, label: 'ombro', parts: ['shirt'] },
    { id: 'main-2', axis: 'h', pos: 399, label: 'ombro', parts: ['sleeves'] },
    { id: 'main-3', axis: 'v', pos: 258, label: 'meio', parts: ['armband'] },
    { id: 'main-4', axis: 'v', pos: 1023, label: 'meio', parts: ['shirt'] },
    { id: 'main-5', axis: 'v', pos: 170, label: 'lateral', parts: ['socks'] },
    { id: 'main-6', axis: 'v', pos: 704, label: 'lateral', parts: ['shirt'] },
    { id: 'main-7', axis: 'v', pos: 1343, label: 'lateral', parts: ['shirt'] },
    { id: 'main-8', axis: 'v', pos: 256, label: 'meio', parts: ['socks'] },
    { id: 'main-9', axis: 'v', pos: 85, label: 'meio', parts: ['socks'] },
    { id: 'main-10', axis: 'v', pos: 337, label: 'lateral', parts: ['socks'] }
  ] }
]
export const SNAP_ANGLE = 45

const get = (k: string, d: string): string => { try { return localStorage.getItem(k) ?? d } catch { return d } }
const put = (k: string, v: string): void => { try { localStorage.setItem(k, v) } catch { /* no storage: lasts until the app closes */ } }
const readList = (): Guide[] => { try { const l = JSON.parse(get('kc.guides', '[]')); return Array.isArray(l) ? l : [] } catch { return [] } }

interface GuideState {
  list: Guide[]; show: boolean; show3d: boolean; ruler: boolean
  /** `record` false: part of the same undo step as the change before (a drag) */
  setList: (list: Guide[], record?: boolean) => void; setShow: (v: boolean) => void; setShow3d: (v: boolean) => void; setRuler: (v: boolean) => void
}

export const useGuides = create<GuideState>((set) => ({
  list: readList(), show: get('kc.guidesShow', '1') !== '0', show3d: get('kc.guides3d', '1') !== '0', ruler: get('kc.ruler', '0') === '1',
  setList: (list, record = true) => { if (useApp.getState().project) useApp.getState().setProject((p) => ({ ...p, guides: list }), record); else keep(list) },
  setShow3d: (show3d) => { put('kc.guides3d', show3d ? '1' : '0'); set({ show3d }) },
  setShow: (show) => { put('kc.guidesShow', show ? '1' : '0'); set({ show }) },
  setRuler: (ruler) => { put('kc.ruler', ruler ? '1' : '0'); set({ ruler }) }
}))

function keep(list: Guide[]): void {
  put('kc.guides', JSON.stringify(list))
  useGuides.setState({ list })
}

// project ↔ current set: a project just opened (no history yet) takes the current set; afterwards (edits, undo,
// redo) the current set follows the project
function follow(s: ReturnType<typeof useApp.getState>): void {
  const p = s.project
  if (!p) return
  const list = useGuides.getState().list
  if (p.guides === list) return
  if (p.guides && (s.past.length || s.future.length)) { keep(p.guides); return }
  const next = { ...p, guides: list }
  useApp.setState({ project: next, savedProject: s.savedProject === p ? next : s.savedProject })
}
useApp.subscribe(follow)
follow(useApp.getState())

export async function savePresets(guidePresets: NonNullable<ReturnType<typeof useApp.getState>['settings']>['guidePresets']): Promise<void> {
  useApp.setState({ settings: await window.kc.saveSettings({ guidePresets }) })
}

export async function saveCurrentAsPreset(): Promise<void> {
  const name = (await askPrompt('Nome do preset de guias:'))?.trim()
  if (!name) return
  const old = useApp.getState().settings?.guidePresets ?? []
  // the same name replaces the preset
  await savePresets([...old.filter((p) => p.name !== name), { name, guides: useGuides.getState().list.map(({ preset: _, ...g }) => g) }])
}

/** Puts a preset's guides on: they take the place of another preset's, the ones added by hand stay (except copies of these). */
export function applyPreset(p: { name: string; guides: Guide[] }): void {
  const own = useGuides.getState().list.filter((g) => !g.preset && !p.guides.some((q) => q.id === g.id || (q.axis === g.axis && q.pos === g.pos)))
  useGuides.getState().setList([...own, ...p.guides.map((g) => ({ ...g, preset: p.name }))])
  useGuides.getState().setShow(true)
}

/** A guide of a preset with its padlock closed: it does not move. */
export const guideLocked = (g: Guide): boolean => !!g.preset && !!useApp.getState().settings?.guideLocked?.includes(g.preset)

export async function togglePresetLock(name: string): Promise<void> {
  const old = useApp.getState().settings?.guideLocked ?? []
  useApp.setState({ settings: await window.kc.saveSettings({ guideLocked: old.includes(name) ? old.filter((x) => x !== name) : [...old, name] }) })
}

export const newGuide = (axis: Guide['axis'], pos: number, n: number): Guide => ({ id: uid(), axis, pos, label: String(n) })
/** Tags the dictionary knows (the built-in preset's) are shown in the app's language. */
export const guideTag = (g: Guide): string => t(g.label) || String(g.pos)

/** Lines and tags in texture px, for the 3D preview (a guide on every part repeats its tag so each part of the kit shows one). */
export function paintGuidesOnTexture(g: OffscreenCanvasRenderingContext2D, list: Guide[], color: string, tags = true, presetColor = PRESET_COLOR): void {
  g.save()
  g.lineWidth = 3
  g.font = 'bold 22px Arial'; g.textBaseline = 'middle'; g.textAlign = 'center'
  for (const l of list) {
    const h = l.axis === 'h', text = guideTag(l), w = g.measureText(text).width + 12, own = l.preset ? presetColor : color
    g.strokeStyle = own
    for (const [i, { pos, segs }] of guideLines(l).entries()) {
      for (const [a, b] of segs) { g.beginPath(); if (h) { g.moveTo(a, pos); g.lineTo(b, pos) } else { g.moveTo(pos, a); g.lineTo(pos, b) } g.stroke() }
      const spots = l.parts || i ? segs.map(([a, b]) => (a + b) / 2) : h ? [180, 780, 1860] : [400, 1060, 1500]
      if (tags) for (const at of spots) {
        const x = h ? at : pos + w / 2 + 3, y = h ? pos - 16 : at
        g.save()
        g.translate(x, y)
        // the back of the shirt is stored upside down above the shoulder seam
        if (y < 960 && x > 704 && x < 1344) g.rotate(Math.PI)
        g.fillStyle = own; g.fillRect(-w / 2, -13, w, 26)
        g.fillStyle = '#000'; g.fillText(text, 0, 1)
        g.restore()
      }
    }
  }
  g.restore()
}

// hook for the automated UI scenarios
;(window as unknown as { __kcGuides: object }).__kcGuides = { useGuides, guideLines, guideTag }
