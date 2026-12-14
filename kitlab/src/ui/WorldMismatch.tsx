/**
 * "Mundo diferente": after a world update (new team ids) the kits stored in KitCreatorData\teams still carry the old
 * ids, so the game gives them to the wrong teams. At start-up each stored team is compared with the game's team of the
 * same id; those whose name differs are shown side by side (2D kits) so the user can pick the right team and move them.
 */
import { useEffect, useState } from 'react'
import { rgbaToCanvas } from '../compositor/images'
import { draftThumb3d } from '../previews'
import { create } from 'zustand'
import type { RgbaImage, TeamInfo } from '@shared/types'
import type { StoredTeam } from '@shared/ipc'
import { useApp } from '../state'

const norm = (s: string): string => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
// club-type words say nothing about which club it is ("Caldas SC" is not "SC Freiburg")
const COMMON = new Set(['sc', 'fc', 'cd', 'ad', 'gd', 'cf', 'ud', 'sd', 'cp', 'at', 'ac', 'fk', 'futebol', 'clube', 'club', 'sport', 'sporting', 'de', 'da', 'do', 'dos', 'das', 'e', 'o', 'a'])
const tokens = (s: string): string[] => norm(s).split(' ').filter((t) => t.length > 1 && !COMMON.has(t))

/** per-name data computed once per teams array (5000+ teams: norm/tokens on every call froze the app) */
interface Idx { n: string; tk: string[] }
const idxCache = new WeakMap<TeamInfo[], { by: Map<TeamInfo, Idx>; exact: Map<string, TeamInfo[]>; rank: Map<string, TeamInfo[]> }>()
function indexOf(teams: TeamInfo[]): NonNullable<ReturnType<typeof idxCache.get>> {
  let c = idxCache.get(teams)
  if (!c) {
    const by = new Map<TeamInfo, Idx>(), exact = new Map<string, TeamInfo[]>()
    for (const t of teams) {
      const n = norm(t.name)
      by.set(t, { n, tk: tokens(t.name) })
      const l = exact.get(n); if (l) l.push(t); else exact.set(n, [t])
    }
    c = { by, exact, rank: new Map() }
    idxCache.set(teams, c)
  }
  return c
}
const exactMatches = (name: string, teams: TeamInfo[]): TeamInfo[] => indexOf(teams).exact.get(norm(name)) ?? []

/** Game teams ranked by how much their name looks like `name` (exact match first). */
function rank(name: string, teams: TeamInfo[]): TeamInfo[] {
  const ix = indexOf(teams)
  const hit = ix.rank.get(name)
  if (hit) return hit
  const n = norm(name)
  const tk = tokens(name)
  const score = (t: TeamInfo): number => {
    const { n: m, tk: mt } = ix.by.get(t)!
    if (m === n) return 100
    if (n && (m.includes(n) || n.includes(m))) return 50
    return tk.filter((x) => mt.includes(x)).length * 10 - Math.abs(mt.length - tk.length)
  }
  const r = teams.map((t) => [t, score(t)] as const).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).map(([t]) => t)
  if (ix.rank.size > 300) ix.rank.clear()
  ix.rank.set(name, r)
  return r
}

/** A kit set that sits on the wrong team ('stored': ours in KitCreatorData, id = old team id) or a kit-server folder
 *  that map.txt does not point at the team of that name ('folder'). */
interface Row { kind: 'stored' | 'folder'; key: string; id: number; title: string; sub: string; note: string; folder: string; slots: string[]; thumbs?: Record<string, string>; to: number | null; on: boolean; q: string }
/** path key: lower case, "/" separators (map.txt uses backslashes) */
const slash = (p: string): string => p.split(String.fromCharCode(92)).join('/').toLowerCase()

export const useMismatch = create<{ rows: Row[] | null; stored: StoredTeam[]; set: (rows: Row[] | null, stored?: StoredTeam[]) => void }>((set) => ({
  rows: null, stored: [], set: (rows, stored) => set(stored ? { rows, stored } : { rows })
}))

