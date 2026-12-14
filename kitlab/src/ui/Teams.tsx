import { Pop, MenuList, type MenuItem } from './common'
import { Icon } from './icons'
import { GkBadge } from './GkBadge'
import { askConfirm } from './dialogs'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import type { TeamInfo } from '@shared/types'
import { useApp } from '../state'
import { rgbaToCanvas, canvasToDataUrl } from '../compositor/images'
import { composeKit } from '../compositor/compose'
import { diskThumb, shirtThumbBytes, THUMB_V } from '../previews'
import { upgradedThumbs, draftKey, draftThumbsDone } from '../draftThumbs'
import type { DraftInfo } from '@shared/ipc'
import { Snapshots } from './Snapshots'
import { exportKitserverTeams } from '../state'
import { SLOT_LABEL, migrateProject, type TeamProject } from '../model/design'
import { Recent } from './Recent'
import { Flag } from './Flag'
import { pickKitlab, teamSource, useKitlabUi } from '../kitlab'
import { NewTemplateModal, TemplatesView, useTemplateRows, useTemplates } from './Templates'

const thumbCache = new Map<string, string>()
const emblemCache = new Map<number | string, string | null>()

function useVisible(ref: React.RefObject<HTMLElement>): boolean {
  const [v, setV] = useState(false)
  useEffect(() => {
    if (!ref.current) return
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) { setV(true); io.disconnect() } }, { rootMargin: '200px' })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [ref])
  return v
}

/** Kit order on the cards: players first (p1, p2, …), then goalkeepers. */
export const slotRank = (s: string): number => { const m = s.match(/^([a-z]+)(\d+)(?:x(\d+))?/i); if (!m) return 999; return (m[1].toLowerCase() === 'p' ? 0 : 100) + Number(m[2]) + Number(m[3] ?? 0) / 100 }

/** Mouse wheel over a kit row scrolls it sideways (only when it overflows, otherwise the page scrolls). */
const wheelX = (el: HTMLDivElement | null): void => {
  if (!el || (el as HTMLElement & { _wx?: boolean })._wx) return
  ;(el as HTMLElement & { _wx?: boolean })._wx = true
  el.addEventListener('wheel', (e) => {
    if (el.scrollWidth <= el.clientWidth + 1 || Math.abs(e.deltaY) < Math.abs(e.deltaX)) return
    const max = el.scrollWidth - el.clientWidth
    if ((e.deltaY < 0 && el.scrollLeft <= 0) || (e.deltaY > 0 && el.scrollLeft >= max - 1)) return
    el.scrollLeft += e.deltaY
    e.preventDefault()
  }, { passive: false })
}

/** Drafts with changes not yet imported into the game are yellow; the ones already imported are blue. */
export const draftState = (d: DraftInfo): 'pending' | 'sent' => (!d.exportedAt || d.savedAt > d.exportedAt ? 'pending' : 'sent')

/** Thumbnails without the versions (p1x1…): a V button at the bottom right of a kit that has some shows / hides them next to it. */
function Versioned({ slots, render }: { slots: string[]; render: (slot: string, vbtn: JSX.Element | null, i: number) => JSX.Element }): JSX.Element {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const isVer = (s: string): boolean => /x\d+$/.test(s)
  const mains = slots.filter((s) => !isVer(s) || !slots.includes(s.replace(/x\d+$/, '')))
  return <>{mains.map((m, i) => {
    const vs = slots.filter((s) => isVer(s) && s.replace(/x\d+$/, '') === m)
    const on = open.has(m)
    const btn = vs.length ? <button className={'ver-btn' + (on ? ' on' : '')} title={on ? 'Esconder versões' : `Mostrar versões (${vs.length})`} onClick={(e) => { e.stopPropagation(); setOpen((o) => { const n = new Set(o); if (n.has(m)) n.delete(m); else n.add(m); return n }) }}>V</button> : null
    return <Fragment key={m}>{render(m, btn, i)}{on && vs.map((v) => render(v, null, -1))}</Fragment>
  })}</>
}

