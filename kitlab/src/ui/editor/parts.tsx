import { createContext, useContext, useRef, useState } from 'react'
import { MAX_LOGO } from '../../state'
import type { Asset, LogoPlacement, FabricZone, Logos, StitchKind, StitchSpec, TextureSpec } from '../../model/design'
import { uid, solid, STITCH_KINDS } from '../../model/design'
import { EMBROIDERIES, TEXTURE_LOOK } from '../../compositor/fabric'
import { loadAsset, canvasToDataUrl, canvas, ctx2d } from '../../compositor/images'
import { useFontList } from '../../fonts'
import { Icon } from '../icons'
import { Row, ColorInput, Slider, Select, AssetPicker, CropModal, Pop, MenuList, type MenuItem } from '../common'
import { TINTS, ROT_SNAPS, FABRIC_ZONES } from './consts'

/** Logos tab with each logo's own shininess: the overall value new rows start from (undefined = not in that mode). */
export const LogoShineCtx = createContext<{ all: boolean; value: number } | undefined>(undefined)

/**
 * A texture over a layer / logo / cuff: type (list), size, angle and strength. Used for the fabric ("Tecido") of layers,
 * collars and cuffs and for the embroidery ("Bordado") of logos, images and text. `slots` adds "only on these colours".
 */
export function TextureRow({ label, list, value, onChange, angle = true, slots, defaults, mix }: {
  label: string; list: [string, string][]; value?: TextureSpec; onChange: (v?: TextureSpec) => void; angle?: boolean; defaults?: Omit<TextureSpec, 'id'>; mix?: boolean
  slots?: { names: string[]; value?: number[]; onChange: (v?: number[]) => void }
}): JSX.Element {
  const look = value ? TEXTURE_LOOK[value.id] : undefined
  // switching it off and on again brings the previous values back
  const last = useRef<TextureSpec | undefined>(undefined)
  if (value) last.current = value
  return (
    <>
      <Row label={label}><Select value={value?.id ?? ''} options={[['', 'Nenhum'], ...list]} onChange={(id) => onChange(id ? { ...defaults, ...last.current, ...value, id } : undefined)} /></Row>
      {value && (
        <div className="subsec">
          <div className="subsec-title">{label} · {list.find((x) => x[0] === value.id)?.[1]}</div>
          <Row label="Escala"><Slider value={value.scale ?? 100} min={20} max={500} onChange={(scale) => onChange({ ...value, scale })} /></Row>
          {angle && <Row label="Ângulo"><Slider value={value.angle ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(a) => onChange({ ...value, angle: a })} /></Row>}
          <Row label="Intensidade"><Slider value={Math.round((value.opacity ?? look?.opacity ?? 0.5) * 100)} min={5} max={100} onChange={(o) => onChange({ ...value, opacity: o / 100 })} /></Row>
          {mix && <Row label="Mistura"><Slider value={value.mix ?? 50} min={0} max={100} onChange={(m) => onChange({ ...value, mix: m })} /></Row>}
          {slots && (
            <Row label="Só nas cores">
              <span className="sw-row">{slots.names.map((nm, i) => {
                const on = !slots.value || slots.value.includes(i)
                return <label key={i} className="check"><input type="checkbox" checked={on} onChange={(e) => {
                  const cur = slots.value ?? slots.names.map((_, j) => j)
                  const next = e.target.checked ? [...cur, i] : cur.filter((j) => j !== i)
                  slots.onChange(next.length === slots.names.length ? undefined : next)
                }} /> {nm}</label>
              })}</span>
            </Row>
          )}
        </div>
      )}
    </>
  )
}

/** A new "Mangas com ombros": the user's preferred starting values. */

/** Embroidery defaults (when a texture is picked). */
export const EMB_DEFAULTS = { scale: 70, angle: 45, opacity: 0.49 }

