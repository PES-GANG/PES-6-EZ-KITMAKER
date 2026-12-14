import { useEffect, useMemo, useState } from 'react'
import type { CompCatalog, StadiumPick, TeamPatch } from '@shared/ipc'
import { useApp } from '../../state'
import { fillMain, slotLabel, solid, type KitColors } from '../../model/design'
import { Emblem, forgetEmblem } from '../Teams'
import { ColorInput, Row, useDebounced } from '../common'
import { ImagePick, PickModal, Prev, mem } from './shared'
import { AbChoice } from '../ab/AbChoice'

const COLOR_ROWS: [keyof KitColors, string][] = [
  ['shirt', 'Camisola'], ['shirt2', 'Camisola 2'], ['shirt3', 'Camisola 3'], ['sleeves', 'Mangas'], ['cuffs', 'Punhos'], ['collar', 'Gola'],
  ['shorts', 'Calções'], ['shorts2', 'Calções 2'], ['socks', 'Meias'], ['socks2', 'Meias 2']
]

/** Colours of the team's kits: the same ones as the editor (the open project of the team), saved and imported into the game from here. */
function KitColorsModal({ teamId, onClose }: { teamId: number; onClose: () => void }): JSX.Element {
  const { teams, project, drafts, openTeam, openDraft, updateKit, saveProject, exportTeams, setView, notify } = useApp()
  const team = teams.find((t) => t.id === teamId)!
  const [ready, setReady] = useState(project?.teamId === teamId)
  useEffect(() => {
    if (project?.teamId === teamId) return
    void (async () => {
      try { if (drafts.some((d) => d.teamId === teamId)) await openDraft(teamId); else await openTeam(team, { fromGame: false }) } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
      setView('competitions')
      setReady(true)
    })()
  }, [])
  const kits = project?.teamId === teamId ? project.kits : []
  const setColor = (slot: string, key: keyof KitColors, v: string): void =>
    updateKit(slot, (k) => {
      // the four main parts also set their fill, as the editor's own colour fields do
      const part = key === 'shirt' || key === 'sleeves' || key === 'shorts' || key === 'socks' ? key : null
      return part ? { ...k, fills: { ...k.fills, [part]: solid(v) }, colors: { ...k.colors, [part]: fillMain(solid(v), v) } } : { ...k, colors: { ...k.colors, [key]: v } }
    })
  return (
    <div className="modal-bg" onPointerDown={onClose}>
      <div className="modal" onPointerDown={(e) => e.stopPropagation()} style={{ width: 860, maxWidth: '94vw' }}>
        <div className="modal-head"><b>{`Cores dos kits · ${team.name}`}</b><div className="grow" /><button className="btn ghost" onClick={onClose}>✕</button></div>
        <div className="comp-colors">
          {!ready && <div className="muted">A preparar os kits…</div>}
          {kits.map((k) => (
            <div key={k.slot} className="comp-colors-kit">
              <b>{slotLabel(teamId, k.slot)}</b>
              {COLOR_ROWS.map(([key, label]) => <Row key={key} label={label}><ColorInput value={k.colors[key] ?? '#000000'} onChange={(v) => setColor(k.slot, key, v)} /></Row>)}
            </div>
          ))}
        </div>
        <div className="modal-foot">
          <span className="muted small grow">As cores são as do Editor: guarda o rascunho ou importa já para o jogo.</span>
          <button className="btn" onClick={() => { setView('editor'); onClose() }}>Abrir no Editor</button>
          <button className="btn" onClick={async () => { await saveProject(); notify('ok', 'Rascunho guardado') }}>Guardar rascunho</button>
          <button className="btn primary" onClick={async () => { await exportTeams([teamId]); setView('competitions') }}>Importar para o jogo</button>
        </div>
      </div>
    </div>
  )
}

