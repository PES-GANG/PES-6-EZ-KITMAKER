import type { StageState } from './useStage'
import type { ViewPrefs } from './useViewPrefs'
import type { useKitRender } from './useKitRender'
import type { Zone2D } from '../select2d'
import type { KitDesign } from '../../model/design'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../state'
import { KitViewer, LIGHT_PRESETS, ENVS, CAMS, saveCam, resetCams, type CamView } from '../../three/KitViewer'
import { uvWireframe } from '../../compositor/uvmesh'
import { kitTemplate } from '../../compositor/template'
import { TexView, type Tool2D } from '../TexView'
import { Icon, type IconName } from '../icons'
import { RefMenu } from '../ReferencePanel'
import { ReferenceWindow } from '../ReferenceWindow'
import { useRef2, useReferenceInput } from '../reference'
import { layerBox, handleAt, hitLayer, toFrame, dragTo, boxOutline, lockAngle, type DragStart, type Handle } from '../select2d'
import { logoItems, numberItems, armbandItems, type TexItem, type Change } from './texTargets'
import { SNAP_ANGLE } from '../guides'
import { loadAsset, imgW, imgH, canvasToDataUrl } from '../../compositor/images'
import { composeKit } from '../../compositor/compose'
import { arrangePart, paintMoved, restorePart, viewShift, type PartView } from '../../compositor/partview'
import { paintEdgeGuide } from '../../compositor/edgeGuide'
import { assetFromFile } from '../../state'
import { Row, Slider, Select, TeamColors, Pop } from '../common'
import { CAM_LABELS, type Tab } from './consts'
import { useCleanTool } from './cleanTool'
import { uid, isRefereeId, kitAssetIds, type Logos, type OverlayLayer } from '../../model/design'

/** The texture itself as a design frame: no mirroring (boxes of the Logos / Numbers / Armband tabs are in texture px). */
const FLAT = { kind: 'shape' } as OverlayLayer

export interface ViewportProps {
  stage: StageState; prefs: ViewPrefs; kit: KitDesign; ab: NonNullable<KitDesign['armband']>
  render: ReturnType<typeof useKitRender>; cfg: (key: string, d: number) => number
  openLayer: string | null; setOpenLayer: (id: string | null) => void
  sel: { id: string; z: Zone2D } | null; setSel: (s: { id: string; z: Zone2D } | null) => void
  tab: Tab
  dims: Record<string, { w: number; h: number }>; teamColors: string[]; onPickColor: (hex: string) => void
}

/** Name of the layer with the edge names in the exported PSD (left out when the PSD comes back). */
const GUIDE_LAYER = 'Edge guide'
const PART_NAME: Record<PartView, string> = { shirt: 'shirt', shorts: 'shorts', socks: 'socks' }

/** The kit's texture as it goes to an image program: no fabric or stitching, which are added again over what comes back. */
async function plainSheet(kit: KitDesign, assets: Parameters<typeof composeKit>[1]): Promise<OffscreenCanvas> {
  return composeKit(kit, assets, { size: 2048, skipFabric: true, skipStitch: true })
}

const pixels = (src: CanvasImageSource): Uint8ClampedArray => {
  const g = new OffscreenCanvas(2048, 2048).getContext('2d', { willReadFrequently: true })!
  g.drawImage(src, 0, 0, 2048, 2048)
  return g.getImageData(0, 0, 2048, 2048).data
}

