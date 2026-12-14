import { memo, useRef } from 'react'
import type { PanelKind, KitDesign, OverlayLayer } from '../../model/design'
import { uid, contrastOn, fillMain, normalizeGroups, dropLayer } from '../../model/design'
import { type CamView } from '../../three/KitViewer'
import { Icon, type IconName } from '../icons'
import { designDef } from '../../compositor/designs'
import { Swatch } from '../ColorPicker'
import { Pop, MenuList, type MenuItem } from '../common'
import { type FixedRow, PANELS, KC_DRAG } from './consts'
import { layerLabel, designCols } from './helpers'
import { LayerEditor } from './LayerEditor'
import type { TabCtx } from './ctx'

export type ListProps = Omit<Parameters<typeof LayerList>[0], 'ctx' | 'part' | 'fixed'>

export const LayerList = memo(function LayerList({ ctx, part, fixed, openLayer, setOpenLayer, setCtx, setSetsOpen, setTexPick, setVecEdit, pv3 }: {
  ctx: TabCtx; part: 'torso' | 'shorts' | 'socks'; fixed: FixedRow[]
  openLayer: string | null; setOpenLayer: (id: string | null) => void
  setCtx: (c: { x: number; y: number; layer?: string; part: 'torso' | 'shorts' | 'socks' } | null) => void
  setSetsOpen: (v: boolean) => void
  setTexPick: (p: { kind: 'patterns' | 'graphics'; part: 'torso' | 'shorts' | 'socks'; category?: string; replace?: string } | null) => void
  setVecEdit: (id: string | null) => void
  pv3: (L: OverlayLayer, P: 'torso' | 'shorts' | 'socks' | 'cuff' | 'side' | 'shoulder', key: string, base?: KitDesign) => Promise<string>
}): JSX.Element {
  const { kit, assets, up, notify, at, setLayer } = ctx
  const dragId = useRef<string | null>(null)
    const inPart = (l: OverlayLayer): boolean => (part === 'torso' ? l.part === 'torso' || l.part === 'shirt' || l.part === 'sleeves' : l.part === part)
    // where the layer is drawn ("Mostrar em"): chest first, then back, then the sleeves (a single sleeve → that side)
    const camFor = (l: OverlayLayer): CamView => {
      if (part !== 'torso') return part as CamView
      const zs = l.zones ?? (l.part === 'sleeves' ? ['sleeves'] : ['front', 'back'])
      if (zs.includes('front') || !zs.length) return 'front'
      if (zs.includes('back')) return 'back'
      return l.sleeveSide === 'right' ? 'sideR' : 'sleeve'
    }
    // display order: top of the list = drawn last; a group shows its header first, then its members (top first)
    const ordered = normalizeGroups(kit.layers).filter(inPart)
    const units: OverlayLayer[][] = []
    for (const l of ordered) if (l.group && units.length && units[units.length - 1][0].kind === 'group' && units[units.length - 1][0].id === l.group) units[units.length - 1].push(l); else units.push([l])
    const display = units.reverse().flatMap((u) => (u[0].kind === 'group' ? [u[0], ...u.slice(1).reverse()] : u))
    const addLayer = (L: OverlayLayer, fly?: () => void): void => { up((k) => ({ ...k, layers: [...k.layers, L] })); setOpenLayer(L.id); fly?.() }
    const base = (kind: OverlayLayer['kind'], more: Partial<OverlayLayer> = {}): OverlayLayer => ({
      id: uid(), kind, part, visible: true, opacity: kind === 'texture' ? 0.25 : 1,
      color: kind === 'texture' ? contrastOn(kit.colors.shirt) : kit.colors.shirt2, pattern: kind === 'pattern' ? 'stripes' : 'dots', count: 3, width: 40,
      shape: 'band', text: 'TEXTO', size: kind === 'image' ? 300 : 60, dx: 0, dy: 0, rotation: 0, zones: part === 'torso' ? ['front', 'back'] : undefined, ...more
    })
    const panel = (p: PanelKind): OverlayLayer => ({ id: uid(), kind: 'panel', panel: p, part, visible: true, opacity: 1, color: kit.colors.shirt2, size: PANELS.find((x) => x[0] === p)?.[3] ?? 60 })
    const adds: [string, IconName, () => void][] = [
      ['Padrão', 'pattern', () => setTexPick({ kind: 'patterns', part })],
      ['Designs', 'design', () => setTexPick({ kind: 'graphics', part })],
      ['Padrão personalizado', 'tile', () => addLayer(base('image', { fit: 'tile', tileTint: 'original', size: 160, gap: 0 }))],
      ['Caneta', 'freeform', () => { const id = uid(); addLayer({ id, kind: 'vector', part, visible: true, opacity: 1, color: kit.colors.shirt2, vpaths: [], zones: part === 'torso' ? ['front', 'back'] : undefined }); setVecEdit(id) }],
      ['Imagem/textura', 'logo', () => addLayer(base('image'))],
      ['Da biblioteca', 'image', () => setSetsOpen(true)],
      ['Texto', 'text', () => addLayer(base('text', { x: 1024, y: 1350, size: 90 }))],
      ['Grupo', 'group', () => addLayer({ id: uid(), kind: 'group', part, visible: true, opacity: 1, color: '#888888', name: 'Grupo ' + (kit.layers.filter((x) => x.kind === 'group').length + 1) })]
    ]
    const addItem = (n: string): MenuItem => { const a = adds.find((x) => x[0] === n)!; return { label: n, icon: a[1], onClick: a[2] } }
    const iconOf = (L: OverlayLayer): IconName => L.kind === 'collar' ? 'collar' : L.kind === 'pattern' || L.kind === 'design' ? 'design' : L.kind === 'texture' ? 'pattern' : L.kind === 'shape' ? 'graphic' : L.kind === 'text' ? 'text'
      : L.kind === 'image' ? (L.fit === 'tile' ? 'tile' : 'logo') : L.kind === 'panel' ? 'panel' : L.kind === 'freeform' || L.kind === 'vector' ? 'freeform' : 'group'
    // drag & drop: a layer moves; the mask handle of a layer dropped on another makes it that layer's mask (and
    // hides it, it only shapes the other one); the sleeves row goes just above the row it is dropped on
    const dropOn = (target: OverlayLayer): void => {
      const id = dragId.current
      dragId.current = null
      if (!id || id === target.id) return
      if (id.startsWith('mask:')) {
        const src = id.slice(5)
        if (src === target.id || target.group === src) return
        up((k) => ({ ...k, layers: k.layers.map((x) => (x.id === target.id ? { ...x, maskLayer: src, maskInvert: undefined } : x.id === src ? { ...x, visible: false } : x)) }))
        notify('ok', 'Máscara: ' + layerLabel(kit.layers.find((x) => x.id === src) ?? target) + ' → ' + layerLabel(target))
        return
      }
      if (id === 'fixed:sleeves') { up((k) => ({ ...k, sleeveAfter: target.id })); return }
      if (id === 'fixed:shortsBase' || id === 'fixed:socksBase') { const which = id === 'fixed:shortsBase' ? 'shorts' : 'socks'; up((k) => ({ ...k, baseAfter: { ...k.baseAfter, [which]: target.kind === 'group' || !target.group ? target.id : target.group } })); return }
      up((k) => ({ ...reanchor(k, id), layers: dropLayer(k.layers, id, target.id) }))
    }
    // a fixed row (Mangas / base of the shorts or socks) placed right above a layer that is now being moved stays
    // where it is: it is tied to the layer below the moved one instead of following it
    const reanchor = (k: KitDesign, moved: string): KitDesign => {
      const ls = normalizeGroups(k.layers)
      const L = ls.find((x) => x.id === moved)
      if (!L) return k
      const block = new Set(ls.filter((x) => x.id === moved || x.group === moved).map((x) => x.id))
      const below = (): string => { const i = ls.findIndex((x) => block.has(x.id)); for (let j = i - 1; j >= 0; j--) if (!block.has(ls[j].id)) return ls[j].group && !block.has(ls[j].group!) && ls.find((g) => g.id === ls[j].group) ? ls[j].group! : ls[j].id; return '' }
      const fix = (a: string | undefined): string | undefined => (a && block.has(a) ? below() : a)
      const sa = fix(k.sleeveAfter)
      const bs = fix(k.baseAfter?.shorts), bk = fix(k.baseAfter?.socks)
      return { ...k, sleeveAfter: sa, baseAfter: k.baseAfter ? { ...k.baseAfter, shorts: bs || undefined, socks: bk || undefined } : k.baseAfter }
    }
    const row = (L: OverlayLayer): JSX.Element | null => {
      const isGroup = L.kind === 'group'
      const parent = L.group ? kit.layers.find((g) => g.id === L.group) : undefined
      if (parent?.collapsed) return null
      const count = kit.layers.filter((x) => x.group === L.id).length
      const asset = L.assetId ? assets[L.assetId] : undefined
      const open = openLayer === L.id
      const locked = !!L.locked || !!parent?.locked
      return (
        <div key={L.id} className={'lrow-wrap' + (parent ? ' in-group' : '') + (locked ? ' locked' : '')}>
          <div className={'lrow' + (open ? ' open' : '') + (L.visible ? '' : ' hidden') + (isGroup ? ' group' : '')}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCtx({ x: e.clientX, y: e.clientY, layer: L.id, part }) }}
            draggable={!locked} onDragStart={(e) => { if (locked) { e.preventDefault(); return } dragId.current = L.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(KC_DRAG, L.id) }} onDragEnd={() => { dragId.current = null }}
            onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('drop') }} onDragLeave={(e) => e.currentTarget.classList.remove('drop')}
            onDrop={(e) => { e.preventDefault(); e.currentTarget.classList.remove('drop'); if (!e.dataTransfer.types.includes(KC_DRAG)) { dragId.current = null; return } dropOn(L) }}
            onPointerDown={at(camFor(L))} onClick={() => setOpenLayer(open ? null : L.id)}>
            <button className="lr-eye" title={L.visible ? 'Esconder' : 'Mostrar'} onClick={(e) => { e.stopPropagation(); setLayer(L.id, (x) => ({ ...x, visible: !x.visible })) }}><Icon name={L.visible ? 'eye' : 'eyeOff'} /></button>
            {isGroup
              ? <button className="lr-fold" title={L.collapsed ? 'Mostrar camadas' : 'Recolher'} onClick={(e) => { e.stopPropagation(); setLayer(L.id, (x) => ({ ...x, collapsed: !x.collapsed })) }}>{L.collapsed ? '▸' : '▾'}</button>
              : L.kind === 'image' && asset && L.tileTint !== 'color'
                ? <img className="lr-thumb" src={asset.dataUrl} alt="" />
                : L.kind === 'design'
                  ? <span className="lr-sws" onClick={(e) => e.stopPropagation()}>{(designDef(L.design).stops ? (L.stops ?? []).map((x) => x.c) : Array.from({ length: designCols(L) }, (_, i) => L.colors?.[i] ?? L.color)).slice(0, 6).map((c, i) => (
                      <Swatch key={i} value={c} title={'Cor ' + (i + 1)} className="swatch-btn lr-sw" onChange={(v) => setLayer(L.id, (x) => designDef(x.design).stops
                        ? { ...x, stops: (x.stops ?? []).map((st, k) => (k === i ? { ...st, c: v } : st)) }
                        : { ...x, colors: Array.from({ length: designDef(x.design).colors }, (_, k) => (k === i ? v : x.colors?.[k] ?? x.color)), color: i === 0 ? v : x.color })} />
                    ))}</span>
                  : <span onClick={(e) => e.stopPropagation()}><Swatch value={L.kind === 'collar' ? L.colors?.[0] ?? L.color : fillMain(L.fill, L.color)} title={layerLabel(L)} onChange={(c) => setLayer(L.id, (x) => ({ ...x, color: c, fill: undefined, colors: x.colors && [c, ...x.colors.slice(1)] }))} className="swatch-btn lr-sw" /></span>}
            <span className="lr-ico"><Icon name={iconOf(L)} /></span>
            <span className="lr-name">{layerLabel(L)}{isGroup ? ` (${count})` : ''}</span>
            {L.maskLayer && <button className="lr-mask" title={'Máscara: ' + (L.maskLayer === '__sleeves' ? 'Mangas' : layerLabel(kit.layers.find((x) => x.id === L.maskLayer) ?? L)) + ' — clica para tirar'} onClick={(e) => { e.stopPropagation(); setLayer(L.id, (x) => ({ ...x, maskLayer: undefined, maskInvert: undefined })) }}>◐</button>}
            <button className="lr-act mask-handle" draggable title="Máscara: arrasta este botão para cima de outra camada — esta passa a ser a máscara dela"
              onDragStart={(e) => { e.stopPropagation(); dragId.current = 'mask:' + L.id; e.dataTransfer.effectAllowed = 'link'; e.dataTransfer.setData(KC_DRAG, 'mask:' + L.id) }} onDragEnd={() => { dragId.current = null }}
              onClick={(e) => { e.stopPropagation(); notify('ok', 'Arrasta o botão de máscara para cima da camada que queres mascarar') }}><Icon name="mask" size={13} /></button>
            <button className={'lr-act' + (L.locked ? ' show on' : '')} title={L.locked ? 'Desbloquear' : 'Bloquear (não se seleciona, move nem edita)'} onClick={(e) => { e.stopPropagation(); setLayer(L.id, (x) => ({ ...x, locked: !x.locked || undefined })) }}><Icon name="lock" size={13} /></button>
            <button className="lr-act" title="Mais ações (duplicar, copiar, apagar)" aria-label="Mais ações" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setCtx({ x: Math.max(8, r.right - 190), y: r.bottom + 4, layer: L.id, part }) }}><Icon name="dotsH" size={15} /></button>
          </div>
          {open && <div className="lrow-body" onClick={(e) => e.stopPropagation()}>{locked ? <><div className="muted small">Camada bloqueada — desbloqueia-a (cadeado) para a mudar.</div><fieldset disabled className="locked-body">{<LayerEditor ctx={ctx} L={L} part={part} setTexPick={setTexPick} setVecEdit={setVecEdit} pv3={(...a: Parameters<typeof pv3>) => pv3(...a)} /> /* pv3 is defined further down: call it lazily */}</fieldset></> : <LayerEditor ctx={ctx} L={L} part={part} setTexPick={setTexPick} setVecEdit={setVecEdit} pv3={(...a: Parameters<typeof pv3>) => pv3(...a)} />}</div>}
        </div>
      )
    }
    const fixedRow = (f: FixedRow): JSX.Element => {
      const id = 'fixed:' + f.id, open = openLayer === id
      const onDrop = (): void => {
        const d = dragId.current
        dragId.current = null
        if (!d) return
        if (d.startsWith('mask:') && f.id === 'sleeves') {
          const src = d.slice(5)
          up((k) => ({ ...k, sleevePattern: { ...k.sleevePattern, maskLayer: src, maskInvert: undefined }, layers: k.layers.map((x) => (x.id === src ? { ...x, visible: false } : x)) }))
        } else if (d === 'fixed:sleeves') up((k) => ({ ...k, sleeveAfter: '' }))
        else if (d === 'fixed:shortsBase' || d === 'fixed:socksBase') { const which = d === 'fixed:shortsBase' ? 'shorts' : 'socks'; up((k) => ({ ...k, baseAfter: { ...k.baseAfter, [which]: undefined } })) }
        else if (!d.startsWith('mask:') && !d.startsWith('fixed:')) {
          // dropped on a fixed row placed among the layers: the layer goes right above that row (over what it draws);
          // on a fixed row at the bottom: under every layer
          const anchor = afterOf(f)
          up((k) => ({ ...reanchor(k, d), layers: dropLayer(k.layers, d, anchor && anchor !== d && k.layers.some((x) => x.id === anchor) ? anchor : '') }))
        }
      }
      return (
        <div key={id} className="lrow-wrap">
          <div className={'lrow fixed' + (open ? ' open' : '') + (f.movable ? ' movable' : '')} onPointerDown={f.cam ? at(f.cam) : undefined} onClick={() => setOpenLayer(open ? null : id)}
            draggable={!!f.movable} onDragStart={(e) => { if (!f.movable) return; dragId.current = id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(KC_DRAG, id) }} onDragEnd={() => { dragId.current = null }}
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!e.dataTransfer.types.includes(KC_DRAG)) { dragId.current = null; return } onDrop() }}>
            <span className="lr-eye off">{f.movable ? <span className="lr-grip">⋮⋮</span> : <Icon name="lock" />}</span>
            {f.color && f.setColor ? <span onClick={(e) => e.stopPropagation()}><Swatch value={f.color} title={f.label} onChange={f.setColor} className="swatch-btn lr-sw" /></span> : <span className="lr-sw-empty" />}
            <span className="lr-ico"><Icon name={f.icon} /></span>
            <span className="lr-name">{f.label}</span>
            {f.mask && <span className="lr-mask" title={'Máscara: ' + f.mask}>◐</span>}
          </div>
          {open && <div className="lrow-body" onClick={(e) => e.stopPropagation()}>{f.body}</div>}
        </div>
      )
    }
    // the sleeves row, once dragged among the layers, is shown where it is drawn
    const afterOf = (f: FixedRow): string | undefined => (f.id === 'sleeves' ? kit.sleeveAfter : f.id === 'shortsBase' ? kit.baseAfter?.shorts : f.id === 'socksBase' ? kit.baseAfter?.socks : undefined)
    const placedAll = fixed.filter((f) => f.movable && afterOf(f) && display.some((l) => l.id === afterOf(f)))
    return (
      <>
        <div className="lrows" onContextMenu={(e) => { e.preventDefault(); setCtx({ x: e.clientX, y: e.clientY, part }) }}>
          {display.map((l) => { const here = placedAll.filter((f) => afterOf(f) === l.id); return here.length ? [...here.map(fixedRow), row(l)] : row(l) })}
          {fixed.filter((f) => !placedAll.includes(f)).map(fixedRow)}
        </div>
        <div className="add-pop">
          <Pop block primary icon="plus" label="Adicionar camada">
            {(close) => (
              <MenuList close={close} items={[
                { caption: 'Padrões' }, addItem('Designs'), addItem('Padrão'), addItem('Padrão personalizado'),
                { caption: 'Criar' }, addItem('Caneta'), addItem('Texto'), addItem('Imagem/textura'),
                { caption: 'Organizar' }, addItem('Da biblioteca'), addItem('Grupo')
              ]} />
            )}
          </Pop>
        </div>
      </>
    )
})