/** One team: crest, names, stadium, rivals, coach and kit colours. Names, coach and rivals go to a copy of the game's tables (see comps.rs). */
export function TeamPanel({ cat, compId, teamId, ver, busy, hasStadium, apply, stadium, onStadium }: {
  cat: CompCatalog; compId: number; teamId: number; ver: number; busy: boolean; hasStadium: boolean
  apply: (p: TeamPatch, ok?: string) => Promise<void>
  stadium: StadiumPick | undefined; onStadium: (p: StadiumPick | null) => void
}): JSX.Element {
  const { teams } = useApp()
  const t = teams.find((x) => x.id === teamId)!
  const ed = cat.state.teams[teamId] ?? {}
  // what was chosen here shows even before it is imported into the game
  const shownName = ed.name ?? t.name, shownAbbr = ed.abbr ?? t.abbr
  const [name, setName] = useState(shownName)
  const [abbr, setAbbr] = useState(shownAbbr)
  const [cq, setCq] = useState('')
  const [rq, setRq] = useState('')
  const [custom, setCustom] = useState('')
  const [pickSt, setPickSt] = useState(false)
  const gameCols = cat.teamColors[teamId]
  const cur1 = ed.color1 ?? gameCols?.[0] ?? '#ffffff'
  const cur2 = ed.color2 ?? gameCols?.[1] ?? '#000000'
  const [c1, setC1] = useState(cur1)
  const [c2, setC2] = useState(cur2)
  useEffect(() => { setC1(cur1); setC2(cur2) }, [teamId, cur1, cur2])
  const d1 = useDebounced(c1, 700)
  const d2 = useDebounced(c2, 700)
  useEffect(() => { if (d1 !== cur1 && /^#[0-9a-f]{6}$/i.test(d1)) void apply({ color1: d1.toLowerCase() }, 'Cor 1 alterada') }, [d1])
  useEffect(() => { if (d2 !== cur2 && /^#[0-9a-f]{6}$/i.test(d2)) void apply({ color2: d2.toLowerCase() }, 'Cor 2 alterada') }, [d2])
  const [colors, setColors0] = useState(mem.colors && mem.team === teamId)
  const setColors = (v: boolean): void => { mem.colors = v; setColors0(v) }
  useEffect(() => { setName(shownName); setAbbr(shownAbbr); setCq(''); setRq(''); setCustom('') }, [teamId, shownName, shownAbbr])
  const key = ed.coachKey ?? cat.teamCoach[teamId]
  const coachName = cat.coaches.find((c) => c[0] === key)?.[1] ?? '—'
  const coachList = useMemo(() => { const n = cq.trim().toLowerCase(); return n ? cat.coaches.filter((c) => c[1].toLowerCase().includes(n)).slice(0, 40) : [] }, [cq, cat.coaches])
  const stadiumNow = cat.current.teamStadiumFolders[teamId] ?? ''
  const rivals = ed.rivals ?? cat.rivals[teamId] ?? []
  const byId = new Map(teams.map((x) => [x.id, x]))
  const rivalList = useMemo(() => { const n = rq.trim().toLowerCase(); return n.length < 2 ? [] : teams.filter((x) => x.id < 990000 && x.id !== teamId && !rivals.includes(x.id) && x.name.toLowerCase().includes(n)).slice(0, 30) }, [rq, teams, teamId, rivals])
  const blur = (e: React.KeyboardEvent): void => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }
  return (
    <div className="comp-team-panel">
      <div className="comp-team-head">{ed.emblem ? <Prev kind="emblem" id={String(teamId)} ver={ver} size={28} /> : <Emblem id={teamId} size={28} />}<b>{shownName}</b><span className="muted small">ID {teamId}</span></div>
      <div className="comp-team-grid">
        <div className="comp-box">
          <ImagePick kind="emblem" id={String(teamId)} ver={ver} has={!!ed.emblem} label="Escolher emblema…"
            onPick={(p) => { forgetEmblem(teamId); void apply({ emblemPath: p }, 'Emblema alterado') }} onClear={() => { forgetEmblem(teamId); void apply({ emblemPath: null }, 'Emblema reposto') }} />
        </div>
        <div className="comp-box">
          <Row label="Nome completo"><input className="search" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== shownName && apply({ name }, 'Nome alterado')} onKeyDown={blur} /></Row>
          <Row label="Nome curto (3 letras)"><input className="search" style={{ width: 80 }} value={abbr} maxLength={3} onChange={(e) => setAbbr(e.target.value.toUpperCase())} onBlur={() => abbr.trim() && abbr !== shownAbbr && apply({ abbr }, 'Nome curto alterado')} onKeyDown={blur} /></Row>
          <Row label="Cor da equipa 1"><ColorInput value={c1} onChange={setC1} /></Row>
          <Row label="Cor da equipa 2"><ColorInput value={c2} onChange={setC2} /></Row>
          <button className="btn small" onClick={() => setColors(true)}>Cores dos kits…</button>
        </div>
        <div className="comp-box">
          {hasStadium ? (
            <div className="comp-box">
              <div><b>Estádio</b> <span className="muted small">No jogo: {cat.current.teamStadiums[teamId] || '—'}</span></div>
              {stadium?.folder || stadiumNow ? <Prev kind="stadium" id={stadium?.folder || stadiumNow} size={120} /> : null}
              {stadium && <span className="small">{stadium.name}</span>}
              <div><button className="btn small" onClick={() => setPickSt(true)}>Escolher estádio…</button> {stadium && <button className="btn small ghost" onClick={() => onStadium(null)}>Repor</button>}</div>
            </div>
          ) : <div className="muted small">Servidor de estádios do Sider não encontrado.</div>}
        </div>
        <div className="comp-box comp-coach">
          <Prev kind="coach" id={String(ed.coachPhoto ? 200000 + teamId : key ?? 0)} ver={ver} size={72} />
          <div className="comp-img-btns">
            <b>Treinador: {ed.coachName ?? coachName}</b>
            <input className="search comp-wide-search" placeholder="Procurar treinador…" value={cq} onChange={(e) => setCq(e.target.value)} />
            {coachList.map((c) => <button key={c[0]} className="btn small ghost" onClick={() => apply({ coachKey: c[0] }, 'Treinador alterado')}>{c[1]}</button>)}
            <div className="muted small">Ou criar um treinador novo para esta equipa:</div>
            <div className="comp-inline"><input className="search comp-wide-search" placeholder="Nome do treinador" value={custom} onChange={(e) => setCustom(e.target.value)} /> <button className="btn small" disabled={busy || !custom.trim()} onClick={() => apply({ coachName: custom }, 'Treinador criado')}>Criar</button></div>
            {ed.coachName && <button className="btn small" onClick={async () => { const f = await window.kc.pickFiles([{ name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }]); if (f[0]) await apply({ coachPhotoPath: f[0] }, 'Foto aplicada') }}>Escolher foto…</button>}
          </div>
        </div>
      </div>
      <div className="comp-team-second">
        <div className="comp-box">
          <b>Adboard</b>
          <AbChoice kind="team" id={teamId} comp={compId} comps={cat.comps} ver={ver} />
        </div>
      <div className="comp-box comp-rivals">
        <div className="muted small">{`Rivais (derbis) · ${rivals.length}/3`}</div>
        {rivals.length < 3 && <input className="search comp-wide-search" placeholder="Procurar equipa para adicionar…" value={rq} onChange={(e) => setRq(e.target.value)} />}
        {rivals.length < 3 && rivalList.length > 0 && (
          <div className="comp-teams">
            {rivalList.map((x) => (
              <button key={x.id} className="comp-team" onClick={() => { setRq(''); void apply({ rivals: [...rivals, x.id].slice(0, 3) }) }}>
                <Emblem id={x.id} size={32} /><span className="grow comp-team-name">{x.name}<span className="muted small">{x.league}</span></span><span>+</span>
              </button>
            ))}
          </div>
        )}
        <div className="comp-teams">
          {rivals.map((id) => <span key={id} className="comp-team"><Emblem id={id} size={32} /><span className="grow">{byId.get(id)?.name ?? id}</span><button className="btn tiny ghost" title="Remover" onClick={() => apply({ rivals: rivals.filter((r) => r !== id) })}>✕</button></span>)}
        </div>
      </div>
      </div>
      {(ed.name || ed.abbr || ed.emblem || ed.color1 || ed.color2 || ed.coachKey != null || ed.coachName || ed.rivals) && <div><button className="btn small danger" onClick={() => apply({ reset: true }, 'Equipa reposta')}>Repor dados desta equipa</button></div>}
      {pickSt && <PickModal title="Escolher estádio" items={cat.stadiums.map((s) => ({ key: s.folder, label: s.name, sub: 'ID ' + s.id, group: s.group, node: <Prev kind="stadium" id={s.folder} size={84} /> }))}
        onClose={() => setPickSt(false)} onPick={(k) => { const s = cat.stadiums.find((x) => x.folder === k)!; setPickSt(false); onStadium({ id: s.id, name: s.name, folder: s.folder }) }} />}
      {colors && <KitColorsModal teamId={teamId} onClose={() => setColors(false)} />}
    </div>
  )
}
