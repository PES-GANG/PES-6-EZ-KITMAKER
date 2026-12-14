import { memo, useEffect, useState } from 'react'
import { askConfirm } from '../dialogs'
import type { Asset } from '../../model/design'
import { slotLabel, isRefereeId, uid, defaultDesign, mergeLogos, copyNumbers } from '../../model/design'
import { rgbaToCanvas, canvasToDataUrl } from '../../compositor/images'
import { composeKit } from '../../compositor/compose'
import { Swatch } from '../ColorPicker'
import { ReferencePanel } from '../ReferencePanel'
import { Section, Row, Select } from '../common'
import { Icon } from '../icons'
import type { TabCtx } from './ctx'
import { CopyAppModal, CopySameModal, ImportFileModal, NUMBER_KEYS, SaveTemplateModal } from './OriginModals'
import { AutoModal } from './AutoModal'

type Origin = 'app' | 'game' | 'file'
const ORIGIN_LABEL: Record<Origin, string> = { app: 'Criado na app', game: 'Kit do jogo', file: 'Importar ficheiro externo…' }

/** Bottom of the Geral sidebar: start this kit from scratch / delete it. */
export function OriginBar({ ctx }: { ctx: TabCtx }): JSX.Element {
  const { kit, project, up, setProject, setActiveSlot } = ctx
  return (
    <div className="origin-bar">
      <button className="btn small del-kit" disabled={project.kits.length < 2} title="Apaga este equipamento da equipa" onClick={async () => {
        if (!(await askConfirm(`Eliminar o equipamento ${slotLabel(project.teamId, kit.slot)}? (Só fica definitivo quando guardares.)`, { ok: 'Eliminar', danger: true }))) return
        setProject((p) => ({ ...p, kits: p.kits.filter((k) => k.slot !== kit.slot) }))
        setActiveSlot(project.kits.find((k) => k.slot !== kit.slot)!.slot)
      }}><Icon name="trash" size={14} /> Eliminar este kit</button>
      <button className="btn small danger-fill" onClick={async () => { if (await askConfirm('Começar este kit do zero? (Podes desfazer com Ctrl+Z.)', { ok: 'Começar kit do zero', danger: true })) up((k) => ({ ...defaultDesign(k.slot), logos: k.logos })) }}>Começar kit do zero</button>
    </div>
  )
}

/** Geral: where the kit starts from (made in the app, the game's kit, a file, another kit), its colours, competition and
 *  copying to the other kits; then sharing and the reference image. Everything open (no collapsing sections). */
