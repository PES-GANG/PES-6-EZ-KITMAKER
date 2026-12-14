import type { KitDesign, TeamProject } from '../../model/design'
import type { StageState } from './useStage'
import type { ViewPrefs } from './useViewPrefs'
import { askConfirm } from '../dialogs'
import { useState } from 'react'
import { useApp, PRESET_TEAM, USER_TPL_TEAM, LAYERSET_TEAM, stepTime } from '../../state'
import { describeStep } from '../history'
import { SLOT_LABEL, isRefereeId, slotLabel } from '../../model/design'
import { composeKit } from '../../compositor/compose'
import { Icon } from '../icons'
import { Row, Pop, MenuList } from '../common'
import { useDismiss } from './useOverlays'
import { useGuides, savePresets, saveCurrentAsPreset, applyPreset, togglePresetLock, BUILTIN_PRESETS } from '../guides'

export interface StageBarProps {
  stage: StageState; prefs: ViewPrefs; project: TeamProject; kit: KitDesign
  ab: NonNullable<KitDesign['armband']>; setAb: (patch: Partial<NonNullable<KitDesign['armband']>>) => void
  busy: boolean; dirty: boolean; doSave: () => Promise<void>; exportKitlabNow: () => Promise<void>
}

/** Guide lines in the View menu: show them, and the saved presets. */
function GuideMenu(): JSX.Element {
  const { list, show, show3d, setShow, setShow3d, setList } = useGuides()
  const presets = useApp((s) => s.settings?.guidePresets) ?? []
  const locked = useApp((s) => s.settings?.guideLocked) ?? []
  const all = [...BUILTIN_PRESETS.filter((b) => !presets.some((p) => p.name === b.name)).map((b) => ({ ...b, builtin: true })), ...presets.map((p) => ({ ...p, builtin: false }))]
  return (
    <div className="pop-body">
      <div className="btn-row">
        <label className="check"><input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Mostrar guias</label>
        <label className="check" title="As guias ficam só na textura 2D"><input type="checkbox" checked={!show3d} disabled={!show} onChange={(e) => setShow3d(!e.target.checked)} /> Esconder no 3D</label>
      </div>
      <div className="muted small">Presets de guias</div>
      {all.map((p) => (
        <div key={p.name} className="guide-preset">
          <button className="btn small grow" data-notr onClick={() => applyPreset(p)}>{p.name}</button>
          <button className={'btn tiny ' + (locked.includes(p.name) ? 'primary' : 'ghost')} aria-pressed={locked.includes(p.name)} aria-label="Bloquear as guias deste preset" title="Bloquear as guias deste preset (não se movem)" onClick={() => void togglePresetLock(p.name)}><Icon name="lock" size={12} /></button>
          {!p.builtin && <button className="btn tiny ghost" aria-label="Apagar este preset" title="Apagar este preset" onClick={async () => { if (await askConfirm(`Apagar o preset de guias "${p.name}"?`, { ok: 'Apagar', danger: true })) await savePresets(presets.filter((x) => x.name !== p.name)) }}><Icon name="close" size={12} /></button>}
        </div>
      ))}
      <div className="btn-row">
        <button className="btn small primary" disabled={!list.length} onClick={() => void saveCurrentAsPreset()}>Guardar preset</button>
        <button className="btn small ghost" disabled={!list.length} onClick={() => setList([])}>Limpar guias</button>
      </div>
    </div>
  )
}

