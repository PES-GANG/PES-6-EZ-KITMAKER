import { askConfirm } from '../dialogs'
import { useMemo, useState, useRef } from 'react'
import { useApp, exportProject, PRESET_TEAM, USER_TPL_TEAM, LAYERSET_TEAM } from '../../state'
import type { TeamProject, KitDesign, OverlayLayer, Asset, LogoPlacement, Fill, Logos } from '../../model/design'
import { SLOT_LABEL, isRefereeId, uid, contrastOn, slotOrder, solid, fillMain, cleanedAreas, areaCleanRects } from '../../model/design'
import { rgbaToCanvas, canvasToDataUrl } from '../../compositor/images'
import { teamSource, useKitlabUi } from '../../kitlab'
import { CLEAN_AREAS, type ListKey } from './consts'
import { partSpec } from './helpers'
import type { NumberSet } from '@shared/ipc'
import { useStable } from './useStable'

/** What the editor does to the open kit: edit helpers (layers, config, fills, colours), saving, kit slots, copying between kits, number sets, sponsors to the other kits, the armband, the .kitlab export. Every function keeps its identity between renders. */
export function useKitActions({ kit, project, notify, setProject, updateKit, setActiveSlot, saveProject, numberSets }: {
  kit: KitDesign; project: TeamProject; notify: (kind: 'ok' | 'err', text: string) => void
  setProject: (fn: (p: TeamProject) => TeamProject, record?: boolean) => void; updateKit: (slot: string, fn: (k: KitDesign) => KitDesign) => void
  setActiveSlot: (s: string) => void; saveProject: () => Promise<void>; numberSets: NumberSet[]
}) {
  const [busy, setBusy] = useState(false)
  const presetMode = project.teamId === PRESET_TEAM
  const tplMode = project.teamId === USER_TPL_TEAM
  const lsMode = project.teamId === LAYERSET_TEAM
  const up = (fn: (k: KitDesign) => KitDesign): void => updateKit(kit.slot, fn)
  const addAsset = (a: Asset): void => setProject((p) => ({ ...p, assets: { ...p.assets, [a.id]: a } }), false)
  const setLayer = (id: string, fn: (l: OverlayLayer) => OverlayLayer): void => up((k) => ({ ...k, layers: k.layers.map((x) => (x.id === id ? fn(x) : x)) }))
  const setLogos = (fn: (l: Logos) => Logos): void => up((k) => ({ ...k, logos: fn(k.logos) }))
  const setCfg = (key: string, v: number | string): void => up((k) => ({ ...k, config: { ...k.config, [key]: v } }))
  const cfg = (key: string, d: number): number => { const v = Number(kit.config[key]); return kit.config[key] !== undefined && Number.isFinite(v) ? v : d }
  const setFill = (part: 'shirt' | 'sleeves' | 'shorts' | 'socks', f: Fill): void => up((k) => ({ ...k, fills: { ...k.fills, [part]: f }, colors: { ...k.colors, [part]: fillMain(f, k.colors[part]) } }))
  /** Swap one colour for another everywhere in this kit (layers, fills, collar, cuffs, armband, numbers…). */
  const swapColor = (from: string, to: string): void => {
    const f = from.toLowerCase()
    const swap = (v: unknown): unknown => typeof v === 'string' ? (v.toLowerCase() === f ? to : v)
      : Array.isArray(v) ? v.map(swap) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === 'dataUrl' || k === 'config' ? x : swap(x)])) : v
    up((k) => swap(k) as KitDesign)
  }
  /** Every colour this kit uses, most used first. */
  const kitPalette = useMemo(() => {
    const n = new Map<string, number>()
    const walk = (v: unknown, key = ''): void => {
      if (typeof v === 'string') { if (/^#[0-9a-f]{6}$/i.test(v)) n.set(v.toLowerCase(), (n.get(v.toLowerCase()) ?? 0) + 1) }
      else if (Array.isArray(v)) v.forEach((x) => walk(x))
      else if (v && typeof v === 'object' && key !== 'config') for (const [k, x] of Object.entries(v)) if (k !== 'dataUrl') walk(x, k)
    }
    const visible = (l: OverlayLayer): boolean => l.visible && (!l.group || kit.layers.find((g) => g.id === l.group)?.visible !== false)
    walk([kit.colors.shirt, kit.colors.sleeves, kit.colors.shorts, kit.colors.socks, kit.fills, kit.base.kind === 'template' ? [kit.collar, kit.cuffs?.style !== 'none' ? kit.cuffs : null] : null,
      [kit.sleevePattern, kit.shortsPattern, kit.socksPattern].filter((p) => p.id !== 'none'), kit.layers.filter((l) => l.kind !== 'group' && visible(l))])
    return [...n].sort((a, b) => b[1] - a[1]).map(([c]) => c)
  }, [kit])
  // the .kitlab dialog: the open kit ticked, the other kits of the team to add
  const exportKitlabNow = async (): Promise<void> => { useKitlabUi.setState({ exp: { source: teamSource(project), keys: [kit.slot] } }) }
  const doSave = async (): Promise<void> => {
    setBusy(true)
    if (lsMode) {
      try { await useApp.getState().saveLayerSet(); notify('ok', 'Camadas guardadas na biblioteca') } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
      return
    }
    if (tplMode) {
      try { await useApp.getState().saveUserTemplate(); notify('ok', 'Template guardado') } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
      return
    }
    if (presetMode) {
      // sandbox for the "new kit" templates: every kit here becomes the template of its type
      try { await useApp.getState().savePresets(); notify('ok', 'Guardado: ' + project.kits.map((k) => SLOT_LABEL[k.slot] ?? k.slot).join(', ') + ' — usados nos kits novos') }
      catch (e) { notify('err', String((e as Error).message ?? e)) }
      finally { setBusy(false) }
      return
    }
    // Save also writes the team into the game; what is saved stays saved when that part fails
    let saved = false
    try {
      await saveProject()
      saved = true
      const p = useApp.getState().savedProject ?? project
      const message = await exportProject(p)
      await window.kc.saveDraft(p.teamId, JSON.stringify(p), {}, true) // no longer "pending" in the Kits screen
      await useApp.getState().refreshDrafts()
      await useApp.getState().refreshTeams()
      notify('ok', message)
    } catch (e) { const why = String((e as Error).message ?? e); notify('err', saved ? 'Guardado, mas não foi para o jogo: ' + why : why) }
    finally { setBusy(false) }
  }
  const addSlot = (slot: string): void => {
    const src = project.kits.find((k) => k.slot === (slot.startsWith('g') ? 'g1' : 'p1')) ?? kit
    const d = { ...JSON.parse(JSON.stringify(src)), slot } as KitDesign
    setProject((p) => ({ ...p, kits: [...p.kits, d].sort((a, b) => slotOrder(a.slot, b.slot)) }))
    setActiveSlot(slot)
  }
  /** a new version (p1x1, p1x2…) of a kit: the whole kit is copied into it */
  const addVariant = (base: string): void => {
    const src = project.kits.find((k) => k.slot === base)
    if (!src) return
    let n = 1
    while (project.kits.some((k) => k.slot === `${base}x${n}`)) n++
    const slot = `${base}x${n}`
    const d = { ...JSON.parse(JSON.stringify(src)), slot } as KitDesign
    setProject((p) => ({ ...p, kits: [...p.kits, d].sort((a, b) => slotOrder(a.slot, b.slot)) }))
    setActiveSlot(slot)
  }
  const copyFrom = (slot: string, invert: boolean): void => {
    const src = project.kits.find((k) => k.slot === slot)
    if (!src) return
    up((k) => {
      const d = JSON.parse(JSON.stringify(src)) as KitDesign
      d.slot = k.slot
      // a game kit used as base has its crest / brand / sponsors printed into the texture: copying it would carry those
      // along (and hiding the logo layers would not remove them). Erase the printed ones; the crests that were
      // printed come back as layers so they can still be hidden or moved.
      if (d.base.kind === 'image' && d.base.imageAssetId?.startsWith('game_')) {
        const printed = cleanedAreas(d.base)
        const all = CLEAN_AREAS.map((c) => c[0])
        if (all.some((a) => !printed.includes(a))) {
          const have = new Set((d.base.cleanRects ?? []).map((r) => r.id))
          d.base = { ...d.base, cleanRects: [...(d.base.cleanRects ?? []).map((r) => (r.id.startsWith('area:') ? { ...r, on: true } : r)), ...all.flatMap(areaCleanRects).filter((r) => !have.has(r.id))] }
          if (!printed.includes('crest') && !d.logos.crest.enabled && d.logos.crest.assetId) d.logos.crest.enabled = true
          if (!printed.includes('shorts') && !d.logos.shortsCrest.enabled && d.logos.shortsCrest.assetId) d.logos.shortsCrest.enabled = true
        }
      }
      if (invert) {
        const c = d.colors
        d.colors = { ...c, shirt: c.shirt2, shirt2: c.shirt, sleeves: c.sleeves === c.shirt ? c.shirt2 : c.shirt, cuffs: c.shirt, collar: c.shirt, shorts: c.shorts2, shorts2: c.shorts, socks: c.socks2, socks2: c.socks }
        d.fills = {}
        for (const l of d.layers) if (l.color === c.shirt2) { l.color = c.shirt; l.fill = undefined }
        d.numbers = { ...d.numbers, fill: contrastOn(d.colors.shirt) }
      }
      return d
    })
  }
  const importAtlas = async (part: 'backAsset' | 'legAsset' | 'nameAsset'): Promise<void> => {
    const f = await window.kc.pickFiles([{ name: 'Texturas', extensions: ['ftex', 'dds', 'png'] }])
    if (!f[0]) return
    const img = await window.kc.decodeImageFile(f[0])
    if (!img) return notify('err', 'Não consegui ler o ficheiro')
    const a: Asset = { id: uid(), name: f[0].split(/[\\/]/).pop()!, dataUrl: await canvasToDataUrl(rgbaToCanvas(img)) }
    addAsset(a)
    up((k) => ({ ...k, numbers: { ...k.numbers, mode: 'file', [part]: a.id } }))
  }
  /** Number/name textures from the kit-server sets or from any team in the game. */
  const readSet = async (id: string, part: 'back' | 'leg' | 'name'): Promise<Asset | null> => {
    let img = null
    if (id.startsWith('team:')) img = await window.kc.readKitTexture(Number(id.slice(5)), 'p1', part, 0).catch(() => null)
    else { const s = numberSets.find((x) => x.id === id); const path = s?.[part]; if (path) img = await window.kc.decodeImageFile(path) }
    if (!img) return null
    const a: Asset = { id: uid(), name: `${id} ${part}`, dataUrl: await canvasToDataUrl(rgbaToCanvas(img)) }
    addAsset(a)
    return a
  }
  const nsSeq = useRef(0)
  const applyNumberSet = async (id: string, target: 'both' | 'numbers' | 'name' | 'chest' | 'leg'): Promise<void> => {
    const n = ++nsSeq.current
    if (target === 'chest' || target === 'leg') {
      const a = await readSet(id, target === 'leg' ? 'leg' : 'back') ?? await readSet(id, 'back')
      if (n !== nsSeq.current) return
      if (!a) return notify('err', 'Essa equipa não tem números')
      up((k) => ({ ...k, numbers: { ...k.numbers, [target]: { ...partSpec(k, target), mode: 'file', asset: a.id } } }))
      return
    }
    const ids: Partial<Record<'backAsset' | 'legAsset' | 'nameAsset', string>> = {}
    if (target !== 'name') { const b = await readSet(id, 'back'); if (b) ids.backAsset = b.id; const l = await readSet(id, 'leg'); if (l) ids.legAsset = l.id }
    if (target !== 'numbers') { const nm = await readSet(id, 'name'); if (nm) ids.nameAsset = nm.id }
    if (n !== nsSeq.current) return
    if (!Object.keys(ids).length) return notify('err', 'Essa equipa não tem esses ficheiros')
    up((k) => ({ ...k, numbers: { ...k.numbers, mode: 'file', ...ids } }))
  }



  // "add to the other kits": a sponsor / badge goes into the same list of every other kit of the team (not twice)
  const toOtherKits = (key: ListKey, lp: LogoPlacement): void => {
    if (!lp.assetId) return notify('err', 'Escolhe primeiro a imagem deste logo')
    let n = 0
    setProject((p) => ({ ...p, kits: p.kits.map((k) => {
      if (k.slot === kit.slot) return k
      const list = k.logos[key] ?? []
      if (list.some((x) => x.assetId === lp.assetId)) return k
      n++
      return { ...k, logos: { ...k.logos, [key]: [...list, JSON.parse(JSON.stringify(lp))] } }
    }) }))
    setTimeout(() => notify('ok', n ? `Adicionado a ${n} kit(s)` : 'Os outros kits já o têm'), 0)
  }
  const ab = useMemo(() => ({ ...(kit.armband ?? { show: true, fill: solid(kit.colors.armband), text: 'C', textColor: '#111111', font: 'Arial Black' }), ...(isRefereeId(project.teamId) ? { show: false } : {}) }), [kit.armband, kit.colors.armband, project.teamId])
  // "Aplicar a todos os kits": the armband is the same in every kit of the team (changes go to all of them)
  const setAb = (patch: Partial<typeof ab>): void => {
    const next = { ...ab, ...patch }
    if (next.all) setProject((p) => ({ ...p, kits: p.kits.map((k) => ({ ...k, armband: JSON.parse(JSON.stringify(next)) })) }))
    else up((k) => ({ ...k, armband: next }))
  }
  return { busy, up: useStable(up), addAsset: useStable(addAsset), setLayer: useStable(setLayer), setLogos: useStable(setLogos), setCfg: useStable(setCfg), cfg: useStable(cfg), setFill: useStable(setFill), swapColor: useStable(swapColor), kitPalette, exportKitlabNow: useStable(exportKitlabNow), doSave: useStable(doSave), addSlot: useStable(addSlot), addVariant: useStable(addVariant), copyFrom: useStable(copyFrom), importAtlas: useStable(importAtlas), applyNumberSet: useStable(applyNumberSet), toOtherKits: useStable(toOtherKits), ab, setAb: useStable(setAb) }
}