/** Looks for stored teams whose id now belongs to another team (or to none) and opens the pop-up. */
export async function checkWorldMismatch(manual = false): Promise<number> {
  const { teams, settings, notify } = useApp.getState()
  const stored = await window.kc.listStoredTeams().catch(() => [] as StoredTeam[])
  const ignored = new Set(manual ? [] : settings?.worldIgnored ?? [])
  const byId = new Map(teams.map((t) => [t.id, t]))
  const pick = (name: string): { to: number | null; on: boolean } => {
    const exact = exactMatches(name, teams)
    const best = rank(name, teams)[0] // no exact match: pre-pick the closest name (unchecked) so its kits show
    return { to: exact.length === 1 ? exact[0].id : best?.id ?? null, on: exact.length === 1 }
  }
  const rows: Row[] = stored
    .filter((s) => { const g = byId.get(s.id); return (!g || norm(g.name) !== norm(s.name)) && !ignored.has(`${s.id}:${norm(s.name)}`) })
    .map((st) => {
      const cur = byId.get(st.id)
      return { kind: 'stored' as const, key: `${st.id}:${norm(st.name)}`, id: st.id, title: st.name, sub: `ID ${st.id} · ${st.league}${st.draftOnly ? ' · só rascunho' : ''}`, folder: '', slots: st.slots, thumbs: st.draftOnly ? st.thumbs : undefined, q: '',
        note: cur ? `No jogo, o ID ${st.id} é agora ${cur.name}` : `No jogo já não existe o ID ${st.id}`, ...pick(st.name) }
    })
  // kit-server folders (Mod Studio packs…) that map.txt does not give to the team of that name
  const [lines, folders] = await Promise.all([window.kc.listMapLines().catch(() => []), window.kc.listKitFolders().catch(() => [])])
  const eff = new Map<number, string>()
  const oursIds = new Set<number>() // ids our map.txt section overrides on purpose (kits made with the app)
  for (const l of lines) { eff.set(l.id, slash(l.folder)); if (l.ours) oursIds.add(l.id); else oursIds.delete(l.id) }
  const byFolder = new Map<string, number[]>()
  for (const [id, v] of eff) { const l = byFolder.get(v); if (l) l.push(id); else byFolder.set(v, [id]) }
  const usedPacks = new Set(lines.map((l) => slash(l.folder).split('/')[0]))
  for (const f of folders) {
    const fk = slash(f.folder)
    // folders made by Kitserver GDB / Misc. Editor / this app are named "<teamId> <Name>" or "<teamId>_<Name>": if map.txt already gives that id this folder, it is right
    const pre = /^(\d+)[\s_-]+(.*)$/.exec(f.leaf)
    if (pre && eff.get(Number(pre[1])) === fk) continue
    const leaf = pre ? pre[2] : f.leaf
    const exact = exactMatches(leaf, teams)
    const ids = byFolder.get(fk) ?? []
    if (exact.some((t) => eff.get(t.id) === fk || oursIds.has(t.id)) || ignored.has('f:' + fk)) continue
    if (!ids.length && !usedPacks.has(fk.split('/')[0])) continue // folder of a pack that is not in use
    const on = ids.map((id) => byId.get(id)?.name ?? `(sem equipa ${id})`)
    rows.push({ kind: 'folder', key: 'f:' + fk, id: -1, title: f.leaf, sub: f.folder, folder: f.folder, slots: f.slots, q: '',
      note: ids.length ? `O map.txt dá estes kits a: ${ids.map((id, i) => `${on[i]} (${id})`).join(', ')}` : 'Esta pasta não está no map.txt', ...pick(leaf) })
  }
  if (rows.length) useMismatch.getState().set(rows, stored)
  else if (manual) notify('ok', 'Os kits estão todos nas equipas certas')
  return rows.length
}

