import { useCallback, useMemo, useState } from 'react'
import { useApp } from '../state'
import { fillMain, isRefereeId } from '../model/design'
import { type CamView } from '../three/KitViewer'
import { VectorEditor } from './VectorEditor'
import { ColorCtx } from './ColorPicker'
import { uvToUnit } from '../analyze'
import { type Zone2D } from './select2d'
import { Section } from './common'
import { type Tab } from './editor/consts'
import type { TabCtx } from './editor/ctx'
import { OriginTab, OriginBar } from './editor/OriginTab'
import { LogosTab } from './editor/LogosTab'
import { NumbersTab } from './editor/NumbersTab'
import { ArmbandTab } from './editor/ArmbandTab'
import { FlyoutPanel } from './editor/FlyoutPanel'
import { SidePanel } from './editor/SidePanel'
import { LayerContextMenu } from './editor/LayerContextMenu'
import { LogoContextMenu } from './editor/LogoContextMenu'
import { LayerSetsModal } from './editor/LayerSetsModal'
import { useKitActions } from './editor/useKitActions'
import { useViewPrefs } from './editor/useViewPrefs'
import { useKitRender } from './editor/useKitRender'
import { useEditorShortcuts } from './editor/useEditorShortcuts'
import { useStable } from './editor/useStable'
import { ShirtTab } from './editor/ShirtTab'
import { ShortsTab } from './editor/ShortsTab'
import { SocksTab } from './editor/SocksTab'
import { useStage } from './editor/useStage'
import { usePickers } from './editor/usePickers'
import { useOverlays } from './editor/useOverlays'
import { useColorCtx } from './editor/useColorCtx'
import { useLayerDims, usePartPalette } from './editor/useLayerDims'
import { usePreviewKit } from './editor/usePreviewKit'
import { PanelHead } from './editor/PanelHead'
import { StageBar } from './editor/StageBar'
import { Viewport } from './editor/Viewport'

/** Shows the editor only when a project is open (the body below always has a kit, so its hooks never change between renders). */
export function Editor(): JSX.Element {
  const hasKit = useApp((s) => !!s.project?.kits.length)
  return hasKit ? <EditorBody /> : <div className="pad">Nenhum projeto aberto.</div>
}

