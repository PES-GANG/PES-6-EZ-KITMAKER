import type { Asset } from '../../model/design'
import { askConfirm } from '../dialogs'
import type { OverlayLayer } from '../../model/design'
import { uid, normalizeGroups } from '../../model/design'
import { duplicateLayer } from '../layerKeys'
import type { TabCtx } from './ctx'

/** Layers copied with the right-click menu (kept while the app is open, so they can be pasted into another kit). */
let layerClipboard: { layers: OverlayLayer[]; assets: Record<string, Asset> } | null = null

/** Right-click menu of the layer list: copy, paste, duplicate, delete. */
export function LayerContextMenu({ ctx, menu, close, setSel, setOpenLayer }: { ctx: TabCtx; menu: { x: number; y: number; layer?: string; part: 'torso' | 'shorts' | 'socks' }; close: () => void; setSel: (s: null) => void; setOpenLayer: (id: string | null) => void }): JSX.Element {
  const { kit, assets, notify, setProject, up } = ctx
    const L = menu.layer ? kit.layers.find((x) => x.id === menu.layer) : undefined
    const copy = (): void => {
      if (!L) return
      const block = L.kind === 'group' ? normalizeGroups(kit.layers).filter((x) => x.id === L.id || x.group === L.id) : [{ ...L, group: undefined }]
      layerClipboard = { layers: JSON.parse(JSON.stringify(block)), assets: Object.fromEntries(block.filter((x) => x.assetId && assets[x.assetId]).map((x) => [x.assetId!, assets[x.assetId!]])) }
      notify('ok', block.length > 1 ? `${block.length} camadas copiadas` : 'Camada copiada')
    }
    const paste = (): void => {
      const cb = layerClipboard
      if (!cb) return
      // new ids (a group keeps its members), the layers go to this part, just above the clicked row
      const ids = new Map(cb.layers.map((x) => [x.id, uid()]))
      const P = menu.part
      const fresh = cb.layers.map((x) => ({ ...x, id: ids.get(x.id)!, group: x.group ? ids.get(x.group) : undefined, maskLayer: x.maskLayer && ids.has(x.maskLayer) ? ids.get(x.maskLayer) : undefined, part: P === 'torso' ? (x.part === 'shorts' || x.part === 'socks' ? 'torso' : x.part) : P, zones: P === 'torso' ? x.zones ?? ['front', 'back'] : undefined } as OverlayLayer))
      setProject((p) => ({ ...p, assets: { ...p.assets, ...cb.assets } }), false)
      up((k) => {
        const ls = normalizeGroups(k.layers)
        const at = L ? (() => { const i = ls.findIndex((x) => x.id === L.id); const end = L.kind === 'group' ? i + ls.filter((x) => x.group === L.id).length : i; return end + 1 })() : ls.length
        return { ...k, layers: normalizeGroups([...ls.slice(0, at), ...fresh, ...ls.slice(at)]) }
      })
      notify('ok', fresh.length > 1 ? `${fresh.length} camadas coladas` : 'Camada colada')
    }
    return (
      <div className="ctx-menu" style={{ left: menu.x, top: menu.y }} onPointerDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.preventDefault()}>
        <button disabled={!L} onClick={() => { copy(); close() }}>{L?.kind === 'group' ? 'Copiar grupo' : 'Copiar camada'}</button>
        <button disabled={!layerClipboard} onClick={() => { paste(); close() }}>Colar{layerClipboard && layerClipboard.layers.length > 1 ? ` (${layerClipboard.layers.length} camadas)` : ' camada'}</button>
        <button disabled={!L} onClick={() => { if (L) up((k) => ({ ...k, layers: duplicateLayer(k.layers, L) })); close() }}>{L?.kind === 'group' ? 'Duplicar grupo' : 'Duplicar camada'}</button>
        <div className="ctx-sep" />
        <button className="danger" disabled={!L} onClick={async () => {
          close()
          if (!L) return
          if (L.kind === 'group' && kit.layers.some((x) => x.group === L.id) && !(await askConfirm('Apagar o grupo e todas as camadas dele? (Para manter as camadas usa "Desagrupar".)', { ok: 'Apagar', danger: true }))) return
          up((k) => ({ ...k, layers: k.layers.filter((x) => x.id !== L.id && x.group !== L.id) }))
          setSel(null); setOpenLayer(null)
        }}>{L?.kind === 'group' ? 'Apagar grupo' : 'Apagar camada'}</button>
      </div>
    )
}
