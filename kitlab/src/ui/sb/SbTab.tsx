/**
 * New "Scoreboards" tab: same shell as the Kits tab (tree of groups on the left, grid of packs on the right); opening a pack
 * goes to the scoreboard editor (SbEditor), where the in-match screens are the "kits" and their elements are the layers.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CompCatalog } from '@shared/ipc'
import { useApp } from '../../state'
import { Flag } from '../Flag'
import { Prev } from '../comp/shared'
import { SbEditor } from './SbEditor'

const OWN = 'KitCreator_'
const MINE = 'Os meus packs'
const INTL = ['Competições internacionais (seleções)', 'Competições internacionais (clubes)']
const OTHER = 'Outros'
const LABEL: Record<string, string> = { [INTL[0]]: 'Internacionais Seleções', [INTL[1]]: 'Internacionais Clubes' }
type Pack = CompCatalog['scoreboards'][number]

export function SbTab(): JSX.Element {
  const notify = useApp((s) => s.notify)
  const [cat, setCat] = useState<CompCatalog | null>(null)
  const [q, setQ] = useState('')
  const [group, setGroup] = useState<string | null>(null)
  const [size, setSize] = useState(() => Number(localStorage.getItem('kc.sbGrid')) || 260)
  const [open, setOpen] = useState<string | null>(null)

  const reload = useCallback(async () => { try { setCat(await window.kc.compList()) } catch (e) { notify('err', String((e as Error)?.message ?? e)) } }, [notify])
  useEffect(() => { void reload() }, [reload])

  const groups = useMemo(() => {
    const m = new Map<string, Pack[]>()
    for (const s of cat?.scoreboards ?? []) {
      const g = s.folder.startsWith(OWN) ? MINE : s.group || OTHER
      m.set(g, [...(m.get(g) ?? []), s])
    }
    const rank = (g: string): number => (g === MINE ? -1 : INTL.includes(g) ? INTL.indexOf(g) : g === OTHER ? 999 : 10)
    return [...m.entries()].sort((a, b) => rank(a[0]) - rank(b[0]) || a[0].localeCompare(b[0], 'pt'))
  }, [cat])
  const cur = group ?? groups.find(([g]) => g !== MINE)?.[0] ?? groups[0]?.[0] ?? null
  const n = q.trim().toLowerCase()
  const shown = useMemo(() => {
    const all = (cat?.scoreboards ?? []).filter((s) => !n || (s.name + ' ' + s.folder + ' ' + s.group).toLowerCase().includes(n))
    return n ? all : all.filter((s) => (s.folder.startsWith(OWN) ? MINE : s.group || OTHER) === cur)
  }, [cat, n, cur])

  if (open) return <SbEditor folder={open} onClose={() => { setOpen(null); void reload() }} onFolder={(f) => { setOpen(f); void reload() }} />
  if (!cat) return <div className="pv-empty"><div className="muted">A ler scoreboards…</div></div>
  return (
    <div className="teams">
      <aside className="leagues comp-leagues">
        <input className="search comp-search" placeholder="Pesquisar pack…" value={q} onChange={(e) => setQ(e.target.value)} />
        {groups.map(([g, l]) => (
          <div key={g} className="country">
            <button className={'league country-head' + (!n && cur === g ? ' active' : '')} onClick={() => { setGroup(g); setQ('') }}>
              {g === MINE ? <span aria-hidden="true">★</span> : <Flag name={g} />}<b>{LABEL[g] ?? g}</b><span className="grow" /><span>{l.length}</span>
            </button>
          </div>
        ))}
      </aside>
      <section className="team-list">
        <div className="toolbar">
          <b>{n ? 'Resultados' : LABEL[cur ?? ''] ?? cur}</b><span className="muted small">{shown.length} packs</span>
          <div className="grow" />
          <input type="range" min={180} max={420} value={size} title="Tamanho dos cartões" onChange={(e) => { setSize(Number(e.target.value)); localStorage.setItem('kc.sbGrid', e.target.value) }} />
        </div>
        <div className="team-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
          {shown.map((s) => (
            <div key={s.folder} className="team-card sb-card" onDoubleClick={() => setOpen(s.folder)}>
              <Prev kind="scoreboard" id={s.folder} size={size - 24} fill />
              <b>{s.name}</b>
              <span className="muted small">{s.folder}</span>
              <button className="btn small primary" onClick={() => setOpen(s.folder)}>Editar</button>
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}
