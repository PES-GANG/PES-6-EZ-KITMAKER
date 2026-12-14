/** Competitions tab: the adboard of a competition or of a club's home games (beta). Applied to the game at once. */
import { useCallback, useEffect, useState } from 'react'
import type { AbList, AbPicks, CompCatalog } from '@shared/ipc'
import { useApp } from '../../state'
import { PickModal } from '../comp/shared'
import { Thumb } from './AbTab'
import { OTHER, byOwner, ownerOf } from './abOwner'

export function AbChoice({ kind, id, comp, comps, ver }: {
  kind: 'comp' | 'team'; id: number
  /** a club's competition: what it shows without an adboard of its own */
  comp?: number
  comps: CompCatalog['comps']
  /** changes when the tab reloads (e.g. "reset everything") */
  ver: number
}): JSX.Element {
  const { teams, notify } = useApp()
  const [list, setList] = useState<AbList | null>(null)
  const [state, setState] = useState<{ now: AbPicks; mine: AbPicks } | null>(null)
  const [pick, setPick] = useState(false)
  const load = useCallback(async () => {
    try { const [l, s] = await Promise.all([window.kc.abList(), window.kc.abAssigned()]); setList(l); setState(s) } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
  }, [notify])
  useEffect(() => { void load() }, [load, kind, id, ver])

  if (!list || !state) return <div className="muted small">A ler adboards…</div>
  const map = kind === 'comp' ? 'comps' : 'teams'
  const own = state.now[map][id]
  const shown = own ?? (comp != null ? state.now.comps[comp] : undefined)
  const mine = state.mine[map][id] !== undefined
  const label = (name: string): string => list.patterns.find((p) => p.name === name)?.label ?? name
  const set = async (pattern: string | null, ok: string): Promise<void> => {
    try { await window.kc.abAssign(kind, id, pattern); await load(); notify('ok', ok) } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
  }
  const items = list.patterns.map((p) => ({ p, o: ownerOf(p, comps, teams) })).sort((a, b) => byOwner(a.o, b.o))
    .map(({ p, o }) => ({ key: p.name, label: p.label ?? (o.title === p.name ? p.name : o.title), sub: p.name, group: o.group || OTHER, node: <Thumb name={p.name} /> }))
  return (
    <div className="ab-choice-box">
      {shown && list.ffmpeg && <Thumb key={shown} name={shown} />}
      <span className="muted small" data-notr>{shown ? label(shown) : ''}</span>
      {!shown && <span className="muted small">Sem adboard</span>}
      {kind === 'team' && !own && shown && <span className="muted small">O da competição</span>}
      <div className="btn-row">
        <button className="btn small" onClick={() => setPick(true)}>Escolher adboard…</button>
        {kind === 'team'
          ? <button className="btn small ghost" disabled={!own} onClick={() => set('', 'Adboard aplicado. Reinicia o Sider para o veres.')}>Voltar ao adboard da competição</button>
          : mine && <button className="btn small ghost" onClick={() => set(null, 'Adboard reposto')}>Repor</button>}
      </div>
      {pick && <PickModal wide title="Escolher adboard" items={items} onClose={() => setPick(false)} onPick={(k) => { setPick(false); void set(k, 'Adboard aplicado. Reinicia o Sider para o veres.') }} />}
    </div>
  )
}
