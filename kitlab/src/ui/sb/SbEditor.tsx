/**
 * Scoreboard editor, same layout as the kit editor: left panel (pack header, screen tabs, view tabs, layer list with sub-layers),
 * right stage (1920×1080 screen with the game screenshot or a solid colour behind the layers). Screens = SCENARIOS (sbScenarios.ts);
 * layers = their ScLayer; sub-layers = the parts described in sbTree.ts or the state groups of each drawn scene. Switching one plays
 * the game's own animation.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { SbImage, SbPiece, SbSceneView, SbStateGroup } from '@shared/ipc'
import { useApp } from '../../state'
import { Icon } from '../icons'
import { Section } from '../common'
import { Swatch } from '../ColorPicker'
import { askPrompt } from '../dialogs'
import { useDismiss } from '../editor/useOverlays'
import { TextLayer, sceneTexts } from '../ScoreboardScene'
import { SCENARIOS, type ScLayer } from '../sbScenarios'
import { groupName, stateName } from '../sbNames'
import { HIDE, MAIN, OFF, PARTS, SHOW, flatParts, isMain, isSwitch, leaves, onState, type SbPart } from './sbTree'
import { sbHooks, useSbHistory } from './sbHistory'

const W = 1920, H = 1080
const BGS = ['#101820', '#0b3d2e', '#1a1a1a', '#ffffff', '#00b140', '#ff00ff']

/** Every (file, scene) the screens use: what the "unused images" list is measured against. */
const USED: [string, string][] = SCENARIOS.flatMap((s) => s.views.flatMap((v) => v.layers.map((l): [string, string] => [l.file, l.scene])))

/** The sample clock with as many digits of minutes as chosen. */
const clockTexts = (s: Record<string, string>): Record<string, string[]> | undefined => (s.time ? { time: [{ time_disit_1: '9:00', time_disit_3: '105:00' }[s.time] ?? '45:00'] } : undefined)

/** What the user switched: layers, parts of layers and chosen states. */
interface Flags { on: Record<string, boolean>; part: Record<string, boolean>; states: Record<string, Record<string, string>> }
const NONE: Flags = { on: {}, part: {}, states: {} }
/** What the history goes back and forth between: the switches of every screen and the backdrop. */
interface Snap { views: Record<string, Flags>; bg: string; bgOpacity: number } // bg: 'clean' = screenshot without the HUD, 'game' = the screenshot, else a solid colour
const START: Snap = { views: {}, bg: 'clean', bgOpacity: 100 }

/** The pieces of image a layer draws, all of them and by part. */
interface Pieces { all: SbPiece[]; parts: Record<string, SbPiece[]>; /** nothing at all to show */ blank?: boolean }
const pieceKey = (p: SbPiece): string => [p.rel, p.tex, p.x, p.y, p.w, p.h, ...p.m.map((v) => v.toFixed(1))].join('|') // not the name: halves are numbered as they come

/** The backdrop of the screen as a 1920×1080 PNG (base64). */
async function backdrop(shot: string | null, colour: string, opacity: number): Promise<string> {
  const c = document.createElement('canvas')
  c.width = W; c.height = H
  const g = c.getContext('2d')!
  if (shot) {
    const img = new Image()
    img.src = shot
    await img.decode()
    g.globalAlpha = opacity
    g.drawImage(img, 0, 0, W, H)
  } else { g.fillStyle = colour; g.fillRect(0, 0, W, H) }
  return c.toDataURL('image/png').split(',')[1]
}