/** One kit texture drawn in a small canvas. */
function KitThumb({ load, label, src }: { load: () => Promise<RgbaImage | null>; label: string; src?: string }): JSX.Element {
  const [url, setUrl] = useState('')
  useEffect(() => {
    let dead = false
    if (src) return
    load().then(async (img) => {
      if (dead || !img) return
      const u = await draftThumb3d(rgbaToCanvas(img), 66)
      if (!dead && u) setUrl(u)
    }).catch(() => undefined)
    return () => { dead = true }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const shown = src || url
  return <figure className="wm-kit">{shown ? <img src={shown} alt="" /> : <span className="spinner" />}<figcaption>{label}</figcaption></figure>
}

const MAX_KITS = 4

export function WorldMismatchModal(): JSX.Element | null {
  const { rows, stored, set } = useMismatch()
  const teams = useApp((s) => s.teams)
  const settings = useApp((s) => s.settings)
  const [busy, setBusy] = useState(false)
  if (!rows) return null
  const byId = new Map(teams.map((t) => [t.id, t]))
  const upd = (i: number, p: Partial<Row>): void => set(rows.map((r, j) => (j === i ? { ...r, ...p } : r)))
  const moving = new Set(rows.filter((r) => r.kind === 'stored' && r.on && r.to != null).filter((r) => r.kind === 'stored').map((r) => r.id))
  const storedIds = new Set(stored.map((s) => s.id))
  const activeIds = new Set(stored.filter((s) => s.active).map((s) => s.id))
  /** why row `i` cannot be moved (null = fine) */
  const problem = (r: Row, i: number): string | null => {
    if (r.to == null) return null
    if (r.kind === 'stored' && r.to === r.id) return 'É a mesma equipa'
    if (rows.some((o, j) => j !== i && o.on && o.to === r.to)) return 'Outra equipa já vai para este destino'
    if ((r.kind === 'stored' ? storedIds : activeIds).has(r.to) && !moving.has(r.to)) return 'O destino já tem kits da app'
    return null
  }
  const ready = rows.filter((r, i) => r.on && r.to != null && !problem(r, i))
  const close = (): void => { if (!busy) set(null) }
  const ignore = async (): Promise<void> => {
    const add = rows.map((r) => r.key)
    const worldIgnored = [...new Set([...(settings?.worldIgnored ?? []), ...add])]
    useApp.setState({ settings: await window.kc.saveSettings({ worldIgnored }) })
    set(null)
  }
  const apply = async (): Promise<void> => {
    setBusy(true)
    try {
      const maps = ready.filter((r) => r.kind === 'stored').map((r) => { const g = byId.get(r.to!)!; return { from: r.id, to: g.id, name: g.name, league: g.league } })
      const fmaps = ready.filter((r) => r.kind === 'folder').map((r) => ({ to: r.to!, folder: r.folder }))
      const errs = [...(maps.length ? await window.kc.remapTeams(maps) : []), ...(fmaps.length ? await window.kc.mapFolders(fmaps) : [])]
      const s = useApp.getState()
      await s.refreshTeams(); await s.refreshDrafts()
      s.notify(errs.length ? 'err' : 'ok', errs.length ? errs.join(' · ') : `${maps.length + fmaps.length} equipa(s) movida(s) para o ID certo`)
      set(null)
    } catch (e) { useApp.getState().notify('err', String((e as Error).message ?? e)) } finally { setBusy(false) }
  }
  const gameKits = (t: TeamInfo): string[] => t.slots.map((s) => s.slot).slice(0, MAX_KITS)
  return (
    <div className="modal-bg" onPointerDown={close}>
      <div className="modal wide wm" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-head"><b>Mundo diferente: kits com IDs desatualizados</b></div>
        <div className="wm-intro">
          O jogo mudou (novo mundo) e os kits abaixo (guardados pela app ou em pastas do kit-server) já não correspondem à equipa com o mesmo ID ou nome, por isso podem estar a ir para a equipa errada.
          Escolhe a equipa certa de cada uma e move-as.
        </div>
        <div className="wm-list">
          {rows.map((r, i) => {
            const g = r.to != null ? byId.get(r.to) : undefined
            const cand = rank(r.q || r.title, teams).slice(0, 40)
            if (g && !cand.some((t) => t.id === g.id)) cand.unshift(g)
            const bad = problem(r, i)
            return (
              <div key={r.key} className={'wm-row' + (r.on && r.to != null && !bad ? ' on' : '')}>
                <label className="wm-check"><input type="checkbox" checked={r.on && r.to != null} disabled={r.to == null} onChange={(e) => upd(i, { on: e.target.checked })} /></label>
                <div className="wm-side">
                  <div className="wm-title"><b>{r.title}</b> <span className="muted small">{r.sub}</span></div>
                  <div className="muted small">{r.note}</div>
                  <div className="wm-kits">
                    {r.slots.slice(0, MAX_KITS).map((s) => <KitThumb key={r.key + s} label={s} src={r.thumbs?.[s]} load={() => (r.kind === 'stored' ? window.kc.readStoredKit(r.id, s, 2) : window.kc.readFolderKit(r.folder, s, 2))} />)}
                  </div>
                </div>
                <div className="wm-arrow">→</div>
                <div className="wm-side">
                  <div className="wm-pick">
                    <input value={r.q} placeholder="Procurar equipa…" onChange={(e) => upd(i, { q: e.target.value })} />
                    <select value={r.to ?? ''} onChange={(e) => { const v = e.target.value ? Number(e.target.value) : null; upd(i, { to: v, on: v != null }) }}>
                      <option value="">— não mover —</option>
                      {cand.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.league} · {t.id}</option>)}
                    </select>
                  </div>
                  {g ? (
                    <>
                      <div className="muted small">Kits atuais de {g.name} no jogo</div>
                      <div className="wm-kits">
                        {gameKits(g).map((s) => <KitThumb key={g.id + s} label={s} load={() => window.kc.readKitTexture(g.id, s, 'kit', 2)} />)}
                      </div>
                    </>
                  ) : <div className="muted small">Escolhe a equipa de destino.</div>}
                  {bad && <div className="wm-bad">{bad}</div>}
                </div>
              </div>
            )
          })}
        </div>
        <div className="modal-foot">
          <button className="btn ghost" disabled={busy} onClick={() => void ignore()} title="Não voltar a avisar destas equipas">Ignorar estas</button>
          <div className="grow" />
          <button className="btn ghost" disabled={busy} onClick={close}>Mais tarde</button>
          <button className="btn primary" disabled={busy || !ready.length} onClick={() => void apply()}>{busy ? 'A mover…' : `Mover ${ready.length} equipa(s)`}</button>
        </div>
      </div>
    </div>
  )
}
