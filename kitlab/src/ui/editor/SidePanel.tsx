import { memo, useRef } from 'react'
import { askConfirm } from '../dialogs'
import { assetFromFile, rawAssetFromFile, previewAssetFromFile } from '../../state'
import type { PanelStyle, PanelKind, KitDesign, OverlayLayer } from '../../model/design'
import { PANEL_STYLES, uid, contrastOn, solid, migrateKit, COLLAR_FABRIC, CUFF_FABRIC, SOCK_LAYER_FABRIC, STITCH_DEFAULT } from '../../model/design'
import { TEXTURES } from '../../compositor/patterns'
import { composeKit, COLLAR_DESIGNS } from '../../compositor/compose'
import { loadAsset } from '../../compositor/images'
import { DESIGNS, designDef } from '../../compositor/designs'
import { Flyout, CatGrid, type CatItem } from '../Picker'
import { kitPreview3d, collarPreview, cachedPreview } from '../../previews'
import { SHAPES, DESIGN_CAT, SHAPE_CAT, PANEL_LABEL, PANELS, CUFF_STYLES } from './consts'
import { stripLogos, catRank, graphicCat } from './helpers'
import { patternMask } from './parts'
import type { TabCtx } from './ctx'
import type { TexPick, UserTpl } from './consts'

