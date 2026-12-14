import { askConfirm } from './dialogs'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../state'
import { composeKit } from '../compositor/compose'
import { KitViewer } from '../three/KitViewer'
import { SLOT_LABEL, migrateProject, type KitDesign, type TeamProject } from '../model/design'
import { Emblem, DraftThumbs, slotRank } from './Teams'
import { RECENT_MAX } from '../draftThumbs'
import { loadAtlases } from '../compositor/atlases'
import { decorationOverlay } from '../compositor/decorate'

const projCache = new Map<string, Promise<TeamProject | null>>()
const texCache = new Map<string, Promise<OffscreenCanvas>>()

/** the saved project of a team (cached per save, so coming back to the page is instant) */
const loadProj = (id: number, at: string): Promise<TeamProject | null> => {
  const k = `${id}:${at}`
  let p = projCache.get(k)
  if (!p) { p = window.kc.loadDraft(id).then((j) => (j ? migrateProject(JSON.parse(j) as TeamProject) : null)).catch(() => null); projCache.set(k, p) }
  return p
}
type Deco = { name: string; num: string } | null
const loadTex = (p: TeamProject, at: string, kit: KitDesign, deco: Deco): Promise<OffscreenCanvas> => {
  const k = `${p.teamId}:${at}:${kit.slot}:${deco ? deco.name + '|' + deco.num : ''}`
  let t = texCache.get(k)
  if (!t) {
    t = (async () => {
      if (!deco) return composeKit(kit, p.assets)
      const a = await loadAtlases(p.teamId, kit.slot, kit.numbers, p.assets).catch(() => ({}) as Record<string, undefined>)
      const img = decorationOverlay({ back: a.back, leg: a.leg, name: a.name, config: kit.config, playerName: deco.name, number: deco.num })
      return composeKit(kit, p.assets, { overlay: { key: 'deco:' + k, img } })
    })()
    texCache.set(k, t)
  }
  return t
}

function KitView({ proj, at, slot, deco, link }: { proj: TeamProject; at: string; slot: string | null; deco: Deco; link: { az: number; pol: number; stamp: number; drag: boolean } }): JSX.Element {
  const kit = proj.kits.find((k) => k.slot === slot)
  const [tex, setTex] = useState<{ c: OffscreenCanvas; n: number } | null>(null)
  useEffect(() => {
    if (!kit) return
    let alive = true
    loadTex(proj, at, kit, deco).then((c) => { if (alive) setTex((o) => ({ c, n: (o?.n ?? 0) + 1 })) }).catch(() => undefined)
    return () => { alive = false }
  }, [proj, at, kit, deco])
  const cfg = (key: string, d: number): number => { const v = Number(kit?.config[key]); return kit && kit.config[key] !== undefined && Number.isFinite(v) ? v : d }
  if (!kit) return <div className="recent-view" />
  const ab = kit.armband
  return (
    <div className="recent-view">
      <KitViewer texture={tex?.c ?? null} version={tex?.n ?? 0} link={link} collar={cfg('Collar', 66)} shortsModel={cfg('ShortsModel', 1)} armband={!!ab?.show}
        tucked={false} tight={cfg('TightKit', 1) === 1} kappa={cfg('ShortSleevesModel', 1) === 2} shine={kit.shine ?? 0} />
    </div>
  )
}

