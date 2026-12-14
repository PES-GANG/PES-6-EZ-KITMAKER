import { useEffect, useRef, useState } from 'react'
import { useApp, rawAssetFromFile } from '../../state'
import type { Asset, KitDesign, Logos } from '../../model/design'
import { uid, defaultDesign, kitAssetIds, type OverlayLayer } from '../../model/design'
import { generateSet, teamColorsFromPalette } from '../../model/templates'
import { palette, loadAsset, trim, canvasToDataUrl } from '../../compositor/images'
import { preparePhoto, renderPhotoKit, prepareShorts, renderShorts, prepareSocks, renderSocks, FIT_DEFAULTS, type Garment, type Fit, type PhotoParts, type ShortsParts, type SockParts } from '../../auto'
import type { TabCtx } from './ctx'


const SLIDERS: [keyof Fit, string, number, number][] = [['width', 'Largura', 60, 120], ['height', 'Altura', 70, 130], ['dy', 'Subir / descer', -200, 200], ['dx', 'Esquerda / direita', -150, 150]]
const TABS: [Garment, string][] = [['shirt', 'Camisola'], ['shorts', 'Calções'], ['socks', 'Meias']]
/** The layer each garment's photo is painted on, and the kit field that remembers the photos. */
const LAYER: Record<Garment, string> = { shirt: 'auto-photo', shorts: 'auto-photo-shorts', socks: 'auto-photo-socks' }
const FIELD = { shirt: 'photo', shorts: 'photoShorts', socks: 'photoSocks' } as const
const HINT: Record<Garment, string> = {
  shirt: 'Foto da camisola de frente, com fundo liso. A foto de trás é opcional.',
  shorts: 'Foto dos calções de frente, com fundo liso. A foto de trás é opcional.',
  socks: 'Foto de uma meia (ou do par), com fundo liso.'
}

interface State { front?: Asset; back?: Asset; fit: Fit; parts?: PhotoParts | ShortsParts | SockParts }
const cut = async (g: Garment, front: Asset, back?: Asset): Promise<PhotoParts | ShortsParts | SockParts> => {
  const f = await loadAsset(front), b = back ? await loadAsset(back) : undefined
  return g === 'shirt' ? preparePhoto(f, b) : g === 'shorts' ? prepareShorts(f, b) : prepareSocks(f)
}

/** Auto kit maker: a kit from the crest colours, or shirt, shorts and socks from photos. Name / number settings are
 *  kept. Every result goes straight onto the kit, so the 3D view shows it; "Cancel" puts the old one back. */
