import { memo } from 'react'
import { solid, fillMain } from '../../model/design'
import { LAYER_FABRICS } from '../../compositor/fabric'
import { Row, ColorInput } from '../common'
import { FillRow } from '../FillInput'
import { LayerList, type ListProps } from './LayerList'
import { TextureRow, Toggle } from './parts'
import { RecolorRows } from './RecolorRows'
import type { TabCtx } from './ctx'

export const SocksTab = memo(function SocksTab({ ctx, partPal, listProps }: { ctx: TabCtx; partPal: Record<string, string[]>; listProps: ListProps }): JSX.Element {
  const { kit, up, setFill } = ctx
  const F = kit.fills ?? {}
  return (
    <div className="layers-panel"><LayerList ctx={ctx} part="socks" {...listProps} fixed={[
      { id: 'socksBase', label: 'Base', icon: 'base', movable: kit.base.kind === 'template', color: fillMain(F.socks, kit.colors.socks), setColor: (c) => setFill('socks', solid(c)), body: (kit.base.kind === 'template' ? <><FillRow label="Cor" value={F.socks ?? solid(kit.colors.socks)} onChange={(f) => setFill('socks', f)} /><Toggle on={!!kit.socksColor2} label="Uma cor por meia" onChange={(v) => up((k) => ({ ...k, socksColor2: v ? k.socksColor2 ?? k.colors.shirt2 : undefined }))} />{kit.socksColor2 && <Row label="Cor da outra meia"><ColorInput value={kit.socksColor2} onChange={(socksColor2) => up((k) => ({ ...k, socksColor2 }))} /></Row>}<TextureRow label="Tecido" list={LAYER_FABRICS} value={kit.socksFabric ?? undefined} defaults={{ scale: 110, opacity: 0.1, mix: 50 }} mix onChange={(socksFabric) => up((k) => ({ ...k, socksFabric: socksFabric ?? null }))} /></> : <>{<RecolorRows ctx={ctx} group="socks" partPal={partPal} />}<TextureRow label="Tecido" list={LAYER_FABRICS} value={kit.socksFabric ?? undefined} defaults={{ scale: 110, opacity: 0.1, mix: 50 }} mix onChange={(socksFabric) => up((k) => ({ ...k, socksFabric: socksFabric ?? null }))} /></>) }
    ]} /></div>
  )
})