export const OriginTab = memo(function OriginTab({ ctx, kitPalette, swapColor, copyFrom, exportKitlabNow }: { ctx: TabCtx; kitPalette: string[]; swapColor: (from: string, to: string) => void; copyFrom: (slot: string, invert: boolean) => void; exportKitlabNow: () => Promise<void> }): JSX.Element {
  const [licence, setLicence] = useState<string | null>(null)
  useEffect(() => { setLicence(null); if (ctx.project.teamId >= 0) window.kc.licenceHint(ctx.project.teamId).then(setLicence).catch(() => undefined) }, [ctx.project.teamId])
  const [copyColors, setCopyColors] = useState(false)
  const [comps, setComps] = useState<{ name: string; label: string }[]>([])
  useEffect(() => { window.kc.listCompGroups().then((g) => setComps(g.map((x) => ({ name: x.name, label: x.label })))).catch(() => undefined) }, [])
  const [modal, setModal] = useState<'file' | 'app' | 'same' | 'save' | 'auto' | null>(null)
  const { tab, kit, project, assets, up, setProject, notify, addAsset, go } = ctx
  const baseAsset = kit.base.kind === 'image' ? assets[kit.base.imageAssetId ?? ''] : undefined
  const origin: Origin = kit.base.kind === 'template' ? 'app' : kit.base.imageAssetId?.startsWith('game_') || /^kit do jogo|\(jogo\)$/i.test(baseAsset?.name ?? '') ? 'game' : 'file'
  const fromGame = async (): Promise<void> => {
    const img = await window.kc.readKitTexture(project.teamId, kit.slot, 'kit', 0)
    if (!img) return notify('err', 'Esta equipa não tem este kit no jogo')
    const a: Asset = { id: uid(), name: 'kit do jogo ' + kit.slot, dataUrl: await canvasToDataUrl(rgbaToCanvas(img)) }
    addAsset(a)
    up((k) => ({ ...k, base: { ...k.base, kind: 'image', imageAssetId: a.id, recolor: [] } }))
  }
  const exportPng = async (): Promise<void> => {
    try {
      const b = await (await composeKit(kit, project.assets)).convertToBlob({ type: 'image/png' })
      const p = await window.kc.saveFile(`${project.teamName}_${kit.slot}.png`, new Uint8Array(await b.arrayBuffer()))
      if (p) notify('ok', 'Textura exportada: ' + p)
    } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }
  return (
    <>
      {licence && <div className="warn-box" data-notr>⚠ {licence}</div>}
      <Section fixed group={tab} title="Ponto de partida" onActivate={() => go('all')}>
        <Row label="Origem">
          <Select<string> value={origin} options={[...(Object.entries(ORIGIN_LABEL) as [string, string][]), ['copyApp', 'Copiar de outro kit da app…'], ...(project.kits.length > 1 ? [['copySame', 'Copiar da mesma equipa…'] as [string, string]] : [])]} onChange={(v) => {
            if (v === 'app') { if (kit.base.kind !== 'template') up((k) => ({ ...k, base: { ...k.base, kind: 'template' } })) }
            else if (v === 'game') void fromGame()
            else if (v === 'file') setModal('file')
            else if (v === 'copyApp') setModal('app')
            else if (v === 'copySame') setModal('same')
          }} />
        </Row>
        <div className="btn-row origin-actions">
          <button className="btn small primary" title="Cria o kit pelas cores do emblema ou a partir de uma foto da camisola" onClick={() => setModal('auto')}>Automático…</button>
          <button className="btn small" title="Guarda este equipamento como template (Kits → Templates), com a marca que escolheres" onClick={() => setModal('save')}>Guardar como template…</button>
        </div>

        <div className="sub-title">Cores do kit</div>
        <div className="muted small">Todas as cores deste equipamento. Muda uma e todas as camadas, designs, gola e punhos com essa cor mudam também — para fazer variantes do mesmo kit noutras cores.</div>
        <div className="kit-palette">
          {kitPalette.map((c) => <Swatch key={c} value={c} title={c} className="swatch-btn kp-sw" onChange={(v) => { if (v.toLowerCase() !== c) swapColor(c, v) }} />)}
        </div>

        {project.teamId >= 0 && !isRefereeId(project.teamId) && (
          <>
            <div className="sub-title">Competição</div>
            <Row label="Usar só em">
              <Select value={kit.competition ?? ''} options={[['', 'Todas as competições'], ...comps.map((c) => [c.name, c.label] as [string, string]), ...(kit.competition && !comps.some((c) => c.name.toLowerCase() === kit.competition!.toLowerCase()) ? [[kit.competition, kit.competition] as [string, string]] : [])]} onChange={(competition) => up((k) => ({ ...k, competition: competition || undefined }))} />
            </Row>
            <div className="muted small">Num kit de competição o jogo só o usa nos jogos dessa competição. A lista vem dos mapas do Sider (badges de manga e árbitros).</div>
          </>
        )}

        {project.kits.length > 1 && (
          <>
            <div className="sub-title">Copiar para todos os kits</div>
            <div className="muted small">Copia deste kit ({slotLabel(project.teamId, kit.slot)}) para os outros equipamentos da equipa. Os logos que um kit já tem ficam com a posição e o tamanho deste; os que faltam são acrescentados.</div>
            <label className="check"><input type="checkbox" checked={copyColors} onChange={(e) => setCopyColors(e.target.checked)} /> Copiar também as cores</label>
            <div className="btn-row">
              <button className="btn small" onClick={async () => {
                const others = project.kits.filter((k) => k.slot !== kit.slot).map((k) => slotLabel(project.teamId, k.slot)).join(', ')
                if (!(await askConfirm(`Copiar os emblemas, marcas e patrocínios deste kit para ${others}?` + (copyColors ? ' (com as cores)' : ' (sem as cores)'), { ok: 'Copiar' }))) return
                setProject((p) => ({ ...p, kits: p.kits.map((k) => (k.slot === kit.slot ? k : { ...k, logos: mergeLogos(k.logos, kit.logos, copyColors) })) }))
              }}>Logos e patrocínios → todos</button>
              <button className="btn small" onClick={async () => {
                const others = project.kits.filter((k) => k.slot !== kit.slot).map((k) => slotLabel(project.teamId, k.slot)).join(', ')
                if (!(await askConfirm(`Copiar os números, nomes, fontes e posições deste kit para ${others}?` + (copyColors ? ' (com as cores)' : ' (sem as cores)'), { ok: 'Copiar' }))) return
                setProject((p) => ({ ...p, kits: p.kits.map((k) => (k.slot === kit.slot ? k : { ...k, numbers: copyNumbers(k.numbers, kit.numbers, copyColors), config: { ...k.config, ...Object.fromEntries(NUMBER_KEYS.filter((x) => kit.config[x] !== undefined).map((x) => [x, kit.config[x]])) } })) }))
              }}>Números, nomes e fontes → todos</button>
            </div>
          </>
        )}
      </Section>
      <Section fixed group={tab} title="Partilhar">
        <div className="btn-row">
          <button className="btn small" title="Grava os equipamentos que escolheres, com tudo o que usam (camadas, cores, números, patrocinadores, emblema, marca e imagens), num único ficheiro .kitlab" onClick={exportKitlabNow}>Exportar .kitlab…</button>
          <button className="btn small" title="Grava a textura deste kit (2D) num ficheiro PNG" onClick={exportPng}>Exportar textura .png</button>
        </div>
      </Section>
      <Section fixed group={tab} title="Imagem de referência">
        <ReferencePanel />
      </Section>
      {modal === 'auto' && <AutoModal ctx={ctx} onClose={() => setModal(null)} />}
      {modal === 'file' && <ImportFileModal ctx={ctx} onClose={() => setModal(null)} />}
      {modal === 'app' && <CopyAppModal ctx={ctx} onClose={() => setModal(null)} />}
      {modal === 'same' && <CopySameModal ctx={ctx} copyFrom={copyFrom} onClose={() => setModal(null)} />}
      {modal === 'save' && <SaveTemplateModal ctx={ctx} onClose={() => setModal(null)} />}
    </>
  )
})