export function AutoModal({ ctx, onClose }: { ctx: TabCtx; onClose: () => void }): JSX.Element {
  const { project, assets, setProject, notify } = ctx
  const kit = useRef(ctx.kit).current // as it was when the window opened
  const [tab, setTab] = useState<Garment>('shirt')
  const [st, setSt] = useState<Record<Garment, State>>({ shirt: { fit: FIT_DEFAULTS.shirt }, shorts: { fit: FIT_DEFAULTS.shorts }, socks: { fit: FIT_DEFAULTS.socks } })
  const patch = (g: Garment, p: Partial<State>): void => setSt((s) => ({ ...s, [g]: { ...s[g], ...p } }))
  const [done, setDone] = useState(false)
  const [warn, setWarn] = useState<string>()
  const [busy, setBusy] = useState(false)
  const added = useRef(new Set<string>()) // assets this window put in the project
  const changed = useRef(false)

  const show = (k: KitDesign, list: Asset[] = []): void => {
    for (const a of list) if (!ctx.assets[a.id]) added.current.add(a.id)
    setProject((p) => {
      const all = { ...p.assets }
      for (const a of list) all[a.id] = a
      return { ...p, assets: all, kits: p.kits.map((x) => (x.slot === kit.slot ? k : x)) }
    }, !changed.current) // one undo step for the whole session of the window
    changed.current = true
    setDone(true)
  }
  /** Drops the pictures no kit uses any more among the ones this window knows about. */
  const sweep = (ids: Iterable<string>, kits?: KitDesign): void => setProject((p) => {
    const next = kits ? p.kits.map((x) => (x.slot === kit.slot ? kits : x)) : p.kits
    const used = new Set(next.flatMap((k) => [...kitAssetIds(k)]))
    const all = { ...p.assets }
    for (const id of ids) if (!used.has(id)) delete all[id]
    return { ...p, assets: all, kits: next }
  }, false)
  const cancel = (): void => {
    if (changed.current) sweep(added.current, kit)
    onClose()
  }
  const accept = (): void => {
    sweep([...added.current, ...kit.layers.filter((l) => Object.values(LAYER).includes(l.id)).map((l) => l.assetId ?? '')])
    onClose()
  }
  const keep = (k: KitDesign): KitDesign => ({ ...k, slot: kit.slot, numbers: kit.numbers, config: kit.config, competition: kit.competition })
  const run = async (fn: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try { await fn() } catch (e) { notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
  }

  const fromCrest = (random: boolean): Promise<void> => run(async () => {
    const crest = project.crestAssetId ? assets[project.crestAssetId] : undefined
    const [c1, c2, c3] = crest ? teamColorsFromPalette(palette(trim(await loadAsset(crest)), 5)) : [kit.colors.shirt, kit.colors.shirt2, kit.colors.shirt3]
    const t = (id: string): string => (random ? 'random' : id)
    const logos: Logos = JSON.parse(JSON.stringify(kit.logos))
    const [made] = generateSet({ c1, c2, c3, slots: [kit.slot], templates: { home: t('classic'), away: t('classic'), third: t('modern'), gk: t('classic') }, logos })
    setSt((s) => ({ shirt: { ...s.shirt, parts: undefined }, shorts: { ...s.shorts, parts: undefined }, socks: { ...s.socks, parts: undefined } }))
    setWarn(undefined)
    show(keep(made))
  })

  const pick = (key: 'front' | 'back'): Promise<void> => run(async () => {
    const f = await window.kc.pickFiles([{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp'] }])
    if (f[0]) patch(tab, { [key]: await rawAssetFromFile(f[0]), parts: undefined })
  })

  // the photo already has its crests and brands: those logo layers go off
  const off = <T extends { enabled: boolean }>(l: T): T => ({ ...l, enabled: false })

  const paint = async (g: Garment, s: State, f: Fit): Promise<void> => {
    const live = ctx.kit
    const front = s.front!, back = g === 'socks' ? undefined : s.back
    const shirt = g === 'shirt' ? renderPhotoKit(s.parts as PhotoParts, f) : undefined
    const tex = shirt?.tex ?? (g === 'shorts' ? renderShorts(s.parts as ShortsParts, f) : renderSocks(s.parts as SockParts, f))
    const asset: Asset = { id: uid(), name: 'foto ' + g + ' ' + kit.slot, dataUrl: await canvasToDataUrl(tex) }
    const photo = { front: { asset: front.id }, ...(back ? { back: { asset: back.id } } : {}), fit: f }
    const list = [asset, front, ...(back ? [back] : [])]
    const layer: OverlayLayer = { id: LAYER[g], name: 'Foto', kind: 'image', fit: 'uv', part: g === 'shirt' ? 'torso' : g, assetId: asset.id, visible: true, opacity: 1, color: '#ffffff' }
    setWarn(shirt && !shirt.sleeves ? 'Não encontrei as mangas na foto: ficam na cor da camisola' : undefined)
    // the same photos moved around: only the painted layer changes, so what was edited since stays
    const before = live[FIELD[g]]
    if (before?.front.asset === photo.front.asset && before.back?.asset === photo.back?.asset && live.layers.some((l) => l.id === LAYER[g])) {
      show({ ...live, [FIELD[g]]: photo, layers: live.layers.map((l) => (l.id === LAYER[g] ? { ...l, assetId: asset.id } : l)) }, list)
      return
    }
    if (shirt) {
      // a new shirt colours the whole kit; shorts and socks already made from photos are kept
      const base = defaultDesign(kit.slot, shirt.main, shirt.accent)
      const logos: Logos = { ...live.logos, crest: off(live.logos.crest), brand: off(live.logos.brand), sponsor: off(live.logos.sponsor), backSponsor: off(live.logos.backSponsor), sleeveBadge: off(live.logos.sleeveBadge), sponsors: [], backSponsors: [], sleeveBadges: [] }
      const others = live.layers.filter((l) => l.id === LAYER.shorts || l.id === LAYER.socks)
      // no painted cuffs: they would cover the ones in the photo
      show({ ...keep(base), photo, photoShorts: live.photoShorts, photoSocks: live.photoSocks, cuffs: { ...base.cuffs!, style: 'none' }, logos, layers: [layer, ...others] }, list)
      return
    }
    const logos: Logos = g === 'shorts'
      ? { ...live.logos, shortsCrest: off(live.logos.shortsCrest), shortsBrand: off(live.logos.shortsBrand), shortsSponsors: [] }
      : { ...live.logos, socksBrand: off(live.logos.socksBrand), socksSponsors: [] }
    show({ ...live, [FIELD[g]]: photo, logos, layers: [...live.layers.filter((l) => l.id !== LAYER[g]), layer] }, list)
  }

  // opened again on a kit made from photos: bring them and their placement back, ready to adjust
  useEffect(() => {
    void run(async () => {
      for (const [g] of TABS) {
        const p = kit[FIELD[g]]
        const front = p && assets[p.front.asset]
        if (!p || !front) continue
        const back = p.back ? assets[p.back.asset] : undefined
        patch(g, { front, back, fit: p.fit, parts: await cut(g, front, back) })
      }
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const cur = st[tab]
  const fromPhoto = (): Promise<void> => run(async () => {
    const parts = await cut(tab, cur.front!, tab === 'socks' ? undefined : cur.back)
    patch(tab, { parts })
    await paint(tab, { ...cur, parts }, cur.fit)
  })
  const repaint = (f: Fit): void => { patch(tab, { fit: f }); if (cur.parts) void run(() => paint(tab, cur, f)) }

  return (
    // the window sits to the left and lets the mouse through everywhere else: the 3D view can be turned while adjusting
    <div className="modal-bg" style={{ background: 'transparent', justifyContent: 'flex-start', paddingLeft: 12, pointerEvents: 'none' }}>
      <div className="modal kitlab-import origin-modal" style={{ pointerEvents: 'auto', width: 440, maxHeight: '92vh', overflowY: 'auto', display: 'block' }}>
        <div className="modal-head"><b>Criar kit automaticamente</b><div className="grow" /><button className="btn ghost" onClick={cancel}>✕</button></div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '8px 14px 14px' }}>
        <div className="sub-title">Pelas cores do emblema</div>
        <div className="btn-row">
          <button className="btn small" disabled={busy} onClick={() => void fromCrest(false)}>Gerar</button>
          <button className="btn small" disabled={busy} onClick={() => void fromCrest(true)}>Outro desenho</button>
        </div>
        <div className="sub-title">A partir de uma foto</div>
        <div className="seg">
          {TABS.map(([g, label]) => <button key={g} className={tab === g ? 'active' : ''} onClick={() => setTab(g)}>{label}</button>)}
        </div>
        <div className="muted small">{HINT[tab]}</div>
        <div className="btn-row">
          <button className="btn small" disabled={busy} onClick={() => void pick('front')}>{cur.front ? 'Frente ✓' : 'Foto da frente…'}</button>
          {tab !== 'socks' && <button className="btn small" disabled={busy} onClick={() => void pick('back')}>{cur.back ? 'Trás ✓' : 'Foto de trás…'}</button>}
          <button className="btn small primary" disabled={busy || !cur.front} onClick={() => void fromPhoto()}>Gerar da foto</button>
        </div>
        {cur.parts && (
          <>
            <div className="sub-title">Ajustar a foto</div>
            {SLIDERS.map(([key, label, min, max]) => (
              <label key={tab + key} className="inline">
                <span style={{ width: 130 }}>{label}</span>
                {/* repainted when the slider is let go: painting on every step would lag */}
                <input type="range" min={min} max={max} value={cur.fit[key]} style={{ flex: 1 }} onChange={(e) => patch(tab, { fit: { ...cur.fit, [key]: Number(e.target.value) } })} onPointerUp={(e) => repaint({ ...cur.fit, [key]: Number(e.currentTarget.value) })} onKeyUp={(e) => repaint({ ...cur.fit, [key]: Number(e.currentTarget.value) })} />
                <span className="muted small" data-notr style={{ width: 40, textAlign: 'right' }}>{cur.fit[key]}</span>
              </label>
            ))}
            <button className="btn small" disabled={busy} onClick={() => repaint(FIT_DEFAULTS[tab])}>Repor</button>
          </>
        )}
        {busy && <div className="muted small"><span className="spinner" /></div>}
        {warn && tab === 'shirt' && <div className="warn-box">⚠ {warn}</div>}
        <div className="btn-row">
          <button className="btn primary" disabled={!done || busy} onClick={accept}>Aceitar</button>
          <button className="btn ghost" disabled={busy} onClick={cancel}>Cancelar</button>
        </div>
        </div>
      </div>
    </div>
  )
}
