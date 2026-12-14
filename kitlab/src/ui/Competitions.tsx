import { useCallback, useEffect, useMemo, useState } from 'react'
import type { BallPick, CompCatalog, CompPatch, TeamPatch } from '@shared/ipc'
import { useApp } from '../state'
import { Emblem } from './Teams'
import { Flag } from './Flag'
import { Section } from './common'
import { askConfirm } from './dialogs'
import { ImagePick, PickModal, Prev, mem, forgetPreviews } from './comp/shared'
import { TeamPanel } from './comp/TeamPanel'
import { AbChoice } from './ab/AbChoice'

const INTL = ['Competições internacionais (seleções)', 'Competições internacionais (clubes)']
const OTHER = 'Outras competições'
/** Short names of the two international groups in the sidebar. */
const GROUP_LABEL: Record<string, string> = { [INTL[0]]: 'Internacionais Seleções', [INTL[1]]: 'Internacionais Clubes' }

export function Competitions(): JSX.Element {
  const { teams, notify, refreshTeams } = useApp()
  const [cat, setCat] = useState<CompCatalog | null>(null)
  const [sel, setSel0] = useState<number | null>(mem.sel)
  const setSel = (v: number | null | ((s: number | null) => number | null)): void => setSel0((s) => { const n = typeof v === 'function' ? v(s) : v; mem.sel = n; return n })
  const [q, setQ] = useState('')
  const [ver, setVer] = useState(0)
  const [pickBall, setPickBall] = useState(false)
  const [pickSb, setPickSb] = useState(false)
  const [team, setTeam0] = useState<number | null>(mem.team)
  const setTeam = (v: number | null): void => { mem.team = v; setTeam0(v) }
  const [busy, setBusy] = useState(false)
  const [open_, setOpen] = useState<Record<string, boolean>>({})

  const reload = useCallback(async () => {
    try { const c = await window.kc.compList(); setCat(c); setSel((s) => s ?? c.comps.find((x) => x.teams.length)?.id ?? c.comps[0]?.id ?? null) } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
  }, [notify])
  useEffect(() => { void reload() }, [reload])

  const byId = useMemo(() => new Map(teams.map((t) => [t.id, t])), [teams])
  const groups = useMemo(() => {
    if (!cat) return []
    const n = q.trim().toLowerCase()
    const m = new Map<string, CompCatalog['comps']>()
    for (const c of cat.comps) {
      if (!(c.teams.length > 0 || c.id === 65535 || cat.state.comps[c.id])) continue
      if (n && !(c.name + ' ' + c.fileName + ' ' + c.group).toLowerCase().includes(n)) continue
      m.set(c.group, [...(m.get(c.group) ?? []), c])
    }
    const rank = (g: string): number => (INTL.includes(g) ? INTL.indexOf(g) : g === OTHER ? 999 : 10)
    return [...m.entries()].map(([g, l]) => ({ g, l: l.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'pt')) })).sort((a, b) => rank(a.g) - rank(b.g) || a.g.localeCompare(b.g, 'pt'))
  }, [cat, q])
  const cur = cat?.comps.find((c) => c.id === sel) ?? null
  const a = (cur && cat?.state.comps[cur.id]) || {}

  const run = async (f: () => Promise<unknown>, ok?: string): Promise<void> => {
    setBusy(true)
    try { await f(); forgetPreviews(); setVer((v) => v + 1); await reload(); if (ok) notify('ok', ok) } catch (e) { notify('err', String((e as Error)?.message ?? e)) } finally { setBusy(false) }
  }
  const set = (patch: CompPatch, ok?: string): Promise<void> => run(() => window.kc.compSet(cur!.id, patch), ok)
  const applyTeam = (id: number) => (p: TeamPatch, ok?: string): Promise<void> => run(async () => { await window.kc.compTeamSet(id, p); await refreshTeams() }, ok)

  if (!cat) return <div className="pv-empty"><div className="muted">A ler competições…</div></div>
  const has = (f: string): boolean => cat.has.some((h) => h === f)
  const sider = (cur?.siderIds.length ?? 0) > 0
  const sbOf = (f: string): CompCatalog['scoreboards'][number] | undefined => cat.scoreboards.find((s) => s.folder.toLowerCase() === f.toLowerCase())
  const sbName = (f: string): string => { const s = f ? sbOf(f) : undefined; return s ? `${s.group} · ${s.name}` : f }
  const ballName = (f: string): string => { const b = f ? cat.balls.find((x) => x.folder.toLowerCase() === f.toLowerCase()) : undefined; return b ? `${b.group} · ${b.name}` : f }
  const selectComp = (id: number): void => { setSel(id); setTeam(null) }

  return (
    <div className="teams">
      <aside className="leagues comp-leagues">
        <input className="search comp-search" placeholder="Pesquisar competição…" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups.map(({ g, l }) => {
          const single = l.length === 1
          const isOpen = q.trim() ? true : open_[g] ?? l.some((c) => c.id === sel)
          return (
            <div key={g} className="country">
              <button className={'league country-head' + (single && sel === l[0].id ? ' active' : '')} onClick={() => { if (single) selectComp(l[0].id); else setOpen({ ...open_, [g]: !isOpen }) }}>
                <Flag name={g} /><b>{single ? l[0].name : GROUP_LABEL[g] ?? g}</b>{!single && <span className="chev">{isOpen ? '▾' : '▸'}</span>}<span className="grow" /><span>{single ? l[0].teams.length || '' : l.length}</span>
              </button>
              {!single && isOpen && l.map((c) => (
                <button key={c.id} className={'league sub' + (sel === c.id ? ' active' : '')} onClick={() => selectComp(c.id)}>
                  <span className="grow">{cat.state.comps[c.id] ? '● ' : ''}{c.name}</span><span>{c.teams.length || ''}</span>
                </button>
              ))}
            </div>
          )
        })}
      </aside>
      <section className="team-list">
        <div className="toolbar">
          <b>{cur?.name ?? 'Competições'}</b>{cur && <span className="muted small">ID {cur.id}</span>}
          <div className="grow" />
          {cat.state.pending && <span className="pending">● alterações por importar</span>}
          <button className={'btn small' + (cat.state.pending ? ' primary' : '')} disabled={busy || !cat.state.pending} title="Escreve no jogo as alterações de competições, equipas e estádios" onClick={() => run(async () => { await window.kc.compApply(); await refreshTeams() }, 'Competições importadas para o jogo')}>Importar para o jogo</button>
          <button className="btn small" disabled={busy} title="Guarda as tuas alterações num ficheiro .kcpack para partilhar" onClick={() => run(async () => { const p = await window.kc.compExport(); if (p) notify('ok', 'Pacote guardado: ' + p) })}>Exportar pacote</button>
          <button className="btn small" disabled={busy} title="Junta um .kcpack de outra pessoa às tuas alterações" onClick={() => run(async () => { const w = await window.kc.compImport(); await refreshTeams(); if (w) notify(w.length ? 'err' : 'ok', w.length ? 'Pacote importado. Em falta neste jogo: ' + w.join('; ') : 'Pacote importado') })}>Importar pacote</button>
          <button className="btn small danger" disabled={busy} onClick={async () => { if (await askConfirm('Repor todas as alterações de competições, equipas e estádios? Os ficheiros do Sider e as tabelas do jogo voltam ao que tinham.', { ok: 'Repor tudo', danger: true })) await run(async () => { await window.kc.compResetAll(); await refreshTeams() }, 'Competições repostas') }}>Repor tudo</button>
        </div>
        {cur && (
          <div className="comp-body">
            <div className="comp-top five">
              {cur.id !== 65535 && (
                <Section title="Logo da competição">
                  <ImagePick kind="logo" id={String(cur.id)} ver={ver} has={!!a.logo} label="Escolher logo…" onPick={(p) => set({ logoPath: p }, 'Logo aplicado')} onClear={() => set({ logoPath: null })} />
                </Section>
              )}
              {sider && cur.id !== 65535 && (
                <Section title="Badge de manga">
                  <ImagePick kind="badge" id={String(cur.id)} ver={ver} has={!!a.badge} label="Escolher badge…" onPick={(p) => set({ badgePath: p }, 'Badge aplicado')} onClear={() => set({ badgePath: null })} />
                </Section>
              )}
              {sider && (
                <Section title="Bola">
                  {has('omb/map_competitions.txt') ? (
                    <div className="comp-img-row">
                      {a.ball?.folder || cur.now[2] ? <Prev kind="ball" id={a.ball?.folder || cur.now[2]} size={88} /> : null}
                      <div className="comp-img-btns">
                        <b>{a.ball ? a.ball.name : 'Original do jogo'}</b>
                        <span className="muted small">No jogo: {ballName(cur.now[2]) || '—'}</span>
                        <div><button className="btn small" onClick={() => setPickBall(true)}>Escolher bola…</button> {a.ball && <button className="btn small ghost" onClick={() => set({ ball: null })}>Repor</button>}</div>
                      </div>
                    </div>
                  ) : <div className="muted small">Servidor de bolas do Sider não encontrado.</div>}
                </Section>
              )}
              {cur.id !== 65535 && (
                <Section title="Adboard Genérico">
                  <AbChoice kind="comp" id={cur.id} comps={cat.comps} ver={ver} />
                </Section>
              )}
              {sider && (
                <Section title="Scoreboard">
                  {has('scoreboards/map_competitions.txt') ? (
                    <div className="comp-img-row">
                      {sbOf(a.scoreboard || cur.now[1])?.preview ? <Prev kind="scoreboard" id={a.scoreboard || cur.now[1]} size={88} /> : null}
                      <div className="comp-img-btns">
                        <b>{a.scoreboard ? sbName(a.scoreboard) : 'Original do jogo'}</b>
                        <span className="muted small">No jogo: {sbName(cur.now[1]) || '—'}</span>
                        <div><button className="btn small" onClick={() => setPickSb(true)}>Escolher scoreboard…</button> {a.scoreboard && <button className="btn small ghost" onClick={() => set({ scoreboard: null })}>Repor</button>}</div>
                      </div>
                    </div>
                  ) : <div className="muted small">Servidor de scoreboards do Sider não encontrado.</div>}
                </Section>
              )}
            </div>
            {!sider && cur.id !== 65535 && <div className="muted small">Esta competição não tem equivalente nos servidores do Sider: só o logo pode ser alterado.</div>}
            {Object.keys(a).length > 0 && <div><button className="btn small danger" onClick={() => set({ reset: true }, 'Competição reposta')}>Repor esta competição</button></div>}
            {cur.teams.length > 0 && (
              <Section title={`Equipas (${cur.teams.length})`}>
                <div className="comp-teams">
                  {cur.teams.map((id) => {
                    const t = byId.get(id)
                    if (!t) return null
                    return (
                      <button key={id} className={'comp-team' + (team === id ? ' active' : '')} onClick={() => setTeam(id)}>
                        <Emblem id={id} size={36} /><span className="grow">{t.name}</span>{(cat.state.teams[id] || cat.state.teamStadiums[id]) && <span title="Personalizada">●</span>}
                      </button>
                    )
                  })}
                </div>
              </Section>
            )}
            {team != null && byId.get(team) && (
              <TeamPanel cat={cat} compId={cur.id} teamId={team} ver={ver} busy={busy} hasStadium={has('stadiums/map_teams.txt')} apply={applyTeam(team)}
                stadium={cat.state.teamStadiums[team]} onStadium={(p) => run(() => window.kc.compTeamStadium(team, p), p ? 'Estádio aplicado' : 'Estádio reposto')} />
            )}
          </div>
        )}
      </section>
      {pickSb && (
        <PickModal wide title="Escolher scoreboard" items={cat.scoreboards.map((s) => ({ key: s.folder, label: s.name, sub: s.folder, group: s.group, node: s.preview ? <Prev kind="scoreboard" id={s.folder} size={72} /> : undefined }))}
          onClose={() => setPickSb(false)} onPick={(k) => { setPickSb(false); void set({ scoreboard: k }, 'Scoreboard aplicado') }} />
      )}
      {pickBall && (
        <PickModal title="Escolher bola" items={cat.balls.map((b) => ({ key: b.folder, label: b.name, sub: b.folder + ' · ID ' + b.id, group: b.group, node: b.preview ? <Prev kind="ball" id={b.folder} size={84} /> : <div className="comp-prev" style={{ width: 84, height: 84 }} /> }))}
          onClose={() => setPickBall(false)} onPick={(k) => { const b = cat.balls.find((x) => x.folder === k)!; setPickBall(false); const bp: BallPick = { id: b.id, name: b.name, folder: b.folder }; void set({ ball: bp }, 'Bola aplicada') }} />
      )}
    </div>
  )
}