export function LogoBlock({ title, lp, assets, onChange, onAsset, folderHint, onRemove, extra }: {
  title: string; lp: LogoPlacement; assets: Record<string, Asset>; onChange: (lp: LogoPlacement) => void; onAsset: (a: Asset) => void; folderHint?: string; onRemove?: () => void; extra?: JSX.Element
}): JSX.Element {
  const a = lp.assetId ? assets[lp.assetId] : undefined
  const ownShine = useContext(LogoShineCtx)
  const [crop, setCrop] = useState(false)
  const [bgCut, setBgCut] = useState(false)
  const [open, setOpen] = useState(false)
  const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
  return (
    <div className="lrow-wrap">
      <div className={'lrow' + (open ? ' open' : '') + (lp.enabled && a ? '' : ' hidden')} onClick={() => setOpen(!open)}>
        <button className="lr-eye" title={lp.enabled ? 'Esconder' : 'Mostrar'} onClick={(e) => { stop(e); onChange({ ...lp, enabled: !lp.enabled }) }}><Icon name={lp.enabled ? 'eye' : 'eyeOff'} /></button>
        {a ? <img className="lr-thumb" src={a.dataUrl} alt="" /> : <span className="lr-sw-empty" />}
        <span className="lr-name">{title}{a ? '' : ' — sem logo'}</span>
        <span onClick={stop} className="lr-tools">
          <AssetPicker label={a ? '↻' : '+ Logo'} max={MAX_LOGO} onPick={(x) => { onAsset(x); onChange({ ...lp, assetId: x.id, enabled: true }) }} folderHint={folderHint} />
          {(a || onRemove) && (
            <Pop iconOnly icon="dotsH" title="Mais ações" align="right">
              {(close) => (
                <MenuList close={close} items={[
                  ...(a ? [{ label: 'Recortar…', icon: 'crop', title: 'Recortar este logo', onClick: () => setCrop(true) }, { label: 'Remover o fundo…', icon: 'wand', title: 'Remover o fundo: clica na cor a tirar', onClick: () => setBgCut(true) }, 'sep'] as MenuItem[] : []),
                  { label: 'Remover', icon: 'trash', danger: true, onClick: onRemove ?? (() => onChange({ ...lp, assetId: undefined, enabled: false })) }
                ]} />
              )}
            </Pop>
          )}
        </span>
        {crop && a && <CropModal asset={a} onCancel={() => setCrop(false)} onDone={(x) => { setCrop(false); if (x.id !== a.id) { onAsset(x); onChange({ ...lp, assetId: x.id }) } }} />}
        {bgCut && a && <CropModal asset={a} initialMode="bg" onCancel={() => setBgCut(false)} onDone={(x) => { setBgCut(false); if (x.id !== a.id) { onAsset(x); onChange({ ...lp, assetId: x.id }) } }} />}
      </div>
      {open && <div className="lrow-body" onClick={stop}>
      {extra}
      {lp.enabled && a && (
        <>
          <Row label="Cor"><Select value={lp.tint} options={TINTS} onChange={(tint) => onChange({ ...lp, tint })} /></Row>
          {lp.tint === 'mono' && <Row label="Cor do logo"><ColorInput value={lp.color ?? '#ffffff'} onChange={(color) => onChange({ ...lp, color })} /></Row>}
          <Row label="Contorno"><Slider value={lp.outlineWidth ?? 0} min={0} max={30} onChange={(outlineWidth) => onChange({ ...lp, outlineWidth })} /></Row>
          {(lp.outlineWidth ?? 0) > 0 && <Row label="Cor do contorno"><ColorInput value={lp.outlineColor ?? '#ffffff'} onChange={(outlineColor) => onChange({ ...lp, outlineColor })} /></Row>}
          {(lp.outlineWidth ?? 0) > 0 && <Row label="Relevo"><Slider value={lp.outlineRelief ?? 0} min={0} max={100} onChange={(outlineRelief) => onChange({ ...lp, outlineRelief: outlineRelief || undefined })} /></Row>}
          <TextureRow label="Bordado" list={EMBROIDERIES} defaults={EMB_DEFAULTS} value={lp.embroidery} onChange={(embroidery) => onChange({ ...lp, embroidery })} />
          <Row label="Tamanho"><Slider value={lp.size} min={30} max={700} onChange={(size) => onChange({ ...lp, size })} /></Row>
          <Row label="Esquerda / direita"><Slider value={lp.dx} min={-600} max={600} snaps={[0]} onChange={(dx) => onChange({ ...lp, dx })} /></Row>
          <Row label="Baixo / cima"><Slider invert value={lp.dy} min={-600} max={600} snaps={[0]} onChange={(dy) => onChange({ ...lp, dy })} /></Row>
          <Row label="Rotação"><Slider value={lp.rot ?? 0} min={-180} max={180} snaps={ROT_SNAPS} onChange={(rot) => onChange({ ...lp, rot: rot || undefined })} /></Row>
          {ownShine && (
            <Row label="Brilho">
              <label className="check" title="Só na pré-visualização 3D"><input type="checkbox" checked={lp.shine !== -1} onChange={(e) => onChange({ ...lp, shine: e.target.checked ? undefined : -1 })} /> {lp.shine === -1 ? 'Desligado' : lp.shine == null ? (ownShine.all ? 'Igual em todos' : 'Brilho geral') : ''}</label>
              {lp.shine !== -1 && <Slider value={lp.shine ?? ownShine.value} min={0} max={100} onChange={(shine) => onChange({ ...lp, shine })} />}
            </Row>
          )}
        </>
      )}
      </div>}
    </div>
  )
}

