import { memo } from 'react'
import { askConfirm } from '../dialogs'
import type { TextPlacement, OverlayLayer, KitDesign } from '../../model/design'
import { PANEL_STYLES, contrastOn, solid, fillMain, normalizeGroups, FABRIC_COLLAR, FABRIC_SLEEVE, groupColors, swapGroupColor, resolveGroups } from '../../model/design'
import { TORSO_PATTERNS, SHORTS_PATTERNS, TEXTURES, STROKES } from '../../compositor/patterns'
import { COLLAR_DESIGNS, collarParams, collarDefaults, maskable } from '../../compositor/compose'
import { LAYER_FABRICS, EMBROIDERIES } from '../../compositor/fabric'
import { loadAsset, imgW, imgH } from '../../compositor/images'
import { DESIGNS, designDef, dp } from '../../compositor/designs'
import { Swatch } from '../ColorPicker'
import { vectorizeMask, vectorLayerFrom } from '../../analyze'
import { Row, ColorInput, Slider, Select, AssetPicker, Sub } from '../common'
import { FillRow } from '../FillInput'
import { ThumbButton } from '../Picker'
import { patternPreview, texturePreview } from '../../previews'
import { SHAPES, STRIPED, ZONES, TEXT_PLACEMENTS, FRONT_Y, ROT_SNAPS } from './consts'
import { layerLabel, panelLabel } from './helpers'
import { TextureRow, EMB_DEFAULTS, FontPicker, Chip, Toggle, BlendSelect, StitchEditor } from './parts'
import type { TabCtx } from './ctx'

