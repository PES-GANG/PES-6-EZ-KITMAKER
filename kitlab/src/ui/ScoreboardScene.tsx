/**
 * Scene preview of the Scoreboards tab: draws one screen element of a pack (marcador, formação, menu de pausa…) from the pack's own
 * files, in the state chosen for each animated group (the game switches them by frame label: show, on, hide…).
 * Texts, crests and the animations themselves are drawn by the game, so they are not in the picture; the thin boxes are the guides
 * of the texts and images the game fills in.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { SbScene, SbSceneView } from '@shared/ipc'
import { useApp } from '../state'
import { Section } from './common'
import { groupName, sceneName, stateName } from './sbNames'
import { SAMPLE, styleOf } from './sbTexts'

/** The game composes the pause menu from three scenes: the info panel, one page and the row of buttons. */
const PAUSE_PAGES = ['pauseMenu_teamRecord', 'pauseMenu_attackingArea', 'pauseMenu_ballWinning', 'pauseMenu_playerStats', 'pauseMenu_timeline', 'pauseMenu_rollControll']
function withComposed(scenes: SbScene[]): SbScene[] {
  const has = (n: string): SbScene | undefined => scenes.find((s) => s.name === n)
  const info = has('pauseMenuInfo'), row = has('pauseMenuSelect4')
  if (!info || !row) return scenes
  const comp = PAUSE_PAGES.filter(has).map((p) => ({ name: `pauseMenuInfo+${p}+pauseMenuSelect4`, width: info.width, height: info.height }))
  return [...comp, ...scenes]
}

/** Sample texts for the named boxes of a rendered scene: the instances that are visible use the list of their name in order; a box already used by another instance is skipped. */
export function sceneTexts(view: SbSceneView | null, override?: Record<string, string[]>): { b: SbSceneView['boxes'][number]; text: string }[] {
  if (!view) return []
  const count = new Map<string, number>(), used = new Set<string>()
  return view.boxes.flatMap((b) => {
    const key = `${b.scene}:${b.name}`
    const list = override?.[b.name] ?? SAMPLE[key] ?? SAMPLE[b.name]
    if (!list) return []
    const k = count.get(key) ?? 0
    count.set(key, k + 1)
    const at = [b.x, b.y, b.w, b.h].map(Math.round).join(',')
    if (used.has(at)) return []
    used.add(at)
    return [{ b, text: list[k % list.length] }]
  })
}

/** The texts over the image of a scene: positioned in percent of the image, sized with the width of the box that holds it (`.sb-scenebox`). */
export function TextLayer({ view, texts }: { view: SbSceneView; texts: ReturnType<typeof sceneTexts> }): JSX.Element {
  return (
    <>
      {texts.map(({ b, text }, i) => {
        const st = styleOf(b.scene, b.name)
        const size = st?.px ?? b.h * 0.56
        return (
          <span key={i} className={'sb-txt' + (st?.left ? ' left' : '')}
            style={{ left: `${((view.originX + b.x * view.scale) / view.width) * 100}%`, top: `${((view.originY + b.y * view.scale) / view.height) * 100}%`, width: `${((b.w * view.scale) / view.width) * 100}%`, height: `${((b.h * view.scale) / view.height) * 100}%`,
                     fontSize: `${(((size * view.scale) / view.width) * 100).toFixed(3)}cqw`, lineHeight: 1.15, color: st?.auto ? (b.light ? '#14163c' : '#fff') : st?.color, textShadow: st?.auto && b.light ? 'none' : undefined, fontWeight: st?.weight, opacity: b.a }}>{text}</span>
        )
      })}
    </>
  )
}

