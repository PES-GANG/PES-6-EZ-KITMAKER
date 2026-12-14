import { memo } from 'react'
import type { KitDesign, FabricLayer } from '../../model/design'
import { solid, fillMain, FABRIC_CUFF, HEM_STITCH, RAGLAN_DEFAULT } from '../../model/design'
import { raglanBend, maskable } from '../../compositor/compose'
import { FABRICS, LAYER_FABRICS } from '../../compositor/fabric'
import { type CamView } from '../../three/KitViewer'
import { type IconName } from '../icons'
import { Row, ColorInput, Slider, Select, Sub } from '../common'
import { FillRow } from '../FillInput'
import { ThumbButton } from '../Picker'
import { kitPreview3d, collarPreview, shirtModelPreview } from '../../previews'
import { SHIRT_MODELS, CUFF_STYLES, PATTERN_LISTS } from './consts'
import { layerLabel } from './helpers'
import { RecolorRows } from './RecolorRows'
import { TextureRow, Toggle, ZonePicker, StitchEditor, Chip } from './parts'
import type { TabCtx } from './ctx'
import { stripLogos } from './helpers'
import { LayerList, type ListProps } from './LayerList'

export const ShirtTab = memo(function ShirtTab({ ctx, partPal, smallTex, collarKey, setTexPick, setCollarShape, listProps }: {
  ctx: TabCtx; partPal: Record<string, string[]>; smallTex: OffscreenCanvas | null; collarKey: string
  setTexPick: (p: { kind: 'patterns' | 'graphics'; part: 'torso' | 'shorts' | 'socks'; category?: string; replace?: string } | null) => void
  setCollarShape: (s: string) => void; listProps: ListProps
}): JSX.Element {
  const { kit, assets, up, setFly, cfg, setCfg, setFill } = ctx
  const F = kit.fills ?? {}
  const baseBody = (<>
        <ThumbButton label={SHIRT_MODELS.find((m) => m[0] === cfg('ShirtModel', 144))?.[1] ?? 'Modelo'} onClick={() => setFly({ kind: 'shirtModel' })}
          load={() => shirtModelPreview(cfg('ShirtModel', 144), fillMain(F.shirt, kit.colors.shirt))} deps={[kit.config.ShirtModel, F.shirt, kit.colors.shirt]} />
        <Row label="Justa ao corpo"><Select value={String(cfg('TightKit', 1))} options={[['1', 'Sim'], ['0', 'Não']]} onChange={(v) => setCfg('TightKit', Number(v))} /></Row>
        <Row label="Mangas compridas"><Select value={String(cfg('LongSleevesType', 62))} options={[['62', 'Normal + segunda pele'], ['187', 'Só segunda pele']]} onChange={(v) => setCfg('LongSleevesType', Number(v))} /></Row>
        <label className="check" title="Sem isto a cor é a das mangas"><input type="checkbox" checked={!!kit.config.UndershirtColor} onChange={(e) => setCfg('UndershirtColor', e.target.checked ? kit.colors.sleeves : '')} /> Escolher a cor da segunda pele</label>
        {!!kit.config.UndershirtColor && <Row label="Cor da segunda pele"><ColorInput value={String(kit.config.UndershirtColor)} onChange={(v) => setCfg('UndershirtColor', v)} /></Row>}
        <Row label="Padrão da camisola"><Select value={String(cfg('ShirtPattern', 1))} options={[0, 1, 2, 3, 4, 5, 6].map((n) => [String(n), String(n)] as [string, string])} onChange={(v) => setCfg('ShirtPattern', Number(v))} /></Row>
        <div className="muted small">Valor ShirtPattern do Sider (0 a 6). Não aparece na pré-visualização: vê o efeito no jogo.</div>
        <Row label="Mangas curtas"><Select value={String(cfg('ShortSleevesModel', 1))} options={[['1', 'Normal'], ['2', 'Kappa']]} onChange={(v) => setCfg('ShortSleevesModel', Number(v))} /></Row>
        {kit.base.kind === 'template' ? <FillRow label="Cor base" value={F.shirt ?? solid(kit.colors.shirt)} onChange={(f) => setFill('shirt', f)} /> : <RecolorRows ctx={ctx} group="shirt" partPal={partPal} />}
        <Row label="Cor secundária"><ColorInput value={kit.colors.shirt2} onChange={(v) => up((k) => ({ ...k, colors: { ...k.colors, shirt2: v } }))} /></Row>
      </>)

  const collarBody = (<>
        <ThumbButton label={`Gola ${kit.config.Collar ?? 66}`} onClick={() => { setCollarShape(''); setFly({ kind: 'collar' }) }}
          load={() => collarPreview(cfg('Collar', 66), smallTex, collarKey)} deps={[kit.config.Collar, collarKey, !!smallTex]} />
        <ThumbButton label={`Gola de inverno ${kit.config.WinterCollar ?? kit.config.Collar ?? 66}`} onClick={() => { setCollarShape(''); setFly({ kind: 'collar', winter: true }) }}
          load={() => collarPreview(cfg('WinterCollar', cfg('Collar', 66)), smallTex, collarKey)} deps={[kit.config.WinterCollar, kit.config.Collar, collarKey, !!smallTex]} />
        <div className="muted small">A gola de inverno é a das mangas compridas; segue a gola normal até a mudares aqui.</div>
        {kit.base.kind === 'template' ? (() => {
          const cs = kit.collar ?? { style: 'solid' as const, c1: kit.colors.collar, c2: '#ffffff', c3: '#000000' }
          const setC = (patch: Partial<typeof cs>): void => up((k) => ({ ...k, collar: { ...cs, ...k.collar, ...patch } }))
          return (
            <>
              <Row label="Cor"><ColorInput value={cs.c1} onChange={(c1) => { setC({ c1, style: 'solid' }); up((k) => ({ ...k, colors: { ...k.colors, collar: c1 } })) }} /></Row>
              <div className="muted small">Os designs da gola (riscas, V, rebordos…) são camadas: Adicionar camada → Designs → Gola.</div>
            </>
          )
        })() : <div className="muted small">Num kit importado as cores da gola vêm da imagem (usa as cores detetadas em "Modelo").</div>}
      </>)

  const rg = kit.raglan

  const setRg = (patch: Partial<NonNullable<KitDesign['raglan']>>): void => up((k) => ({ ...k, raglan: { ...k.raglan, ...patch } }))

  const setTrim = (patch: Partial<NonNullable<KitDesign['sleeveTrim']>>): void => up((k) => ({ ...k, sleeveTrim: { ...k.sleeveTrim!, ...patch } }))

  const sleevesBody = (<>
        {kit.base.kind === 'template' && <FillRow label="Cor" value={F.sleeves ?? solid(kit.colors.sleeves)} onChange={(f) => setFill('sleeves', f)} />}
        {kit.base.kind === 'template' && <Row label="Mangas"><Select value={rg ? 'with' : 'without'} options={[['without', 'Mangas sem ombros'], ['with', 'Mangas com ombros']]} onChange={(v) => up((k) => ({ ...k, raglan: v === 'with' ? { ...RAGLAN_DEFAULT } : undefined }))} /></Row>}
        {rg && (
          <>
            <Row label="Curva"><Slider value={raglanBend(rg)} min={-140} max={140} snaps={[0]} onChange={(bend) => setRg({ bend, curve: undefined })} /></Row>
            <Row label="Ângulo"><Slider value={rg.sharp ?? 0} min={0} max={100} onChange={(sharp) => setRg({ sharp: sharp || undefined })} /></Row>
            <Sub id="raglan-adv" title="Avançado: braço e pescoço">
            <Row label="Braço X"><Slider value={rg.armX ?? 0} min={-100} max={100} snaps={[0]} onChange={(armX) => setRg({ armX: armX || undefined })} /></Row>
            <Row label="Braço Y"><Slider value={rg.arm ?? 0} min={-200} max={200} snaps={[0]} onChange={(arm) => setRg({ arm: arm || undefined })} /></Row>
            <Row label="Pescoço (Frente) X"><Slider value={rg.neck ?? 0} min={-150} max={400} snaps={[0]} onChange={(neck) => setRg({ neck: neck || undefined })} /></Row>
            <Row label="Pescoço (Frente) Y"><Slider value={rg.down ?? 0} min={0} max={800} onChange={(down) => setRg({ down: down || undefined })} /></Row>
            <Row label="Pescoço (Costas) X"><Slider value={rg.neckB ?? rg.neck ?? 0} min={-150} max={400} snaps={[0]} onChange={(neckB) => setRg({ neckB })} /></Row>
            <Row label="Pescoço (Costas) Y"><Slider value={rg.downB ?? rg.down ?? 0} min={0} max={800} onChange={(downB) => setRg({ downB })} /></Row>
            </Sub>
          </>
        )}
        {kit.base.kind === 'template' && <StitchEditor value={kit.sleeveStitch} onChange={(sleeveStitch) => up((k) => ({ ...k, sleeveStitch }))} />}
        {kit.base.kind === 'template' && (
          <Sub id="sleeve-design" title="Design" open>
            <Toggle on={!!kit.sleeveTrim} label="Rebordo na linha das mangas" onChange={(v) => up((k) => ({ ...k, sleeveTrim: v ? { color: kit.colors.collar, width: 14 } : undefined }))} />
            {kit.sleeveTrim && (
              <>
                <Row label="Cor do rebordo"><ColorInput value={kit.sleeveTrim.color} onChange={(color) => setTrim({ color })} /></Row>
                <Row label="Espessura"><Slider value={kit.sleeveTrim.width} min={2} max={60} onChange={(width) => setTrim({ width })} /></Row>
                <div className="chips">
                  <Chip on={!!kit.sleeveTrim.noFront} label="Ocultar no peito" onChange={(v) => setTrim({ noFront: v || undefined })} />
                  <Chip on={!!kit.sleeveTrim.noBack} label="Ocultar nas costas" onChange={(v) => setTrim({ noBack: v || undefined })} />
                </div>
              </>
            )}
          </Sub>
        )}
        {kit.base.kind === 'template' && (rg || kit.sleevePattern.id !== 'none') && (
          <>
            <Row label="Máscara">
              <Select value={kit.sleevePattern.maskLayer ?? ''} options={[['', '—'], ...kit.layers.filter((x) => maskable(x) && (x.part === 'torso' || x.part === 'shirt')).map((x) => [x.id, layerLabel(x)] as [string, string])]} onChange={(maskLayer) => up((k) => ({ ...k, sleevePattern: { ...k.sleevePattern, maskLayer: maskLayer || undefined } }))} />
              {kit.sleevePattern.maskLayer && <label className="check"><input type="checkbox" checked={!!kit.sleevePattern.maskInvert} onChange={(e) => up((k) => ({ ...k, sleevePattern: { ...k.sleevePattern, maskInvert: e.target.checked || undefined } }))} /> Inverter</label>}
            </Row>
            <div className="muted small">{kit.sleeveAfter === undefined ? 'Arrasta a linha "Mangas" para a pôr entre as camadas.' : kit.sleeveAfter === '' ? 'Por baixo de todas as camadas.' : 'Por cima de: ' + layerLabel(kit.layers.find((x) => x.id === kit.sleeveAfter))}
              {kit.sleeveAfter !== undefined && <button className="btn tiny ghost" onClick={() => up((k) => ({ ...k, sleeveAfter: undefined }))}>Repor</button>}</div>
          </>
        )}
        {kit.base.kind === 'template' && kit.sleevePattern.id !== 'none' && (
          <div className="muted small">Este kit tem um design antigo nas mangas ({PATTERN_LISTS.sleeves.find((x) => x[0] === kit.sleevePattern.id)?.[1]}). Para riscas nas mangas usa uma camada de Designs com "Mostrar em: Mangas".
            <button className="btn tiny ghost" onClick={() => up((k) => ({ ...k, sleevePattern: { ...k.sleevePattern, id: 'none' } }))}>Remover</button></div>
        )}
      </>)

  const cuffsBody = (<>
        {kit.base.kind === 'template' && (
          <>
                        <ThumbButton label={'Punho · ' + (CUFF_STYLES.find((c) => c[0] === kit.cuffs?.style)?.[1] ?? '')} onClick={() => setTexPick({ kind: 'graphics', part: 'torso', category: 'Punhos' })}
              load={() => kitPreview3d({ ...stripLogos(kit), layers: [] }, assets, 'torso', 'cuff:' + JSON.stringify([kit.cuffs, kit.colors, kit.fills]))} deps={[JSON.stringify(kit.cuffs), kit.colors.shirt]} />
            <button className="btn small ghost" onClick={() => up((k) => ({ ...k, cuffs: { ...k.cuffs!, style: 'none' } }))}>Tirar os punhos</button>
            {kit.cuffs?.style !== 'none' && (
              <>
                <Row label="Cor"><ColorInput value={kit.cuffs?.c1 ?? kit.colors.cuffs} onChange={(c1) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, c1 }, colors: { ...k.colors, cuffs: c1 } }))} /></Row>
                {kit.cuffs?.style !== 'solid' && <Row label="Cor 2"><ColorInput value={kit.cuffs?.c2 ?? '#ffffff'} onChange={(c2) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, c2 } }))} /></Row>}
                <Row label="Largura do punho"><Slider value={kit.cuffs?.width ?? 60} min={10} max={160} onChange={(width) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, width } }))} /></Row>
                {kit.cuffs && kit.cuffs.style !== 'solid' && (() => {
                  const cf = kit.cuffs, w = cf.width, n = cf.style === 'stripes3' ? 3 : 2
                  const sw = cf.stripeW ?? (cf.style === 'tipped' ? 10 : n === 3 ? 7 : 8)
                  const setC = (patch: Partial<typeof cf>): void => up((k) => ({ ...k, cuffs: { ...k.cuffs!, ...patch } }))
                  return (
                    <>
                      <Row label={cf.style === 'tipped' ? 'Largura do rebordo' : 'Largura de cada risca'}><Slider value={sw} min={1} max={80} onChange={(stripeW) => setC({ stripeW })} /></Row>
                      {cf.style !== 'tipped' && <Row label="Espaçamento"><Slider value={Math.round(cf.gap ?? (n === 3 ? w * 0.25 - sw : w * 0.35 - sw))} min={0} max={120} onChange={(gap) => setC({ gap })} /></Row>}
                      <Row label={cf.style === 'tipped' ? 'Distância da ponta' : 'Distância da ponta (1.ª risca)'}><Slider value={Math.round(cf.offset ?? (cf.style === 'tipped' ? 0 : n === 3 ? w * 0.2 : w * 0.25))} min={0} max={160} onChange={(offset) => setC({ offset })} /></Row>
                      <button className="btn tiny ghost" onClick={() => setC({ stripeW: undefined, gap: undefined, offset: undefined })}>Repor riscas</button>
                    </>
                  )
                })()}
                <StitchEditor value={kit.cuffs?.stitch} onChange={(stitch) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, stitch } }))} />
                <TextureRow label="Tecido" defaults={FABRIC_CUFF} list={LAYER_FABRICS} value={kit.cuffs?.fabric} onChange={(fabric) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, fabric } }))}
                  slots={kit.cuffs?.style !== 'solid' ? { names: ['Cor 1', 'Cor 2'], value: kit.cuffs?.fabricSlots, onChange: (fabricSlots) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, fabricSlots } })) } : undefined} />
              </>
            )}
          </>
        )}
      </>)

  const fabricBody = (<>
        <Row label="Brilho do tecido"><Slider value={kit.shine ?? 0} min={0} max={100} onChange={(shine) => up((k) => ({ ...k, shine: shine || undefined }))} /></Row>
        <div className="muted small">Brilho só na pré-visualização 3D (0 = mate, 100 = brilhante). Cada camada pode ter o seu em "Brilho próprio".</div>
        <TextureRow label="Tecido" list={LAYER_FABRICS} value={kit.fabric ?? undefined} defaults={{ scale: 48, opacity: 0.31 }} onChange={(fabric) => up((k) => ({ ...k, fabric: fabric ?? null }))} />
        {kit.fabric && <Toggle on={kit.fabricShorts !== false} label="Também nos calções" onChange={(v) => up((k) => ({ ...k, fabricShorts: v ? undefined : false }))} />}
        <div className="muted small">O tecido do kit cobre tudo (em luz suave), menos as meias (têm o seu), e as camadas e logótipos com brilho próprio.</div>
        <StitchEditor label="Costura da bainha" def={HEM_STITCH} value={kit.hemStitch ?? undefined} onChange={(hemStitch) => up((k) => ({ ...k, hemStitch: hemStitch ?? null }))} />
        {(kit.fabrics ?? []).some((f) => f.visible) && <div className="muted small">Tecidos e costuras de versões anteriores deste kit:</div>}
        {(kit.fabrics ?? []).filter((f) => f.visible).map((f) => {
          const ch = (patch: Partial<FabricLayer>): void => up((k) => ({ ...k, fabrics: (k.fabrics ?? []).map((x) => (x.id === f.id ? { ...x, ...patch } : x)) }))
          const isAsset = f.source.startsWith('asset:')
          return (
            <div key={f.id} className="layer">
              <div className="layer-head">
                <input type="checkbox" checked={f.visible} onChange={(e) => ch({ visible: e.target.checked })} />
                <b>{isAsset ? assets[f.source.slice(6)]?.name ?? 'PNG' : FABRICS.find((x) => x[0] === f.source)?.[1]}</b>
                <span className="grow" />
                {!isAsset && <button className="btn tiny" onClick={() => setFly({ kind: 'fabric', id: f.id })}>Trocar ▸</button>}
                <button className="btn tiny ghost" onClick={() => up((k) => ({ ...k, fabrics: (k.fabrics ?? []).filter((x) => x.id !== f.id) }))}>✕</button>
              </div>
              {f.visible && (
                <div className="layer-body">
                  <ZonePicker value={f.source === 'seams' && !f.v2 ? [...f.zones, 'shorts', 'socks'] : f.zones} onChange={(zones) => ch({ zones, v2: true })} />
                  <Row label="Intensidade"><Slider value={Math.round(f.opacity * 100)} min={0} max={100} onChange={(v) => ch({ opacity: v / 100 })} /></Row>
                  {f.source !== 'seams' && <Row label="Escala"><Slider value={f.scale} min={25} max={400} onChange={(scale) => ch({ scale })} /></Row>}
                  <Row label="Mistura"><Select value={f.blend as string} options={[['soft-light', 'Luz suave'], ['multiply', 'Multiplicar'], ['overlay', 'Sobrepor'], ['screen', 'Clarear']]} onChange={(b) => ch({ blend: b as GlobalCompositeOperation })} /></Row>
                </div>
              )}
            </div>
          )
        })}
      </>)

  return (
    <>
      <div className="layers-panel"><LayerList ctx={ctx} part="torso" {...listProps} fixed={[
          { id: 'sleeves', label: 'Mangas', icon: 'sleeves', color: fillMain(F.sleeves, kit.colors.sleeves), setColor: (c) => setFill('sleeves', solid(c)), body: sleevesBody, cam: 'front', movable: kit.base.kind === 'template', mask: kit.sleevePattern.maskLayer ? layerLabel(kit.layers.find((x) => x.id === kit.sleevePattern.maskLayer)) : undefined },
          ...(kit.base.kind === 'template' && kit.cuffs && kit.cuffs.style !== 'none' ? [{ id: 'cuffs', label: 'Punhos', icon: 'sleeves' as IconName, color: kit.cuffs.c1, setColor: (c1: string) => up((k) => ({ ...k, cuffs: { ...k.cuffs!, c1 }, colors: { ...k.colors, cuffs: c1 } })), body: cuffsBody, cam: 'sleeve' as CamView }] : []),
          { id: 'collar', label: `Gola ${kit.config.Collar ?? 66}`, icon: 'collar', color: kit.collar?.c1 ?? kit.colors.collar, setColor: (c1) => up((k) => ({ ...k, collar: { ...k.collar!, c1 }, colors: { ...k.colors, collar: c1 } })), body: collarBody, cam: 'collar' },
          { id: 'base', label: 'Base', icon: 'base', color: fillMain(F.shirt, kit.colors.shirt), setColor: (c) => setFill('shirt', solid(c)), body: baseBody },
          { id: 'fabric', label: 'Tecido e costuras', icon: 'fabric', body: fabricBody }
        ]} /></div>

    </>
  )
})
