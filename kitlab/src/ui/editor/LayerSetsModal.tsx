import { LayerSetPicker, instantiateSet } from '../LayerSets'
import type { TabCtx } from './ctx'

/** Inserts a layer set from the library into the open kit. */
export function LayerSetsModal({ ctx, onClose }: { ctx: TabCtx; onClose: () => void }): JSX.Element {
  const { kit, setProject, notify } = ctx
  return <LayerSetPicker onClose={onClose} onInsert={(s, withColors) => {
      const { layers, assets: na } = instantiateSet(s)
      const c = withColors ? s.colors ?? {} : {}
      setProject((p) => ({ ...p, assets: { ...p.assets, ...na }, kits: p.kits.map((k) => {
        if (k.slot !== kit.slot) return k
        const colors = { ...k.colors }
        if (c.torso) { colors.shirt = c.torso; colors.collar = c.torso }
        if (c.sleeves) { colors.sleeves = c.sleeves; colors.cuffs = c.sleeves }
        if (c.shorts) colors.shorts = c.shorts
        if (c.socks) colors.socks = c.socks
        return { ...k, colors, layers: [...k.layers, ...layers] }
      }) }))
      onClose()
      notify('ok', `${layers.length} camada(s) inseridas: ${s.name}`)
    }} />
}