export const LayerEditor = memo(function LayerEditor({ ctx, L, part, setTexPick, setVecEdit, pv3 }: { ctx: TabCtx; L: OverlayLayer; part: 'torso' | 'shorts' | 'socks'; setTexPick: (p: { kind: 'patterns' | 'graphics'; part: 'torso' | 'shorts' | 'socks'; category?: string; replace?: string } | null) => void; setVecEdit: (id: string | null) => void; pv3: (L: OverlayLayer, P: 'torso' | 'shorts' | 'socks' | 'cuff' | 'side' | 'shoulder', key: string, base?: KitDesign) => Promise<string> }): JSX.Element {
  const { kit, assets, up, notify, addAsset, go, setFly, at, setLayer } = ctx
    const ch = (patch: Partial<OverlayLayer>): void => setLayer(L.id, (x) => ({ ...x, ...patch }))
    const free = L.kind === 'text' || L.kind === 'image'
    // back to the defaults: everything about placement and look, keeping what the layer is (design, colours, zones…)
    const resetLayer = (): void => ch({
      zoom: undefined, sx: undefined, sy: undefined, rotation: 0, dx: 0, dy: 0, flipX: undefined, flipImgX: undefined, flipImgY: undefined, mirrorCenter: undefined, mirrorBack: undefined,
      warp: undefined, blur: undefined, opacity: 1, blend: undefined, shine: undefined, stitch: undefined, shortOnly: undefined,
      ...(L.kind === 'text' ? { x: 1024, y: 1350 } : L.kind === 'image' && L.fit !== 'part' && L.fit !== 'tile' ? { x: 1024, y: 1300 } : {}),
      ...(L.kind === 'design' ? { p: {} } : {})
    })
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const randomize = (): void => {
      const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)]
      const c = kit.colors
      const color = pick([c.shirt2, c.shirt3, c.collar, c.cuffs, '#ffffff', '#111111'].filter((x) => x && x !== c.shirt))
      const patch: Partial<OverlayLayer> = { color, fill: undefined, rotation: pick([0, 0, 0, 15, -15, 45, -45, 90]) }
      if (L.kind === 'pattern') Object.assign(patch, { pattern: pick(TORSO_PATTERNS.filter((t) => t[0] !== 'none'))[0], count: 1 + Math.floor(Math.random() * 8), width: 15 + Math.floor(Math.random() * 60), stripeW: undefined })
      if (L.kind === 'texture') Object.assign(patch, { pattern: pick(TEXTURES)[0], scale: 40 + Math.floor(Math.random() * 160) })
      if (L.kind === 'design') {
        const d = pick(DESIGNS)
        const pal = [c.shirt2, c.shirt3, c.collar, '#ffffff', '#111111'].filter((x) => x && x !== c.shirt)
        Object.assign(patch, { design: d.id, p: {}, colors: Array.from({ length: Math.max(1, d.colors) }, () => pick(pal)), stops: d.stops ? [{ c: pick(pal), at: 0 }, { c: c.shirt, at: 100 }] : L.stops })
      }
      ch(patch)
    }
    const sameList = (x: OverlayLayer): boolean => x.part === L.part || (part === 'torso' && ['torso', 'shirt', 'sleeves'].includes(x.part))
    const shineRow = (
      <Row label="Brilho próprio">
        <label className="check" title="Só na pré-visualização 3D: o jogo usa o seu próprio material"><input type="checkbox" checked={L.shine != null} onChange={(e) => ch({ shine: e.target.checked ? 70 : undefined })} /> {L.shine == null ? 'Igual ao tecido da camisola' : ''}</label>
        {L.shine != null && <Slider value={L.shine} min={0} max={100} onChange={(shine) => ch({ shine })} />}
      </Row>
    )
    // stitching along the edge of the layer's shape (or of everything a group draws)
    const stitchRow = <StitchEditor value={L.stitch} onChange={(stitch) => ch({ stitch })} />
    // fabric ("Tecido") over the layer; collars choose which of their colours get it; images / text also get embroidery
    const fabricRow = (
      <TextureRow label="Tecido" list={LAYER_FABRICS} value={L.fabric} onChange={(fabric) => ch({ fabric })} defaults={L.kind === 'collar' ? FABRIC_COLLAR : (L.zones ?? []).length === 1 && L.zones![0] === 'sleeves' ? FABRIC_SLEEVE : undefined}
        slots={L.kind === 'collar' ? { names: ['Cor 1', 'Cor 2', 'Cor 3'].slice(0, (COLLAR_DESIGNS.find((x) => x[0] === L.collarStyle) ?? COLLAR_DESIGNS[0])[2]), value: L.fabricSlots, onChange: (fabricSlots) => ch({ fabricSlots }) } : undefined} />
    )
    const embroRow = L.kind === 'image' || L.kind === 'text' ? <TextureRow label="Bordado" list={EMBROIDERIES} defaults={EMB_DEFAULTS} value={L.embroidery} onChange={(embroidery) => ch({ embroidery })} /> : null
    // designs (base designs, shapes, panels, graphics): one card, 3D preview of this layer, opens the Designs panel to swap it
    const designCard = (label: string): JSX.Element => (
      <ThumbButton label={label} onClick={() => setTexPick({ kind: 'graphics', part, replace: L.id })}
        load={() => pv3({ ...L, id: 'pv', visible: true, opacity: 1, group: undefined, maskLayer: undefined, stitch: undefined }, part, 'card:' + JSON.stringify(L))} deps={[JSON.stringify(L), kit.colors.shirt, kit.config.Collar]} />
    )
    const groupRow = L.kind === 'group' ? null : (
      <Row label="Grupo"><Select value={L.group ?? ''} options={[['', 'Nenhum'], ...kit.layers.filter((g) => g.kind === 'group' && sameList(g)).map((g) => [g.id, layerLabel(g)] as [string, string])]}
        onChange={(g) => up((k) => ({ ...k, layers: normalizeGroups(k.layers.map((x) => (x.id === L.id ? { ...x, group: g || undefined } : x))) }))} /></Row>
    )
    // shared by the pen (freeform) and panel layers
    const maskRowOf = (mine: OverlayLayer[]): JSX.Element => (
      <Row label="Máscara">
        <Select value={L.maskLayer ?? ''} options={[['', 'Nenhuma'], ...(part === 'torso' ? [['__sleeves', 'Só nas mangas'] as [string, string]] : []), ...mine.map((x) => [x.id, 'Só onde está: ' + layerLabel(x)] as [string, string])]} onChange={(maskLayer) => ch({ maskLayer: maskLayer || undefined })} />
        {L.maskLayer && <label className="check"><input type="checkbox" checked={!!L.maskInvert} onChange={(e) => ch({ maskInvert: e.target.checked })} /> Inverter</label>}
      </Row>
    )
    const finishRows = (
      <>
        <Row label="Modo de mistura"><BlendSelect value={(L.blend ?? 'source-over') as string} onChange={(b) => ch({ blend: b as GlobalCompositeOperation })} /></Row>
        <Row label="Opacidade"><Slider value={Math.round(L.opacity * 100)} min={0} max={100} onChange={(o) => ch({ opacity: o / 100 })} /></Row>
        <Row label="Desfoque"><Slider value={L.blur ?? 0} min={0} max={100} onChange={(blur) => ch({ blur: blur || undefined })} /></Row>
        {stitchRow}
        {fabricRow}
        {shineRow}
      </>
    )
    if (L.kind === 'group') {
      const members = kit.layers.filter((x) => x.group === L.id)
      const gcols = groupColors(kit.layers, L.id)
      const offMaxG = members.some((m) => (m.zones ?? []).includes('sleeves')) ? 2000 : 500
      return (
        <div className="layer-body pm">
          <Row label="Nome"><input value={L.name ?? ''} placeholder="Grupo" onChange={(e) => ch({ name: e.target.value || undefined })} /></Row>
          <div className="muted small">{members.length ? `${members.length} camada(s). Para pôr outra camada no grupo, arrasta-a para o grupo ou abre-a e escolhe o grupo.` : 'Grupo vazio: arrasta camadas para cima do grupo.'}</div>
          <div className="pm-sep" />
          {gcols.length > 0 && (
            <Row label="Cores do grupo">
              <span className="sw-row">{gcols.map((c) => <Swatch key={c} value={c} title={'Trocar ' + c + ' em todas as camadas do grupo'} onChange={(v) => up((k) => ({ ...k, layers: swapGroupColor(k.layers, L.id, c, v) }))} />)}</span>
            </Row>
          )}
          <div className="pm-sep" />
          <Row label="Deslocamento (x)"><Slider value={L.dx ?? 0} min={-offMaxG} max={offMaxG} snaps={[0]} onChange={(dx) => ch({ dx: dx || undefined })} /></Row>
          <Row label="Deslocamento (y)"><Slider value={-(L.dy ?? 0)} min={-offMaxG} max={offMaxG} snaps={[0]} onChange={(y) => ch({ dy: -y || undefined })} /></Row>
          <Row label="Tamanho"><Slider value={L.zoom ?? 100} min={10} max={800} onChange={(zoom) => ch({ zoom: zoom === 100 ? undefined : zoom })} /></Row>
          <Row label="Rotação"><Slider value={L.rotation ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(rotation) => ch({ rotation: rotation || undefined })} /></Row>
          <div className="muted small">Aplicados por cima dos valores de cada camada (os painéis e as golas seguem as costuras e não se mexem).</div>
          <div className="pm-sep" />
          <Row label="Modo de mistura"><BlendSelect value={(L.blend ?? 'source-over') as string} onChange={(b) => ch({ blend: b === 'source-over' ? undefined : b as GlobalCompositeOperation })} /></Row>
          <Row label="Opacidade"><Slider value={Math.round(L.opacity * 100)} min={0} max={100} onChange={(o) => ch({ opacity: o / 100 })} /></Row>
          {stitchRow}
          {fabricRow}
          {shineRow}
          <div className="muted small">O brilho do grupo, quando ligado, vale para todas as camadas dele.</div>
          <div className="pm-sep" />
          <div className="btn-row">
            <button className="btn small" onClick={() => ch({ dx: undefined, dy: undefined, zoom: undefined, rotation: undefined, blend: undefined, shine: undefined, opacity: 1, stitch: undefined })}>Repor valores por defeito</button>
            <button className="btn small" title="As camadas ficam com o deslocamento, tamanho e rotação do grupo e saem dele" onClick={() => up((k) => {
              const resolved = new Map(resolveGroups(k.layers).map((x) => [x.id, x]))
              return { ...k, layers: k.layers.filter((x) => x.id !== L.id).map((x) => (x.group === L.id ? { ...(resolved.get(x.id) ?? x), visible: x.visible, opacity: x.opacity * L.opacity, group: undefined } : x)) }
            })}>Desagrupar</button>
          </div>
        </div>
      )
    }
    if (L.kind === 'freeform') {
      const strokes = L.strokes ?? []
      const mine = kit.layers.filter((x) => x.id !== L.id && maskable(x) && !(x.kind === 'group' && x.id === L.group) && sameList(x))
      return (
        <div className="layer-body pm">
          <Row label="Nome"><input value={L.name ?? ''} placeholder="Caneta" onChange={(e) => ch({ name: e.target.value || undefined })} /></Row>
          {groupRow}
          {maskRowOf(mine)}
          <div className="pm-sep" />
          <FillRow label="Cor" value={L.fill ?? solid(L.color)} onChange={(f) => ch({ fill: f.kind === 'solid' ? undefined : f, color: fillMain(f, L.color) })} />
          <Row label="Espessura"><Slider value={L.size ?? 24} min={2} max={300} onChange={(size) => ch({ size })} /></Row>
          <div className="btn-row">
            <button className="btn small" disabled={!strokes.length} onClick={() => ch({ strokes: strokes.slice(0, -1) })}>Apagar último traço</button>
            <button className="btn small" disabled={!strokes.length} onClick={async () => { if (await askConfirm('Apagar todo o desenho desta camada?', { ok: 'Apagar', danger: true })) ch({ strokes: [] }) }}>Limpar desenho</button>
            <span className="muted small">{strokes.length} traço(s)</span>
          </div>
          <div className="pm-sep" />
          <label className="check"><input type="checkbox" checked={!!L.mirrorCenter} onChange={(e) => ch({ mirrorCenter: e.target.checked || undefined })} /> Simetria (esquerda ↔ direita)</label>
          <div className="pm-sep" />
          <Row label="Rotação"><Slider value={L.rotation ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(rotation) => ch({ rotation: rotation || undefined })} /></Row>
          <div className="pm-sep" />
          {finishRows}
          <div className="pm-sep" />
          <button className="btn small" onClick={resetLayer}>Repor valores por defeito</button>
        </div>
      )
    }
    if (L.kind === 'collar') {
      const def = COLLAR_DESIGNS.find((x) => x[0] === L.collarStyle) ?? COLLAR_DESIGNS[0]
      const cols = [0, 1, 2].map((i) => L.colors?.[i] ?? [L.color, contrastOn(L.color), kit.colors.shirt2][i])
      return (
        <div className="layer-body">
          <Row label="Nome"><input value={L.name ?? ''} placeholder={layerLabel({ ...L, name: undefined })} onChange={(e) => ch({ name: e.target.value || undefined })} /></Row>
          {groupRow}
          {designCard('Gola · ' + def[1])}
          <Row label={def[2] > 1 ? 'Cores' : 'Cor'}>
            <span className="sw-row">{cols.slice(0, def[2]).map((c, i) => <Swatch key={i} value={c} title={'Cor ' + (i + 1)} onChange={(v) => { const n = [...cols]; n[i] = v; ch({ colors: n, color: n[0] }) }} />)}</span>
          </Row>
          {L.collarStyle && (() => {
            const st = L.collarStyle
            const P = { ...collarDefaults(st, L.width), ...(L.p ?? {}) }
            const setP = (k: string, v: number | string): void => ch({ p: { ...(L.p ?? {}), [k]: v } })
            return (
              <>
                {collarParams(st).map((pm) => pm.options
                  ? <Row key={pm.key} label={pm.label}><Select value={String(P[pm.key])} options={pm.options} onChange={(v) => setP(pm.key, v)} /></Row>
                  : <Row key={pm.key} label={pm.label}><Slider value={Number(P[pm.key] ?? 0)} min={pm.min ?? 0} max={pm.max ?? 100} onChange={(v) => setP(pm.key, v)} /></Row>)}
                {collarParams(st).length > 0 && <button className="btn tiny ghost" onClick={() => ch({ p: undefined })}>Repor medidas</button>}
              </>
            )
          })()}
          {stitchRow}
          {fabricRow}
        </div>
      )
    }
    if (L.kind === 'panel') {
      const mine = kit.layers.filter((x) => x.id !== L.id && maskable(x) && !(x.kind === 'group' && x.id === L.group) && (x.part === L.part || (part === 'torso' && (x.part === 'shirt' || x.part === 'torso'))))
      const two = (PANEL_STYLES.find((x) => x[0] === (L.pstyle ?? 'solid'))?.[2] ?? 1) > 1
      return (
        <div className="layer-body pm">
          <Row label="Nome"><input value={L.name ?? ''} placeholder={layerLabel({ ...L, name: undefined })} onChange={(e) => ch({ name: e.target.value || undefined })} /></Row>
          {groupRow}
          {maskRowOf(mine)}
          <div className="pm-sep" />
          {designCard(panelLabel(L))}
          <Row label={two ? 'Cores' : 'Cor'}>
            <span className="sw-row">
              <Swatch value={fillMain(L.fill, L.color)} title="Cor 1" onChange={(color) => ch({ color, fill: undefined })} />
              {two && <Swatch value={L.colors?.[1] ?? contrastOn(fillMain(L.fill, L.color))} title="Cor 2" onChange={(c) => ch({ colors: [L.color, c] })} />}
            </span>
          </Row>
          <Row label="Largura"><Slider value={L.size ?? 60} min={4} max={L.panel === 'sockFold' ? 300 : 400} onChange={(size) => ch({ size })} /></Row>
          {(L.pstyle === 'stripes' || L.pstyle === 'stripes2c') && <Row label="Riscas"><Slider value={L.pcount ?? 3} min={1} max={12} onChange={(pcount) => ch({ pcount })} /></Row>}
          {(L.pstyle === 'stripes' || L.pstyle === 'stripes2c') && <Row label="Largura de cada risca"><Slider value={L.stripeW ?? 0} min={0} max={200} onChange={(stripeW) => ch({ stripeW: stripeW || undefined })} /></Row>}
          {(L.pstyle === 'stripes' || L.pstyle === 'stripes2c') && !L.stripeW && <div className="muted small">Largura de cada risca 0 = as riscas repartem a largura do painel.</div>}
          {L.pstyle && L.pstyle !== 'solid' && L.pstyle !== 'twoTone' && <Row label={L.pstyle === 'border' ? 'Rebordo' : L.pstyle === 'center' ? 'Largura da risca' : 'Espaçamento'}><Slider value={L.pgap ?? Math.round((L.size ?? 60) / ((L.pcount ?? 3) * 3))} min={0} max={200} onChange={(pgap) => ch({ pgap })} /></Row>}
          {L.panel === 'sockTrim' && <Row label="Posição"><Slider value={L.y ?? 84} min={0} max={480} onChange={(y) => ch({ y })} /></Row>}
          {L.panel === 'shoulders' && <label className="check"><input type="checkbox" checked={!!L.panelSleeve} onChange={(e) => ch({ panelSleeve: e.target.checked || undefined })} /> Continuar pelas mangas</label>}
          {L.panel === 'shortsSides' && <Toggle on={!!L.mirrorCenter} label="Espelhar (pernas iguais ao espelho)" onChange={(v) => ch({ mirrorCenter: v || undefined })} />}
          <div className="pm-sep" />
          <Row label={L.panel === 'shoulders' ? 'Deslocamento (através)' : 'Deslocamento'}><Slider value={L.dx ?? 0} min={-300} max={300} snaps={[0]} onChange={(dx) => ch({ dx: dx || undefined })} /></Row>
          {L.panel === 'shoulders' && <Row label="Deslocamento (ao longo)"><Slider value={L.dy ?? 0} min={-300} max={300} snaps={[0]} onChange={(dy) => ch({ dy: dy || undefined })} /></Row>}
          <Row label="Rotação"><Slider value={L.rotation ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(rotation) => ch({ rotation: rotation || undefined })} /></Row>
          <div className="pm-sep" />
          {finishRows}
          <div className="pm-sep" />
          <button className="btn small" onClick={resetLayer}>Repor valores por defeito</button>
        </div>
      )
    }
    // offsets are shown the same way for every layer: −500..500 from the part's centre, positive = right / up
    const freeXY = L.kind === 'text' || (L.kind === 'image' && L.fit !== 'part' && L.fit !== 'tile')
    const offX = freeXY ? (L.x ?? 1024) - 1024 : L.dx ?? 0
    const offY = freeXY ? FRONT_Y - (L.y ?? (L.kind === 'text' ? 1100 : 1300)) : -(L.dy ?? 0)
    // on the sleeves the drawing runs on down the long sleeves: offsets go far enough to reach their cuffs
    // "Também nos ombros": far enough to go over the shoulder onto the other side
    const offMax = part === 'torso' && (L.zones ?? []).includes('sleeves') ? 2000 : part === 'torso' && L.onShoulders ? 900 : 500
    const setOff = (x: number, y: number): void => ch(freeXY ? { x: 1024 + x, y: FRONT_Y - y } : { dx: x, dy: -y })
    const masked = L.kind !== 'image' || (L.fit === 'tile' && L.tileTint === 'color')
    const showColor = masked && L.kind !== 'design'
    const maskRow = (
      // every layer takes a mask, images and custom patterns included

      <Row label="Máscara">
        <Select value={L.maskLayer ?? ''} options={[['', '—'], ...(part === 'torso' ? [['__sleeves', 'Mangas'] as [string, string]] : []), ...kit.layers.filter((x) => x.id !== L.id && maskable(x) && !(x.kind === 'group' && x.id === L.group) && (x.part === L.part || (part === 'torso' && (x.part === 'shirt' || x.part === 'torso')))).map((x) => [x.id, layerLabel(x)] as [string, string])]} onChange={(maskLayer) => ch({ maskLayer: maskLayer || undefined })} />
        {L.maskLayer && <label className="check"><input type="checkbox" checked={!!L.maskInvert} onChange={(e) => ch({ maskInvert: e.target.checked })} /> Inverter</label>}
      </Row>
    )
    // design parameters: the outline goes with the colours, rounding with the deformation; plain shapes have no
    // width / height of their own any more (Tamanho x / y do that)
    const def = L.kind === 'design' ? designDef(L.design) : null
    const setP = (k: string, v: number | boolean | string): void => ch({ p: { ...(L.p ?? {}), [k]: v } })
    const basicShape = !!def && ['rect', 'triangle', 'circle'].includes(def.id)
    const paramRow = (pm: NonNullable<typeof def>['params'][number]): JSX.Element => {
      const v = dp<number | boolean | string>(L, pm.key)
      if (pm.options) return <Row key={pm.key} label={pm.label}><Select value={String(v)} options={pm.options} onChange={(x) => setP(pm.key, x)} /></Row>
      if (typeof pm.def === 'boolean') return <Toggle key={pm.key} on={!!v} label={pm.label} onChange={(x) => setP(pm.key, x)} />
      return <Row key={pm.key} label={pm.label}><Slider value={Number(v)} min={pm.min ?? 0} max={pm.max ?? 100} onChange={(x) => setP(pm.key, x)} /></Row>
    }
    const outlineKeys = ['outline', 'ow']
    const params = def ? def.params.filter((pm) => !outlineKeys.includes(pm.key) && pm.key !== 'round' && !(basicShape && (pm.key === 'w' || pm.key === 'h'))) : []
    const hasOutline = !!def && def.params.some((pm) => pm.key === 'ow')
    const roundParam = def?.params.find((pm) => pm.key === 'round')
    const noTransform = (L.kind === 'image' && L.fit === 'uv') || (L.kind === 'vector' && L.vspace === 'uv')
    return (
      <div className="layer-body pm">
        {/* 1. name, group, mask */}
        <Row label="Nome"><input value={L.name ?? ''} placeholder={layerLabel({ ...L, name: undefined })} onChange={(e) => ch({ name: e.target.value || undefined })} /></Row>
        {groupRow}
        {maskRow}
        <div className="pm-sep" />

        {/* 2. preview, what the layer is, colour, outline, stitching, shine */}
        {L.kind === 'vector' && (
          <>
            <button className="btn" onClick={() => setVecEdit(L.id)}>✎ Editar desenho ({(L.vpaths ?? []).length} forma{(L.vpaths ?? []).length === 1 ? '' : 's'})</button>
            {(L.vpaths ?? []).some((v) => !v.closed) && <Row label="Espessura das linhas"><Slider value={L.strokeW ?? 8} min={1} max={120} onChange={(strokeW) => ch({ strokeW })} /></Row>}
          </>
        )}
        {def && (() => {
          const nCols = def.params.some((x) => x.key === 'n') ? Math.min(def.colors, Math.max(1, Math.round(Number(dp<number>(L, 'n'))))) : def.colors
          const cols = Array.from({ length: nCols }, (_, i) => L.colors?.[i] ?? [kit.colors.shirt2, kit.colors.shirt3, '#ffffff', '#111111', kit.colors.collar, '#888888'][i] ?? '#888888')
          const stops = L.stops ?? [{ c: kit.colors.shirt2, at: 0 }, { c: kit.colors.shirt, at: 100 }]
          const outlined = hasOutline && (!!dp<boolean>(L, 'outline') || Number(dp<number>(L, 'ow')) > 0)
          const lineColor = L.colors?.[1] ?? cols[0]
          return (
            <>
              {designCard(def.label)}
              {def.colors > 0 && (
                <Row label={def.colors > 1 ? 'Cores' : 'Cor'}>
                  <span className="sw-row">{cols.map((c, i) => <Swatch key={i} value={c} title={'Cor ' + (i + 1)} onChange={(v) => { const n = [...(L.colors ?? cols)]; n[i] = v; ch({ colors: n, color: n[0] }) }} />)}</span>
                </Row>
              )}
              {def.stops && (
                <div className="stops">
                  {stops.map((st, i) => (
                    <div key={i} className="stop-row">
                      <Swatch value={st.c} title={'Paragem ' + (i + 1)} onChange={(v) => ch({ stops: stops.map((x, k) => (k === i ? { ...x, c: v } : x)) })} />
                      <Slider value={st.at} min={0} max={100} onChange={(at) => ch({ stops: stops.map((x, k) => (k === i ? { ...x, at } : x)) })} />
                      {stops.length > 2 && <button className="btn tiny ghost" onClick={() => ch({ stops: stops.filter((_, k) => k !== i) })}>✕</button>}
                    </div>
                  ))}
                  <button className="btn tiny" onClick={() => ch({ stops: [...stops, { c: '#ffffff', at: 50 }] })}>+ Cor</button>
                </div>
              )}
              {hasOutline && (
                <>
                  <Row label="Espessura do contorno"><Slider value={Number(dp<number>(L, 'ow'))} min={0} max={120} onChange={(x) => setP('ow', x)} /></Row>
                  {outlined && <Row label="Relevo"><Slider value={L.outlineRelief ?? 0} min={0} max={100} onChange={(outlineRelief) => ch({ outlineRelief: outlineRelief || undefined })} /></Row>}
                  {outlined && <Row label="Cor do contorno"><Swatch value={lineColor} title="Cor do contorno" onChange={(v) => { const n = [...(L.colors ?? cols)]; n[0] = n[0] ?? cols[0]; n[1] = v; ch({ colors: n }) }} /></Row>}
                  <Toggle on={!!dp<boolean>(L, 'outline')} label="Só o contorno" onChange={(x) => setP('outline', x)} />
                </>
              )}
              {params.map(paramRow)}
            </>
          )
        })()}
        {L.kind === 'pattern' && L.part === 'shorts' && (
          <>
            <Row label="Design"><Select value={L.pattern ?? 'side'} options={SHORTS_PATTERNS.filter((t) => t[0] !== 'none')} onChange={(pattern) => ch({ pattern })} /></Row>
            <Row label="Quantidade"><Slider value={L.count ?? 3} min={1} max={20} onChange={(count) => ch({ count })} /></Row>
            <Row label="Largura"><Slider value={L.width ?? 40} min={5} max={95} onChange={(width) => ch({ width })} /></Row>
            <Row label="Rotação"><Slider value={L.rotation ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(rotation) => ch({ rotation: rotation || undefined })} /></Row>
            <Row label="Deslocamento (x)"><Slider value={L.dx ?? 0} min={-400} max={400} snaps={[0]} onChange={(dx) => ch({ dx: dx || undefined })} /></Row>
            <Row label="Deslocamento (y)"><Slider value={L.dy ?? 0} min={-400} max={400} snaps={[0]} onChange={(dy) => ch({ dy: dy || undefined })} /></Row>
          </>
        )}
        {L.kind === 'pattern' && L.part !== 'shorts' && (
          <>
            <ThumbButton label={TORSO_PATTERNS.find((t) => t[0] === L.pattern)?.[1] ?? 'Design'} onClick={() => setFly({ kind: 'layerPattern', layer: L.id })}
              load={() => patternPreview({ ...kit, layers: [], torso: { id: 'none', color: L.color, count: L.count ?? 3, width: L.width ?? 40 } }, 'torso', L.pattern ?? 'stripes', assets)} deps={[L.pattern, kit.colors.shirt, L.color, L.count, L.width]} />
            <Row label="Quantidade"><Slider value={L.count ?? 3} min={1} max={40} onChange={(count) => ch({ count })} /></Row>
            {STRIPED.includes(L.pattern ?? '') && (
              <Row label="Medidas"><Select value={L.stripeW ? 'px' : 'auto'} options={[['auto', 'Automáticas (preenche a camisola)'], ['px', 'Largura e espaçamento próprios']]}
                onChange={(m) => ch(m === 'px' ? { stripeW: L.stripeW || 40, gap: L.gap ?? 40 } : { stripeW: undefined })} /></Row>
            )}
            {L.stripeW ? (
              <>
                <Row label="Largura de cada risca"><Slider value={L.stripeW} min={2} max={400} onChange={(stripeW) => ch({ stripeW })} /></Row>
                <Row label="Espaçamento"><Slider value={L.gap ?? 40} min={0} max={500} onChange={(gap) => ch({ gap })} /></Row>
              </>
            ) : <Row label="Largura"><Slider value={L.width ?? 40} min={5} max={95} onChange={(width) => ch({ width })} /></Row>}
          </>
        )}
        {L.kind === 'texture' && (
          <>
            <ThumbButton label={TEXTURES.find((t) => t[0] === L.pattern)?.[1] ?? 'Padrão'} onClick={() => setTexPick({ kind: 'patterns', part, replace: L.id })}
              load={() => texturePreview(L.pattern ?? 'dots', fillMain(L.fill, L.color), kit.colors.shirt, L.scale)} deps={[L.pattern, L.color, L.fill, kit.colors.shirt, L.scale]} />
            <Row label="Formas"><Select value={L.texOutline ? 'line' : 'fill'} options={[['fill', 'Cheias'], ['line', 'Só o contorno (traço)']]} onChange={(v) => ch({ texOutline: v === 'line' || undefined })} /></Row>
            <Row label="Traço"><Select value={L.stroke ?? 'solid'} options={STROKES} onChange={(stroke) => ch({ stroke })} /></Row>
            <Row label="Espessura do traço"><Slider value={L.lineWidth ?? 100} min={20} max={400} step={5} onChange={(lineWidth) => ch({ lineWidth })} /></Row>
            <Row label="Tamanho do padrão"><Slider value={L.scale ?? 70} min={12} max={400} onChange={(scale) => ch({ scale })} /></Row>
          </>
        )}
        {L.kind === 'shape' && (
          <>
            {designCard(SHAPES.find((s) => s[0] === L.shape)?.[1] ?? 'Design')}
            <Row label="Espessura"><Slider value={L.size ?? 60} min={4} max={600} onChange={(size) => ch({ size })} /></Row>
          </>
        )}
        {L.kind === 'text' && (
          <>
            <Row label="Fonte"><FontPicker value={L.font ?? 'Arial Black'} onChange={(font) => ch({ font })} /></Row>
            <Row label="Texto"><input value={L.text ?? ''} onChange={(e) => ch({ text: e.target.value })} /></Row>
            {part === 'torso' && (
              <Row label="Posição"><Select value={L.placement ?? ((L.zones ?? ['front', 'back']).length > 1 ? 'frontBack' : (L.zones ?? ['front'])[0] === 'back' ? 'back' : 'front')} options={TEXT_PLACEMENTS}
                onChange={(placement) => ch({ placement: placement as TextPlacement, ...(placement === 'backCollar' ? { y: FRONT_Y + 54, size: 30 } : {}), ...(placement === 'front' ? { zones: ['front'] } : placement === 'back' ? { zones: ['back'] } : placement === 'frontBack' ? { zones: ['front', 'back'] } : {}) })} /></Row>
            )}
            <Row label="Espaçamento de letras"><Slider value={L.letterSpacing ?? 0} min={-50} max={1000} snaps={[0]} onChange={(letterSpacing) => ch({ letterSpacing: letterSpacing || undefined })} /></Row>
            <Toggle on={!!L.italic} label="Itálico" onChange={(v) => ch({ italic: v || undefined })} />
            <Toggle on={!!L.vertical} label="Texto vertical (letras empilhadas)" onChange={(v) => ch({ vertical: v || undefined })} />
          </>
        )}
        {L.kind === 'image' && (
          <>
            <Row label={L.fit === 'tile' ? 'Padrão' : 'Imagem/textura'}>{L.assetId && assets[L.assetId] && <img className="logo-thumb" src={assets[L.assetId].dataUrl} alt="" />}
              {L.fit === 'tile' && <button className="btn small" onClick={() => setTexPick({ kind: 'patterns', part, replace: L.id })}>Trocar ▸</button>}
              <AssetPicker label={L.fit === 'tile' ? 'Imagem própria…' : L.assetId ? 'Trocar' : 'Escolher'} autoOpen={!L.assetId} onPick={async (a) => {
                addAsset(a)
                // a complete kit texture (square): only the part of this tab is taken from it
                let full = false
                try { const im = await loadAsset(a); full = !L.fit || L.fit === 'free' ? Math.abs(imgW(im) - imgH(im)) < 4 && imgW(im) >= 512 : false } catch { /* keep the mode */ }
                ch(full ? { assetId: a.id, fit: 'uv' } : { assetId: a.id })
              }} /></Row>
            {L.fit === 'uv' && L.tileTint === 'color' && L.assetId && assets[L.assetId] && (
              <Row label="Vetor">
                <button className="btn small" title="Troca a máscara por formas vetoriais (curvas de Bézier) que podes editar com a caneta" onClick={async () => {
                  try {
                    const paths = await vectorizeMask(assets[L.assetId!].dataUrl, 2)
                    if (!paths.length) { notify('err', 'Não encontrei formas nesta camada.'); return }
                    setLayer(L.id, (x) => vectorLayerFrom(x, paths))
                    setVecEdit(L.id)
                  } catch (err) { notify('err', String((err as Error).message ?? err)) }
                }}>Converter em vetor</button>
              </Row>
            )}
            <Row label="Modo"><Select value={L.fit ?? 'free'} options={[['free', 'Imagem solta'], ['part', 'Ocupar a peça inteira'], ['tile', 'Padrão (repetir em mosaico)'], ['uv', 'Textura completa (só a parte desta aba)']]}
              onChange={(fit) => ch(fit === 'tile' ? { fit: 'tile', size: 160, gap: L.gap ?? 0, dx: 0, dy: 0 } : { fit: fit as 'free' | 'part' })} /></Row>
            {L.fit === 'tile' && <>
              <Row label="Espaçamento horizontal"><Slider value={L.gap ?? 0} min={0} max={600} onChange={(gap) => ch({ gap, gapY: L.gapY ?? L.gap ?? 0 })} /></Row>
              <Row label="Espaçamento vertical"><Slider value={L.gapY ?? L.gap ?? 0} min={0} max={600} onChange={(gapY) => ch({ gapY })} /></Row>
            </>}
            <Row label="Cores"><Select value={L.tileTint ?? 'original'} options={[['original', 'Originais da imagem'], ['color', L.fit === 'tile' ? 'Uma cor (ou gradiente)' : 'Uma cor']]} onChange={(v) => ch({ tileTint: v as 'original' | 'color' })} /></Row>
            {L.fit !== 'tile' && L.tileTint === 'color' && <Row label="Cor"><ColorInput value={fillMain(L.fill, L.color)} onChange={(color) => ch({ color, fill: undefined })} /></Row>}
          </>
        )}
        {showColor && <FillRow label="Cor" value={L.fill ?? solid(L.color)} onChange={(f) => ch({ fill: f.kind === 'solid' ? undefined : f, color: fillMain(f, L.color) })} />}
        {L.kind === 'text' && (
          <>
            <Toggle on={!!L.border} label="Contorno" onChange={(v) => ch({ border: v || undefined })} />
            {L.border && (
              <>
                <Row label="Cor do contorno"><ColorInput value={L.borderColor ?? contrastOn(fillMain(L.fill, L.color))} onChange={(borderColor) => ch({ borderColor })} /></Row>
                <Row label="Espessura do contorno"><Slider value={L.borderW ?? 2} min={1} max={8} onChange={(borderW) => ch({ borderW })} /></Row>
                <Row label="Relevo"><Slider value={L.outlineRelief ?? 0} min={0} max={100} onChange={(outlineRelief) => ch({ outlineRelief: outlineRelief || undefined })} /></Row>
              </>
            )}
          </>
        )}

        {!noTransform && (
          <Sub id="pos" title="Posição e tamanho" open>
            <Row label="Deslocamento (x)"><Slider value={Math.round(offX)} min={-offMax} max={offMax} snaps={[0]} onChange={(x) => setOff(x, offY)} /></Row>
            <Row label="Deslocamento (y)"><Slider value={Math.round(offY)} min={-offMax} max={offMax} snaps={[0]} onChange={(y) => setOff(offX, y)} /></Row>
            <Row label="Tamanho"><Slider value={L.zoom ?? 100} min={10} max={800} onChange={(zoom) => ch({ zoom: zoom === 100 ? undefined : zoom })} /></Row>
            <Row label="Tamanho (x)"><Slider value={Math.round((L.sx ?? 1) * 100)} min={10} max={800} onChange={(v) => ch({ sx: v / 100 })} /></Row>
            <Row label="Tamanho (y)"><Slider value={Math.round((L.sy ?? 1) * 100)} min={10} max={800} onChange={(v) => ch({ sy: v / 100 })} /></Row>
            <Row label="Rotação"><Slider value={L.rotation ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(rotation) => ch({ rotation })} /></Row>
          </Sub>
        )}
        {!noTransform && (
          <Sub id="show" title={part === 'torso' && L.kind !== 'text' ? 'Mostrar em e espelhos' : 'Espelhos'}>
            {part === 'torso' && L.kind !== 'text' && (
            <div className="chips">
              {ZONES.map(([z, label]) => {
                const zs = L.zones ?? ['front', 'back']
                return <Chip key={z} on={zs.includes(z)} label={label} onChange={(v) => ch({ zones: v ? [...zs, z] : zs.filter((x) => x !== z) })} />
              })}
              {(L.zones ?? ['front', 'back']).some((z) => z !== 'sleeves') && <Chip on={!!L.onShoulders} label="Também nos ombros" onChange={(v) => ch({ onShoulders: v || undefined })} />}
              {(L.zones ?? []).includes('sleeves') && <Chip on={L.sleeveSide === 'left'} label="Só manga esquerda" onChange={(v) => ch({ sleeveSide: v ? 'left' : undefined })} />}
              {(L.zones ?? []).includes('sleeves') && <Chip on={L.sleeveSide === 'right'} label="Só manga direita" onChange={(v) => ch({ sleeveSide: v ? 'right' : undefined })} />}
              {(L.zones ?? []).includes('sleeves') && <Chip on={!!L.shortOnly} label="Só nas mangas curtas" onChange={(v) => ch({ shortOnly: v || undefined })} />}
            </div>
            )}
            <div className="chips">
              {!['text', 'panel', 'freeform'].includes(L.kind) && <>
                <Chip on={!!L.flipImgX} label="Inverter horizontal" onChange={(v) => ch({ flipImgX: v || undefined })} />
                <Chip on={!!L.flipImgY} label="Inverter vertical" onChange={(v) => ch({ flipImgY: v || undefined })} />
              </>}
              <Chip on={!!L.flipX} label="Espelhar" onChange={(v) => ch({ flipX: v || undefined })} />
              <Chip on={!!L.mirrorCenter} label="Espelhar (centro)" onChange={(v) => ch({ mirrorCenter: v || undefined })} />
              {part === 'torso' && <Chip on={!!L.mirrorBack} label={L.kind === 'text' || (L.kind === 'image' && L.fit !== 'tile') || !(L.zones ?? ['back']).includes('back') ? 'Espelhar nas costas' : 'Não inverter nas costas'} onChange={(v) => ch({ mirrorBack: v || undefined })} />}
              {(part === 'shorts' || part === 'socks') && <>
                <Chip on={L.legSide === 'left'} label={part === 'shorts' ? 'Só perna esquerda' : 'Só meia esquerda'} title="A perna esquerda do jogador (a da direita de quem o vê de frente)" onChange={(v) => ch({ legSide: v ? 'left' : undefined })} />
                <Chip on={L.legSide === 'right'} label={part === 'shorts' ? 'Só perna direita' : 'Só meia direita'} title="A perna direita do jogador (a da esquerda de quem o vê de frente)" onChange={(v) => ch({ legSide: v ? 'right' : undefined })} />
              </>}
              {part === 'socks' && <Chip on={!!L.mirrorLegs} label="Espelhar para o outro lado da meia" onChange={(v) => ch({ mirrorLegs: v || undefined })} />}
            </div>

          </Sub>
        )}

        {/* 6. rounding and deformation (text: its arc) */}
        {(roundParam || masked || L.kind === 'text') && <div className="pm-sep" />}
        {roundParam && paramRow(roundParam)}
        {L.kind === 'text' && <Row label="Arco"><Slider value={L.arch ?? 0} min={-150} max={150} snaps={[0]} onChange={(arch) => ch({ arch: arch || undefined })} /></Row>}
        {masked && (
          <>
            <Row label="Deformar"><Select value={L.warp?.kind ?? 'none'} options={[['none', 'Sem deformação'], ['arc', 'Arco'], ['wave', 'Onda'], ['flag', 'Bandeira']]} onChange={(kind) => ch({ warp: { kind, amount: L.warp?.amount || 60 } })} /></Row>
            {L.warp && L.warp.kind !== 'none' && <Row label="Intensidade"><Slider value={L.warp.amount} min={-300} max={300} onChange={(amount) => ch({ warp: { ...L.warp!, amount } })} /></Row>}
          </>
        )}

        <Sub id="finish" title="Acabamento">
        <Row label="Modo de mistura"><BlendSelect value={(L.blend ?? 'source-over') as string} onChange={(b) => ch({ blend: b as GlobalCompositeOperation })} /></Row>
        <Row label="Opacidade"><Slider value={Math.round(L.opacity * 100)} min={0} max={100} onChange={(o) => ch({ opacity: o / 100 })} /></Row>
        <Row label="Desfoque"><Slider value={L.blur ?? 0} min={0} max={100} onChange={(blur) => ch({ blur: blur || undefined })} /></Row>
        {stitchRow}
        {embroRow}
        {fabricRow}
        {shineRow}
        </Sub>
        <div className="pm-sep" />
        <button className="btn small" title="Tamanho, rotação, posição, espelhos, deformação, desfoque, opacidade, mistura, brilho e costura voltam aos valores iniciais (o design, as cores e as zonas ficam)" onClick={resetLayer}>Repor valores por defeito</button>
      </div>
    )
})
