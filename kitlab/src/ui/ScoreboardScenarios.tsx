/**
 * "Cenários" mode of the Scoreboards tab: the in-match screens (game, goal, line-ups, pause menu, penalties, final result, game plan)
 * as the game shows them. A screenshot of the game is the backdrop (it can be hidden) and the screen elements of the open pack are
 * drawn over it at the place where the game puts them, each one a layer that can be switched on and off.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { SbSceneView } from '@shared/ipc'
import { useApp } from '../state'
import { Section } from './common'
import { TextLayer, sceneTexts } from './ScoreboardScene'
import { SCENARIOS, type ScLayer } from './sbScenarios'
import { groupName, stateName } from './sbNames'

const STAGE_W = 1920
const STAGE_H = 1080

export function ScenarioView({ folder }: { folder: string }): JSX.Element {
  const { teams } = useApp()
  const [sid, setSid] = useState(SCENARIOS[0].id)
  const scenario = SCENARIOS.find((s) => s.id === sid) ?? SCENARIOS[0]
  const [vid, setVid] = useState(scenario.views[0].id)
  const view = scenario.views.find((v) => v.id === vid) ?? scenario.views[0]
  const [off, setOff] = useState<Record<string, boolean>>({}) // layer id -> switched off / on against its default
  const [states, setStates] = useState<Record<string, Record<string, string>>>({})
  const [shots, setShots] = useState(true)
  const [shotOpacity, setShotOpacity] = useState(100)
  const [dx, setDx] = useState<Record<string, number>>({}) // scroll offset of the layers with a scrollbar
  const [withText, setWithText] = useState(true)
  const [withCrests, setWithCrests] = useState(true)
  const [views, setViews] = useState<Record<string, SbSceneView | 'missing'>>({})
  const seq = useRef(0)

  const sample = useMemo<[number, number] | null>(() => {
    const real = teams.filter((t) => t.id < 990000)
    const home = real.find((t) => /anderlecht/i.test(t.name)) ?? real[0]
    const away = real.find((t) => /aarhus/i.test(t.name)) ?? real[1]
    return home && away ? [home.id, away.id] : null
  }, [teams])
  const emblems = withCrests ? sample : null

  const pickScenario = (id: string): void => { setSid(id); setVid((SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0]).views[0].id); setOff({}); setDx({}) }
  const pickView = (id: string): void => { setVid(id); setOff({}); setDx({}) }
  const isOn = (l: ScLayer): boolean => {
    if (l.with) { const o = view.layers.find((x) => x.id === l.with); return !!o && isOn(o) }
    return off[l.id] === undefined ? l.on !== false : off[l.id]
  }
  const dxOf = (l: ScLayer): number => { const o = l.dxOf ? view.layers.find((x) => x.id === l.dxOf) : l; return o ? dx[o.id] ?? o.dx0 ?? 0 : 0 }
  const toggle = (l: ScLayer): void => {
    const on = !isOn(l)
    const next = { ...off, [l.id]: on }
    if (on && l.exclusive) for (const o of view.layers) if (o.exclusive === l.exclusive && o.id !== l.id) next[o.id] = false // one at a time
    setOff(next)
  }

  const key = (l: ScLayer): string => [folder, l.file, l.scene, JSON.stringify(states[l.id] ?? l.states ?? {}), emblems ? emblems.join('-') : '', (l.icons ?? []).join(',')].join('|')
  // draw the layers that are on and not drawn yet
  useEffect(() => {
    const my = ++seq.current
    for (const l of view.layers) {
      if (!isOn(l)) continue
      const k = key(l)
      if (views[k]) continue
      window.kc.sbScene(folder, l.file, l.scene, states[l.id] ?? l.states ?? {}, emblems, l.icons, true)
        .then((v) => { if (seq.current === my) setViews((p) => ({ ...p, [k]: v })) })
        .catch(() => { if (seq.current === my) setViews((p) => ({ ...p, [k]: 'missing' })) })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, view, off, states, emblems])
  useEffect(() => { setViews({}) }, [folder])

  const done = (l: ScLayer): SbSceneView | null => { const v = views[key(l)]; return v && v !== 'missing' ? v : null }
  const missing = view.layers.filter((l) => isOn(l) && views[key(l)] === 'missing')

  return (
    <>
      <div className="sb-files">
        {SCENARIOS.map((s) => <button key={s.id} className={'btn small' + (sid === s.id ? ' primary' : ' ghost')} onClick={() => pickScenario(s.id)}>{s.name}</button>)}
      </div>
      {scenario.views.length > 1 && (
        <div className="sb-files">
          {scenario.views.map((v) => <button key={v.id} className={'btn small' + (vid === v.id ? ' primary' : ' ghost')} onClick={() => pickView(v.id)}>{v.name}</button>)}
        </div>
      )}
      <div className="sb-stage">
        <div className="sb-view checker-bg">
          <div className="sb-sc-stage" style={{ aspectRatio: `${STAGE_W} / ${STAGE_H}` }}>
            {shots && <img className="sb-sc-shot" src={view.shot} alt="" draggable={false} style={{ opacity: shotOpacity / 100 }} />}
            {view.layers.map((l) => {
              const v = isOn(l) ? done(l) : null
              if (!v) return null
              const sc = v.scale || 1
              const texts = withText ? sceneTexts(v, l.texts) : []
              return (
                <div key={l.id} className="sb-sc-layer" title={l.label}
                  style={{ left: `${((l.x + dxOf(l) - v.originX / sc) / STAGE_W) * 100}%`, top: `${((l.y - v.originY / sc) / STAGE_H) * 100}%`, width: `${(v.width / sc / STAGE_W) * 100}%`,
                    clipPath: l.clip ? `inset(0 ${Math.max(0, 100 - ((v.originX + l.clip[1] * sc) / v.width) * 100)}% 0 ${Math.max(0, ((v.originX + l.clip[0] * sc) / v.width) * 100)}%)` : undefined }}>
                  <img className="sb-scene" src={v.image} alt="" draggable={false} />
                  {withText && <TextLayer view={v} texts={texts} />}
                </div>
              )
            })}
            {view.layers.filter((l) => l.scroll && isOn(l)).map((l) => (
              <input key={'sc' + l.id} type="range" className="sb-sc-hscroll" min={-1100} max={0} step={5} value={dx[l.id] ?? l.dx0 ?? 0} title="Deslocar os botões"
                onChange={(e) => setDx((p) => ({ ...p, [l.id]: Number(e.target.value) }))} />
            ))}
          </div>
        </div>
        <div className="sb-side">
          <Section title="Camadas">
            <div className="sb-layers">
              {view.layers.filter((l) => !l.with).map((l) => {
                const on = isOn(l)
                const v = done(l)
                return (
                  <div key={l.id} className="sb-layer">
                    <label className="small">
                      <input type={l.exclusive ? 'radio' : 'checkbox'} checked={on} onChange={() => toggle(l)} /> {l.label}
                    </label>
                    {on && v && v.groups.filter((g) => l.pick === '*' || l.pick?.includes(g.target)).map((g) => (
                      <label key={g.target} className="sb-state">
                        <span className="muted small grow" title={g.target}>{groupName(g.target)}</span>
                        <select value={states[l.id]?.[g.target] ?? l.states?.[g.target] ?? g.current}
                          onChange={(e) => setStates((p) => ({ ...p, [l.id]: { ...(p[l.id] ?? l.states ?? {}), [g.target]: e.target.value } }))}>
                          {g.labels.map((x) => <option key={x} value={x}>{stateName(x)}</option>)}
                        </select>
                      </label>
                    ))}
                  </div>
                )
              })}
            </div>
          </Section>
          <Section title="Imagem do jogo">
            <label className="small muted"><input type="checkbox" checked={shots} onChange={(e) => setShots(e.target.checked)} /> Mostrar a imagem do jogo</label>
            <label className="small muted sb-opacity">Opacidade <input type="range" min={10} max={100} value={shotOpacity} disabled={!shots} onChange={(e) => setShotOpacity(Number(e.target.value))} /></label>
          </Section>
          <label className="small muted"><input type="checkbox" checked={withText} onChange={(e) => setWithText(e.target.checked)} /> Texto de exemplo</label>
          <label className="small muted"><input type="checkbox" checked={withCrests} disabled={!sample} onChange={(e) => setWithCrests(e.target.checked)} /> Emblemas e fotos de exemplo</label>
          {missing.length > 0 && <div className="muted small">Não existe neste pack: {missing.map((l) => l.label).join(', ')}</div>}
          <div className="muted small">{view.note ?? 'A imagem do jogo mostra o ecrã real por baixo; esconde-a para veres só o teu pack.'}</div>
        </div>
      </div>
    </>
  )
}