/** The editor: it owns what the panels share (the open kit, the open tab / layer / selection) and puts the pieces in place. */
function EditorBody(): JSX.Element {
  const { project, savedProject, activeSlot, setActiveSlot, updateKit, setProject, notify, saveProject } = useApp()
  const stage = useStage()
  const viewPrefs = useViewPrefs()
  const prefs = useMemo(() => (project && isRefereeId(project.teamId) ? { ...viewPrefs, showNames: false } : viewPrefs), [viewPrefs, project])
  const pk = usePickers()
  const ov = useOverlays()
  const [tab, setTab] = useState<Tab>('shirt')
  const [openLayer, setOpenLayer] = useState<string | null>(null) // the layer open in the list
  const [sel, setSel] = useState<{ id: string; z: Zone2D } | null>(null) // the layer selected in the 2D view
  const kit = project?.kits.find((k) => k.slot === activeSlot) ?? project?.kits[0]
  const assets = useMemo(() => project?.assets ?? {}, [project?.assets])
  const { mode, go, setMode } = stage
  const render = useKitRender({ kit, project, notify, mode, showNames: prefs.showNames, showFabric: prefs.showFabric, showStitch: prefs.showStitch, sampleName: prefs.sampleName, sampleNum: prefs.sampleNum })
  const partPal = usePartPalette(kit, project)
  const dims = useLayerDims(kit, project)
  const at = (view: CamView) => (e: React.PointerEvent): void => { e.stopPropagation(); go(view) }
  const startDrag = useCallback((e: React.MouseEvent) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = prefs.width
    let last = w0
    const move = (ev: MouseEvent): void => { last = Math.max(360, Math.min(900, w0 + ev.clientX - x0)); prefs.setWidth(last) }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      try { localStorage.setItem('kc.sidebar', String(last)) } catch { /* ignore */ }
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }, [prefs.width, prefs.setWidth]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!project || !kit) throw new Error('Editor without a project') // unreachable: Editor() checks first

  const { busy, up, addAsset, setLayer, setLogos, setCfg, cfg, setFill, swapColor, kitPalette, exportKitlabNow, doSave, addSlot, addVariant, copyFrom, importAtlas, applyNumberSet, toOtherKits, ab, setAb } =
    useKitActions({ kit, project, notify, setProject, updateKit, setActiveSlot, saveProject, numberSets: pk.numberSets })
  useEditorShortcuts({ kit, tab, setTab, go, setFly: pk.setFly, sel, setSel, openLayer, setOpenLayer, dims, up, setLayer, setMode, mode, setSpin: stage.setSpin })
  const { teamColors, onPickColor, colorCtx } = useColorCtx(kit, project, notify, swapColor)
  const { PV, PVB, pvKit, pv3 } = usePreviewKit(kit, assets)
  const dirty = project !== savedProject
  const F = kit.fills ?? {}
  const collarKey = JSON.stringify([kit.collar, kit.colors.shirt, F.shirt, kit.base.imageAssetId, kit.base.recolor, kit.layers.length])

  // what the tabs and panels get: stable callbacks, so memo'd components only re-render when their data changes
  const sAt = useStable(at)
  const sPv3 = useStable(pv3)
  const listProps = useMemo(() => ({ openLayer, setOpenLayer, setCtx: ov.setCtx, setSetsOpen: ov.setSetsOpen, setTexPick: pk.setTexPick, setVecEdit: ov.setVecEdit, pv3: sPv3 }), [openLayer, sPv3, ov.setCtx, ov.setSetsOpen, pk.setTexPick, ov.setVecEdit])
  const tctx: TabCtx = useMemo(() => ({ tab, kit, project, assets, atlases: render.atlases, up, setProject, setActiveSlot, notify, addAsset, go, setFly: pk.setFly, cfg, setCfg, at: sAt, setLayer, setFill }), [tab, kit, project, assets, render.atlases, up, setProject, setActiveSlot, notify, addAsset, go, pk.setFly, cfg, setCfg, sAt, setLayer, setFill])
  const tabs: Record<Tab, JSX.Element> = {
    origin: <OriginTab ctx={tctx} kitPalette={kitPalette} swapColor={swapColor} copyFrom={copyFrom} exportKitlabNow={exportKitlabNow} />,
    shirt: <ShirtTab ctx={tctx} partPal={partPal} smallTex={render.smallTex} collarKey={collarKey} setTexPick={pk.setTexPick} setCollarShape={pk.setCollarShape} listProps={listProps} />,
    shorts: <ShortsTab ctx={tctx} partPal={partPal} listProps={listProps} />,
    socks: <SocksTab ctx={tctx} partPal={partPal} listProps={listProps} />,
    armband: <Section title="Braçadeira de capitão" open onActivate={() => go('sleeve')}><ArmbandTab ctx={tctx} ab={ab} setAb={setAb} /></Section>,
    logos: <LogosTab ctx={tctx} setLogoCtx={ov.setLogoCtx} toOtherKits={toOtherKits} />,
    numbers: <NumbersTab ctx={tctx} importAtlas={importAtlas} sampleName={prefs.sampleName} sampleNum={prefs.sampleNum} />
  }

  return (
    <ColorCtx.Provider value={colorCtx}>
    {ov.ctx && <LayerContextMenu ctx={tctx} menu={ov.ctx} close={() => ov.setCtx(null)} setSel={setSel} setOpenLayer={setOpenLayer} />}
    {ov.setsOpen && <LayerSetsModal ctx={tctx} onClose={() => ov.setSetsOpen(false)} />}
    {ov.logoCtx && <LogoContextMenu ctx={tctx} menu={ov.logoCtx} close={() => ov.setLogoCtx(null)} toOtherKits={toOtherKits} />}
    {ov.vecEdit && (() => {
      const V = kit.layers.find((x) => x.id === ov.vecEdit)
      if (!V) return null
      // shapes in texture space are shown in the pen editor scaled to fill it, and put back when applied
      const uv = V.vspace === 'uv' ? uvToUnit(V.vpaths ?? []) : null
      return <VectorEditor value={uv ? uv.paths : V.vpaths ?? []} color={fillMain(V.fill, V.color)} onClose={() => ov.setVecEdit(null)} onApply={(vpaths) => { setLayer(V.id, (x) => ({ ...x, vpaths: uv ? uv.back(vpaths) : vpaths })); ov.setVecEdit(null) }} />
    })()}
    <div className="editor">
      <aside className="panel" style={{ width: prefs.width }}>
        <PanelHead project={project} kit={kit} dirty={dirty} tab={tab} onTab={(t, view) => { setTab(t); go(view); pk.setFly(null) }} setActiveSlot={setActiveSlot} addSlot={addSlot} addVariant={addVariant} />
        <div className="panel-scroll">{tabs[tab]}</div>
        {tab === 'origin' && <OriginBar ctx={tctx} />}
        <div className="resize-handle" onMouseDown={startDrag} title="Arrastar para redimensionar" />
      </aside>

      <SidePanel ctx={tctx} texPick={pk.texPick} setTexPick={pk.setTexPick} userTpl={pk.userTpl} setUserTpl={pk.setUserTpl} tplImgs={pk.tplImgs} texLib={pk.texLib} setOpenLayer={setOpenLayer} loadUserTpls={pk.loadUserTpls} pv3={sPv3} pvKit={pvKit} PV={PV} PVB={PVB} />
      <FlyoutPanel ctx={tctx} fly={pk.fly} collars={pk.collars} collarShape={pk.collarShape} setCollarShape={pk.setCollarShape} smallTex={render.smallTex} collarKey={collarKey} numberSets={pk.numberSets} numberGroups={pk.numberGroups} nsQ={pk.nsQ} setNsQ={pk.setNsQ} nsCat={pk.nsCat} setNsCat={pk.setNsCat} favOnly={pk.favOnly} setFavOnly={pk.setFavOnly} favs={pk.favs} toggleFav={pk.toggleFav} applyNumberSet={applyNumberSet} pvKit={pvKit} PV={PV} PVB={PVB} />

      <section className="stage">
        <StageBar stage={stage} prefs={prefs} project={project} kit={kit} ab={ab} setAb={setAb} busy={busy} dirty={dirty} doSave={doSave} exportKitlabNow={exportKitlabNow} />
        <Viewport tab={tab} stage={stage} prefs={prefs} kit={kit} ab={ab} render={render} cfg={cfg} openLayer={openLayer} setOpenLayer={setOpenLayer} sel={sel} setSel={setSel} dims={dims} teamColors={teamColors} onPickColor={onPickColor} />
      </section>
    </div>
    </ColorCtx.Provider>
  )
}
