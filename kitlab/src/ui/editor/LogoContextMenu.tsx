import type { Asset, LogoPlacement, Logos } from '../../model/design'
import type { ListKey } from './consts'
import type { TabCtx } from './ctx'

/** Right-click copy of a logo / sponsor (its image, colours, size and place), also between kits and teams. */
let logoClipboard: { lp: LogoPlacement; asset?: Asset } | null = null

/** Right-click menu of a logo row: copy its look, paste over another logo, duplicate (lists), add to the other kits. */
export function LogoContextMenu({ ctx, menu, close, toOtherKits }: { ctx: TabCtx; menu: { x: number; y: number; lp: LogoPlacement; set: (n: LogoPlacement) => void; key?: ListKey; i?: number }; close: () => void; toOtherKits: (key: ListKey, lp: LogoPlacement) => void }): JSX.Element {
  const { assets, notify, addAsset, up } = ctx
  const setLogos = (fn: (l: Logos) => Logos): void => up((k) => ({ ...k, logos: fn(k.logos) }))
    const { lp, set, key, i } = menu
    const cb = logoClipboard
    return (
      <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
        <button onClick={() => { logoClipboard = { lp: JSON.parse(JSON.stringify(lp)), asset: lp.assetId ? assets[lp.assetId] : undefined }; notify('ok', 'Logo copiado'); close() }}>Copiar logo</button>
        <button disabled={!cb} onClick={() => {
          if (!cb) return
          if (cb.asset) addAsset(cb.asset)
          // the copied look over this one (this row keeps its own place: side / spot / position in the back)
          set({ ...lp, ...cb.lp, side: lp.side ?? cb.lp.side, spot: lp.spot ?? cb.lp.spot, place: lp.place ?? cb.lp.place, brand: lp.brand, alsoShorts: lp.alsoShorts, alsoSocks: lp.alsoSocks, alsoSleeves: lp.alsoSleeves })
          notify('ok', 'Logo colado'); close()
        }}>Colar aqui</button>
        {key && <button disabled={!cb} onClick={() => { if (!cb) return; if (cb.asset) addAsset(cb.asset); setLogos((l) => ({ ...l, [key]: [...(l[key] ?? []), { ...cb.lp, brand: undefined }] })); notify('ok', 'Logo colado como novo'); close() }}>Colar como novo</button>}
        {key && i !== undefined && <button onClick={() => { setLogos((l) => { const list = l[key] ?? []; return { ...l, [key]: [...list.slice(0, i + 1), { ...list[i], brand: undefined, dy: list[i].dy + 60 }, ...list.slice(i + 1)] } }); close() }}>Duplicar</button>}
        {key && <button onClick={() => { toOtherKits(key, lp); close() }}>Adicionar aos outros kits</button>}
      </div>
    )
}