/** The bar above the preview: 3D / texture, the View menu, undo / redo / history, export, more actions, save and close. */
export function StageBar({ stage, prefs, project, kit, ab, setAb, busy, dirty, doSave, exportKitlabNow }: StageBarProps): JSX.Element {
  const { mode, setMode, longSleeves, setLongSleeves, shot3d } = stage
  const { showNames, setShowNames, sampleName, setSampleName, sampleNum, setSampleNum, showFabric, setShowFabric, showStitch, setShowStitch, tucked, setTucked, showMesh, setShowMesh, view3d, setView3d } = prefs
  const { savedProject, past, future, undo, redo, jumpHistory, notify, setProject, setActiveSlot, discardAll, setView } = useApp()
  const ruler = useGuides((s) => s.ruler), setRuler = useGuides((s) => s.setRuler)
  const isReferee = isRefereeId(project.teamId) // no captain armband and no sample name / number on a referee
  const presetMode = project.teamId === PRESET_TEAM, tplMode = project.teamId === USER_TPL_TEAM, lsMode = project.teamId === LAYERSET_TEAM
  const [histOpen, setHistOpen] = useState(false)
  useDismiss(histOpen, () => setHistOpen(false), false)
  const [savedFlash, setSavedFlash] = useState(false)
  return (
        <div className="stage-bar">
          <div className="seg">
            <button className={mode === '3d' ? 'active' : ''} onClick={() => setMode('3d')}>3D</button>
            <button className={mode === '2d' ? 'active' : ''} onClick={() => setMode('2d')}>Textura</button>
          </div>

          <Pop label="Vista" icon="eye" title="Mostrar ou esconder partes, luz e fundo da pré-visualização">
            {() => (<>
              {mode === '2d' ? (
              <MenuList items={[
                { label: 'Régua', checked: ruler, keep: true, title: 'Arrasta a partir da régua de cima ou da esquerda para criar uma guia. Botão direito numa guia muda a etiqueta e onde aparece; larga-a na régua para a apagar.', onClick: () => setRuler(!ruler) },
                { label: 'Malha 3D', checked: showMesh, keep: true, title: 'Mostrar ou esconder a malha (contornos) do modelo 3D sobre a textura', onClick: () => setShowMesh(!showMesh) },
                { label: 'Mostrar tecidos', checked: showFabric, keep: true, title: 'Mostrar ou esconder a textura dos tecidos (no 3D e na textura)', onClick: () => setShowFabric(!showFabric) },
                { label: 'Mostrar costuras', checked: showStitch, keep: true, title: 'Mostrar ou esconder as costuras (no 3D e na textura)', onClick: () => setShowStitch(!showStitch) }
              ]} />
            ) : (
              <>
                <MenuList items={[
                  { label: 'Manga comprida', checked: longSleeves, keep: true, onClick: () => setLongSleeves(!longSleeves) },
                  { label: 'Camisola por dentro dos calções', checked: tucked, keep: true, title: 'Só na pré-visualização', onClick: () => setTucked(!tucked) },
                  ...(isReferee ? [] : [{ label: 'Braçadeira', checked: !!ab.show, keep: true, title: 'Mostrar ou esconder a braçadeira de capitão no 3D', onClick: () => setAb({ show: !ab.show }) }]),
                  { label: 'Esconder calções', checked: view3d.hideShorts, keep: true, onClick: () => setView3d({ hideShorts: !view3d.hideShorts }) },
                  { label: 'Esconder meias', checked: view3d.hideSocks, keep: true, onClick: () => setView3d({ hideSocks: !view3d.hideSocks }) }
                ]} />
              </>
            )}
                {!isReferee && <><div className="pop-sep" />
                <div className="pop-body">
                  <label className="check"><input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} /> Nome e número</label>
                  {showNames && (
                    <>
                      <Row label="Nome"><input className="np-name" value={sampleName} maxLength={16} onChange={(e) => setSampleName(e.target.value.toUpperCase().replace(/[^A-Z. ]/g, ''))} title="Nome de exemplo" /></Row>
                      <Row label="Número"><input className="np-num" value={sampleNum} maxLength={2} onChange={(e) => setSampleNum(e.target.value.replace(/\D/g, ''))} title="Número de exemplo" /></Row>
                    </>
                  )}
                </div></>}
              <div className="pop-sep" />
              <GuideMenu />
            </>)}
          </Pop>
          <div className="grow" />
          {mode === '2d' && <><div id="tex-tool-slot" /><div className="grow" /></>}
          <button className="btn ghost" disabled={!past.length} onClick={undo} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Icon name="undo" size={16} /></button>
          <button className="btn ghost" disabled={!future.length} onClick={redo} title="Refazer (Ctrl+Y)" aria-label="Refazer"><Icon name="redo" size={16} /></button>
          <span className="hist-wrap">
            <button className={'btn ghost' + (histOpen ? ' active' : '')} disabled={!past.length && !future.length} onClick={() => setHistOpen(!histOpen)} title="Histórico: volta atrás ou para a frente nas alterações" aria-label="Histórico"><Icon name="history" size={16} /></button>
            {histOpen && (() => {
              const all = [...past, project, ...future]
              const cur = past.length
              const from = Math.max(0, all.length - 120)
              return (
                <div className="hist-pop" onPointerDown={(e) => e.stopPropagation()}>
                  <div className="hist-head"><b>Histórico</b><span className="muted small">{all.length - 1} passos</span></div>
                  <div className="hist-list">
                    {all.slice(from).map((p, j) => {
                      const i = from + j
                      const t = stepTime.get(p)
                      return (
                        <button key={i} className={'hist-item' + (i === cur ? ' cur' : i > cur ? ' fut' : '')} onClick={() => jumpHistory(i)}>
                          <span>{describeStep(i ? all[i - 1] : undefined, p)}</span>
                          <span className="muted small">{t ? new Date(t).toLocaleTimeString().slice(0, 8) : ''}</span>
                        </button>
                      )
                    }).reverse()}
                  </div>
                </div>
              )
            })()}
          </span>
          <Pop label="Exportar" icon="download" align="right" title="Guardar imagens e ficheiros deste kit">
            {(close) => (
              <MenuList close={close} items={[
                { label: 'PNG da textura', icon: 'image', onClick: async () => {
                  if (!kit) return
                  const b = await (await composeKit(kit, project.assets)).convertToBlob({ type: 'image/png' })
                  const p = await window.kc.saveFile(`${project.teamName}_${kit.slot}.png`, new Uint8Array(await b.arrayBuffer()))
                  if (p) notify('ok', 'PNG guardado: ' + p)
                } },
                { label: 'PNG da vista 3D', icon: 'camera', disabled: mode !== '3d', hint: mode !== '3d' ? 'só em 3D' : undefined, title: 'Guarda a vista 3D atual como PNG (fundo transparente)', onClick: async () => {
                  const b = await shot3d.current?.()
                  if (!b) return
                  const p = await window.kc.saveFile(`${project.teamName}_${kit.slot}_3d.png`, new Uint8Array(await b.arrayBuffer()))
                  if (p) notify('ok', 'Imagem guardada: ' + p)
                } },
                'sep',
                { label: 'Ficheiro .kitlab…', icon: 'upload', title: 'Grava os equipamentos que escolheres, com tudo o que usam, num único ficheiro', onClick: exportKitlabNow }
              ]} />
            )}
          </Pop>
          <Pop iconOnly icon="more" title="Mais ações" align="right">
            {(close) => (
              <MenuList close={close} items={[
                { label: 'Descartar alterações', icon: 'refresh', disabled: !dirty || !savedProject, title: 'Volta ao último estado guardado', onClick: async () => { if (await askConfirm('Descartar todas as alterações por guardar desta equipa?', { ok: 'Descartar', danger: true })) discardAll() } },
                'sep',
                { label: 'Eliminar este kit…', icon: 'trash', danger: true, disabled: project.kits.length < 2, title: 'Apaga este equipamento da equipa', onClick: async () => {
                  if (!(await askConfirm(`Eliminar o equipamento ${slotLabel(project.teamId, kit.slot)}? (Só fica definitivo quando guardares.)`, { ok: 'Eliminar', danger: true }))) return
                  setProject((p) => ({ ...p, kits: p.kits.filter((k) => k.slot !== kit.slot) }))
                  setActiveSlot(project.kits.find((k) => k.slot !== kit.slot)!.slot)
                } }
              ]} />
            )}
          </Pop>
          <button className="btn primary save-btn" title="Guarda e manda os kits para o jogo" disabled={busy} onClick={async () => { await doSave(); if (useApp.getState().toast?.kind !== 'err') { setSavedFlash(true); setTimeout(() => setSavedFlash(false), 1600) } }}>
            {busy ? 'A guardar…' : savedFlash ? <><Icon name="check" size={14} /> Guardado</> : 'Guardar'}
          </button>
          <button className="btn ghost" aria-label="Fechar o editor" onClick={() => setView(presetMode ? 'settings' : tplMode || lsMode ? 'library' : 'teams')} title={presetMode ? 'Voltar às Definições' : tplMode || lsMode ? 'Voltar à Biblioteca' : 'Voltar às equipas'}><Icon name="close" size={15} /></button>
        </div>
  )
}