/** The kit thumbnails of a draft, in 3D (a spinner until they are ready). */
export function DraftThumbs({ d, label }: { d: DraftInfo; label: (slot: string) => string }): JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const vis = useVisible(ref)
  const [thumbs, setThumbs] = useState<Record<string, string> | null>(() => draftThumbsDone.get(draftKey(d)) ?? null)
  useEffect(() => {
    if (!vis) return
    let alive = true
    void upgradedThumbs(d).then((t) => { if (alive) setThumbs(t) })
    return () => { alive = false }
  }, [vis, d])
  const slots = Object.keys(thumbs && Object.keys(thumbs).length ? thumbs : d.thumbs).sort((a, b) => slotRank(a) - slotRank(b))
  return <Versioned slots={slots} render={(slot, vbtn, i) => <div key={slot} ref={i === 0 ? ref : undefined} className="kit-thumb" title={label(slot)}>{thumbs?.[slot] ? <img src={thumbs[slot]} alt={slot} /> : thumbs ? <span className="muted">{slot}</span> : <span className="spinner" />}<GkBadge slot={slot} />{vbtn}</div>} />
}

function KitThumb({ team, slot, vbtn }: { team: TeamInfo; slot: string; vbtn?: JSX.Element | null }): JSX.Element {
  const key = `${team.id}:${slot}`
  const [src, setSrc] = useState(thumbCache.get(key) ?? '')
  const [failed, setFailed] = useState(false) // no thumbnail to draw: the slot name instead of the spinner
  const ref = useRef<HTMLDivElement>(null)
  const vis = useVisible(ref)
  useEffect(() => {
    if (!vis || src) return
    let alive = true
    void (async () => {
      const collar = Number(team.slots.find((x) => x.slot === slot)?.config?.Collar) || 66
      const stamp = `${await window.kc.thumbStamp(team.id, slot)}|c${collar}|${THUMB_V}`
      const u = await diskThumb(`k_${team.id}_${slot}`, stamp, async () => {
        const img = await window.kc.readKitTexture(team.id, slot, 'kit', 2)
        return img ? shirtThumbBytes(rgbaToCanvas(img), collar) : undefined
      })
      if (!u) { if (alive) setFailed(true); return }
      thumbCache.set(key, u)
      if (alive) setSrc(u)
    })().catch(() => { if (alive) setFailed(true) })
    return () => { alive = false }
  }, [vis, src, team.id, slot, key])
  return <div ref={ref} className="kit-thumb" title={slot}>{src ? <img src={src} alt={slot} /> : failed ? <span className="muted">{slot}</span> : <span className="spinner" />}<GkBadge slot={slot} />{vbtn}</div>
}

/** Drops the cached crest of a team (after the Competitions tab changed it). */
export function forgetEmblem(id: number): void { emblemCache.delete(id) }

/** Crest of a team; a referee set shows the badge of its competition instead (`badge` = competition code), or nothing when the game has none. */
export function Emblem({ id, size = 40, badge }: { id: number; size?: number; badge?: string }): JSX.Element | null {
  const key = badge ? 'b:' + badge : id
  const [src, setSrc] = useState(emblemCache.get(key) ?? '')
  const ref = useRef<HTMLDivElement>(null)
  const vis = useVisible(ref)
  useEffect(() => {
    if (!vis || emblemCache.has(key)) return
    const load = badge
      ? window.kc.readCompBadge(badge).then(async (img) => (img ? await canvasToDataUrl(rgbaToCanvas(img)) : null))
      : window.kc.readEmblem(id).then((b) => (b ? URL.createObjectURL(new Blob([b], { type: 'image/png' })) : null))
    load.then((u) => { emblemCache.set(key, u); setSrc(u ?? '') }).catch(() => undefined)
  }, [vis, key])
  if (badge && emblemCache.get(key) === null) return null
  return <div ref={ref} className="emblem" style={{ width: size, height: size }}>{src && <img src={src} alt="" />}</div>
}

/** Referee kit sets (ids from 990001) are listed apart, at the end of the sidebar. */
const REFEREES = 'Árbitros'
const isPlayable = (t: TeamInfo): boolean => t.country !== REFEREES
const CONTINENTS = ['Europa', 'África', 'América do Norte e Central', 'América do Sul', 'Ásia e Oceânia', 'Outros']
const contRank = (l: string): number => { const i = CONTINENTS.indexOf(l); return i < 0 ? 99 : i }