/** Every font installed on the PC (the list updates by itself when one is installed). */
export function FontSelect({ value, onChange }: { value: string; onChange: (f: string) => void }): JSX.Element {
  return <FontPicker value={value} onChange={onChange} />
}
/** Font list with each name written in its own font. */
export function FontPicker({ value, onChange }: { value: string; onChange: (f: string) => void }): JSX.Element {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const fonts = useFontList()
  const shown = q ? fonts.filter((f) => f.toLowerCase().includes(q.toLowerCase())) : fonts
  return (
    <span className="font-picker">
      <button type="button" className="fp-btn" style={{ fontFamily: `"${value}"` }} onClick={(e) => { e.preventDefault(); setOpen(!open); setQ('') }}><span className="fp-sample">ABC 0123</span> {value} ▾</button>
      {open && (
        <div className="fp-list" onMouseLeave={() => setOpen(false)}>
          <input className="fp-search" autoFocus placeholder={`Pesquisar entre ${fonts.length} fontes…`} value={q} onChange={(e) => setQ(e.target.value)} />
          {shown.map((f) => (
            <button type="button" key={f} className={'fp-item' + (f === value ? ' on' : '')} style={{ fontFamily: `"${f}"` }} onClick={(e) => { e.preventDefault(); onChange(f); setOpen(false) }}>
              <span className="fp-sample">ABCDEF 012345</span><span className="fp-name">{f}</span>
            </button>
          ))}
        </div>
      )}
    </span>
  )
}
export async function patternMask(a: Asset): Promise<{ asset: Asset; mono: boolean }> {
  const img = await loadAsset(a)
  const w = img.width, h = img.height, c = canvas(w, h), g = ctx2d(c)
  g.drawImage(img as CanvasImageSource, 0, 0)
  const id = g.getImageData(0, 0, w, h), d = id.data
  let sat = 0, opaque = 0, n = 0
  for (let i = 0; i < d.length; i += 16) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); sat += mx ? (mx - mn) / mx : 0; if (d[i + 3] > 240) opaque++; n++ }
  if (sat / n > 0.18) return { asset: a, mono: false }
  const solid = opaque / n > 0.98
  for (let i = 0; i < d.length; i += 4) {
    const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    const alpha = solid ? 255 - lum : d[i + 3]
    d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = alpha
  }
  g.putImageData(id, 0, 0)
  return { asset: { id: uid(), name: a.name + ' (padrão)', dataUrl: await canvasToDataUrl(c) }, mono: true }
}
/** PES-style switch. */
export function Chip({ on, label, title, onChange }: { on: boolean; label: string; title?: string; onChange: (v: boolean) => void }): JSX.Element {
  return <button type="button" title={title} className={'chip' + (on ? ' on' : '')} aria-pressed={on} onClick={() => onChange(!on)}>{label}</button>
}

