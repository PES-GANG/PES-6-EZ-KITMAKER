import { useEffect, useState } from 'react'
import { Row, Select, Slider, Sub } from '../common'
import { Toggle } from './parts'
import { DEFAULT_SIDES, useBadgePreview } from './badgePreview'
import type { TabCtx } from './ctx'

/**
 * The competition badge the game draws on the sleeves: pick which one to preview, then set where it sits on each sleeve (config.txt
 * RightShort/Long and LeftShort/Long X and Y, 0 to 31; the same numbers for short and long sleeves). The badge itself is the game's, not part of the kit texture.
 */
export function CompBadgeSub({ ctx }: { ctx: TabCtx }): JSX.Element | null {
  const { project, cfg, setCfg } = ctx
  const teamId = project.teamId
  const [comps, setComps] = useState<{ code: string; label: string }[]>([])
  const picked = useBadgePreview((s) => s.code[teamId] ?? '')
  const pick = useBadgePreview((s) => s.set)
  const shown = useBadgePreview((s) => s.sides[teamId] ?? DEFAULT_SIDES)
  const setSide = useBadgePreview((s) => s.setSide)
  useEffect(() => { setComps([]); if (teamId >= 0) window.kc.listBadgeComps(teamId).then((l) => setComps([...l].sort((a, b) => a.label.localeCompare(b.label, 'pt')))).catch(() => undefined) }, [teamId])
  if (teamId < 0) return null
  const side = (left: boolean): JSX.Element => {
    const k = left ? 'Left' : 'Right'
    const set = (axis: 'X' | 'Y', v: number): void => { setCfg(`${k}Short${axis}`, v); setCfg(`${k}Long${axis}`, v) }
    return (
      <>
        <Toggle on={shown[left ? 'left' : 'right']} label={left ? 'Manga esquerda' : 'Manga direita'} onChange={(v) => setSide(teamId, left ? 'left' : 'right', v)} />
        {shown[left ? 'left' : 'right'] && (
          <>
            <Row label="X (à volta do braço)"><Slider value={cfg(`${k}ShortX`, left ? 0 : 14)} min={0} max={31} onChange={(v) => set('X', v)} /></Row>
            <Row label="Y (ao longo do braço)"><Slider value={cfg(`${k}ShortY`, left ? 31 : 12)} min={0} max={31} onChange={(v) => set('Y', v)} /></Row>
          </>
        )}
      </>
    )
  }
  return (
    <Sub id="logos-comp-badge" title="Badge de competição (apenas pré-visualização)">
      <Row label="Competição"><Select value={picked} options={[['', 'A da equipa (automático)'], ...comps.map((c) => [c.code, c.label] as [string, string])]} onChange={(v) => pick(teamId, v)} /></Row>
      <div className="muted small">O badge é desenhado pelo jogo, não faz parte da textura do kit. As posições ficam guardadas no config.txt do kit (iguais para mangas curtas e compridas).</div>
      {side(false)}
      {side(true)}
    </Sub>
  )
}