/** The preview: the 3D view or the 2D texture (with the select / move tools), the colour strip, the reference picture, light and camera buttons. */
export function Viewport({ tab, stage, prefs, kit, ab, render, cfg, openLayer, setOpenLayer, sel, setSel, dims, teamColors, onPickColor }: ViewportProps): JSX.Element {
  const { mode, cam, go, spin, setSpin, longSleeves, camMenu, setCamMenu, devCam, setDevCam, setShot3d } = stage
  const { tex, texV, sharedTexRef, shineMap, reliefMap, sockCover } = render
  const { showFabric, showStitch, texBg, showTexBg, showMesh, showOutline, tucked, view3d, light, setView3d, setLight, dev } = prefs
  const { project } = useApp()
  const notify = useApp((s) => s.notify)
  const setProject = useApp((s) => s.setProject)
  const [tool, setTool] = useState<Tool2D>('hand')
  // on the Shirt, Shorts and Socks tabs the 2D view shows that garment alone, unless the full texture is asked for
  const [full, setFull] = useState(false)
  const part: PartView | null = !full && (tab === 'shirt' || tab === 'shorts' || tab === 'socks') ? tab : null
  const shift = useRef({ dx: 0, dy: 0 })
  // names of the edges and areas over the 2D view, on request; remembered between sessions
  const [edges, setEdges] = useState(() => localStorage.getItem('kc.edgeGuide') === '1')
  const toggleEdges = (): void => { localStorage.setItem('kc.edgeGuide', edges ? '0' : '1'); setEdges(!edges) }
  // "Remover do kit importado": rectangles drawn on the 2D texture (the Logos tab turns the tool on)
  const cleanOn = useCleanTool((s) => s.active)
  const [draft, setDraft] = useState<[number, number][] | null>(null) // the lasso being drawn
  const lasso = useRef<[number, number][] | null>(null)
  useEffect(() => { if (cleanOn) { setTool('clean'); stage.setMode('2d') } else setTool((t) => (t === 'clean' ? 'hand' : t)) }, [cleanOn]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cleanOn && kit.base.kind !== 'image') useCleanTool.getState().set(false) }, [cleanOn, kit.base.kind])
  const pickTool = (t: Tool2D): void => { setTool(t); if (t !== 'clean') useCleanTool.getState().set(false) }
  const dragRef = useRef<{ d: DragStart; x0: number; y0: number; recorded: boolean } | null>(null)
  // Logos, Numbers and Armband tabs move their own things instead of layers (see texTargets.ts)
  const own = tab === 'logos' || tab === 'numbers' || tab === 'armband'
  const [items, setItems] = useState<TexItem[]>([])
  const [itemId, setItemId] = useState<string | null>(null)
  const itemDrag = useRef<{ it: TexItem; h: Handle; x0: number; y0: number; recorded: boolean } | null>(null)
  const snapAngle = useApp((s) => s.settings?.snapAngle) ?? SNAP_ANGLE
  const abImage = ab.image ? project?.assets[ab.image] : undefined
  const [abDims, setAbDims] = useState<{ w: number; h: number }>()
  useEffect(() => { setAbDims(undefined); if (abImage) loadAsset(abImage).then((i) => setAbDims({ w: imgW(i), h: imgH(i) })).catch(() => undefined) }, [abImage])
  useEffect(() => { setSel(null); setItemId(null) }, [tab, setSel])
  useEffect(() => {
    if (!project || !own || mode !== '2d') { setItems([]); return }
    let alive = true
    const abChange = (patch: Partial<typeof ab>): Change => (p) => {
      const next = { ...ab, ...patch }
      return { ...p, kits: p.kits.map((k) => (next.all || k.slot === kit.slot ? { ...k, armband: { ...next } } : k)) }
    }
    if (tab === 'logos') logoItems(kit, project).then((l) => { if (alive) setItems(l) }).catch(() => undefined)
    else setItems(tab === 'armband' ? armbandItems(ab, abChange, abDims) : isRefereeId(project.teamId) ? [] : numberItems(kit, prefs.sampleName, prefs.sampleNum))
    return () => { alive = false }
  }, [tab, own, mode, kit, project, ab, abDims, prefs.sampleName, prefs.sampleNum])
  /** the layers the select tool can pick on this tab (locked ones, or members of a locked group, can't be picked) */
  const tabLayers = (): KitDesign['layers'] => kit.layers.filter((l) => !l.locked && !(l.group && kit.layers.find((g) => g.id === l.group)?.locked) &&
    (tab === 'shirt' ? l.part === 'torso' || l.part === 'shirt' : tab === 'shorts' ? l.part === 'shorts' : tab === 'socks' ? l.part === 'socks' : true))
  const selectItem = (e: { type: 'down' | 'move' | 'up'; x: number; y: number; shift: boolean; tol: number }): void => {
    if (e.type === 'down') {
      const cur = items.find((i) => i.id === itemId)
      let it = cur, h = cur ? handleAt(cur.box, 'front', FLAT, e.x, e.y, e.tol) : null
      if (h === 'rotate' && !cur?.rotate) h = null
      // topmost (last drawn) first
      if (!h) { it = [...items].reverse().find((i) => handleAt(i.box, 'front', FLAT, e.x, e.y, 0) === 'move'); h = it ? 'move' : null }
      setItemId(it?.id ?? null)
      itemDrag.current = it && h ? { it, h, x0: e.x, y0: e.y, recorded: false } : null
      return
    }
    const r = itemDrag.current
    if (e.type !== 'move' || !r) { itemDrag.current = null; return }
    const b = r.it.box
    let change: Change
    if (r.h === 'move') {
      const [x, y] = e.shift ? lockAngle(r.x0, r.y0, e.x, e.y, snapAngle) : [e.x, e.y]
      change = r.it.move(x - r.x0, y - r.y0)
    } else if (r.h === 'rotate') {
      let deg = Math.round(((Math.atan2(e.y - b.cy, e.x - b.cx) - Math.atan2(r.y0 - b.cy, r.x0 - b.cx)) * 180) / Math.PI)
      if (e.shift) deg = Math.round(deg / 15) * 15
      change = r.it.rotate!(deg)
    } else change = r.it.scale(Math.max(0.05, Math.hypot(e.x - b.cx, e.y - b.cy) / Math.max(1, Math.hypot(r.x0 - b.cx, r.y0 - b.cy))))
    setProject(change, !r.recorded) // one undo step per drag
    r.recorded = true
  }
  // the kit template (KIT Template.png): its parts are where the texture is used, the same for every kit; the 2D view paints the background everywhere else
  const [islands, setIslands] = useState<OffscreenCanvas | null>(null)
  const [tplOutline, setTplOutline] = useState<OffscreenCanvas | null>(null)
  // the 3D model's mesh (UV wireframe) over the texture
  const [meshImg, setMeshImg] = useState<OffscreenCanvas | null>(null)
  const collarId = Number(kit.config.Collar ?? 66), shortsId = Number(kit.config.ShortsModel ?? 1)
  useEffect(() => { if (showMesh) uvWireframe(collarId, shortsId).then(setMeshImg).catch(() => setMeshImg(null)) }, [showMesh, collarId, shortsId])
  useEffect(() => { kitTemplate().then((t) => { setIslands(t?.mask ?? null); setTplOutline(t?.outline ?? null) }) }, [])
  const refImg = useRef2((r) => r.img), refOv = useRef2((r) => r.overlay)
  const reference = useMemo(() => (refImg ? { img: refImg, o: refOv } : null), [refImg, refOv])
  useReferenceInput(useCallback((m: string) => useApp.getState().notify('err', m), []))
  const sheets = useRef<Partial<Record<PartView, OffscreenCanvas>>>({})
  const sheet = (v: PartView): OffscreenCanvas => (sheets.current[v] ??= new OffscreenCanvas(2048, 2048)) // reused for every frame
  const blank = (): OffscreenCanvas => new OffscreenCanvas(2048, 2048)
  const partTex = useMemo(() => (part && tex && mode === '2d' ? arrangePart(part, tex, sheet(part)) : null), [part, tex, texV, mode])
  const partIslands = useMemo(() => (part && islands ? arrangePart(part, islands, blank()) : islands), [part, islands])
  const outline = showMesh ? meshImg : showOutline ? tplOutline : null
  const partOutline = useMemo(() => (part && outline ? arrangePart(part, outline, blank()) : outline), [part, outline])
  const exportPart = async (v: PartView): Promise<void> => {
    try {
      const c = arrangePart(v, await plainSheet(kit, project!.assets), new OffscreenCanvas(2048, 2048))
      const b = await c.convertToBlob({ type: 'image/png' })
      const p = await window.kc.saveFile(`${project!.teamName}_${kit.slot}_${PART_NAME[v]}.png`, new Uint8Array(await b.arrayBuffer()))
      if (p) notify('ok', 'Textura exportada: ' + p)
    } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }
  /** The same view as a Photoshop (PSD) or GIMP (XCF) file: the garment on one layer and the edge names on another, to delete before importing. */
  const exportPsd = async (v: PartView, ext: 'psd' | 'xcf' = 'psd'): Promise<void> => {
    try {
      const sheet = arrangePart(v, await plainSheet(kit, project!.assets), new OffscreenCanvas(2048, 2048))
      const guide = new OffscreenCanvas(2048, 2048)
      paintEdgeGuide(guide.getContext('2d')!, 0.5, v)
      const rgba = (c: OffscreenCanvas): Uint8Array => { const d = c.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, 2048, 2048).data; return new Uint8Array(d.buffer, d.byteOffset, d.length) }
      const p = await window.kc.savePsd(`${project!.teamName}_${kit.slot}_${PART_NAME[v]}.${ext}`, [{ name: PART_NAME[v], data: rgba(sheet) }, { name: GUIDE_LAYER, data: rgba(guide) }])
      if (p) notify('ok', 'Textura exportada: ' + p)
    } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }
  const importPart = async (v: PartView): Promise<void> => {
    try {
      const [path] = await window.kc.pickFiles([{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'dds', 'psd', 'xcf'] }])
      if (!path) return
      let edited: Uint8ClampedArray
      if (/\.(psd|xcf)$/i.test(path)) {
        const xcf = /\.xcf$/i.test(path)
        if (xcf) notify('ok', 'A abrir o ficheiro no GIMP… pode demorar uns segundos')
        const flat = await (xcf ? window.kc.readXcfFlat(path, GUIDE_LAYER) : window.kc.readPsdFlat(path, GUIDE_LAYER))
        if (!flat) throw new Error(xcf ? 'Não consegui ler o XCF' : 'Não consegui ler o PSD')
        edited = new Uint8ClampedArray(flat.data.buffer, flat.data.byteOffset, flat.data.length)
      } else edited = pixels(await loadAsset(await assetFromFile(path, Infinity)) as CanvasImageSource)
      const back = restorePart(v, edited, pixels(await plainSheet(kit, project!.assets)))
      const c = new OffscreenCanvas(2048, 2048)
      c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(back), 2048, 2048), 0, 0)
      const asset = { id: uid(), name: 'edited ' + PART_NAME[v], dataUrl: await canvasToDataUrl(c) }
      const layer: OverlayLayer = { id: 'edited-' + v, name: 'Editado por fora', kind: 'image', fit: 'uv', part: v === 'shirt' ? 'torso' : v, assetId: asset.id, visible: true, opacity: 1, color: '#ffffff' }
      const parts: string[] = v === 'shirt' ? ['torso', 'shirt', 'sleeves'] : [v]
      const off = <T extends { enabled: boolean }>(l: T): T => ({ ...l, enabled: false })
      setProject((p) => {
        const kits = p.kits.map((k) => {
          if (k.slot !== kit.slot) return k
          // what is in the picture already (logos, patterns) must not be drawn a second time on top
          const L = k.logos
          const logos: Logos = v === 'shirt'
            ? { ...L, crest: off(L.crest), brand: off(L.brand), sponsor: off(L.sponsor), backSponsor: off(L.backSponsor), sleeveBadge: off(L.sleeveBadge), sponsors: [], backSponsors: [], sleeveBadges: [] }
            : v === 'shorts' ? { ...L, shortsCrest: off(L.shortsCrest), shortsBrand: off(L.shortsBrand), shortsSponsors: [] }
              : { ...L, socksBrand: off(L.socksBrand), socksSponsors: [] }
          const layers = k.layers.filter((l) => l.id !== layer.id).map((l) => (parts.includes(l.part) ? { ...l, visible: false } : l))
          return { ...k, logos, layers: [...layers, layer], ...(v === 'shirt' && k.cuffs ? { cuffs: { ...k.cuffs, style: 'none' as const } } : {}) }
        })
        const used = new Set(kits.flatMap((k) => [...kitAssetIds(k)]))
        const old = p.kits.find((k) => k.slot === kit.slot)?.layers.find((l) => l.id === layer.id)?.assetId
        const assets = { ...p.assets, [asset.id]: asset }
        if (old && !used.has(old)) delete assets[old]
        return { ...p, kits, assets }
      })
      notify('ok', 'Textura importada: ' + (path.split(/[\\/]/).pop() ?? ''))
    } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }
  useEffect(() => {
    const h = (e: KeyboardEvent): void => { if (e.key === 'Escape') { setSel(null); useCleanTool.getState().set(false) } }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [setSel])
  return (
        <div className="viewport">
          {mode === '3d'
            ? <KitViewer texture={tex} version={texV} sharedTexture={() => sharedTexRef.current} collar={cfg('Collar', 66)} longSleeves={longSleeves} shortsModel={cfg('ShortsModel', 1)} camera={cam} armband={!!ab.show || tab === 'armband'} tucked={tucked} tight={cfg('TightKit', 1) === 1} kappa={cfg('ShortSleevesModel', 1) === 2} shine={kit.shine ?? 0} shineMap={shineMap} relief={reliefMap} autoRotate={spin} snapshot={setShot3d} light={light} lightPreset={view3d.preset} env={view3d.env} background={view3d.bg || null} hideShorts={view3d.hideShorts} hideSocks={view3d.hideSocks} sockKnit={!!kit.socksFabric && showFabric} sockScale={kit.socksFabric?.scale ?? 100} sockStrength={Math.round(((kit.socksFabric?.opacity ?? 0.1) / 0.1) * 100)} sockMix={kit.socksFabric?.mix ?? 50} sockCover={sockCover} />
            : <TexView reference={reference} tex={(partTex ?? tex) as HTMLCanvasElement | null} version={texV} bg={texBg} showBg={showTexBg} islands={partIslands} outline={partOutline} tool={tool} setTool={pickTool} onPick={onPickColor}
              onSelect={(raw) => {
                // the moved sleeves are edited where they really are on the texture
                if (raw.type === 'down') shift.current = part ? viewShift(part, raw.x, raw.y) : { dx: 0, dy: 0 }
                const e = { ...raw, x: raw.x - shift.current.dx, y: raw.y - shift.current.dy }
                const dimOf = (id: string): { w: number; h: number } | undefined => dims[id]
                if (tool === 'clean') {
                  const cl = (v: number): number => Math.max(0, Math.min(2048, Math.round(v)))
                  if (e.type === 'down') { lasso.current = [[e.x, e.y]]; setDraft([[e.x, e.y]]); return }
                  const pts = lasso.current
                  if (!pts) return
                  if (e.type === 'move') {
                    const l = pts[pts.length - 1]
                    if (Math.hypot(e.x - l[0], e.y - l[1]) >= e.tol * 0.3) { pts.push([e.x, e.y]); setDraft([...pts]) }
                    return
                  }
                  lasso.current = null; setDraft(null)
                  if (pts.length < 3) return
                  const out = pts.map(([x, y]) => [cl(x), cl(y)] as [number, number])
                  const xs = out.map((q) => q[0]), ys = out.map((q) => q[1])
                  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
                  if (x1 - x0 < 6 || y1 - y0 < 6) return
                  setProject((p) => ({ ...p, kits: p.kits.map((k) => (k.slot === kit.slot ? { ...k, base: { ...k.base, cleanRects: [...(k.base.cleanRects ?? []), { id: uid(), name: 'Seleção ' + ((k.base.cleanRects ?? []).length + 1), x0, y0, x1, y1, on: true, pts: out }] } } : k)) }))
                  return
                }
                if (own) { selectItem(e); return }
                if (e.type === 'down') {
                  const cur = sel && kit.layers.find((l) => l.id === sel.id)
                  if (cur && sel) {
                    const b = layerBox(cur, dimOf)
                    const h = b && handleAt(b, sel.z, cur, e.x, e.y, e.tol)
                    if (b && h) { const [fx, fy] = toFrame(sel.z, cur, e.x, e.y); dragRef.current = { d: { L: cur, z: sel.z, h, fx, fy, box: b }, x0: e.x, y0: e.y, recorded: false }; return }
                  }
                  const hit = hitLayer(tabLayers(), e.x, e.y, dimOf)
                  if (!hit) { setSel(null); return }
                  setSel({ id: hit.L.id, z: hit.z })
                  setOpenLayer(hit.L.id)
                  const b = layerBox(hit.L, dimOf)!
                  const [fx, fy] = toFrame(hit.z, hit.L, e.x, e.y)
                  dragRef.current = { d: { L: hit.L, z: hit.z, h: 'move', fx, fy, box: b }, x0: e.x, y0: e.y, recorded: false }
                } else if (e.type === 'move' && dragRef.current) {
                  const r = dragRef.current
                  const [x, y] = e.shift && r.d.h === 'move' ? lockAngle(r.x0, r.y0, e.x, e.y, snapAngle) : [e.x, e.y]
                  const patch = dragTo(r.d, x, y, e.shift)
                  // one undo step per drag
                  setProject((p) => ({ ...p, kits: p.kits.map((k) => (k.slot === kit.slot ? { ...k, layers: k.layers.map((x) => (x.id === r.d.L.id ? { ...x, ...patch } : x)) } : k)) }), !r.recorded)
                  r.recorded = true
                } else dragRef.current = null
              }}
              overlay={(g, sc) => {
                const paint = (): void => {
                if (tool === 'clean') {
                  g.save(); g.lineWidth = 1.5 / sc; g.setLineDash([6 / sc, 4 / sc])
                  const outline = (pts: [number, number][]): void => { g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.fill(); g.stroke() }
                  for (const r of kit.base.cleanRects ?? []) {
                    g.fillStyle = r.on ? 'rgba(255,60,60,0.28)' : 'rgba(150,150,150,0.12)'; g.strokeStyle = r.on ? '#ff4d4d' : '#999'
                    outline(r.pts && r.pts.length > 2 ? r.pts : [[r.x0, r.y0], [r.x1, r.y0], [r.x1, r.y1], [r.x0, r.y1]])
                  }
                  if (draft) { g.fillStyle = 'rgba(47,191,113,0.25)'; g.strokeStyle = '#2fbf71'; outline(draft) }
                  g.restore()
                  return
                }
                if (tool !== 'select') return
                const it = own ? items.find((i) => i.id === itemId) : undefined
                const L = !own && sel ? kit.layers.find((l) => l.id === sel.id) : undefined
                const b = it ? it.box : L && layerBox(L, (id) => dims[id])
                if (!b) return
                const o = it ? boxOutline(b, 'front', FLAT) : boxOutline(b, sel!.z, L!)
                const turns = !it || !!it.rotate
                g.save()
                g.lineWidth = 1.5 / sc
                g.strokeStyle = '#2fbf71'
                g.setLineDash([6 / sc, 4 / sc])
                g.beginPath(); o.pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath(); g.stroke()
                g.setLineDash([])
                const top: [number, number] = [(o.pts[0][0] + o.pts[1][0]) / 2, (o.pts[0][1] + o.pts[1][1]) / 2]
                if (turns) { g.beginPath(); g.moveTo(...top); g.lineTo(...o.rot); g.stroke() }
                g.fillStyle = '#fff'
                const hs = 9 / sc
                for (const [x, y] of o.pts) { g.fillRect(x - hs / 2, y - hs / 2, hs, hs); g.strokeRect(x - hs / 2, y - hs / 2, hs, hs) }
                if (turns) { g.beginPath(); g.arc(o.rot[0], o.rot[1], hs * 0.6, 0, Math.PI * 2); g.fill(); g.stroke() }
                g.restore()
                }
                paint()
                if (part) paintMoved(part, g, paint)
                if (edges) paintEdgeGuide(g, sc, part)
              }} />}
          {mode === '2d' && (tab === 'shirt' || tab === 'shorts' || tab === 'socks') && (
            <div className="part-bar">
              <div className="seg">
                <button className={full ? '' : 'active'} onClick={() => setFull(false)}>Só esta peça</button>
                <button className={full ? 'active' : ''} onClick={() => setFull(true)}>Textura completa</button>
              </div>
              <button className={'btn small' + (edges ? ' primary' : '')} aria-pressed={edges} title="Mostra por cima o nome de cada borda e zona; não fica na textura" onClick={toggleEdges}>Guia de bordas</button>
              {part && <>
                <button className="btn small" title="Guarda um PNG desta vista para editar no Photoshop" onClick={() => void exportPart(part)}>Exportar PNG</button>
                <button className="btn small" title="Guarda um PSD com a peça numa camada e os nomes dos bordos noutra, para apagar essa antes de importar" onClick={() => void exportPsd(part)}>Exportar PSD</button>
                <button className="btn small" title="Guarda um XCF (GIMP) com a peça numa camada e os nomes dos bordos noutra, para apagar essa antes de importar" onClick={() => void exportPsd(part, 'xcf')}>Exportar XCF</button>
                <button className="btn small" title="Traz de volta o PNG editado, no mesmo formato (o XCF precisa do GIMP 3 instalado)" onClick={() => void importPart(part)}>Importar PNG / PSD / XCF</button>
              </>}
            </div>
          )}
          {cleanOn && mode === '2d' && (
            <div className="clean-banner">
              <span>Faça a sua seleção onde quer remover, à mão livre à volta do que quer tirar. Pode fazer quantas seleções quiser: cada seleção é uma parte removida.</span>
              <button className="btn small primary" onClick={() => useCleanTool.getState().set(false)}>Concluir</button>
            </div>
          )}
          <TeamColors colors={teamColors} />
          <ReferenceWindow picking={mode === '2d' && tool === 'picker'} onPick={onPickColor} />
          <div className="view-tools">
            <Pop iconOnly icon="image" title="Imagem de referência: carregar de um ficheiro ou de um endereço da net, mostrar / esconder">{() => <RefMenu />}</Pop>
            {mode === '3d' && (
              <Pop iconOnly icon="sun" title="Luz, ambiente e fundo da pré-visualização">
                {() => (
                  <div className="pop-body">
                  <Row label="Luz"><Select value={view3d.preset} options={LIGHT_PRESETS} onChange={(preset) => setView3d({ preset })} /></Row>
                  <Row label="Intensidade"><Slider value={light} min={0} max={100} onChange={(v) => setLight(v)} /></Row>
                  <Row label="Ambiente"><Select value={view3d.env} options={ENVS} onChange={(env) => setView3d({ env })} /></Row>
                  <Row label="Fundo"><Select value={view3d.bg} options={[['', 'Escuro (da app)'], ['#2a2d36', 'Cinzento escuro'], ['#8a8d95', 'Cinzento'], ['#e9e9ec', 'Claro'], ['#ffffff', 'Branco'], ['#2f6b3a', 'Relva']]} onChange={(bg) => setView3d({ bg })} /></Row>
                    <div className="muted small">Só muda a pré-visualização; o jogo usa a sua própria luz.</div>
                  </div>
                )}
              </Pop>
            )}
          </div>
          {mode === '3d' && (
            <div className="cam-buttons">
              {([['all', 'Kit completo', 'kit'], ['front', 'Camisola (frente)', 'base'], ['back', 'Camisola (costas)', 'back'], ['sleeve', 'Mangas', 'sleeves'], ['collar', 'Gola', 'collar'], ['shorts', 'Calções', 'shorts'], ['socks', 'Meias', 'sock']] as [CamView, string, IconName][]).map(([v, label, ic]) => <button key={v} className={'icon-cam' + (cam.view === v ? ' active' : '')} title={label} onClick={() => { setSpin(false); go(v, true) }}><Icon name={ic} size={18} /></button>)}
              <span className="cam-sep" />
              <button className={'icon-cam' + (camMenu ? ' active' : '')} title="Câmara: mais vistas, rodar, luz e imagem" onClick={() => setCamMenu(!camMenu)}><Icon name="camera" size={18} /></button>
            </div>
          )}
          {mode === '3d' && camMenu && (
            <div className="cam-buttons cam-buttons-2">
              {([['threeL', '¾ esquerda', 'rotL'], ['side', 'Lado esquerdo', 'sideL'], ['threeBack', '¾ costas', 'back'], ['sideR', 'Lado direito', 'sideR'], ['threeR', '¾ direita', 'rotR']] as [CamView, string, IconName][]).map(([v, label, ic]) => <button key={v} className={'icon-cam' + (cam.view === v ? ' active' : '')} title={label} onClick={() => { setSpin(false); go(v, true) }}><Icon name={ic} size={18} /></button>)}
              <button className={'icon-cam' + (spin ? ' active' : '')} title="Rodar o equipamento sem parar" onClick={() => setSpin(!spin)}><Icon name="spin" size={18} /></button>
              {dev && (
                <Pop iconOnly icon="gear" title="Desenvolvedor: guardar vistas 3D" align="right">
                  {() => (
                    <div className="pop-body">
                      <div className="muted small">Põe a câmara como queres (arrasta e usa a roda), escolhe o preset e guarda. Fica a valer neste computador.</div>
                      <Row label="Preset"><Select value={devCam} options={(Object.keys(CAMS) as CamView[]).map((k) => [k, CAM_LABELS[k]] as [string, string])} onChange={(v) => setDevCam(v as CamView)} /></Row>
                      <div className="btn-row">
                        <button className="btn small primary" onClick={() => {
                          const v = (window as unknown as { __kcGetView?: () => [[number, number, number], [number, number, number]] | null }).__kcGetView?.()
                          if (!v) { notify('err', 'Abre a vista 3D primeiro'); return }
                          saveCam(devCam, v[0], v[1]); notify('ok', 'Vista guardada: ' + CAM_LABELS[devCam])
                        }}>Guardar a vista atual</button>
                        <button className="btn small" onClick={() => { setSpin(false); go(devCam, true) }}>Ver o preset</button>
                      </div>
                      <div className="btn-row">
                        <button className="btn small" onClick={() => { void navigator.clipboard.writeText(JSON.stringify(CAMS)); notify('ok', 'Vistas copiadas (JSON)') }}>Copiar todas (JSON)</button>
                        <button className="btn small ghost" onClick={() => { resetCams(); go(devCam, true); notify('ok', 'Vistas repostas') }}>Repor predefinidas</button>
                      </div>
                    </div>
                  )}
                </Pop>
              )}
            </div>
          )}
        </div>
  )
}
