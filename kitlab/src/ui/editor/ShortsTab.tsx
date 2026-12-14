import { memo } from 'react'
import { solid, fillMain, SHORTS_HEM_STITCH, MID_STITCH } from '../../model/design'
import { FillRow } from '../FillInput'
import { LayerList, type ListProps } from './LayerList'
import { RecolorRows } from './RecolorRows'
import { Toggle, StitchEditor } from './parts'
import type { TabCtx } from './ctx'

export const ShortsTab = memo(function ShortsTab({ ctx, partPal, listProps }: { ctx: TabCtx; partPal: Record<string, string[]>; listProps: ListProps }): JSX.Element {
  const { kit, up, setFill } = ctx
  const F = kit.fills ?? {}
  return (
    <>
      <div className="layers-panel"><LayerList ctx={ctx} part="shorts" {...listProps} fixed={[
        { id: 'shortsBase', label: 'Base', icon: 'base', movable: kit.base.kind === 'template', color: fillMain(F.shorts, kit.colors.shorts), setColor: (c) => setFill('shorts', solid(c)), body: (<>
        {kit.base.kind === 'template' ? (
          <>
            <FillRow label="Cor base" value={F.shorts ?? solid(kit.colors.shorts)} onChange={(f) => setFill('shorts', f)} />
          </>
        ) : <RecolorRows ctx={ctx} group="shorts" partPal={partPal} />}
        {kit.fabric && <Toggle on={kit.fabricShorts !== false} label="Tecido do kit nos calções" onChange={(v) => up((k) => ({ ...k, fabricShorts: v ? undefined : false }))} />}
        <StitchEditor label="Costura da bainha" def={SHORTS_HEM_STITCH} value={kit.shortsHem ?? undefined} onChange={(shortsHem) => up((k) => ({ ...k, shortsHem: shortsHem ?? null }))} />
        <StitchEditor label="Costura da braguilha e de trás" def={MID_STITCH} value={kit.shortsMid ?? undefined} onChange={(shortsMid) => up((k) => ({ ...k, shortsMid: shortsMid ?? null }))} />
        {kit.base.kind !== 'template' && <div className="muted small">O tecido do kit (separador da camisola, "Tecido e costuras") também cobre os calções.</div>}
      </>) }
      ]} /></div>
    </>
  )
})