const PT = new Intl.Collator('pt')
export function Teams(): JSX.Element {
  const { teams, openTeam, openDraft, drafts, exportTeams, refreshDrafts, bulkSelection, toggleBulk, setBulk, setView, notify, refreshTeams, progress, closedDrafts, setDraftClosed } = useApp()
  const closed = new Map(drafts.filter((d) => closedDrafts[d.teamId] === d.savedAt).map((d) => [d.teamId, d]))
  const openOnes = drafts.filter((d) => !closed.has(d.teamId))
  const draftOf = new Map(openOnes.map((d) => [d.teamId, d]))
  const pendingIds = openOnes.filter((d) => !d.exportedAt || d.savedAt > d.exportedAt).map((d) => d.teamId)
  const isPending = (id: number): boolean => pendingIds.includes(id)
  // changes of the Competitions tab still only in the app; they can go into the game with the teams
  const [compPending, setCompPending] = useState(false)
  const [withComps, setWithComps] = useState(true)
  const comps = compPending && withComps
  useEffect(() => { window.kc.compPending().then(setCompPending).catch(() => undefined) }, [])
  // the selected teams with kits made in the app go again even without changes; no selection: the changed ones
  const importIds = bulkSelection.length ? bulkSelection.filter((id) => draftOf.has(id)) : pendingIds
  const importAll = async (): Promise<void> => {
    const what = [importIds.length ? `${importIds.length} equipa(s)` : '', comps ? 'as competições' : ''].filter(Boolean).join(' e ')
    if (!await askConfirm(`Importar ${what} para o jogo? Os originais podem ser repostos em "Versões".`, { ok: 'Importar' })) return
    try {
      if (comps) { await window.kc.compApply(); setCompPending(false); await refreshTeams(); if (!importIds.length) notify('ok', 'Competições importadas para o jogo') }
      if (importIds.length) await exportTeams(importIds)
    } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
  }
  // filters live in the app store so they survive switching to the editor and back
  const f = useApp((st) => st.teamsFilter)
  // any other choice in the sidebar closes the Templates page
  const setF = (patch: Partial<typeof f>): void => useApp.setState((st) => ({ teamsFilter: { ...st.teamsFilter, tpl: 'tpl' in patch ? patch.tpl : patch.recent !== undefined || patch.league !== undefined || patch.country !== undefined ? null : st.teamsFilter.tpl, ...patch } }))
  const tpl = f.tpl ?? null
  const tplRows = useTemplateRows()
  const loadTpls = useTemplates((s) => s.load)
  useEffect(() => { void loadTpls() }, [loadTpls])
  const [newTpl, setNewTpl] = useState(false)
  const { league, country, q } = f
  const kitsF = f.kits ?? 'all'
  const open_ = f.open
  const showRecent = (f.recent ?? (drafts.length > 0)) && tpl === null && !q.trim()
  const setLeague = (league: string): void => setF({ league, recent: false })
  const setCountry = (country: string): void => setF({ country, recent: false })
  const setOpen = (open: Record<string, boolean>): void => setF({ open })
  const setQ = (q: string): void => setF(q.trim() ? { q, recent: false, tpl: null } : { q })
  const [gridW, setGridW] = useState(() => { try { return Number(localStorage.getItem('kc.teamGrid')) || 330 } catch { return 330 } })
  const [snapTeam, setSnapTeam] = useState<TeamInfo | null>(null)
  /** Leagues/countries ordered by PES 6 menu tier (1..8 native club leagues first, then PESLab6, then Internacional) */
  const countries = useMemo(() => {
    const m = new Map<string, Map<string, { n: number; tier: number }>>()
    for (const t of teams.filter(isPlayable)) {
      const c = m.get(t.country) ?? new Map<string, { n: number; tier: number }>()
      const cur = c.get(t.league)
      const tier = Math.min(cur?.tier ?? 99, t.tier ?? 99)
      c.set(t.league, { n: (cur?.n ?? 0) + 1, tier })
      m.set(t.country, c)
    }
    const last = (c: string): number => (c === 'Internacional' ? 1 : c === 'Outras equipas' ? 2 : 0)
    return [...m]
      .map(([c, ls]) => {
        const leagues = [...ls].sort((a, b) => a[1].tier - b[1].tier || contRank(a[0]) - contRank(b[0]) || a[0].localeCompare(b[0], 'pt')).map(([l, x]) => ({ league: l, n: x.n, tier: x.tier }))
        const minTier = leagues.reduce((mn, x) => Math.min(mn, x.tier), 99)
        return { country: c, total: leagues.reduce((s, x) => s + x.n, 0), minTier, leagues }
      })
      .sort((a, b) => last(a.country) - last(b.country) || a.minTier - b.minTier || a.country.localeCompare(b.country, 'pt'))
  }, [teams])
  const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const filtered = useMemo(() => {
    const nq = fold(q.trim()).replace(/^#/, '')
    return teams
      .filter((t) => {
        if ((t.country === REFEREES) !== (country === REFEREES && !nq)) return false
        // When typing a search query, search globally across ALL leagues/countries (like PES Editor AIo)
        if (!nq) {
          if (country && t.country !== country) return false
          if (league && t.league !== league) return false
        }
        if (kitsF !== 'all' && !(kitsF === 'made' ? draftOf.has(t.id) : kitsF === 'with' ? t.slots.length > 0 : t.slots.length === 0)) return false
        if (!nq) return true
        const fn = fold(t.name), fa = fold(t.abbr), fl = fold(t.league), fk = fold(t.kitFolder ?? '')
        return String(t.id) === nq || fn.includes(nq) || fa === nq || fl.includes(nq) || fk.includes(nq)
      })
      .sort((a, b) => {
        if (nq) {
          const rankHit = (t: TeamInfo): number => {
            if (String(t.id) === nq || fold(t.abbr) === nq) return 0
            const fn = fold(t.name)
            if (fn === nq) return 1
            if (fn.startsWith(nq)) return 2
            if (fn.split(/\s+/).some((w) => w.startsWith(nq))) return 3
            if (fn.includes(nq)) return 4
            return 5
          }
          const d = rankHit(a) - rankHit(b)
          if (d !== 0) return d
        }
        return (a.tier ?? 99) - (b.tier ?? 99) || a.id - b.id || PT.compare(a.name, b.name)
      })
  }, [teams, country, league, q, kitsF, drafts])
  const list = useMemo(() => filtered.slice(0, 400), [filtered])
  const refCount = teams.filter((t) => !isPlayable(t)).length
  const sel = new Set(bulkSelection)

  const leaveOk = async (): Promise<boolean> => {
    const s = useApp.getState()
    return !s.project || s.project === s.savedProject || askConfirm(`Há alterações por guardar em ${s.project.teamName}. Continuar sem guardar?`, { ok: 'Continuar sem guardar' })
  }
  /** .kitlab of the team's saved kits (the work in progress of the team): the dialog picks which */
  const exportKitlabOf = async (t: TeamInfo): Promise<void> => {
    try {
      const j = await window.kc.loadDraft(t.id)
      if (j) useKitlabUi.setState({ exp: { source: teamSource(migrateProject(JSON.parse(j) as TeamProject)), keys: [] } })
    } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }
  const open = async (t: TeamInfo, fromGame: boolean): Promise<void> => {
    if (!(await leaveOk())) return
    try { await openTeam(t, { fromGame }) } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }

  const renderCard = (t: TeamInfo, i: number): JSX.Element => (
            <div key={t.id} className={'team-card' + (sel.has(t.id) ? ' selected' : '') + (draftOf.has(t.id) ? ' dr-' + draftState(draftOf.get(t.id)!) : '') + (i < 12 ? ' pv-in' : '')} style={i < 12 ? { animationDelay: i * 30 + 'ms' } : undefined}>
              <div className="team-top">
                <input type="checkbox" checked={sel.has(t.id)} onChange={() => toggleBulk(t.id)} />
                <Emblem id={t.id} badge={t.country === REFEREES ? t.abbr : undefined} />
                <div className="team-name">
                  <b>{t.name}</b>
                  <span className="muted">#{t.id} · {t.league}{t.managedByUs ? ' · ✓ no jogo (KitCreator)' : ''}</span>
                  {isPending(t.id) && <span className="pending">● alterações por importar</span>}
                </div>
              </div>
              <div className="kits-row" ref={wheelX}>
                {draftOf.has(t.id)
                  ? <DraftThumbs d={draftOf.get(t.id)!} label={(slot) => slot + ' (editado)'} />
                  : <Versioned slots={[...t.slots].sort((a, b) => slotRank(a.slot) - slotRank(b.slot)).map((s) => s.slot)} render={(slot, vbtn) => <KitThumb key={slot} team={t} slot={slot} vbtn={vbtn} />} />}
                {!draftOf.has(t.id) && !t.slots.length && <span className="muted small">Sem kits no jogo</span>}
              </div>
              <div className="team-actions">
                {draftOf.has(t.id) ? (
                  <>
                    <button className={'btn small edit-' + draftState(draftOf.get(t.id)!)} onClick={async () => { if (await leaveOk()) openDraft(t.id) }}>Continuar edição</button>
                    <button className="btn small danger-fill" title="Fecha este projeto sem apagar os kits" onClick={() => setDraftClosed(draftOf.get(t.id)!, true)}>Não continuar edição</button>
                    {isPending(t.id) && <button className="btn small" title="Escreve esta equipa no jogo" disabled={!!progress} onClick={() => exportTeams([t.id])}>Importar para o jogo</button>}
                  </>
                ) : (
                  <>
                    {closed.has(t.id) && <button className="btn small ghost" title="Volta a mostrar o projeto fechado, tal como ficou" onClick={() => setDraftClosed(closed.get(t.id)!, false)}>Reabrir projeto</button>}
                    {t.managedByUs && <button className="btn small primary" title="Reabre o projeto editável da versão que está no jogo" onClick={async () => {
                      if (!(await leaveOk())) return
                      const snap = (await window.kc.listSnapshots(t.id)).find((x) => x.active && !x.fixed)
                      const j = snap && await window.kc.loadSnapshotProject(t.id, snap.id)
                      if (!j) return notify('err', 'Esta versão não tem projeto editável')
                      { const pj = JSON.parse(j); useApp.getState().loadProject(pj, pj) }
                      setView('editor')
                    }}>Editar versão do jogo</button>}
                    {/* EZ KITMAKER: a team with kits in the game opens its real kit (sponsors, logos, design) by default;
                        "Criar kits" makes a new plain set in its colours and, once saved, replaces the real one in the game */}
                    <button className={'btn small' + (!t.managedByUs && t.slots.length ? ' primary' : '')} disabled={!t.slots.length} onClick={() => open(t, true)}>Editar kit do jogo</button>
                    <button className={'btn small' + (t.managedByUs || t.slots.length ? '' : ' primary')} title="Kits novos e lisos nas cores da equipa (ao guardar, substituem os do jogo)" onClick={() => open(t, false)}>Criar kits</button>
                  </>
                )}
                <div className="grow" />
                <Pop iconOnly icon="dotsH" title="Mais ações" align="right">
                  {(close) => (
                    <MenuList close={close} items={[
                      ...(draftOf.has(t.id) ? [
                        { label: 'Exportar versão Sider', icon: 'folder', disabled: !!progress, title: 'Guarda os kits desta equipa numa pasta, no formato kitserver', onClick: () => exportKitserverTeams([t.id]) },
                        { label: 'Exportar .kitlab', icon: 'upload', title: 'Grava os kits guardados desta equipa que escolheres num só ficheiro .kitlab (com emblema, marca e imagens) para partilhar', onClick: () => exportKitlabOf(t) }
                      ] as MenuItem[] : []),
                      { label: 'Abrir pasta no Sider', icon: 'folder', disabled: !t.kitFolder, title: t.kitFolder ? 'Abre a pasta dos kits desta equipa dentro do Sider do jogo' : 'Esta equipa não tem pasta no Sider kit-server', onClick: () => { const root = useApp.getState().status?.kitsRoot; if (root && t.kitFolder) void window.kc.openPath(`${root}\\${t.kitFolder}`.replace(/\//g, '\\')) } },
                      { label: 'Importar .kitlab', icon: 'download', title: 'Abre um ficheiro .kitlab e põe os kits numa versão nova desta equipa', onClick: () => pickKitlab(t.id) },
                      { label: 'Versões…', icon: 'history', onClick: () => setSnapTeam(t) },
                      ...(draftOf.has(t.id) ? ['sep', { label: 'Recomeçar…', icon: 'trash', danger: true, title: 'Apaga o rascunho guardado (não mexe no jogo nem nas versões exportadas)', onClick: async () => {
                        if (!(await askConfirm(`Apagar o trabalho guardado de ${t.name}? O que já estiver exportado no jogo não muda.`, { ok: 'Apagar', danger: true }))) return
                        await window.kc.deleteDraft(t.id); await refreshDrafts()
                      } }] as MenuItem[] : [])
                    ]} />
                  )}
                </Pop>
              </div>
            </div>
  )
  // referee sets: an accordion per category (the two international ones first, then one per country), in the order of the catalogue
  const [refOpen, setRefOpen] = useState<Record<string, boolean>>({})
  const refGroups = (() => {
    const order: string[] = []
    const by = new Map<string, TeamInfo[]>()
    for (const t of list) { if (!by.has(t.league)) { by.set(t.league, []); order.push(t.league) } by.get(t.league)!.push(t) }
    const rank = (g: string): number => (g.startsWith('Competições internacionais (seleções)') ? 0 : g.startsWith('Competições internacionais') ? 1 : 2)
    order.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'pt'))
    return order.map((g) => {
      const open = q ? true : refOpen[g] ?? false
      return (
        <div key={g} className="ref-group" style={{ gridColumn: '1 / -1' }}>
          <button className="ref-group-head" aria-expanded={open} onClick={() => setRefOpen({ ...refOpen, [g]: !open })}><Flag name={g} /><b>{g}</b><span className="chev">{open ? '▾' : '▸'}</span><span className="muted">{by.get(g)!.length}</span></button>
          {open && <div className="team-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gridW}px, 1fr))`, ['--thumb' as string]: `${Math.round(64 * gridW / 330)}px` }}>{by.get(g)!.map(renderCard)}</div>}
        </div>
      )
    })
  })()

  return (
    <div className="teams">
      <aside className="leagues">
        <div className="leagues-fixed">
          <button className={'league' + (showRecent ? ' active' : '')} onClick={() => setF({ recent: true })}><b className="grow">Kits recentes</b></button>
          <button className={'league' + (tpl !== null ? ' active' : '')} onClick={() => setF({ tpl: '' })}><b className="grow">Templates</b><span>{[...tplRows.byBrand.values()].reduce((n, l) => n + l.filter((t) => !t.png).length, 0)}</span></button>
        </div>
        <div className="leagues-head">Países e ligas</div>
        <button className={'league' + (!showRecent && tpl === null && !league && !country ? ' active' : '')} onClick={() => { setF({ league: '', country: '', recent: false }) }}>Todas <span>{teams.filter(isPlayable).length}</span></button>
        {countries.map((c) => {
          const isOpen = open_[c.country] ?? c.country === country
          const single = c.leagues.length === 1
          return (
            <div key={c.country} className="country">
              <button
                className={'league country-head' + (!showRecent && tpl === null && country === c.country && !league ? ' active' : '')}
                onClick={() => { setCountry(c.country); setLeague(''); if (!single) setOpen({ ...open_, [c.country]: !isOpen }) }}
              >
                <Flag name={c.country} /><b>{c.country}</b>{!single && <span className="chev">{isOpen ? '▾' : '▸'}</span>}<span className="grow" /><span>{c.total}</span>
              </button>
              {!single && isOpen && c.leagues.map((l) => (
                <button key={l.league} className={'league sub' + (tpl === null && league === l.league ? ' active' : '')} onClick={() => { setCountry(c.country); setLeague(l.league) }}>
                  {c.country !== 'Internacional' && l.tier < 10 && <span className="tier">{l.tier}ª</span>}<span className="grow">{l.league}</span><span>{l.n}</span>
                </button>
              ))}
            </div>
          )
        })}
        {refCount > 0 && (
          <>
            <div className="leagues-head" style={{ marginTop: 10, paddingTop: 12, borderTop: '1px solid var(--line2)' }}>Árbitros</div>
            <button className={'league' + (!showRecent && tpl === null && country === REFEREES ? ' active' : '')} onClick={() => { setCountry(REFEREES); setLeague('') }}><b className="grow">Kits de árbitro</b><span>{refCount}</span></button>
          </>
        )}
        <div className="leagues-foot">
          <button className="btn small" title="Abre um ficheiro .kitlab e põe os kits numa versão nova de uma equipa (também podes arrastar o ficheiro para a janela)" onClick={() => pickKitlab()}><Icon name="download" size={12} /> Importar .kitlab</button>
        </div>
      </aside>
      {tpl !== null ? <section className="team-list"><TemplatesView row={tpl} /></section> : showRecent ? <section className="team-list">
        <div className="toolbar">
          <input className="search" placeholder="Pesquisar equipa, abreviatura ou ID…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <Recent />
      </section> : <section className="team-list">
        <div className="toolbar">
          <input className="search" placeholder="Pesquisar equipa ou ID…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={kitsF} onChange={(e) => setF({ kits: e.target.value as typeof kitsF })}><option value="all">Todas as equipas</option><option value="with">Com Kits</option><option value="made">Kits Criados</option><option value="without">Sem kits</option></select>
          <label className="fh-size" title="Tamanho dos cartões"><Icon name="image" size={14} /><input type="range" aria-label="Tamanho dos cartões" min={240} max={640} value={gridW} onChange={(e) => { const v = Number(e.target.value); setGridW(v); try { localStorage.setItem('kc.teamGrid', String(v)) } catch { /* ignore */ } }} /></label>
          <div className="grow" />
          <button className="btn ghost" title="Cria um template de kit (com a marca que escolheres) e abre-o no editor" onClick={() => setNewTpl(true)}><Icon name="plus" size={14} /> Criar novo template</button>
          {list.length > 0 && <button className="btn ghost" onClick={() => setBulk([...new Set([...bulkSelection, ...list.map((t) => t.id)])])}>Selecionar todas ({list.length})</button>}
          <button className="btn ghost" title="Recarregar equipas e rascunhos" aria-label="Atualizar" onClick={() => { refreshTeams(); refreshDrafts() }}><Icon name="refresh" size={15} /></button>
        </div>
        <div className="team-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gridW}px, 1fr))`, ['--thumb' as string]: `${Math.round(64 * gridW / 330)}px` }}>
          {country === REFEREES ? refGroups : list.map(renderCard)}
          {!list.length && (
            <div className="pv-empty team-empty">
              <div className="muted">Nenhuma equipa corresponde aos filtros.</div>
              <button className="btn small" onClick={() => { setQ(''); setF({ kits: 'all', league: '', country: '', recent: false }) }}>Limpar filtros</button>
            </div>
          )}
          {filtered.length > list.length && <div className="muted small team-more">{`A mostrar ${list.length} de ${filtered.length} equipas — refina a pesquisa.`}</div>}
        </div>
        {(bulkSelection.length > 0 || pendingIds.length > 0 || compPending) && (
          <div className="sel-wrap">
            <div className="sel-bar">
              <b>{bulkSelection.length > 0 ? `${bulkSelection.length} selecionada(s)` : pendingIds.length || !compPending ? `${pendingIds.length} equipa(s) com alterações por importar` : 'Competições com alterações por importar'}</b>
              {bulkSelection.length > 0 && <button className="btn small ghost" onClick={() => setBulk([])}>Limpar seleção</button>}
              <div className="grow" />
              {compPending && <label className="small" title="Importa também as alterações do separador Competições (logos, badges, bolas, estádios, scoreboards, equipas e pacotes importados)"><input type="checkbox" checked={withComps} onChange={(e) => setWithComps(e.target.checked)} /> Incluir competições</label>}
              <button className={'btn' + (bulkSelection.length ? '' : ' primary')} disabled={(!importIds.length && !comps) || !!progress} title="Escreve no jogo as equipas selecionadas com kits criados na app; sem seleção, as que têm alterações" onClick={() => void importAll()}><Icon name="upload" size={14} /> Importar para o jogo{importIds.length || !comps ? ` (${importIds.length})` : ''}</button>
              {bulkSelection.length > 0 && <button className="btn" disabled={!!progress} title="Guarda os kits das equipas selecionadas numa pasta (uma pasta por clube), no formato do Sider kit-server" onClick={() => exportKitserverTeams(bulkSelection)}>Exportar versão Sider ({bulkSelection.length})</button>}
              {bulkSelection.length > 0 && <button className="btn primary" onClick={() => setView('bulk')}>Gerar em massa ({bulkSelection.length}) →</button>}
            </div>
          </div>
        )}
      </section>}
      {newTpl && <NewTemplateModal onClose={() => setNewTpl(false)} />}
      {snapTeam && <Snapshots team={snapTeam} onClose={() => setSnapTeam(null)} />}
    </div>
  )
}
