import type { KitDesign, TeamProject } from '../../model/design'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../state'
import { GUIDE_COLOR, PRESET_COLOR, paintGuidesOnTexture, useGuides } from '../guides'
import { composeKit, composeLive, composeShine, composeRelief, composeSockCover, onStaleRender, composeLiveShared } from '../../compositor/compose'
import { decorationOverlay, type GlyphAtlas } from '../../compositor/decorate'
import { loadAtlases } from '../../compositor/atlases'
import { canvas, rgbaToCanvas } from '../../compositor/images'
import { DEFAULT_SIDES, useBadgePreview } from './badgePreview'

/** The live preview of the kit: texture (GPU), name / number overlay, atlases, shininess, relief, sock cover and the small copy for the pickers. */
export function useKitRender({ kit, project, notify, mode, showNames, showFabric, showStitch, sampleName, sampleNum }: {
  kit: KitDesign | undefined; project: TeamProject | null; notify: (kind: 'ok' | 'err', text: string) => void; mode: '3d' | '2d'
  showNames: boolean; showFabric: boolean; showStitch: boolean; sampleName: string; sampleNum: string
}) {
  // the GPU compositor renders into one shared canvas; `texV` bumps on every new frame
  const [tex, setTex] = useState<HTMLCanvasElement | null>(null)
  const [texV, setTexV] = useState(0)
  const [overlay, setOverlay] = useState<{ key: string; img: OffscreenCanvas } | undefined>(undefined)
  const [atlases, setAtlases] = useState<Record<string, GlyphAtlas | undefined>>({})

  // GPU render, at most once per animation frame (cached masks make colour/position edits a few ms)
  const renderSeq = useRef(0)
  const sharedTexRef = useRef<WebGLTexture | null>(null)
  // stitching kept while a slider moved: draw again once it stops
  const [staleTick, setStaleTick] = useState(0)
  useEffect(() => { onStaleRender(() => setStaleTick((v) => v + 1)); return () => onStaleRender(null) }, [])
  useEffect(() => {
    const reset = (): void => { notify('err', 'A placa gráfica reiniciou: a pré-visualização foi redesenhada. Guarda o trabalho.'); setStaleTick((v) => v + 1) }
    window.addEventListener('kc-gpu-reset', reset)
    return () => window.removeEventListener('kc-gpu-reset', reset)
  }, [notify])
  const names = showNames ? overlay : undefined
  // guide lines go on top of the 3D preview only (the 2D view draws its own, sharp at any zoom)
  const guides = useGuides((s) => s.list), guidesOn = useGuides((s) => s.show && s.show3d)
  const guideColor = useApp((s) => s.settings?.guideColor) ?? GUIDE_COLOR
  const guideTags = useApp((s) => s.settings?.guideTags) ?? true
  const presetColor = useApp((s) => s.settings?.guidePresetColor) ?? PRESET_COLOR
  const language = useApp((s) => s.settings?.lang)
  const live = useMemo(() => {
    if (mode !== '3d' || !guidesOn || !guides.length) return names
    const img = new OffscreenCanvas(2048, 2048), g = img.getContext('2d')!
    if (names) g.drawImage(names.img, 0, 0)
    paintGuidesOnTexture(g, guides, guideColor, guideTags, presetColor)
    return { key: 'guides:' + guideColor + guideTags + presetColor + language + JSON.stringify(guides) + (names?.key ?? ''), img }
  }, [mode, names, guides, guidesOn, guideColor, guideTags, presetColor, language])
  useEffect(() => {
    if (!kit || !project) return
    const seq = ++renderSeq.current
    const raf = requestAnimationFrame(() => {
      const o = { overlay: live, skipFabric: !showFabric, skipStitch: !showStitch }
      // 3D: drawn straight into the 3D view's WebGL context (no copy of the texture); 2D: the compositor's own canvas
      const draw = mode === '3d'
        ? composeLiveShared(kit, project.assets, o).then(async (t) => { if (t) { sharedTexRef.current = t; return null } return composeLive(kit, project.assets, o) })
        : composeLive(kit, project.assets, o)
      draw
        .then((c) => { if (seq === renderSeq.current) { if (c) setTex(c); setTexV((v) => v + 1) } })
        .catch((e) => notify('err', 'Erro a desenhar: ' + e))
    })
    return () => cancelAnimationFrame(raf)
  }, [kit, project, notify, live, showFabric, showStitch, staleTick, mode])

  const numKey = kit ? JSON.stringify([project?.teamId, kit.slot, kit.numbers]) : ''
  useEffect(() => {
    if (!kit || !project) return
    let alive = true
    // wait until a slider / colour drag settles: building the atlases is the slow part of the number preview
    const t = setTimeout(() => { loadAtlases(project.teamId, kit.slot, kit.numbers, project.assets).then((a) => { if (alive) setAtlases(a) }).catch(() => setAtlases({})) }, 250)
    return () => { alive = false; clearTimeout(t) }
  }, [numKey]) // eslint-disable-line react-hooks/exhaustive-deps

  // the competition badge of the kit (SleeveBadge\<competition>), drawn on the sleeves of the preview where config.txt puts it
  const [badge, setBadge] = useState<OffscreenCanvas | undefined>(undefined)
  const teamId = project?.teamId
  const picked = useBadgePreview((s) => (teamId === undefined ? '' : s.code[teamId] ?? ''))
  const sides = useBadgePreview((s) => (teamId === undefined ? undefined : s.sides[teamId])) ?? DEFAULT_SIDES
  const comp = picked || kit?.competition
  useEffect(() => {
    setBadge(undefined)
    if (!comp && (teamId === undefined || teamId < 0)) return
    let alive = true
    // the kit's own competition, else the one the team plays in
    ;(comp ? Promise.resolve(comp) : window.kc.teamBadge(teamId!)).then((code) => (code ? window.kc.readCompBadge(code) : null)).then((img) => { if (alive && img) setBadge(rgbaToCanvas(img)) }).catch(() => undefined)
    return () => { alive = false }
  }, [comp, teamId])

  // preview name / numbers: a transparent overlay, rebuilt only when they change
  const ovSeq = useRef(0)
  useEffect(() => {
    // the competition badge shows with or without the sample name and numbers
    if (!kit || (!showNames && !badge)) { setOverlay(undefined); return }
    setOverlay({ key: 'deco:' + ++ovSeq.current, img: decorationOverlay({ back: atlases.back, leg: atlases.leg, name: atlases.name, config: kit.config, playerName: sampleName, number: sampleNum, badge, badgeSides: sides, only: showNames ? undefined : 'badge' }) })
  }, [atlases, showNames, sampleName, sampleNum, kit?.config, badge, sides]) // eslint-disable-line react-hooks/exhaustive-deps

  // shininess map for the 3D preview (only when some layer has its own shininess; refreshed once edits settle)
  const [shineMap, setShineMap] = useState<{ width: number; height: number; data: Uint8Array } | null>(null)
  useEffect(() => {
    if (!kit || !project || mode !== '3d') return
    let alive = true
    const t = setTimeout(() => {
      // the preview name / numbers, one image per part, when they have their own shininess
      const decos = kit.numberShine && showNames ? (['back', 'name', 'chest', 'leg'] as const).map((part) => ({ part, key: part + JSON.stringify([kit.config, sampleName, sampleNum, Object.keys(atlases)]), img: decorationOverlay({ back: atlases.back, leg: atlases.leg, name: atlases.name, config: kit.config, playerName: sampleName, number: sampleNum, only: part }) })) : []
      composeShine(kit, project.assets, 512, decos).then((m) => { if (alive) setShineMap(m) }).catch(() => undefined)
    }, 700)
    return () => { alive = false; clearTimeout(t) }
  }, [kit, project, mode, atlases, showNames, sampleName, sampleNum]) // eslint-disable-line react-hooks/exhaustive-deps

  // relief (seams / outlines that stand out) for the 3D preview; null when nothing has relief
  const [reliefMap, setReliefMap] = useState<OffscreenCanvas | null>(null)
  useEffect(() => {
    if (!kit || !project || mode !== '3d') return
    let alive = true
    const t = setTimeout(() => { (showStitch ? composeRelief(kit, project.assets) : Promise.resolve(null)).then((m) => { if (alive) setReliefMap(m) }).catch(() => undefined) }, 700)
    return () => { alive = false; clearTimeout(t) }
  }, [kit, project, mode, showStitch])

  // what the sock layers cover: the sock relief in 3D belongs to the sock base only
  const [sockCover, setSockCover] = useState<OffscreenCanvas | null>(null)
  useEffect(() => {
    if (!kit || !project || mode !== '3d' || !kit.socksFabric) { setSockCover(null); return }
    let alive = true
    const t = setTimeout(() => { composeSockCover(kit, project.assets).then((m) => { if (alive) setSockCover(m) }).catch(() => undefined) }, 700)
    return () => { alive = false; clearTimeout(t) }
  }, [kit, project, mode])

  // small copy for the collar / shorts picker previews (refreshed once edits settle)
  const [smallTex, setSmallTex] = useState<OffscreenCanvas | null>(null)
  useEffect(() => {
    if (!kit || !project) return
    let alive = true
    // drawn on its own (the 3D view's texture is not a canvas)
    const t = setTimeout(() => { composeKit(kit, project.assets, { size: 512 }).then((c) => { if (alive) setSmallTex(c) }).catch(() => undefined) }, 700)
    return () => { alive = false; clearTimeout(t) }
  }, [kit, project])

  return { tex, texV, atlases, sharedTexRef, shineMap, reliefMap, sockCover, smallTex }
}