export function SceneView({ folder, rel, scenes: raw }: { folder: string; rel: string; scenes: SbScene[] }): JSX.Element {
  const { notify, teams } = useApp()
  const scenes = useMemo(() => withComposed(raw), [raw])
  // two teams of the game whose crests stand in for the home and away crests (the teams of the reference match when they exist)
  const sample = useMemo<[number, number] | null>(() => {
    const real = teams.filter((t) => t.id < 990000)
    const home = real.find((t) => /anderlecht/i.test(t.name)) ?? real[0]
    const away = real.find((t) => /aarhus/i.test(t.name)) ?? real[1]
    return home && away ? [home.id, away.id] : null
  }, [teams])
  const [scene, setScene] = useState<string>(scenes[0]?.name ?? '')
  const [states, setStates] = useState<Record<string, string>>({})
  const [view, setView] = useState<SbSceneView | null>(null)
  const [loading, setLoading] = useState(false)
  const [withText, setWithText] = useState(true)
  const [withCrests, setWithCrests] = useState(true)
  const seq = useRef(0)

  useEffect(() => { setScene(scenes[0]?.name ?? ''); setStates({}); setView(null) }, [folder, rel, scenes])
  const pick = (n: string): void => { setScene(n); setStates({}); setView(null) }

  const key = JSON.stringify(states)
  useEffect(() => {
    if (!scene || !scenes.some((s) => s.name === scene)) return
    const my = ++seq.current
    setLoading(true)
    window.kc.sbScene(folder, rel, scene, states, withCrests ? sample : null)
      .then((v) => { if (seq.current === my) { setView(v); setLoading(false) } })
      .catch((e) => { if (seq.current === my) { setLoading(false); notify('err', String((e as Error)?.message ?? e)) } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [folder, rel, scene, key, withCrests, sample])

  const slots = view ? [...new Set(view.slots.map((s) => s.name))] : []
  const texts = useMemo(() => sceneTexts(view), [view])
  return (
    <>
      <div className="sb-files">
        {scenes.map((s) => (
          <button key={s.name} className={'btn small' + (scene === s.name ? ' primary' : ' ghost')} title={`${s.name} · ${s.width}×${s.height}`} onClick={() => pick(s.name)}>{sceneName(s.name)}</button>
        ))}
      </div>
      <div className="sb-stage">
        <div className="sb-view checker-bg">
          {view ? (
            <div className="sb-scenebox" style={{ width: view.width, opacity: loading ? 0.6 : 1 }}>
              <img className="sb-scene" src={view.image} alt="" draggable={false} />
              {withText && view && <TextLayer view={view} texts={texts} />}
            </div>
          ) : <div className="muted sb-wait">A carregar…</div>}
        </div>
        <div className="sb-side">
          <label className="small muted"><input type="checkbox" checked={withText} onChange={(e) => setWithText(e.target.checked)} /> Texto de exemplo</label>
          <label className="small muted"><input type="checkbox" checked={withCrests} disabled={!sample} onChange={(e) => setWithCrests(e.target.checked)} /> Emblemas e fotos de exemplo</label>
          <div className="muted small">Pré-visualização aproximada: os textos, emblemas e animações são desenhados pelo jogo. As caixas finas são as guias do que o jogo preenche.</div>
          {view && view.groups.length > 0 && (
            <Section title="Estado de cada parte">
              <div className="sb-states">
                {view.groups.map((g) => (
                  <label key={g.target} className="sb-state">
                    <span className="muted small grow" title={g.target}>{groupName(g.target)}</span>
                    <select value={states[g.target] ?? g.current} onChange={(e) => setStates({ ...states, [g.target]: e.target.value })}>
                      {g.labels.map((l) => <option key={l} value={l}>{stateName(l)}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            </Section>
          )}
          {slots.length > 0 && (
            <Section title={`Elementos com nome (${slots.length})`}>
              <div className="muted small sb-slotlist">{slots.join(' · ')}</div>
            </Section>
          )}
          {view && view.missing.length > 0 && (
            <Section title="Imagens que não estão neste pack">
              <div className="muted small sb-slotlist">{view.missing.join(' · ')}</div>
            </Section>
          )}
        </div>
      </div>
    </>
  )
}