export function Recent(): JSX.Element {
  const { drafts, teams, openDraft, closedDrafts, setDraftClosed } = useApp()
  const recent = useMemo(() => {
    const byId = new Map(teams.map((t) => [t.id, t]))
    return [...drafts].sort((a, b) => b.savedAt.localeCompare(a.savedAt)).filter((d) => byId.has(d.teamId) && closedDrafts[d.teamId] !== d.savedAt).slice(0, RECENT_MAX).map((d) => ({ d, t: byId.get(d.teamId)! }))
  }, [drafts, teams, closedDrafts])
  const [sel, setSel] = useState<number | null>(null)
  const [showNames, setShowNames] = useState(() => { try { return localStorage.getItem('kc.showNames') !== '0' } catch { return true } })
  const [sampleName, setSampleName] = useState(() => { try { return localStorage.getItem('kc.sampleName') ?? 'JOGADOR' } catch { return 'JOGADOR' } })
  const [sampleNum, setSampleNum] = useState(() => { try { return localStorage.getItem('kc.sampleNum') ?? '10' } catch { return '10' } })
  useEffect(() => { try { localStorage.setItem('kc.showNames', showNames ? '1' : '0'); localStorage.setItem('kc.sampleName', sampleName); localStorage.setItem('kc.sampleNum', sampleNum) } catch { /* ignore */ } }, [showNames, sampleName, sampleNum])
  const deco = useMemo<Deco>(() => (showNames ? { name: sampleName, num: sampleNum } : null), [showNames, sampleName, sampleNum])
  const cur = recent.find((r) => r.t.id === sel) ?? recent[0]
  const at = cur?.d.savedAt ?? ''
  const [proj, setProj] = useState<TeamProject | null>(null)
  const [shown, setShown] = useState<[string | null, string | null]>([null, null])
  const nextRef = useRef(0) // which of the two viewers a click on another kit replaces next: first, then second
  const link = useRef({ az: 0, pol: 0, stamp: 0, drag: false }).current
  useEffect(() => {
    if (!cur) return
    let alive = true
    loadProj(cur.t.id, at).then((p) => {
      if (!alive || !p) return
      setProj(p); const ks = [...p.kits].sort((a, b) => slotRank(a.slot) - slotRank(b.slot)); setShown([ks[0]?.slot ?? null, ks[1]?.slot ?? null]); nextRef.current = 0
    })
    return () => { alive = false }
  }, [cur?.t.id, at]) // eslint-disable-line react-hooks/exhaustive-deps
  // warm the next ones while the user looks at the first
  useEffect(() => { for (const r of recent.slice(0, 3)) void loadProj(r.t.id, r.d.savedAt) }, [recent])

  const pick = (slot: string): void => {
    if (shown.includes(slot)) return
    const n = nextRef.current
    setShown(n === 0 ? [slot, shown[1]] : [shown[0], slot])
    nextRef.current = 1 - n
  }
  const edit = async (id: number): Promise<void> => {
    const s = useApp.getState()
    if (s.project && s.project !== s.savedProject && s.project.teamId !== id && !(await askConfirm(`Há alterações por guardar em ${s.project.teamName}. Continuar sem guardar?`, { ok: 'Continuar sem guardar' }))) return
    void openDraft(id)
  }

  /** opens the league of a team in the teams list (country opened, search cleared) */
  const goLeague = (t: { country: string; league: string }): void =>
    useApp.setState((st) => ({ teamsFilter: { ...st.teamsFilter, country: t.country, league: t.league, q: '', kits: 'all', recent: false, open: { ...st.teamsFilter.open, [t.country]: true } } }))

  return (
    <div className="recent">
      <h2 className="recent-title">Kits Recentes</h2>
      <div className="recent-body">
        <div className="recent-list">
          {!recent.length && <div className="muted small" style={{ padding: 12 }}>Ainda não há kits guardados. Escolhe uma equipa em "Todas" e cria os kits.</div>}
          {recent.map(({ d, t }) => (
            <div key={t.id} className={'team-card' + (cur?.t.id === t.id ? ' selected' : '')} onClick={() => setSel(t.id)}>
              <div className="team-top">
                <Emblem id={t.id} />
                <div className="team-name"><b>{t.name}</b><span className="muted">#{t.id} · {t.league}</span></div>
                <div className="grow" />
                <button className="btn small ghost" title="Ir para o campeonato desta equipa" aria-label="Ir para o campeonato desta equipa" onClick={(e) => { e.stopPropagation(); goLeague(t) }}>↗</button>
                <button className="btn small primary" onClick={(e) => { e.stopPropagation(); edit(t.id) }}>Continuar edição</button>
                <button className="btn small danger-fill" title="Fecha este projeto sem apagar os kits" onClick={(e) => { e.stopPropagation(); setDraftClosed(d, true) }}>Não continuar edição</button>
              </div>
              <div className="kits-row">
                <DraftThumbs d={d} label={(slot) => SLOT_LABEL[slot] ?? slot} />
              </div>
            </div>
          ))}
        </div>
        <div className="recent-stage">
          {cur && <div className="recent-crest"><Emblem key={cur.t.id} id={cur.t.id} size={260} /></div>}
          {!proj && cur && <div className="recent-loading muted"><span className="spinner" /> A carregar o kit…</div>}
          {proj && <>
            <KitView proj={proj} at={at} slot={shown[0]} deco={deco} link={link} />
            <KitView proj={proj} at={at} slot={shown[1]} deco={deco} link={link} />
            <div className="name-preview">
              <label className="check"><input type="checkbox" checked={showNames} onChange={(e) => setShowNames(e.target.checked)} /> Nome e número</label>
              {showNames && (
                <>
                  <input className="np-name" value={sampleName} maxLength={16} onChange={(e) => setSampleName(e.target.value.toUpperCase().replace(/[^A-Z. ]/g, ''))} title="Nome de exemplo" />
                  <input className="np-num" value={sampleNum} maxLength={2} onChange={(e) => setSampleNum(e.target.value.replace(/\D/g, ''))} title="Número de exemplo" />
                </>
              )}
            </div>
            <div className="recent-pick"><div className="seg">
              {[...proj.kits].sort((a, b) => slotRank(a.slot) - slotRank(b.slot)).map((k) => <button key={k.slot} className={shown.includes(k.slot) ? 'active' : ''} onClick={() => pick(k.slot)}>{SLOT_LABEL[k.slot] ?? k.slot}</button>)}
            </div></div>
          </>}
        </div>
      </div>
    </div>
  )
}