export function Toggle({ on, label, onChange }: { on: boolean; label: string; onChange: (v: boolean) => void }): JSX.Element {
  return <button type="button" className={'toggle' + (on ? ' on' : '')} onClick={() => onChange(!on)}><span className="knob" />{label}</button>
}
/** Blend modes grouped like image editors (separators between families). */
export function BlendSelect({ value, onChange }: { value: string; onChange: (v: string) => void }): JSX.Element {
  const groups: [string, string][][] = [[['source-over', 'Normal']], [['darken', 'Escurecer'], ['multiply', 'Multiplicar'], ['color-burn', 'Queimar cor']],
    [['lighten', 'Aclarar'], ['screen', 'Ecrã'], ['color-dodge', 'Subexpor cor']], [['overlay', 'Sobrepor'], ['soft-light', 'Luz suave'], ['hard-light', 'Luz forte']],
    [['difference', 'Diferença'], ['exclusion', 'Exclusão']], [['hue', 'Matiz'], ['saturation', 'Saturação'], ['color', 'Cor'], ['luminosity', 'Luminosidade']]]
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      {groups.map((g, i) => [i > 0 && <option key={'s' + i} disabled>──────────</option>, ...g.map(([v, l]) => <option key={v} value={v}>{l}</option>)])}
    </select>
  )
}
export function ZonePicker({ value, onChange }: { value: FabricZone[]; onChange: (z: FabricZone[]) => void }): JSX.Element {
  return (
    <Row label="Onde">
      {FABRIC_ZONES.map(([z, label]) => (
        <label key={z} className="check"><input type="checkbox" checked={value.includes(z)} onChange={(e) => onChange(e.target.checked ? [...value, z] : value.filter((x) => x !== z))} /> {label}</label>
      ))}
    </Row>
  )
}

/** Stitching controls (layers, groups, cuffs). New stitching: topstitch, centred, intensity 32, scale 45. */
export function StitchEditor({ value: st, onChange, label = 'Costura', def }: { value: StitchSpec | undefined; onChange: (s: StitchSpec | undefined) => void; label?: string; def?: StitchSpec }): JSX.Element {
  // switching it off and on again brings the previous values back
  const last = useRef<StitchSpec | undefined>(undefined)
  if (st) last.current = st
  const setSt = (patch: Partial<StitchSpec>): void => onChange({ kind: 'dashed', side: 'center', opacity: 0.3, scale: 45, relief: 0, ...def, ...last.current, ...st, ...patch })
  return (
    <>
      <Row label={label}><Select value={st?.kind ?? ''} options={[['', 'Nenhum'], ...STITCH_KINDS]} onChange={(k) => (k ? setSt({ kind: k as StitchKind }) : onChange(undefined))} /></Row>
      {st && (
        <div className="subsec">
          <div className="subsec-title">{label} · {STITCH_KINDS.find((x) => x[0] === st.kind)?.[1]}</div>
          <Row label="Lado"><Select value={st.side} options={[['center', 'Centrado'], ['in', 'Por dentro'], ['out', 'Por fora']]} onChange={(side) => setSt({ side: side as StitchSpec['side'] })} /></Row>
          <Row label="Intensidade"><Slider value={Math.round(st.opacity * 100)} min={0} max={100} onChange={(o) => setSt({ opacity: o / 100 })} /></Row>
          <Row label="Escala"><Slider value={st.scale} min={20} max={300} onChange={(scale) => setSt({ scale })} /></Row>
          <Row label="Linha">
            <Select value={st.color ? 'color' : 'auto'} options={[['auto', 'Relevo (sombra e luz)'], ['color', 'Cor própria']]} onChange={(m) => setSt({ color: m === 'color' ? st.color ?? '#ffffff' : undefined })} />
            {st.color && <ColorInput value={st.color} onChange={(color) => setSt({ color })} />}
          </Row>
          <Row label="Relevo"><Slider value={st.relief ?? 0} min={0} max={100} onChange={(relief) => setSt({ relief: relief || undefined })} /></Row>
        </div>
      )}
    </>
  )
}

/** Shininess of one thing in the 3D preview: off = the fabric's. */
export function ShineRow({ value, fallback, onChange, label = 'Brilho' }: { value: number | undefined; fallback: number; onChange: (v: number | undefined) => void; label?: string }): JSX.Element {
  return (
    <Row label={label}>
      <label className="check" title="Só na pré-visualização 3D"><input type="checkbox" checked={value != null} onChange={(e) => onChange(e.target.checked ? fallback : undefined)} /> {value == null ? 'Igual ao tecido da camisola' : ''}</label>
      {value != null && <Slider value={value} min={0} max={100} onChange={onChange} />}
    </Row>
  )
}
