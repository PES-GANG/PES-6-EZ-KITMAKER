/**
 * "Adboard" tab (beta): the adboard patterns of the packs, the game and ours, grouped by the country of the
 * competition or home team that shows them. Opening one goes to the editor.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { AbList, AbPattern, CompCatalog } from '@shared/ipc'
import type { TeamInfo } from '@shared/types'
import { useApp } from '../../state'
import { Flag } from '../Flag'
import { Emblem } from '../Teams'
import { Prev } from '../comp/shared'
import { OTHER, byOwner, deleteAdboard, groupRank, ownerOf, type Owner } from './abOwner'
import { Icon } from '../icons'
import { AbEditor } from './AbEditor'
import { AbNew } from './AbNew'
import { FfmpegSetup } from './Ffmpeg'
import type { AbDesign } from './abModel'

const MINE = 'Os meus adboards'

// thumbnails: the game files are big, so at most two are read at a time
const thumbs = new Map<string, string>()
let running = 0
const waiting: (() => void)[] = []
async function thumb(name: string): Promise<string> {
  const hit = thumbs.get(name)
  if (hit) return hit
  if (running >= 2) await new Promise<void>((go) => waiting.push(go))
  running++
  try {
    const url = (await window.kc.abPreview(name, 1)).url
    thumbs.set(name, url)
    return url
  } finally { running--; waiting.shift()?.() }
}
export const forgetThumb = (name: string): void => { thumbs.delete(name) }

export function Thumb({ name }: { name: string }): JSX.Element {
  const [url, setUrl] = useState(thumbs.get(name) ?? '')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let live = true
    thumb(name).then((u) => { if (live) setUrl(u) }, () => { if (live) setFailed(true) })
    return () => { live = false }
  }, [name])
  return <div className="ab-thumb">{url ? <img src={url} alt="" /> : <span className="muted small">{failed ? 'Sem pré-visualização' : 'A ler…'}</span>}</div>
}

export function AbTab(): JSX.Element {
  const notify = useApp((s) => s.notify)
  const setView = useApp((s) => s.setView)
  const [list, setList] = useState<AbList | null>(null)
  const [comps, setComps] = useState<CompCatalog['comps']>([])
  const [teams, setTeams] = useState<TeamInfo[]>([])
  const [q, setQ] = useState('')
  const [group, setGroup] = useState<string | null>(null)
  const [size, setSize] = useState(() => Number(localStorage.getItem('kc.abGrid')) || 320)
  const [open, setOpen] = useState<{ pattern: AbPattern | null; initial: AbDesign | null } | null>(null)
  const [creating, setCreating] = useState(false)

  const reload = useCallback(async () => {
    try {
      const [l, c, t] = await Promise.all([window.kc.abList(), window.kc.compList(), window.kc.listTeams()])
      setList(l); setComps(c.comps); setTeams(t)
    } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
  }, [notify])
  useEffect(() => { void reload() }, [reload])

  const owners = useMemo(() => new Map((list?.patterns ?? []).map((p) => [p.name, ownerOf(p, comps, teams)])), [list, comps, teams])
  // ours show twice: under "mine" and under their country
  const groupsOf = useCallback((p: AbPattern): string[] => { const g = owners.get(p.name)?.group ?? OTHER; return p.source === 'own' ? [MINE, g] : [g] }, [owners])
  const groups = useMemo(() => {
    const m = new Map<string, number>()
    for (const p of list?.patterns ?? []) for (const g of groupsOf(p)) m.set(g, (m.get(g) ?? 0) + 1)
    const rank = (g: string): number => (g === MINE ? -1 : groupRank(g))
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'pt'))
  }, [list, groupsOf])
  const cur = group ?? groups[0]?.[0] ?? null
  const n = q.trim().toLowerCase()
  const of = (p: AbPattern): Owner => owners.get(p.name)!
  const shown = (list?.patterns ?? []).filter((p) => (n ? (p.name + ' ' + (p.label ?? '') + ' ' + of(p).title + ' ' + groupsOf(p).join(' ')).toLowerCase().includes(n) : groupsOf(p).includes(cur!)))
    .sort((a, b) => byOwner(of(a), of(b)))

  const remove = async (p: AbPattern, title: string): Promise<void> => {
    try {
      if (!(await deleteAdboard(p.name, p.label ?? `${title} (${p.name})`))) return
      forgetThumb(p.name)
      await reload()
    } catch (e) { notify('err', String((e as Error)?.message ?? e)) }
  }
  const card = (p: AbPattern): JSX.Element => {
    const o = of(p), named = o.team != null || o.comp != null
    return (
      <div key={p.name} className={'team-card sb-card' + (p.source === 'own' ? ' ab-own' : '')} onDoubleClick={() => setOpen({ pattern: p, initial: null })}>
        <Thumb name={p.name} />
        <div className="ab-owner">
          {o.team != null ? <Emblem id={o.team} size={36} /> : o.comp != null ? <Prev kind="logo" id={String(o.comp)} size={36} /> : <Flag name={o.group} />}
          <b data-notr={named || undefined}>{o.title}</b>
          <span className="muted small" data-notr>{p.label ?? p.name}</span>
        </div>
        <div className="ab-card-acts">
          <button className="btn small primary" onClick={() => setOpen({ pattern: p, initial: null })}>Editar</button>
          {p.source !== 'game' && <button className="btn small ghost danger" title="Apagar adboard" aria-label="Apagar adboard" onDoubleClick={(e) => e.stopPropagation()} onClick={() => void remove(p, named ? o.title : p.name)}><Icon name="trash" size={14} /></button>}
        </div>
      </div>
    )
  }
  const clubs = shown.filter((p) => of(p).team != null)

  if (!list) return <div className="pv-empty"><div className="muted">A ler adboards…</div></div>
  if (!list.ffmpeg) return (
    <div className="ab-need">
      <b>Os adboards são vídeos: é preciso o ffmpeg.exe.</b>
      <FfmpegSetup onDone={() => void reload()} />
      <button className="btn small ghost" onClick={() => setView('settings')}>Já o tenho: escolher nas Definições</button>
    </div>
  )
  if (open) return <AbEditor {...open} comps={comps} teams={teams} onClose={() => { setOpen(null); void reload() }} />
  return (
    <div className="teams">
      <aside className="leagues comp-leagues">
        <input className="search comp-search" placeholder="Pesquisar adboard…" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups.map(([g, count]) => (
          <div key={g} className="country">
            <button className={'league country-head' + (!n && cur === g ? ' active' : '')} onClick={() => { setGroup(g); setQ('') }}>
              {g === MINE ? <span aria-hidden="true">★</span> : <Flag name={g} />}<b>{g}</b><span className="grow" /><span>{count}</span>
            </button>
          </div>
        ))}
      </aside>
      <section className="team-list">
        <div className="toolbar">
          <b>{n ? 'Resultados' : cur}</b><span className="muted small">{shown.length}</span>
          <div className="grow" />
          <button className="btn small primary" onClick={() => setCreating(true)}>＋ Novo adboard</button>
          <input type="range" min={240} max={620} value={size} title="Tamanho dos cartões" onChange={(e) => { setSize(Number(e.target.value)); localStorage.setItem('kc.abGrid', e.target.value) }} />
        </div>
        <div className="team-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
          {shown.filter((p) => of(p).team == null).map(card)}
          {clubs.length > 0 && <h4 className="ab-sub">Clubes</h4>}
          {clubs.map(card)}
        </div>
      </section>
      {creating && <AbNew country={cur} comps={comps} teams={teams} taken={new Set(list.patterns.map((p) => p.name))}
        onCreate={(d) => { setCreating(false); setOpen({ pattern: null, initial: d }) }} onClose={() => setCreating(false)} />}
    </div>
  )
}
