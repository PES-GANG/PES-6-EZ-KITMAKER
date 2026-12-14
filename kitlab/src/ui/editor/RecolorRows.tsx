import { memo } from 'react'
import { Row, ColorInput } from '../common'
import { RECOLOR_PARTS } from './consts'
import type { TabCtx } from './ctx'

export const RecolorRows = memo(function RecolorRows({ ctx, group, partPal }: { ctx: TabCtx; group: string; partPal: Record<string, string[]> }): JSX.Element | null {
  const { kit, up } = ctx
    if (kit.base.kind !== 'image') return null
    return (
      <>
        <div className="muted small">Cores detetadas no kit importado — muda a cor e o sombreado/tecido mantém-se.</div>
        {RECOLOR_PARTS[group].map(([part, label]) => (
          <div key={part} className="recolor-part">
            <div className="sub-title">{label}</div>
            {(partPal[part] ?? []).map((from, i) => {
              const m = kit.base.recolor?.find((r) => r.from === from && r.part === part)
              return (
                <Row key={from} label="">
                  <span className="swatch big" style={{ background: from }} /> →
                  <ColorInput value={m?.to ?? from} onChange={(to) => up((k) => ({
                    ...k,
                    colors: i === 0 ? { ...k.colors, [part]: to } : k.colors,
                    base: { ...k.base, recolor: [...(k.base.recolor ?? []).filter((r) => !(r.from === from && r.part === part)), ...(to === from ? [] : [{ from, to, part }])] }
                  }))} />
                  {m && <button className="btn tiny ghost" title="Repor" onClick={() => up((k) => ({ ...k, base: { ...k.base, recolor: (k.base.recolor ?? []).filter((r) => !(r.from === from && r.part === part)) } }))}>↺</button>}
                </Row>
              )
            })}
            {!partPal[part]?.length && <span className="muted small">a analisar…</span>}
          </div>
        ))}
      </>
    )
})