export function SbEditor({ folder, onClose, onFolder }: { folder: string; onClose: () => void; onFolder: (f: string) => void }): JSX.Element {
  const teams = useApp((s) => s.teams)
  const notify = useApp((s) => s.notify)
  const [ver, setVer] = useState(0) // bumps after an import: every layer is drawn again
  const [busy, setBusy] = useState(false)
  const [unused, setUnused] = useState<SbImage[] | null>(null)
  const [sid, setSid] = useState(SCENARIOS[0].id)
  const scenario = SCENARIOS.find((s) => s.id === sid) ?? SCENARIOS[0]
  const [vid, setVid] = useState(scenario.views[0].id)
  const view = scenario.views.find((v) => v.id === vid) ?? scenario.views[0]
  const hist = useSbHistory<Snap>(START)
  const { views: allFlags, bg, bgOpacity } = hist.now
  const here = `${sid}|${vid}`
  const flags = allFlags[here] ?? NONE
  const setFlags = (label: string, to: Flags): void => hist.record(label, here, (p) => ({ ...p, views: { ...p.views, [here]: to } }))
  const setBg = (c: string): void => hist.record('Fundo', here, (p) => ({ ...p, bg: c }))
  const setBgOpacity = (n: number): void => hist.record('Opacidade do fundo', here, (p) => ({ ...p, bgOpacity: n }))
  const [open, setOpen] = useState<Record<string, boolean>>({ score: true, 'f:Jogador': true })
  const [openL, setOpenL] = useState<string | null>(null)
  const [dx, setDx] = useState<Record<string, number>>({})
  const [withText, setWithText] = useState(true)
  const [withCrests, setWithCrests] = useState(true)
  const [views, setViews] = useState<Record<string, SbSceneView | 'missing'>>({})
  const [width, setWidth] = useState(() => Number(localStorage.getItem('kc.sbPanel')) || 400)
  // what a layer shows while it is changing (a frozen picture, then the frames of the animation); null = nothing yet
  const [hold, setHold] = useState<Record<string, SbSceneView | null>>({})
  const turn = useRef<Record<string, number>>({}) // per layer: a newer change cancels the older one
  const last = useRef<Record<string, SbSceneView>>({}) // last picture of each layer, kept on screen while the next one is drawn
  const known = useRef<Record<string, Map<string, SbStateGroup>>>({}) // state groups ever seen in each layer
  const asked = useRef(new Set<string>())
  const [info, setInfo] = useState<Record<string, Pieces>>({}) // everything each layer can draw: empty layers and parts are not listed

  const sample = useMemo<[number, number] | null>(() => {
    const real = teams.filter((t) => t.id < 990000)
    const home = real.find((t) => /anderlecht/i.test(t.name)) ?? real[0]
    const away = real.find((t) => /aarhus/i.test(t.name)) ?? real[1]
    return home && away ? [home.id, away.id] : null
  }, [teams])
  const emblems = withCrests ? sample : null

  const reset = (): void => { setHold({}); setDx({}); setOpenL(null); turn.current = {} }
  const pickScenario = (id: string): void => { const s = SCENARIOS.find((x) => x.id === id) ?? SCENARIOS[0]; setSid(id); setVid(s.views[0].id); reset() }
  const pickView = (id: string): void => { setVid(id); reset() }
  const lid = (l: ScLayer): string => `${folder}|${sid}|${vid}|${l.id}`
  const find = (id: string | undefined): ScLayer | undefined => view.layers.find((x) => x.id === id)
  /** The layer's own eye (a layer inside another is drawn only while both are on). */
  const own = (l: ScLayer, f: Flags = flags): boolean => f.on[l.id] ?? l.on !== false
  const isOn = (l: ScLayer, f: Flags = flags): boolean => {
    const up = find(l.with ?? l.parent)
    if (l.with) return !!up && isOn(up, f)
    return own(l, f) && (!up || isOn(up, f))
  }
  const dxOf = (l: ScLayer): number => { const o = l.dxOf ? find(l.dxOf) : l; return o ? dx[o.id] ?? o.dx0 ?? 0 : 0 }
  const partsOf = (l: ScLayer): SbPart[] | undefined => PARTS[`${view.id}:${l.id}`]
  const partOn = (l: ScLayer, p: SbPart, f: Flags = flags): boolean => f.part[`${l.id}/${p.id}`] ?? !p.off
  const groupOn = (l: ScLayer, g: SbStateGroup, f: Flags = flags): boolean => f.part[`${l.id}/${g.target}`] ?? !OFF.test(l.states?.[g.target] ?? g.current)
  /** What is asked of the renderer for a layer: the states of its groups and the parts left out. */
  const cfgOf = (l: ScLayer, f: Flags = flags): { states: Record<string, string>; hidden: string[] } => {
    const states: Record<string, string> = { ...l.states, ...f.states[l.id] }
    const hidden: string[] = [...(l.hide ?? [])]
    const parts = partsOf(l)
    if (parts) {
      for (const [p, up] of flatParts(parts)) {
        if (p.variant) states[p.variant.target] ??= p.variant.def
        if (!partOn(l, p, f) || up.some((u) => u.hide && !partOn(l, u, f))) { hidden.push(...(p.hide ?? [])); Object.assign(states, p.offStates) }
        else Object.assign(states, p.onStates)
      }
    } else {
      for (const g of known.current[lid(l)]?.values() ?? []) {
        const want = f.part[`${l.id}/${g.target}`]
        if (want === undefined || want === !OFF.test(l.states?.[g.target] ?? g.current)) continue
        const offL = g.labels.find((x) => OFF.test(x))
        if (want) states[g.target] = onState(g)
        else if (offL) states[g.target] = offL
        else hidden.push(g.target)
      }
    }
    return { states, hidden }
  }
  const keyOf = (l: ScLayer, f: Flags = flags): string => { const c = cfgOf(l, f); return [ver, folder, l.file, l.scene, JSON.stringify(c), emblems ? emblems.join('-') : '', (l.icons ?? []).join(',')].join('|') }
  const render = (l: ScLayer, f: Flags): Promise<SbSceneView> => { const c = cfgOf(l, f); return window.kc.sbScene(folder, l.file, l.scene, c.states, emblems, l.icons, true, c.hidden) }
  const remember = (l: ScLayer, v: SbSceneView): void => {
    const m = (known.current[lid(l)] ??= new Map())
    for (const g of v.groups) if (!m.has(g.target)) m.set(g.target, g)
  }
  useEffect(() => {
    for (const l of view.layers) {
      if (!isOn(l)) continue
      const k = keyOf(l)
      if (views[k] || asked.current.has(k)) continue
      asked.current.add(k)
      render(l, flags)
        .then((v) => { remember(l, v); setViews((p) => ({ ...p, [k]: v })) })
        .catch(() => setViews((p) => ({ ...p, [k]: 'missing' })))
        .finally(() => asked.current.delete(k))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, view, flags, emblems, ver])
  const piecesOf = async (l: ScLayer, f: Flags): Promise<Pieces> => {
    const c = cfgOf(l, f)
    const get = (more: string[]): Promise<SbPiece[]> => window.kc.sbPieces(folder, l.file, l.scene, c.states, [...c.hidden, ...more])
    const all = await get([])
    const own = flatParts(partsOf(l) ?? []).map(([p]) => p).filter((p) => p.hide)
    const without = await Promise.all(own.map((p) => get(p.hide!)))
    const parts = Object.fromEntries(own.map((p, i) => { const rest = new Set(without[i].map(pieceKey)); return [p.id, all.filter((x) => !rest.has(pieceKey(x)))] }))
    return { all, parts }
  }
  const infoOf = (l: ScLayer): Pieces | undefined => info[`${ver}|${lid(l)}`]
  useEffect(() => {
    for (const l of view.layers) {
      const k = `${ver}|${lid(l)}`
      if (info[k] || asked.current.has(k)) continue
      asked.current.add(k)
      const every: Flags = { ...NONE, part: Object.fromEntries(flatParts(partsOf(l) ?? []).map(([p]) => [`${l.id}/${p.id}`, true])) }
      piecesOf(l, every)
        // a layer without images may still be where the game writes (a page of statistics)
        .then(async (v): Promise<Pieces> => (v.all.length ? v : { ...v, blank: !sceneTexts(await render(l, every), l.texts).length }))
        .catch((): Pieces => ({ all: [], parts: {}, blank: true }))
        .then((v) => setInfo((p) => ({ ...p, [k]: v })))
        .finally(() => asked.current.delete(k))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, view, ver])
  /** A layer whose images are all empty (or missing) in this pack. */
  const gone = (l: ScLayer): boolean => !!infoOf(l)?.blank && !view.layers.some((x) => x.parent === l.id && !gone(x))
  const innerOf = (l: ScLayer): ScLayer[] => view.layers.filter((x) => x.parent === l.id && !gone(x))
  const partGone = (l: ScLayer, p: SbPart): boolean => { const i = infoOf(l); return !!i && !p.text && !i.parts[p.id]?.length && (p.children ?? []).every((c) => partGone(l, c)) && !(p.layers && innerOf(l).length) }
  /** The images of a part and of the ones inside it. */
  const partImages = (l: ScLayer, p: SbPart): SbPiece[] => [...(infoOf(l)?.parts[p.id] ?? []), ...(p.children ?? []).flatMap((c) => partImages(l, c))]
  /** The picture of a layer for the current settings (or the one before it, while that is being drawn). */
  const done = (l: ScLayer): SbSceneView | null => {
    const v = views[keyOf(l)]
    if (v === 'missing') return null
    if (v) last.current[lid(l)] = v
    return v ?? last.current[lid(l)] ?? null
  }
  const shown = (l: ScLayer): SbSceneView | null => (l.id in hold ? hold[l.id] : isOn(l) ? done(l) : null)
  const missing = view.layers.filter((l) => isOn(l) && views[keyOf(l)] === 'missing')

  const startDrag = (e: React.PointerEvent): void => {
    const x0 = e.clientX, w0 = width
    const move = (ev: PointerEvent): void => { const w = Math.min(900, Math.max(360, w0 + ev.clientX - x0)); setWidth(w); localStorage.setItem('kc.sbPanel', String(w)) }
    const up = (): void => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
  }

  const release = (id: string): void => setHold((p) => { const n = { ...p }; delete n[id]; return n })
  /** Plays the game's own animation of a layer that is changing: the exit is drawn with the old settings, the entrance with the new ones. */
  const change = async (l: ScLayer, from: Flags, to: Flags, part?: { target: string; show: boolean }): Promise<void> => {
    const my = (turn.current[l.id] ?? 0) + 1
    turn.current[l.id] = my
    const stale = (): boolean => turn.current[l.id] !== my
    const before = shown(l)
    setHold((p) => ({ ...p, [l.id]: before }))
    try {
      const was = isOn(l, from), will = isOn(l, to)
      let after: SbSceneView | null = null
      if (will) { after = await render(l, to); remember(l, after); const k = keyOf(l, to), v = after; setViews((p) => ({ ...p, [k]: v })) }
      const showing = part ? part.show : will
      const v = showing ? after : before
      const targets = part ? [part.target] : MAIN
      const re = showing ? SHOW : HIDE
      const g = targets.map((t) => v?.groups.find((x) => x.target === t && x.labels.some((y) => re.test(y)))).find((x) => x)
      if (g && (part ? was && will : was !== will) && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        const c = cfgOf(l, showing ? to : from)
        const frames = await window.kc.sbAnim(folder, l.file, l.scene, c.states, emblems, l.icons, g.target, g.labels.find((y) => re.test(y))!, 14, c.hidden)
        const ms = Math.max(33, Math.min(80, 1000 / (frames[0]?.fps || 30)))
        for (const fr of frames) {
          if (stale()) return
          setHold((p) => ({ ...p, [l.id]: fr }))
          await new Promise((r) => setTimeout(r, ms))
        }
      }
    } catch { /* the picture of the new settings still shows */ }
    if (!stale()) release(l.id)
  }
  /** Switches layers (the ones inside them follow) and parts of a layer (sub-layers), as one step of the history. */
  const toggle = (label: string, on: boolean, layers: ScLayer[], l?: ScLayer, ids: string[] = [], anim?: string): void => {
    const to: Flags = { ...flags, on: { ...flags.on }, part: { ...flags.part } }
    for (const x of layers) {
      to.on[x.id] = on
      if (on && x.exclusive) for (const o of view.layers) if (o.exclusive === x.exclusive && o.id !== x.id) to.on[o.id] = false
      // a layer inside another that is off switches that one on too
      const up = find(x.parent)
      if (on && up) to.on[up.id] = true
    }
    for (const id of ids) to.part[`${l!.id}/${id}`] = on
    setFlags(`${on ? 'Mostrar' : 'Esconder'}: ${label}`, to)
    for (const x of view.layers) if (!x.with && isOn(x) !== isOn(x, to)) void change(x, flags, to)
    if (l && ids.length && isOn(l) && isOn(l, to)) void change(l, flags, to, anim ? { target: anim, show: on } : undefined)
  }
  const setLayers = (list: ScLayer[], on: boolean, label = list[0]?.label ?? ''): void => toggle(label, on, list)
  const setParts = (l: ScLayer, label: string, ids: string[], on: boolean, anim?: string): void => toggle(label, on, [], l, ids, anim)
  const setState = (l: ScLayer, label: string, target: string, value: string): void => setFlags(`Opção: ${label}`, { ...flags, states: { ...flags.states, [l.id]: { ...flags.states[l.id], [target]: value } } })
  /** Undo, redo and the history panel: the images of the imports on the way are swapped back, and the layers that come or go play their animation. */
  const jump = (i: number): void => {
    if (busy || i === hist.at || i < 0 || i >= hist.steps.length) return
    void run(async () => {
      const back = i < hist.at
      const crossed = hist.steps.slice(Math.min(i, hist.at) + 1, Math.max(i, hist.at) + 1)
      if (back) crossed.reverse()
      for (const s of crossed) if (s.swap) await window.kc.sbSwapImages(s.swap.folder, s.swap.id)
      const where = hist.steps[back ? i + 1 : i].where
      const to = hist.steps[i].snap.views[where] ?? NONE
      if (where !== here) { const [s, v] = where.split('|'); setSid(s); setVid(v); reset() }
      hist.go(i)
      if (crossed.some((s) => s.swap)) setVer((v) => v + 1)
      else if (where === here) for (const x of view.layers) if (!x.with && isOn(x) !== isOn(x, to)) void change(x, flags, to)
    })
  }
  sbHooks.undo = () => jump(hist.at - 1)
  sbHooks.redo = () => jump(hist.at + 1)
  useEffect(() => () => { delete sbHooks.undo; delete sbHooks.redo }, [])
  const [histOpen, setHistOpen] = useState(false)
  useDismiss(histOpen, () => setHistOpen(false), false)

  const run = async (f: () => Promise<void>): Promise<void> => { setBusy(true); try { await f() } catch (e) { notify('err', String((e as Error)?.message ?? e)) } finally { setBusy(false) } }
  const packName = folder.split('/')[0].split('\\').pop()!
  const exportPngs = (id: string, images: SbImage[]): Promise<void> => run(async () => {
    const dir = await window.kc.pickFolder('Pasta para as imagens da camada')
    if (!dir) return
    const to = `${dir}/${packName}_${view.id}_${id}`
    const n = await window.kc.sbExportImages(folder, images, to)
    notify('ok', `${n} imagens guardadas em ${to}`)
  })
  const layerImages = (l: ScLayer): SbPiece[] => [l, ...view.layers.filter((x) => x.with === l.id)].flatMap((x) => infoOf(x)?.all ?? [])
  /** The screen as it is now, as a PSD with one folder per layer or part. */
  const exportPsd = (): Promise<void> => run(async () => {
    const dir = await window.kc.pickFolder('Pasta para o PSD')
    if (!dir) return
    const groups: { name: string; x: number; y: number; pieces: SbPiece[] }[] = []
    for (const l of view.layers) {
      if (!isOn(l) || gone(l)) continue
      const now = await piecesOf(l, flags).catch(() => null)
      if (!now) continue
      const where = new Map<string, string>() // piece -> part (the innermost one wins)
      for (const [p, up] of flatParts(partsOf(l) ?? [])) for (const x of now.parts[p.id] ?? []) where.set(pieceKey(x), [...up, p].map((q) => q.label).join(' / '))
      const mine = new Map<string, SbPiece[]>()
      for (const x of now.all) {
        const name = [l.folder ?? '', l.folder ? l.sub ?? l.label : l.label, where.get(pieceKey(x)) ?? ''].filter(Boolean).join(' / ')
        mine.set(name, [...(mine.get(name) ?? []), x])
      }
      for (const [name, pieces] of mine) groups.push({ name, x: l.x + dxOf(l), y: l.y, pieces })
    }
    const shot = photo ? (bg === 'clean' ? view.clean ?? view.shot : view.shot) : null
    const to = `${dir}/${packName}_${view.id}_psd`
    const n = await window.kc.sbExportPsd(folder, groups, await backdrop(shot, bg, bgOpacity / 100), to)
    notify('ok', `PSD com ${n} camadas guardado em ${to}`)
  })
  /** The game's packs are never written: the first import makes a copy of the pack and the editor moves on to it. */
  const importPngs = (): Promise<void> => run(async () => {
    const dir = await window.kc.pickFolder('Pasta com as imagens ou o PSD (a que a app criou)')
    if (!dir) return
    let target = folder
    if (!folder.startsWith('KitCreator_')) {
      const base = folder.split('/')[0]
      const name = await askPrompt('Nome do novo pack (fica em content\\scoreboards\\KitCreator_…):', base.split('\\').pop() + ' editado')
      if (!name) return
      target = await window.kc.sbMakeCopy(base, name)
      onFolder(target)
    }
    const r = await window.kc.sbImportImages(target, dir)
    if (r.backup) { const swap = { folder: target, id: r.backup }; hist.record(`Imagens importadas (${r.changed})`, here, (p) => p, swap) }
    setVer((v) => v + 1)
    notify('ok', `${r.changed} imagens alteradas`)
  })
  const listUnused = (): Promise<void> => run(async () => setUnused(await window.kc.sbImageUsage(folder, USED)))

  const row = (o: { key: string; depth: number; label: string; title?: string; on: boolean; eye: () => void; open?: string; defOpen?: boolean; select?: () => void; selected?: boolean; extra?: JSX.Element | null; body?: JSX.Element | null }): JSX.Element => {
    const isOpen = o.open ? open[o.open] ?? !!o.defOpen : false
    const flip = (): void => setOpen((p) => ({ ...p, [o.open!]: !isOpen }))
    return (
      <div key={o.key} className="lrow-wrap" style={{ marginLeft: o.depth * 16 }}>
        <div className={'lrow' + (o.selected ? ' open' : '') + (o.on ? '' : ' hidden')} onClick={o.select ?? (o.open ? flip : undefined)}>
          <button className="lr-eye" title={o.on ? 'Esconder' : 'Mostrar'} onClick={(e) => { e.stopPropagation(); o.eye() }}><Icon name={o.on ? 'eye' : 'eyeOff'} /></button>
          <span className="lr-name" title={o.title}>{o.label}</span>
          {o.extra}
          {o.open && <button className="sb-fold" title={isOpen ? 'Recolher' : 'Expandir'} aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); flip() }}>{isOpen ? '▾' : '▸'}</button>}
        </div>
        {o.body}
      </div>
    )
  }
  const select = (value: string, options: [string, string][], pick: (v: string) => void): JSX.Element => (
    <select className="sb-sel" value={value} onClick={(e) => e.stopPropagation()} onChange={(e) => pick(e.target.value)}>
      {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
    </select>
  )
  const buttons = (id: string, images: SbImage[]): JSX.Element => (
    <div className="lrow-body">
      <div className="sb-bgs">
        <button className="btn small" disabled={busy || !images.length} title="Guarda em PNG só o que esta camada desenha" onClick={() => void exportPngs(id, images)}>Descarregar PNGs…</button>
        <button className="btn small primary" disabled={busy} title="Volta a pôr no pack os PNGs ou as camadas do PSD alteradas" onClick={() => void importPngs()}>Importar PNGs…</button>
      </div>
    </div>
  )
  /** The name of a part in the history: with its side when both sides have one. */
  const sided = (l: ScLayer, label: string): string => (l.folder && l.sub ? `${l.sub} · ${label}` : label)
  const partRows = (l: ScLayer, parts: SbPart[], depth: number, up: SbPart[] = []): JSX.Element[] => parts.filter((p) => !partGone(l, p)).flatMap((p) => {
    const key = `${l.id}/${p.id}`
    const kids = p.children
    const folderOnly = !p.hide && !!kids // no picture of its own: its eye is the eye of what is inside
    const inner = p.layers ? innerOf(l) : []
    const on = folderOnly ? leaves(p).some((c) => partOn(l, c)) || inner.some((x) => own(x)) : partOn(l, p)
    const v = p.variant
    const flip = (): void => {
      const ids = (folderOnly ? leaves(p) : [p]).map((c) => c.id)
      // switching on: only one of the notices can be shown
      toggle(sided(l, p.label), !on, on ? inner : inner.slice(0, 1), l, on ? ids : [...ids, ...up.filter((u) => u.hide).map((u) => u.id)], p.anim)
    }
    const head = row({
      key, depth, label: p.label, title: p.title, on, open: kids ? key : undefined, defOpen: true, eye: flip,
      selected: openL === key, select: () => setOpenL(openL === key ? null : key),
      extra: v && on ? select(flags.states[l.id]?.[v.target] ?? v.def, v.options, (x) => setState(l, sided(l, p.label), v.target, x)) : null,
      body: openL === key && !p.text ? buttons(`${l.id}_${p.id}`, [...partImages(l, p), ...inner.flatMap(layerImages)]) : null,
    })
    return kids && (open[key] ?? true) ? [head, ...partRows(l, kids, depth + 1, [...up, p]), ...inner.flatMap((x) => layerRows(x, depth + 1))] : [head]
  })
  /** Sub-layers read from the scene: groups the game switches on and off get an eye, the others (variants) a list. */
  const groupRows = (l: ScLayer, groups: SbStateGroup[], depth: number): JSX.Element[] => groups.map((g) => {
    const key = `${l.id}/${g.target}`
    const label = groupName(g.target)
    if (isSwitch(g)) { const on = groupOn(l, g); return row({ key, depth, label, title: g.target, on, eye: () => setParts(l, label, [g.target], !on, g.target) }) }
    return (
      <div key={key} className="lrow-wrap" style={{ marginLeft: depth * 16 }}>
        <div className="lrow">
          <span className="lr-eye off"><Icon name="eye" /></span>
          <span className="lr-name" title={g.target}>{label}</span>
          {select(flags.states[l.id]?.[g.target] ?? l.states?.[g.target] ?? g.current, g.labels.map((x): [string, string] => [x, stateName(x)]), (x) => setState(l, label, g.target, x))}
        </div>
      </div>
    )
  })
  const layerRows = (l: ScLayer, depth: number): JSX.Element[] => {
    const on = own(l)
    done(l)
    const parts = partsOf(l)
    const groups = parts || !l.pick ? [] : [...(known.current[lid(l)]?.values() ?? [])].filter((g) => (l.pick === '*' || l.pick!.includes(g.target)) && !isMain(g) && g.labels.length > 1)
    const inner = innerOf(l)
    const listed = !!parts && flatParts(parts).some(([p]) => p.layers) // they sit under one of the parts
    const foldable = !!parts || groups.length > 0 || inner.length > 0
    const head = row({
      key: l.id, depth, label: l.folder ? l.sub ?? l.label : l.label, on, open: foldable ? l.id : undefined, selected: openL === l.id,
      select: () => setOpenL(openL === l.id ? null : l.id), eye: () => setLayers([l], !on),
      body: openL === l.id ? buttons(l.id, layerImages(l)) : null,
    })
    if (!foldable || !open[l.id]) return [head]
    return [head, ...(parts ? partRows(l, parts, depth + 1) : groupRows(l, groups, depth + 1)), ...(listed ? [] : inner.flatMap((x) => layerRows(x, depth + 1)))]
  }
  const tree = (): JSX.Element[] => {
    const seen = new Set<string>()
    return view.layers.filter((l) => !l.with && !l.parent && !gone(l)).flatMap((l) => {
      if (!l.folder) return layerRows(l, 0)
      if (seen.has(l.folder)) return []
      seen.add(l.folder)
      const key = `f:${l.folder}`, kids = view.layers.filter((x) => x.folder === l.folder && !gone(x)), on = kids.some((x) => own(x))
      const head = row({ key, depth: 0, label: l.folder, on, open: key, defOpen: true, eye: () => setLayers(kids, !on, l.folder) })
      return open[key] ?? true ? [head, ...kids.flatMap((x) => layerRows(x, 1))] : [head]
    })
  }

  const photo = bg === 'clean' || bg === 'game'
  return (
    <div className="editor">
      <aside className="panel" style={{ width }}>
        <div className="panel-head">
          <div className="team-title"><b>{folder.split('/').pop()}</b><span className="muted">{folder.startsWith('KitCreator_') ? 'pack editável' : 'pack do jogo (só leitura)'}</span></div>
          <div className="cat-tabs">
            {SCENARIOS.map((s) => <button key={s.id} className={sid === s.id ? 'active' : ''} title={s.name} onClick={() => pickScenario(s.id)}>{s.name}</button>)}
          </div>
          {scenario.views.length > 1 && (
            <div className="slot-tabs">
              {scenario.views.map((v) => <button key={v.id} className={'slot-tab' + (vid === v.id ? ' active' : '')} onClick={() => pickView(v.id)}>{v.name}</button>)}
            </div>
          )}
        </div>
        <div className="panel-scroll">
          <div className="layers-panel">
            <div className="lrows">
              {tree()}
              <div className="lrow-wrap">
                <div className={'lrow fixed' + (openL === 'bg' ? ' open' : '')} onClick={() => setOpenL(openL === 'bg' ? null : 'bg')}>
                  <span className="lr-ico"><Icon name="panel" /></span><span className="lr-name">Fundo</span>
                </div>
                {openL === 'bg' && (
                  <div className="lrow-body" onClick={(e) => e.stopPropagation()}>
                    <div className="sb-bgs">
                      {view.clean && <button className={'btn small' + (bg === 'clean' ? ' primary' : '')} onClick={() => setBg('clean')}>Jogo sem marcador</button>}
                      <button className={'btn small' + (bg === 'game' || (bg === 'clean' && !view.clean) ? ' primary' : '')} title="A captura do jogo tal como foi tirada (já traz o marcador desenhado)" onClick={() => setBg('game')}>Imagem do jogo</button>
                      {BGS.map((c) => <button key={c} className={'sb-bgsw' + (bg === c ? ' on' : '')} style={{ background: c }} title={c} onClick={() => setBg(c)} />)}
                      <Swatch value={photo ? '#101820' : bg} onChange={setBg} title="Cor sólida" className="swatch-btn" />
                    </div>
                    {photo && <label className="small muted sb-opacity">Opacidade <input type="range" min={10} max={100} value={bgOpacity} onChange={(e) => setBgOpacity(Number(e.target.value))} /></label>}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
        <div className="resize-handle" onPointerDown={startDrag} />
      </aside>
      <section className="stage">
        <div className="stage-bar">
          <label className="small muted"><input type="checkbox" checked={withText} onChange={(e) => setWithText(e.target.checked)} /> Texto de exemplo</label>
          <label className="small muted"><input type="checkbox" checked={withCrests} disabled={!sample} onChange={(e) => setWithCrests(e.target.checked)} /> Emblemas de exemplo</label>
          {missing.length > 0 && <span className="muted small">Não existe neste pack: {missing.map((l) => l.label).join(', ')}</span>}
          <div className="grow" />
          <button className="btn ghost" disabled={busy || !hist.at} onClick={() => jump(hist.at - 1)} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Icon name="undo" size={16} /></button>
          <button className="btn ghost" disabled={busy || hist.at >= hist.steps.length - 1} onClick={() => jump(hist.at + 1)} title="Refazer (Ctrl+Y)" aria-label="Refazer"><Icon name="redo" size={16} /></button>
          <span className="hist-wrap">
            <button className={'btn ghost' + (histOpen ? ' active' : '')} disabled={hist.steps.length < 2} onClick={() => setHistOpen(!histOpen)} title="Histórico: volta atrás ou para a frente nas alterações" aria-label="Histórico"><Icon name="history" size={16} /></button>
            {histOpen && (
              <div className="hist-pop" onPointerDown={(e) => e.stopPropagation()}>
                <div className="hist-head"><b>Histórico</b><span className="muted small">{hist.steps.length - 1} passos</span></div>
                <div className="hist-list">
                  {hist.steps.map((s, i) => (
                    <button key={i} className={'hist-item' + (i === hist.at ? ' cur' : i > hist.at ? ' fut' : '')} onClick={() => jump(i)}>
                      <span>{s.label}</span>
                      <span className="muted small">{s.time ? new Date(s.time).toLocaleTimeString().slice(0, 8) : ''}</span>
                    </button>
                  )).reverse()}
                </div>
              </div>
            )}
          </span>
          <button className="btn small" disabled={busy} title="O ecrã como está, com cada camada da app numa pasta de camadas e as peças no sítio" onClick={() => void exportPsd()}>Exportar PSD…</button>
          <button className="btn small" disabled={busy} title="Volta a pôr no pack os PNGs ou as camadas do PSD alteradas" onClick={() => void importPngs()}>Importar PNGs / PSD…</button>
          <button className="btn small" disabled={busy} title="Imagens do pack que nenhum destes ecrãs usa" onClick={() => void listUnused()}>Imagens não usadas…</button>
          <button className="btn small" onClick={onClose}>Fechar</button>
        </div>
        <div className="sb-view checker-bg" style={{ margin: 12 }}>
          <div className="sb-sc-stage" style={{ aspectRatio: `${W} / ${H}`, background: photo ? undefined : bg }}>
            {photo && <img className="sb-sc-shot" src={bg === 'clean' ? view.clean ?? view.shot : view.shot} alt="" draggable={false} style={{ opacity: bgOpacity / 100 }} />}
            {view.layers.map((l) => {
              const v = gone(l) ? null : shown(l)
              if (!v) return null
              const sc = v.scale || 1
              const texts = withText ? sceneTexts(v, { ...l.texts, ...clockTexts(cfgOf(l).states) }) : []
              return (
                <div key={l.id} className="sb-sc-layer" title={l.label}
                  style={{ left: `${((l.x + dxOf(l) - v.originX / sc) / W) * 100}%`, top: `${((l.y - v.originY / sc) / H) * 100}%`, width: `${(v.width / sc / W) * 100}%`,
                    clipPath: l.clip ? `inset(0 ${Math.max(0, 100 - ((v.originX + l.clip[1] * sc) / v.width) * 100)}% 0 ${Math.max(0, ((v.originX + l.clip[0] * sc) / v.width) * 100)}%)` : undefined }}>
                  <img className="sb-scene" src={v.image} alt="" draggable={false} />
                  {withText && <TextLayer view={v} texts={texts} />}
                </div>
              )
            })}
            {view.layers.filter((l) => l.scroll && isOn(l)).map((l) => (
              <input key={'sc' + l.id} type="range" className="sb-sc-hscroll" min={-1100} max={0} step={5} value={dx[l.id] ?? l.dx0 ?? 0} title="Deslocar os botões"
                onChange={(e) => setDx((p) => ({ ...p, [l.id]: Number(e.target.value) }))} />
            ))}
          </div>
        </div>
        {unused && (
          <div className="modal-bg" onClick={() => setUnused(null)}>
            <div className="modal" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head"><b>{`Imagens não usadas (${unused.length})`}</b><div className="grow" />
                <button className="btn small" onClick={() => void navigator.clipboard.writeText(unused.map((u) => `${u.rel}\t${u.name}\t${u.w}x${u.h}`).join('\n'))}>Copiar lista</button>
                <button className="btn small" onClick={() => setUnused(null)}>Fechar</button>
              </div>
              <div className="sb-unused">
                {unused.map((u, i) => <div key={i} className="small"><span className="muted">{u.rel}</span> {u.name} <span className="muted">{u.w}×{u.h}</span></div>)}
              </div>
            </div>
          </div>
        )}
        <Section title="Nota"><div className="muted small">{view.note ?? 'Liga e desliga camadas e subcamadas com o olho; o fundo pode ser a imagem do jogo ou uma cor sólida.'}</div></Section>
      </section>
    </div>
  )
}
