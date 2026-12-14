/** The "new adboard" dialog: who it is for, central board, and video / static / animated. */
import { useState } from 'react'
import type { CompCatalog } from '@shared/ipc'
import type { TeamInfo } from '@shared/types'
import { groupLabel, groupRank } from './abOwner'
import { FAR, KINDS, MODELS, SIDE_MAX, blank, init, slug, type AbDesign, type Kind, type Mode, type Model } from './abModel'

export function ModelRadios({ model, set }: { model: Model; set: (m: Model) => void }): JSX.Element {
  return (
    <div className="ab-choice">
      {MODELS.map(([v, l]) => <label key={v}><input type="radio" name="model" checked={model === v} onChange={() => set(v)} /> <span>{l}</span>{v === 'rows' && <em> (menos comum)</em>}</label>)}
    </div>
  )
}

export function AbNew({ country, comps, teams, taken, onCreate, onClose }: {
  /** the country open in the list: its competitions and teams come first */
  country: string | null
  comps: CompCatalog['comps']; teams: TeamInfo[]
  /** names already used */
  taken: Set<string>
  onCreate: (d: AbDesign) => void; onClose: () => void
}): JSX.Element {
  const [who, setWho] = useState<'comp' | 'team'>('comp')
  const [id, setId] = useState<number | ''>('')
  const [kind, setKind] = useState<Kind>('static')
  const [central, setCentral] = useState(false)
  const [model, setModel] = useState<Model>('loop')
  const [mode, setMode] = useState<Mode>('groups')
  const [groups, setGroups] = useState(6)
  const [far, setFar] = useState(22)
  const [goal, setGoal] = useState(13)

  const all = who === 'comp' ? comps.map((c) => ({ id: c.id, name: c.name, group: groupLabel(c.group), order: c.order })) : teams.map((t) => ({ id: t.id, name: t.name, group: groupLabel(t.country), order: 0 }))
  // divisions first, then the cups; clubs by name
  const inOrder = (a: { name: string; order: number }, b: { name: string; order: number }): number => a.order - b.order || a.name.localeCompare(b.name, 'pt')
  // one list per country: international first, then the open one
  const rank = (g: string): number => (g === country && groupRank(g) === 10 ? 5 : groupRank(g))
  const countries = [...new Set(all.map((x) => x.group))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'pt'))
  const chosen = all.find((x) => x.id === id)

  const create = (): void => {
    if (!chosen) return
    let label = chosen.name
    for (let n = 2; taken.has(slug(label)); n++) label = `${chosen.name.slice(0, 14)} ${n}`
    const d = blank(label, kind, model)
    if (kind === 'video') d.central = model !== 'loop'
    d.conds = [who === 'comp' ? { compeid: chosen.id, hometeamid: -1 } : { compeid: -1, hometeamid: chosen.id }]
    if (kind !== 'video') {
      d.central = central
      init(d, mode, far, goal, Math.max(1, Math.min(24, groups)))
    }
    onCreate(d)
  }
  const radio = <T,>(value: T, set: (v: T) => void, options: [T, string][], name: string): JSX.Element => (
    <div className="ab-choice">
      {options.map(([v, l]) => <label key={String(v)}><input type="radio" name={name} checked={value === v} onChange={() => set(v)} /> <span>{l}</span></label>)}
    </div>
  )
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal ab-new" role="dialog" aria-label="Novo adboard" onClick={(e) => e.stopPropagation()}>
        <h3>Novo adboard</h3>
        <div className="small muted">Para quem é</div>
        {radio<'comp' | 'team'>(who, (v) => { setWho(v); setId('') }, [['comp', 'Competição (genérico)'], ['team', 'Um clube']], 'who')}
        <select value={id} aria-label="Competição ou clube" onChange={(e) => setId(e.target.value ? Number(e.target.value) : '')}>
          <option value="">Escolhe…</option>
          {countries.map((g) => (
            <optgroup key={g} label={g}>{all.filter((x) => x.group === g).sort(inOrder).map((x) => <option key={x.id} value={x.id} data-notr>{x.name}</option>)}</optgroup>
          ))}
        </select>
        <div className="small muted">Tipo</div>
        {radio<Kind>(kind, setKind, [['static', KINDS.static], ['anim', KINDS.anim], ['video', KINDS.video]], 'kind')}
        {kind === 'video' ? <>
          <div className="small muted">Modelo</div>
          <ModelRadios model={model} set={setModel} />
        </> : <>
          <label className="small"><input type="checkbox" checked={central} onChange={(e) => { const on = e.target.checked; setCentral(on); setFar((n) => (on && n === FAR ? FAR - 2 : !on && n === FAR - 2 ? FAR : n)) }} /> <span>Adboard central (lateral oposta à câmara)</span></label>
          <div className="small muted">Disposição dos painéis</div>
          {radio<Mode>(mode, setMode, [['groups', 'Agrupados'], ['symmetric', 'Simétricos'], ['all', 'Todos diferentes']], 'mode')}
          {mode === 'groups' && <label className="small muted">Quantos grupos <input type="number" min={1} max={24} value={groups} onChange={(e) => setGroups(Number(e.target.value))} /></label>}
          <label className="small muted">Painéis na lateral <input type="number" min={1} max={SIDE_MAX.far} value={far} onChange={(e) => setFar(Number(e.target.value))} /></label>
          <label className="small muted">Atrás de cada baliza <input type="number" min={1} max={SIDE_MAX.right} value={goal} onChange={(e) => setGoal(Number(e.target.value))} /></label>
        </>}
        <div className="modal-actions">
          <button className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={!chosen} onClick={create}>Criar</button>
        </div>
      </div>
    </div>
  )
}