export const SidePanel = memo(function SidePanel({ ctx, texPick, setTexPick, userTpl, setUserTpl, tplImgs, texLib, setOpenLayer, loadUserTpls, pv3, pvKit, PV, PVB }: {
  ctx: TabCtx; texPick: TexPick | null; setTexPick: (p: TexPick | null) => void;
  userTpl: UserTpl[] | null; setUserTpl: (t: UserTpl[] | null) => void; tplImgs: { path: string; name: string; category: string }[]
  texLib: { root: string; items: { path: string; name: string; category: string }[]; categories: string[] }
  setOpenLayer: (id: string | null) => void; loadUserTpls: () => void
  pv3: (L: OverlayLayer, P: 'torso' | 'shorts' | 'socks' | 'cuff' | 'side' | 'shoulder', key: string, base?: KitDesign) => Promise<string>
  pvKit: KitDesign; PV: string[]; PVB: string
}): JSX.Element | null {
  const { kit, assets, up, setProject, notify, addAsset, setLayer, cfg } = ctx
  const seq = useRef(0) // arrows pick fast: only the latest pick that reads a file may apply
  let sidePanel: JSX.Element | null = null
  if (userTpl) {
    sidePanel = (
      <Flyout key="usertpl" title="Templates guardados" onClose={() => setUserTpl(null)}>
        <CatGrid items={[
          ...userTpl.map((t) => ({
            id: t.id, label: t.name, category: 'Guardados na app',
            load: () => kitPreview3d(stripLogos({ ...t.kit, slot: kit.slot }), { ...assets, ...t.assets }, 'torso', 'utpl:' + t.id),
            onDelete: async () => { if (await askConfirm(`Apagar o template "${t.name}"?`, { ok: 'Apagar', danger: true })) window.kc.deleteUserTemplate(t.id).then(loadUserTpls) }
          })),
          // PNG textures in KitCreatorData/templates: they become the kit's base image
          ...tplImgs.map((f) => ({
            id: 'img:' + f.path, label: f.name, category: f.category ? 'Texturas PNG · ' + f.category : 'Texturas PNG',
            load: () => cachedPreview('timg-load:' + f.path, async () => { const a = await previewAssetFromFile(f.path, 1024); return kitPreview3d(stripLogos({ ...kit, layers: [], base: { kind: 'image', imageAssetId: a.id, recolor: [] } }), { ...assets, [a.id]: a }, 'torso', 'timg:' + f.path) })
          }))
        ]} initialCategory="Guardados na app"
          tools={<button className="btn small" title="Põe aqui texturas PNG de 2048×2048 no layout do kit" onClick={async () => window.kc.openPath(await window.kc.templateDirPath())}>Abrir pasta</button>}
          empty={(c) => <>{c.startsWith('Texturas') ? 'Põe texturas PNG (2048×2048, layout do kit) na pasta KitCreatorData\\templates.' : 'Ainda não guardaste nenhum template (Origem → Guardar como template…).'}</>}
          onPick={async (id) => {
          const n = ++seq.current
          if (id.startsWith('img:')) {
            // a full kit texture: the kit's base becomes this image (logos, numbers and layers stay on top)
            const path = id.slice(4)
            const a = await rawAssetFromFile(path)
            if (n !== seq.current) return
            addAsset(a)
            up((k) => ({ ...k, base: { kind: 'image', imageAssetId: a.id, recolor: [] } }))
            notify('ok', 'Template carregado: ' + (tplImgs.find((x) => x.path === path)?.name ?? ''))
            return
          }
          const t = userTpl.find((x) => x.id === id)
          if (!t) return
          // the template's design and brand; this kit keeps its crest, sponsors, numbers and slot
          setProject((p) => ({ ...p, assets: { ...p.assets, ...t.assets } }), false)
          up((k) => {
            const d = migrateKit(JSON.parse(JSON.stringify(t.kit)) as KitDesign)
            return { ...d, slot: k.slot, numbers: k.numbers, logos: { ...k.logos, brand: d.logos.brand, shortsBrand: d.logos.shortsBrand, socksBrand: d.logos.socksBrand, sleeveBadges: [...(k.logos.sleeveBadges ?? []).filter((b) => !b.brand), ...(d.logos.sleeveBadges ?? []).filter((b) => b.brand)] }, layers: d.layers.map((l) => ({ ...l })) }
          })
          notify('ok', 'Template carregado: ' + t.name)
        }} />
      </Flyout>
    )
  }
  if (texPick) {
    const P = texPick.part
    const close = (): void => setTexPick(null)
    const mk = (more: Partial<OverlayLayer>): OverlayLayer => ({ id: uid(), part: P, visible: true, opacity: 1, color: kit.colors.shirt2, dx: 0, dy: 0, rotation: 0, zones: P === 'torso' ? ['front', 'back'] : undefined, kind: 'shape', ...more })
    // replace mode (the card of a layer): the new design takes the old layer's place, colours, zones, mask, group…
    const target = texPick.replace ? kit.layers.find((l) => l.id === texPick.replace) : undefined
    const add = (L: OverlayLayer): void => {
      if (target) {
        const keep = { id: target.id, visible: target.visible, opacity: target.opacity, color: target.color, colors: target.colors ?? L.colors, fill: target.fill, group: target.group, zones: target.zones, maskLayer: target.maskLayer, maskInvert: target.maskInvert, stitch: target.stitch, fabric: target.fabric, fabricSlots: target.fabricSlots, embroidery: target.embroidery, outlineRelief: target.outlineRelief, shine: target.shine, blend: target.blend, locked: target.locked }
        setLayer(target.id, () => ({ ...L, ...keep }))
        setOpenLayer(target.id); return
      }
      const withFab = L.part === 'socks' && !L.fabric && ['design', 'panel', 'shape', 'pattern', 'texture'].includes(L.kind) ? { ...L, fabric: SOCK_LAYER_FABRIC } : L.kind === 'panel' && L.panel === 'cuffs' && !L.fabric ? { ...L, fabric: CUFF_FABRIC } : L
      up((k) => ({ ...k, layers: [...k.layers, withFab] })); setOpenLayer(L.id)
      // the panel stays open and the next picks swap this new layer
      setTexPick({ ...texPick, replace: L.id, from: texPick.from ?? '' })
    }
    const fileItems: CatItem[] = texLib.items.map((f) => ({
      id: 'file:' + f.path, label: f.name, category: f.category,
      load: () => cachedPreview(['file-load', texPick.kind, P, f.path, PV[0], PVB].join(), async () => {
        // previews from a small copy of the file (the library has hundreds of big images: out of memory)
        const a = await previewAssetFromFile(f.path)
        if (texPick.kind === 'patterns') {
          const m = await patternMask(a)
          m.asset.id = 'pvm:' + f.path
          return kitPreview3d({ ...stripLogos(pvKit), layers: [mk({ id: 'pv', kind: 'image', fit: 'tile', assetId: m.asset.id, tileTint: m.mono ? 'color' : 'original', color: PV[0], size: 200, gap: 0 })] }, { ...assets, [m.asset.id]: m.asset }, P, 'file2:' + f.path + PV[0] + PVB)
        }
        const img = await loadAsset(a)
        const fit = Math.abs(img.width - img.height) < 4 ? 'uv' : 'part'
        return kitPreview3d({ ...stripLogos(pvKit), layers: [mk({ id: 'pv', kind: 'image', fit, assetId: a.id, color: PV[0] })] }, { ...assets, [a.id]: a }, P, 'gfile:' + f.path + PVB)
      })
    }))
    const empty = texLib.categories.map((c) => ({ c }))
    void empty
    const pickFile = async (path: string, name: string, n: number): Promise<void> => {
      if (texPick.kind === 'patterns') {
        const a = await assetFromFile(path)
        const m = await patternMask(a)
        if (n !== seq.current) return
        addAsset(m.asset)
        add(mk({ kind: 'image', fit: 'tile', assetId: m.asset.id, tileTint: m.mono ? 'color' : 'original', size: 160, gap: 0, name }))
      } else {
        const a = await rawAssetFromFile(path)
        const img = await loadAsset(a)
        if (n !== seq.current) return
        addAsset(a)
        add(mk({ kind: 'image', fit: Math.abs(img.width - img.height) < 4 ? 'uv' : 'part', assetId: a.id, name }))
      }
    }
    let builtin: CatItem[]
    if (texPick.kind === 'patterns') {
      builtin = TEXTURES.map(([id, label]) => ({ id, label, category: 'Incluídos', load: () => pv3(mk({ id: 'pv', kind: 'texture', pattern: id, color: PV[0], opacity: 1, scale: 200 }), P, 'tx2:' + id, pvKit) }))
    } else {
      // everything in one list: base designs, bands and shapes, panels (sides, shoulders, cuffs, hems, sock trims), collar
      const dcol = [kit.colors.shirt2, kit.colors.shirt3, '#ffffff', '#111111', kit.colors.collar]
      builtin = [
        ...DESIGNS.map((d) => ({ id: 'design:' + d.id, label: d.label, category: DESIGN_CAT[d.id] ?? graphicCat(d.group === 'Degradês' ? 'Gradientes' : d.group), load: () => pv3(mk({ id: 'pv', kind: 'design', design: d.id, color: PV[0], colors: PV, stops: d.stops ? [{ c: PV[0], at: 0 }, { c: PV[1], at: 50 }, { c: PV[2], at: 100 }] : undefined }), P, 'ds:' + d.id, pvKit) })),
        ...(P === 'torso' ? SHAPES.filter(([id]) => id !== 'band').map(([id, label]) => ({ id, label, category: SHAPE_CAT[id] ?? 'Faixas & Xadrez', load: () => pv3(mk({ id: 'pv', kind: 'shape', shape: id, size: 60, color: PV[0] }), id === 'panelSides' ? 'side' : id === 'shoulders' ? 'shoulder' : P, 'sh:' + id, pvKit) })) : []),
        ...PANELS.filter((pp) => pp[2] === P && pp[0] !== 'neck').flatMap(([kind, , , size]) => [...PANEL_STYLES.map(([st, stLabel]) => [st, stLabel, undefined] as [string, string, number | undefined]), ...(kind === 'cuffs' ? [['stripes', 'Duas riscas', 2], ['stripes', 'Três riscas', 3]] as [string, string, number][] : [])].map(([st, stLabel, n]) => ({
          id: `panel:${kind}:${st}${n ? ':' + n : ''}`, label: (PANEL_LABEL[kind] ?? '') + ' · ' + stLabel, category: kind === 'cuffs' ? 'Punhos' : kind === 'sides' ? 'Painéis Laterais' : kind === 'shoulders' ? 'Painéis de Ombro' : 'Painéis',
          load: () => pv3({ id: 'pv', kind: 'panel', panel: kind, pstyle: st as PanelStyle, pcount: n, part: P, visible: true, opacity: 1, color: PV[0], colors: [PV[0], PV[1]], size: size * 1.3, panelSleeve: kind === 'shoulders' || undefined }, kind === 'cuffs' ? 'cuff' : kind === 'sides' ? 'side' : kind === 'shoulders' ? 'shoulder' : P, `pn:${kind}:${st}:${n}`, pvKit)
        }))),
        // the cuffs of the kit itself (one colour band at the end of every sleeve)
        ...(P === 'torso' ? CUFF_STYLES.filter(([id]) => id !== 'none').map(([id, label]) => ({ id: 'cuffs:' + id, label: 'Punho do kit · ' + label, category: 'Punhos', load: () => kitPreview3d({ ...stripLogos(pvKit), cuffs: { c1: PV[0], c2: PV[1], width: kit.cuffs?.width ?? 60, style: id as 'solid' } }, assets, 'cuff', 'cs:' + id + JSON.stringify([kit.cuffs?.width, PV, PVB])) })) : []),
        ...(P === 'torso' ? COLLAR_DESIGNS.filter((c) => !c[3]).map(([id, label]) => ({ id: 'collar:' + id, label, category: 'Gola', load: () => cachedPreview('collar-load:' + id + JSON.stringify([cfg('Collar', 66), PV, PVB]), async () => {
          const cs = { style: id, c1: PV[0], c2: PV[1], c3: PV[2] }
          const t = await composeKit({ ...stripLogos(pvKit), collar: cs }, assets, { scale: 0.25 })
          return collarPreview(cfg('Collar', 66), t, 'cd:' + id + JSON.stringify([cs, PVB]))
        }) })) : [])
      ]
    }
    const onPick = (id: string): void => {
      const n = ++seq.current
      if (id.startsWith('file:')) { const f = texLib.items.find((x) => 'file:' + x.path === id); if (f) void pickFile(f.path, f.name, n); return }
      if (texPick.kind === 'patterns') { add(mk({ kind: 'texture', pattern: id, color: contrastOn(kit.colors.shirt), opacity: 0.35 })); return }
      if (id.startsWith('design:')) {
        const d = designDef(id.slice(7))
        add({ id: uid(), kind: 'design', design: d.id, part: P, visible: true, opacity: 1, color: kit.colors.shirt2, colors: [kit.colors.shirt2, kit.colors.shirt3, '#ffffff'], zones: P === 'torso' ? ['front', 'back'] : undefined, stops: d.stops ? [{ c: kit.colors.shirt2, at: 0 }, { c: kit.colors.shirt, at: 100 }] : undefined })
        return
      }
      if (id.startsWith('panel:')) {
        const [, kind, st, n] = id.split(':')
        const size = PANELS.find((pp) => pp[0] === kind)?.[3] ?? 60
        add({ id: uid(), kind: 'panel', panel: kind as PanelKind, pstyle: st as PanelStyle, pcount: n ? Number(n) : undefined, part: P, visible: true, opacity: 1, color: kit.colors.shirt2, colors: [kit.colors.shirt2, contrastOn(kit.colors.shirt2)], size, panelSleeve: kind === 'shoulders' ? true : undefined })
        return
      }
      if (id.startsWith('cuffs:')) {
        const style = id.slice(6) as NonNullable<KitDesign['cuffs']>['style']
        up((k) => ({ ...k, cuffs: { ...(k.cuffs ?? { c1: k.colors.cuffs, c2: '#ffffff', width: 60 }), style, c2: k.cuffs?.c2 ?? contrastOn(k.colors.cuffs), fabric: k.cuffs?.fabric ?? CUFF_FABRIC, stitch: k.cuffs?.stitch ?? STITCH_DEFAULT } }))
        // a layer the arrows added on the way here goes away again
        if (texPick.from === '' && target) { up((k) => ({ ...k, layers: k.layers.filter((l) => l.id !== target.id) })); setTexPick({ ...texPick, replace: undefined, from: undefined }) }
        setOpenLayer('fixed:cuffs'); return
      }
      if (id.startsWith('collar:')) {
        // a collar design is its own layer (the collar row keeps the model and the base colour)
        const style = id.slice(7) as NonNullable<OverlayLayer['collarStyle']>
        const c1 = kit.collar?.c1 ?? kit.colors.collar
        add({ id: uid(), kind: 'collar', collarStyle: style, part: 'torso', visible: true, opacity: 1, color: c1, colors: [c1, contrastOn(c1), kit.colors.shirt2], fabric: COLLAR_FABRIC, stitch: STITCH_DEFAULT })
        return
      }
      add(mk({ kind: 'shape', shape: id as OverlayLayer['shape'], size: 60 }))
    }
    // every library folder shows as a category, even while empty
    const cats = texLib.categories.map((c) => ({ id: 'cat:' + c, label: '', category: c, load: async () => '' }))
    void cats
    const all = [...builtin, ...fileItems.map((f) => ({ ...f, category: texPick.kind === 'graphics' ? graphicCat(f.category) : f.category }))]
      .map((x, i) => [x, i] as const).sort((a, b) => catRank(a[0].category) - catRank(b[0].category) || a[1] - b[1]).map(([x]) => x)
    const withEmpty = [...all, ...texLib.categories.filter((c) => !all.some((x) => x.category === c)).map((c) => ({ id: 'none:' + c, label: '', category: c, load: async () => '' }))]
    // swapping a layer's design: open on that design's category (collar → Gola, stripes → Riscas, cuffs → Punhos…)
    const curId = !target ? undefined
      : target.kind === 'design' ? 'design:' + target.design
      : target.kind === 'collar' ? 'collar:' + target.collarStyle
      : target.kind === 'panel' ? all.find((x) => x.id.startsWith(`panel:${target.panel}:${target.pstyle ?? 'solid'}`))?.id
      : target.kind === 'shape' ? target.shape
      : target.kind === 'texture' ? target.pattern : undefined
    const curCat = curId ? all.find((x) => x.id === curId)?.category : undefined
    sidePanel = (
      <Flyout key={'tp:' + texPick.kind + texPick.part + (texPick.category ?? '') + (texPick.from ?? texPick.replace ?? '')} title={texPick.kind === 'patterns' ? (target ? 'Padrões — trocar' : 'Padrões') : target ? 'Designs — trocar' : 'Designs'} onClose={close}>
        <CatGrid items={withEmpty.filter((x) => !x.id.startsWith('none:'))} initialCategory={texPick.category ?? curCat} onPick={onPick}
          value={!target ? undefined : target.kind === 'design' ? 'design:' + target.design : target.kind === 'panel' ? `panel:${target.panel}:${target.pstyle ?? 'solid'}${target.pcount && target.pstyle === 'stripes' && target.panel === 'cuffs' && (target.pcount === 2 || target.pcount === 3) ? ':' + target.pcount : ''}` : target.kind === 'shape' ? target.shape : target.kind === 'collar' ? 'collar:' + target.collarStyle : undefined}
          tools={<>
            <button className="btn small" title="Abrir a pasta para pores aqui as tuas imagens" onClick={() => texLib.root && window.kc.openPath(texLib.root)}>Abrir pasta</button>
            <button className="btn small" title="Voltar a ler as pastas" onClick={() => window.dispatchEvent(new Event('kc:library'))}>Atualizar</button>
          </>}
          empty={(c) => <>A categoria "{c || 'Todos'}" ainda não tem imagens. Põe-nas em <code>{texLib.root}\{c}</code>.</>} />
      </Flyout>
    )
  }
  return sidePanel
})
