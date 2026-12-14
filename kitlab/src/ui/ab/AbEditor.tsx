/**
 * Adboard editor. Left: "general" (name, type, how many panels, rules) and "layers" (one parent layer per panel
 * with its pictures, or the single video layer). Right: the panel being edited, the stadium and the player.
 */
import { t } from '../../i18n'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AbCarpet, AbPattern, CompCatalog } from '@shared/ipc'
import type { TeamInfo } from '@shared/types'
import { useApp } from '../../state'
import { Icon } from '../icons'
import { askConfirm } from '../dialogs'
import { AssetPicker, ColorInput, Row, Slider } from '../common'
import { sbHooks } from '../sb/sbHistory'
import { forgetThumb } from './AbTab'
import { deleteAdboard } from './abOwner'
import { AbPreviewView } from './AbPreviewView'
import {
  carpetNo, carpetPng, carpetShot, carpetSpan, dropBlank,
  KINDS, MODELS, PH, PW, SIDES, SIDE_MAX, SOURCE, addPanel, atlas, blank, canRemove, drawShot, emptyShot, fillLayer, layerRect, loadImage, ready,
  removePanel, renamePanel, setCentral, setCount, setGroups, setMode, shotCanvas, shown, slug, sourceOf, sourceShots, spanOf, swapPanels, toggleSlot, uid, FIXED, isFixed, upgrade, uses, videoFrame, videoTemplate,
  CENTRE_FRAME, botaCentre, centreOf, centreTargets, shotsOf, targetsOf,
  type AbDesign, type AbLayer, type AbPanel, type AbShot, type Cat, type Kind, type Mode, type Model, type Side, type Trans
} from './abModel'
import { ModelRadios } from './AbNew'

const msg = (e: unknown): string => String((e as Error)?.message ?? e)
const IMG = [{ name: 'Imagem', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }]
const VIDEO = [{ name: 'Vídeo', extensions: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'm1v', 'usm', 'gif'] }]
const FONTS = ['Arial', 'Arial Black', 'Impact', 'Verdana', 'Georgia', 'Trebuchet MS', 'Segoe UI']
const MODE_LABELS: [Mode, string][] = [['groups', 'Agrupados'], ['symmetric', 'Simétricos'], ['all', 'Todos diferentes']]
const SIDE_LABELS: Record<Side, string> = { far: 'Lateral', right: 'Baliza direita', left: 'Baliza esquerda' }
const CAT_LABELS: Record<Cat, string> = { mid: 'Central', far: 'Lateral', right: 'Baliza direita', left: 'Baliza esquerda', goal: 'Balizas', group: 'Grupos', solo: 'Sem grupo' }
const CATS: Record<Mode, Cat[]> = { groups: ['group', 'solo'], symmetric: ['far', 'goal'], all: ['far', 'right', 'left'] }
const TRANS: [Trans, string][] = [['none', 'Sem transição'], ['left', 'Entra para a esquerda'], ['right', 'Entra para a direita'], ['up', 'Entra para cima'], ['down', 'Entra para baixo']]

const blobUrl = (b: Blob): Promise<string> => new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.readAsDataURL(b) })
const asDataUrl = async (path: string): Promise<string> => {
  const bytes = await window.kc.readFile(path)
  const type = /\.jpe?g$/i.test(path) ? 'image/jpeg' : /\.webp$/i.test(path) ? 'image/webp' : /\.gif$/i.test(path) ? 'image/gif' : /\.bmp$/i.test(path) ? 'image/bmp' : 'image/png'
  return blobUrl(new Blob([new Uint8Array(bytes)], { type }))
}
const pngBytes = (dataUrl: string): Uint8Array => Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0))

const MODEL_KEY = 'kc.abModel.'

/** a pattern of the game opened as a design: its own video on its own boards, with its rules */
async function fromPattern(p: AbPattern): Promise<AbDesign> {
  const layout = await window.kc.abLayout(p.name)
  // a model the user chose for this pattern wins over what was recognised
  const model = (localStorage.getItem(MODEL_KEY + p.name) ?? (layout === 'sides' || layout === 'rows' || layout === 'tiers' ? layout : 'loop')) as Model
  const d = blank(p.name, 'video', model, p.name)
  d.central = layout === 'centre' || model !== 'loop'
  d.conds = p.conds.map(({ compeid, hometeamid }) => ({ compeid, hometeamid }))
  return d
}

export function AbEditor({ pattern, initial, comps, teams, onClose }: {
  pattern: AbPattern | null
  /** a new design from the "new adboard" dialog */
  initial: AbDesign | null
  comps: CompCatalog['comps']; teams: TeamInfo[]; onClose: () => void
}): JSX.Element {
  const notify = useApp((s) => s.notify)
  const [hist, setHist] = useState<{ steps: AbDesign[]; at: number; saved: AbDesign | null }>({ steps: initial ? [initial] : [], at: 0, saved: null })
  const d = hist.steps[hist.at]
  const [tab, setTab] = useState<'general' | 'layers'>('layers')
  const [pi, setPi] = useState(0)
  const [si, setSi] = useState(0)
  const [lid, setLid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [strip, setStrip] = useState(true)
  const [bare, setBare] = useState(false) // no outline on the boards
  const [film, setFilm] = useState<string | null>(null)
  const [filmError, setFilmError] = useState('')
  const [own, setOwn] = useState<string | null>(null)
  const [closed, setClosed] = useState<Cat[]>([])
  const [tick, setTick] = useState(0) // redraw when a picture finishes loading
  const redraw = useCallback(() => setTick((t) => t + 1), [])
  // the carpets of the model the adboard is saved with; `cp` = the one being edited
  const [carpets, setCarpets] = useState<AbCarpet[] | null>(null)
  const [cp, setCp] = useState<string | null>(null)
  const [rugsShut, setRugsShut] = useState(true)
  const rugSource = d ? sourceOf(d) : ''
  useEffect(() => {
    setCarpets(null); setCp(null)
    if (!rugSource) return
    let live = true
    void window.kc.abCarpets(rugSource).then(dropBlank).then((l) => { if (live) setCarpets(l) }).catch((e) => { if (live) { setCarpets([]); notify('err', msg(e)) } })
    return () => { live = false }
  }, [rugSource, notify])
  const rugs = useMemo(() => (carpets ?? []).map((c) => {
    const s = d?.carpets?.[c.face] ?? carpetShot(c)
    return { face: c.face, places: c.places, rect: c.rect, width: c.width, height: c.height, pic: shotCanvas(s, carpetSpan(c), Math.ceil(c.rect[2] / 2), Math.ceil(c.rect[3] / 2), redraw) }
  }), [carpets, d?.carpets, tick, redraw])

  useEffect(() => {
    if (!pattern) return
    let live = true
    void (async () => {
      const saved = pattern.source === 'own' ? await window.kc.abLoad(pattern.name) : null
      const first = saved ? upgrade(saved) : await fromPattern(pattern)
      if (live) setHist({ steps: [first], at: 0, saved: saved ? first : null })
    })().catch((e) => notify('err', msg(e)))
    return () => { live = false }
  }, [pattern, notify])

  // the player's videos: the user's file, else the video of the pattern it came from; the central one after it
  // (the core converts both through the same working file)
  const source = d?.kind === 'video' ? d.video ?? d.base : ''
  const centre = d ? centreOf(d) : null
  useEffect(() => {
    setFilm(null); setOwn(null); setFilmError('')
    let live = true
    const made: string[] = []
    void (async () => {
      const main = source ? await window.kc.abPlayer(source) : null
      if (main) made.push(main)
      if (live) setFilm(main)
      const c = !centre ? null : /\.(png|jpe?g|webp|bmp)$/i.test(centre) ? await asDataUrl(centre) : await window.kc.abPlayer(centre)
      if (c) made.push(c)
      if (live) setOwn(c)
      else made.forEach((u) => URL.revokeObjectURL(u))
    })().catch((e) => { if (live) setFilmError(msg(e)) })
    return () => { live = false; made.forEach((u) => URL.revokeObjectURL(u)) }
  }, [source, centre])

  /** a step of history; `merge` folds drags and typing into the previous one */
  const last = useRef('')
  const change = useCallback((fn: (next: AbDesign) => void, merge = '') => {
    const same = !!merge && last.current === merge
    last.current = merge
    setHist((h) => {
      const next = structuredClone(h.steps[h.at])
      fn(next)
      const keep = h.steps.slice(0, same ? h.at : h.at + 1).slice(-60)
      return { ...h, steps: [...keep, next], at: keep.length }
    })
  }, [])
  const undo = useCallback(() => { last.current = ''; setHist((h) => ({ ...h, at: Math.max(0, h.at - 1) })) }, [])
  const redo = useCallback(() => { last.current = ''; setHist((h) => ({ ...h, at: Math.min(h.steps.length - 1, h.at + 1) })) }, [])
  useEffect(() => { sbHooks.undo = undo; sbHooks.redo = redo; return () => { sbHooks.undo = sbHooks.redo = undefined } }, [undo, redo])

  const at = d ? Math.min(pi, d.panels.length - 1) : -1
  const panel: AbPanel | null = d?.panels[at] ?? null
  const sIdx = panel && d?.kind === 'anim' ? Math.min(si, panel.shots.length - 1) : 0
  const carpet = carpets?.find((c) => c.face === cp) ?? null
  const shot: AbShot | null = carpet ? d.carpets?.[carpet.face] ?? carpetShot(carpet) : panel?.shots[sIdx] ?? null

  const editShot = (fn: (s: AbShot) => void, merge = ''): void => change((n) => fn(carpet ? ((n.carpets ??= {})[carpet.face] ??= carpetShot(carpet)) : n.panels[at].shots[sIdx]), merge)
  const editLayer = (id: string, fn: (l: AbLayer) => void, merge: string): void => editShot((s) => { const l = s.layers.find((x) => x.id === id); if (l) fn(l) }, merge)
  const add_ = (l: AbLayer): void => { editShot((s) => { s.layers = [...s.layers.filter((x) => !x.auto), l] }); setLid(l.id) }
  const addPicture = async (src: string, replace: boolean): Promise<void> => {
    await loadImage(src)
    if (replace) editShot((s) => { s.layers = [fillLayer(src)] })
    else add_({ ...fillLayer(src), h: 1 })
  }
  const addImage = async (): Promise<void> => {
    const [path] = await window.kc.pickFiles(IMG)
    if (!path) return
    try { await addPicture(await asDataUrl(path), true) } catch (e) { notify('err', msg(e)) }
  }
  // Ctrl+V: a picture copied from the web or anywhere goes into the panel
  const paste = useRef<(f: File) => void>(() => {})
  paste.current = (f) => { if (shot && (carpet || d?.kind !== 'video')) void blobUrl(f).then((u) => addPicture(u, false)).catch((e) => notify('err', msg(e))) }
  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith('image/'))
      if (f) { e.preventDefault(); paste.current(f) }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [])

  if (!d) return <div className="pv-empty"><div className="muted">A ler adboard…</div></div>
  const layer = shot?.layers.find((l) => l.id === lid) ?? null
  const pickPanel = (i: number): void => { setPi(i); setSi(0); setLid(null); setCp(null) }
  const span = carpet ? carpetSpan(carpet) : panel ? spanOf(d, at) : 1
  const pickCarpet = (face: string): void => { setCp(cp === face ? null : face); setLid(null) }
  /** two panels change places (pictures only): every board showing one now shows the other */
  const swap = (a: number, b: number): void => {
    if (d.kind === 'video' || a === b || !d.panels[a] || !d.panels[b] || d.panels[a].cat === 'mid' || d.panels[b].cat === 'mid') return
    change((n) => swapPanels(n, a, b))
    pickPanel(b)
  }
  const boardPanel = (board: number): number => atlas(d).boards[board]?.panels[0] ?? 0
  const pickBoard = (board: number): void => { if (d.kind !== 'video') { pickPanel(boardPanel(board)); setTab('layers') } }

  const savePng = async (name: string, c: HTMLCanvasElement): Promise<void> => {
    const to = await window.kc.saveFile(name, pngBytes(c.toDataURL('image/png')))
    if (!to) return
    notify('ok', t('Guardado em') + ' ' + to)
    void window.kc.openPath(to.replace(/[\\/][^\\/]*$/, ''))
  }
  const template = (): { panel: number; w: number; y: number }[] => d.panels.map((_, i) => ({ panel: i, w: Math.round(PW * spanOf(d, i)), y: i * PH }))
  const exportAll = async (): Promise<void> => {
    await ready(d)
    const rows = template()
    const c = document.createElement('canvas')
    c.width = Math.max(...rows.map((r) => r.w)) * 2; c.height = rows.length * PH * 2
    const g = c.getContext('2d')!
    for (const r of rows) g.drawImage(shotCanvas(d.panels[r.panel].shots[0], r.w / PW, r.w * 2, PH * 2), 0, r.y * 2)
    await savePng(`${d.name}_template.png`, c)
  }
  /** a PNG made by the export (maybe edited outside) back into the panels */
  const importAll = async (): Promise<void> => {
    const [path] = await window.kc.pickFiles(IMG)
    if (!path) return
    try {
      const im = await loadImage(await asDataUrl(path))
      const rows = template()
      const kx = im.naturalWidth / Math.max(...rows.map((r) => r.w)), ky = im.naturalHeight / (rows.length * PH)
      const srcs = rows.map((r) => {
        const c = document.createElement('canvas')
        c.width = r.w * 2; c.height = PH * 2
        c.getContext('2d')!.drawImage(im, 0, r.y * ky, r.w * kx, PH * ky, 0, 0, c.width, c.height)
        return c.toDataURL('image/png')
      })
      change((n) => n.panels.forEach((p, i) => { p.shots[0].layers = [fillLayer(srcs[i])] }))
    } catch (e) { notify('err', msg(e)) }
  }

  const save = async (): Promise<void> => {
    setBusy(true)
    try {
      const out: Record<string, unknown> = { ...d, source: sourceOf(d) }
      if (d.carpets && Object.keys(d.carpets).length) {
        await ready(d)
        const list = carpets ?? await window.kc.abCarpets(sourceOf(d))
        out.carpetPngs = list.filter((c) => d.carpets![c.face]).map((c) => ({ face: c.face, png: carpetPng(c, d.carpets![c.face]) }))
      }
      if (d.kind === 'video') {
        if (!d.video && !d.base) throw new Error('Importa primeiro um vídeo.')
        out.frame = videoFrame(d.model)
        out.centre = centre
        const bota = d.model === 'sides' && (!d.central || !!centre)
        if (bota) {
          // the model's central board is pointed at the video (or at the file under it) instead of its own picture
          const b = botaCentre(!!centre)
          out.frame = b.frame
          out.mainHeight = videoFrame(d.model)[1]
          if (centre) out.centreSize = b.size
          out.centreUv = b.uv
        } else if (centre) {
          if (!d.video) throw new Error('Importa primeiro um vídeo.')
          out.frame = CENTRE_FRAME
          out.mainHeight = videoFrame(d.model)[1]
          out.targets = centreTargets(shown(d))
        } else if (d.model === 'loop' && (d.central || d.centralSet)) {
          // the central board takes the two last panels of the video (or stops doing so)
          out.targets = targetsOf(shown(d))
        } else if (isFixed(d.model) && !d.central) {
          // only the central boards are pointed elsewhere: at sponsors like the others
          out.targets = targetsOf(shown(d).filter((b) => b.side === 0 && Math.abs(b.x) < 6))
          out.mesh = FIXED[d.model].mesh
        }
        await window.kc.abSave(out, [])
      } else {
        await ready(d)
        const a = atlas(d)
        const pngs: string[] = []
        out.video = null
        out.frame = a.frame
        const drawn = sourceShots(d, a)
        out.sources = a.sources.map((src, i) => ({
          w: src.w, h: src.h,
          shots: shotsOf(d, d.panels[src.panel]).map((_, k) => { pngs.push(drawn[i][k].toDataURL('image/png')); return { secs: d.kind === 'static' ? 5 : d.secs, trans: d.kind === 'static' ? 'none' : d.trans } })
        }))
        out.copies = a.copies
        out.targets = targetsOf(shown(d))
        await window.kc.abSave(out, pngs)
      }
      forgetThumb(d.name)
      setHist((h) => ({ ...h, saved: d }))
      notify('ok', d.conds.length ? 'Adboard guardado no jogo. Reinicia o Sider para o veres.' : 'Adboard guardado. Sem regras, o jogo não o mostra: junta uma nas opções gerais.')
    } catch (e) { notify('err', msg(e)) } finally { setBusy(false) }
  }
  const close = async (): Promise<void> => {
    if (hist.saved !== d && (hist.at > 0 || (!!initial && !hist.saved)) && !(await askConfirm('Há alterações por guardar. Fechar o editor?', { ok: 'Fechar', danger: true }))) return
    onClose()
  }
  // ours once saved, else the pack's one that is open (the game's own cannot be deleted)
  const doomed = hist.saved ? d.name : pattern && pattern.source !== 'game' ? pattern.name : null
  const remove = async (): Promise<void> => {
    try { if (await deleteAdboard(doomed!, hist.saved ? d.label : doomed!)) { forgetThumb(doomed!); onClose() } } catch (e) { notify('err', msg(e)) }
  }
  const exportVideo = async (ext: string): Promise<void> => {
    const dir = await window.kc.pickFolder('Pasta onde guardar o vídeo')
    if (!dir) return
    setBusy(true)
    const from = hist.saved ? d.name : d.base
    const to = `${dir}\\${from}.${ext}`
    try { await window.kc.abExportVideo(from, to); notify('ok', t('Guardado em') + ' ' + to) } catch (e) { notify('err', msg(e)) } finally { setBusy(false) }
  }

  const layerList = (s: AbShot): JSX.Element => (<>
                {[...s.layers].reverse().map((l) => (
                  <div key={l.id} className={'ab-layer' + (lid === l.id ? ' active' : '') + (l.hidden ? ' off' : '')}>
                    <div className="ab-layer-head" onClick={() => setLid(lid === l.id ? null : l.id)}>
                      <span className="ab-mini">{l.kind === 'img' ? <img src={l.src} alt="" /> : <b>T</b>}</span>
                      <span className="lr-name" data-notr={l.kind === 'text' || undefined}>{l.kind === 'img' ? 'Imagem' : l.text || '…'}</span>
                      <button className="btn tiny ghost" title={l.hidden ? 'Mostrar camada' : 'Esconder camada'} aria-pressed={!l.hidden} onClick={(e) => { e.stopPropagation(); editLayer(l.id, (x) => { x.hidden = !x.hidden }, '') }}><Icon name={l.hidden ? 'eyeOff' : 'eye'} size={14} /></button>
                      <button className="btn tiny ghost" title="Trazer para a frente" onClick={(e) => { e.stopPropagation(); editShot((x) => { const k = x.layers.findIndex((y) => y.id === l.id); x.layers.push(...x.layers.splice(k, 1)) }) }}>↑</button>
                      <button className="btn tiny ghost danger" title="Apagar camada" onClick={(e) => { e.stopPropagation(); editShot((x) => { x.layers = x.layers.filter((y) => y.id !== l.id) }) }}><Icon name="trash" size={14} /></button>
                    </div>
                    {lid === l.id && <LayerProps l={l} span={span} stretch={!!carpet} edit={(fn, merge) => editLayer(l.id, fn, merge)} />}
                  </div>
                ))}
                <div className="btn-row">
                  <AssetPicker label="＋ Imagem" onPick={(a) => void addPicture(a.dataUrl, false).catch((e) => notify('err', msg(e)))} />
                  <button className="btn small" onClick={() => add_({ id: uid(), kind: 'text', x: 0.5, y: 0.5, h: carpet ? 0.25 : 0.6, text: 'TEXTO', color: '#ffffff', font: 'Arial Black' })}>＋ Texto</button>
                </div>
  </>)
  const carpetList = (): JSX.Element => (
    <div className="ab-cat">
      <div className="ab-cat-head">
        <button className="ab-fold" aria-expanded={!rugsShut} onClick={() => { setRugsShut(!rugsShut); setCp(null); setLid(null) }}>
          <span aria-hidden="true">{rugsShut ? '▸' : '▾'}</span> <b>Tapetes</b> <span className="muted small" data-notr>{carpets?.length ?? ''}</span>
        </button>
      </div>
      {!rugsShut && !carpets && <div className="muted small ab-rug-note">A ler os tapetes…</div>}
      {!rugsShut && carpets && <div className="muted small ab-rug-note">{carpets.length ? 'Ficam na relva atrás das linhas de baliza.' : 'Este adboard não tem tapetes.'}</div>}
      {!rugsShut && carpets?.map((c) => {
        const open = cp === c.face, pic = rugs.find((r) => r.face === c.face)?.pic
        return (
          <div key={c.face} className={'lrow-wrap ab-panel-row' + (open ? ' open' : '')}>
            <div className={'lrow ab-lrow' + (open ? ' active' : '')} onClick={() => pickCarpet(c.face)}>
              <canvas className="ab-rug ab-clear" width={48} height={32} ref={(el) => { if (el && pic) { const g = el.getContext('2d')!; g.clearRect(0, 0, 48, 32); g.drawImage(pic, 0, 0, 48, 32) } }} />
              <span className="lr-name"><span>Tapete</span> <span data-notr>{carpetNo(c.face)}</span></span>
              <span className="muted small">{c.side === 'left' ? 'esquerda' : 'direita'}</span>
            </div>
            {open && shot && <div className="ab-body">
              <label className="small"><input type="checkbox" checked={shot.bg === 'transparent'} onChange={(ev) => { const on = ev.target.checked; editShot((x) => { x.bg = on ? 'transparent' : '#000000' }) }} /> <span>Fundo transparente</span></label>
              {shot.bg !== 'transparent' && <Row label="Fundo"><ColorInput value={shot.bg} onChange={(v) => editShot((x) => { x.bg = v }, 'bg' + c.face)} /></Row>}
              {layerList(shot)}
              <div className="btn-row">
                <button className="btn small" title="Troca tudo o que o tapete tem por uma imagem" onClick={() => void addImage()}>Importar tapete em PNG</button>
                <button className="btn small" onClick={() => void savePng(`${d.name}_tapete${carpetNo(c.face)}.png`, shotCanvas(shot, span, c.rect[2], c.rect[3]))}><span>Exportar tapete em PNG</span> <span data-notr>{c.rect[2]}×{c.rect[3]}</span></button>
              </div>
              <div className="btn-row">
                <button className="btn small ghost" onClick={() => { editShot((x) => { x.layers = [] }); setLid(null) }}>Limpar</button>
                {d.carpets?.[c.face] && <button className="btn small ghost" onClick={() => { change((n) => { delete n.carpets![c.face] }); setLid(null) }}>Voltar ao original</button>}
              </div>
              <div className="muted small">Ctrl+V cola uma imagem copiada da net.</div>
            </div>}
          </div>
        )
      })}
    </div>
  )

  return (
    <div className="editor">
      <aside className="panel">
        <div className="panel-head">
          <div className="team-title"><b data-notr>{d.label}</b><span className="muted small">{KINDS[d.kind]}</span></div>
          <div className="cat-tabs">
            {([['general', 'Opções gerais'], ['layers', 'Camadas']] as const).map(([id, l]) => <button key={id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{l}</button>)}
          </div>
        </div>
        <div className="panel-scroll">
          {tab === 'general' && <General d={d} at={at} comps={comps} teams={teams} change={change} canName={!hist.saved && pattern?.source !== 'own'} pickPanel={pickPanel} />}

          {tab === 'layers' && d.kind === 'video' && (
            <div className="layers-panel ab-video">
              <div className="lrow ab-lrow active"><span className="lr-ico"><Icon name="panel" /></span><span className="lr-name">Vídeo</span></div>
              {d.video ? <code className="small" data-notr>{d.video}</code> : <div className="muted small">{d.base ? <><span>Vídeo do adboard de base</span> <span data-notr>{d.base}</span></> : 'Ainda sem vídeo.'}</div>}
              {filmError && <div className="muted small">{filmError}</div>}
              {source && !film && !filmError && <div className="muted small">A preparar o vídeo…</div>}
              <button className="btn small primary" onClick={async () => { const [f] = await window.kc.pickFiles(VIDEO); if (f) change((n) => { n.video = f }) }}>Importar vídeo…</button>
              {d.video && <button className="btn small ghost" onClick={() => change((n) => { n.video = null })}>Retirar vídeo</button>}
              <hr />
              <label className="small"><input type="checkbox" checked={d.central} onChange={(ev) => { const on = ev.target.checked; change((n) => { n.central = on; n.centralSet = true }) }} /> <span>Adboard central (lateral oposta à câmara)</span></label>
              {isFixed(d.model) && <div className="muted small">Ligado, o central mostra a faixa central do vídeo; desligado, mostra patrocinadores como os outros.</div>}
              {d.central && !isFixed(d.model) && <>
                {d.centre ? <code className="small" data-notr>{d.centre}</code> : <div className="muted small">{d.model === 'sides' ? 'Sem ficheiro próprio, o central mostra a imagem fixa do pack.' : 'Sem ficheiro próprio, o central mostra o separador central do vídeo (os dois painéis de baixo).'}</div>}
                {(d.model === 'sides' || !d.base) && <div className="btn-row">
                  <button className="btn small" onClick={async () => { const [f] = await window.kc.pickFiles(VIDEO); if (f) change((n) => { n.centre = f }) }}>Vídeo do central…</button>
                  <button className="btn small" onClick={async () => { const [f] = await window.kc.pickFiles(IMG); if (f) change((n) => { n.centre = f }) }}>Imagem do central…</button>
                  {d.centre && <button className="btn small ghost" onClick={() => change((n) => { n.centre = null })}>Retirar</button>}
                </div>}
              </>}
              <hr />
              <div className="muted small">Template com os painéis, no tamanho exato do vídeo, para montares o vídeo num editor.</div>
              <button className="btn small" onClick={() => void savePng(`template_adboard_${d.model}.png`, videoTemplate(d.model))}><span>Descarregar template PNG</span> <span data-notr>{videoFrame(d.model).join('×')}</span></button>
              {(d.base || hist.saved) && (
                <div className="btn-row">
                  <button className="btn small" disabled={busy} onClick={() => void exportVideo('mp4')}>Exportar vídeo (MP4)…</button>
                  <button className="btn small ghost" disabled={busy} title="O ficheiro do jogo, tal como está" onClick={() => void exportVideo('usm')}>Exportar USM…</button>
                </div>
              )}
              {carpetList()}
            </div>
          )}

          {tab === 'layers' && d.kind !== 'video' && panel && shot && (() => {
            const list = (cat: Cat): number[] => d.panels.map((_, i) => i).filter((i) => d.panels[i].cat === cat)
            const add = (cat: Cat): void => { change((n) => { addPanel(n, cat) }); pickPanel(d.panels.length) }
            const row = (i: number): JSX.Element => {
              const p = d.panels[i], here = !carpet && at === i
              return (
                <div key={i} className={'lrow-wrap ab-panel-row' + (here ? ' open' : '')}
                  onDragOver={(e) => { if (e.dataTransfer.types.includes('text/ab-panel')) e.preventDefault() }}
                  onDrop={(e) => { const from = e.dataTransfer.getData('text/ab-panel'); if (from) { e.preventDefault(); swap(Number(from), i) } }}>
                  <div className={'lrow ab-lrow' + (here ? ' active' : '')} draggable onDragStart={(e) => e.dataTransfer.setData('text/ab-panel', String(i))} onClick={() => pickPanel(i)}>
                    <span className="lr-ico"><Icon name="panel" /></span>
                    <span className="lr-name" data-notr>{p.name}</span>
                    <span className="muted small" title="Placards que mostram este painel" data-notr>{uses(d, i)}×</span>
                  </div>
                  {here && body(p, i)}
                </div>
              )
            }
            const body = (p: AbPanel, i: number): JSX.Element => (
              <div className="ab-body">
                <Row label="Nome"><input value={p.name} onChange={(ev) => { const v = ev.target.value; change((n) => renamePanel(n, i, v), 'name' + i) }} /></Row>
                {d.kind === 'anim' && <>
                  <div className="slot-tabs">
                    {p.shots.map((_, k) => <button key={k} className={'slot-tab' + (sIdx === k ? ' active' : '')} onClick={() => { setSi(k); setLid(null) }}><span>Imagem</span> <span data-notr>{k + 1}</span></button>)}
                    <button className="slot-tab" title="Junta uma imagem a este painel" onClick={() => { change((n) => { n.panels[i].shots.splice(sIdx + 1, 0, { ...emptyShot(), bg: shot.bg }) }); setSi(sIdx + 1) }}>＋</button>
                    {p.shots.length > 1 && <button className="slot-tab" title="Apaga esta imagem" onClick={() => { change((n) => { n.panels[i].shots.splice(sIdx, 1) }); setSi(Math.max(0, sIdx - 1)) }}>−</button>}
                  </div>
                </>}
                <Row label="Fundo"><ColorInput value={shot.bg} onChange={(v) => editShot((x) => { x.bg = v }, 'bg' + i + sIdx)} /></Row>
                {layerList(shot)}
                <div className="btn-row">
                  <button className="btn small" title="Troca tudo o que o painel tem por uma imagem" onClick={() => void addImage()}>Importar painel em PNG</button>
                  <button className="btn small" onClick={() => void savePng(`${d.name}_${p.name}.png`.replace(/[\\/:*?"<>| ]+/g, '_'), shotCanvas(shot, span, Math.round(PW * span) * 2, PH * 2))}>Exportar painel em PNG</button>
                </div>
                <div className="btn-row">
                  <button className="btn small ghost" onClick={() => { editShot((x) => { x.layers = [] }); setLid(null) }}>Limpar</button>
                  {canRemove(d, i) && <button className="btn small ghost danger" onClick={() => { change((n) => removePanel(n, i)); pickPanel(0) }}>Apagar painel</button>}
                </div>
                <div className="muted small">Ctrl+V cola uma imagem copiada da net.</div>
              </div>
            )
            return (
              <div className="layers-panel">
                <div className="lrows">
                  {d.mid >= 0 && row(d.mid)}
                  {CATS[d.mode].filter((cat) => cat !== 'solo' || list(cat).length).map((cat) => {
                    const shut = closed.includes(cat)
                    return (
                      <div key={cat} className="ab-cat">
                        <div className="ab-cat-head">
                          <button className="ab-fold" aria-expanded={!shut} onClick={() => setClosed((c) => (shut ? c.filter((x) => x !== cat) : [...c, cat]))}>
                            <span aria-hidden="true">{shut ? '▸' : '▾'}</span> <b>{CAT_LABELS[cat]}</b> <span className="muted small" data-notr>{list(cat).length}</span>
                          </button>
                          <span className="grow" />
                          {cat !== 'solo' && <button className="btn tiny ghost" title="Junta um painel: os outros ficam mais estreitos" onClick={() => add(cat)}>＋</button>}
                        </div>
                        {!shut && list(cat).map(row)}
                      </div>
                    )
                  })}
                  {carpetList()}
                </div>
              </div>
            )
          })()}
        </div>
        {tab === 'layers' && d.kind !== 'video' && (
          <div className="ab-foot">
            <button className="btn small" title="Um PNG com todos os painéis, uns por baixo dos outros" onClick={() => void exportAll()}>Exportar template geral dos painéis</button>
            <button className="btn small" title="Volta a pôr um PNG exportado com todos" onClick={() => void importAll()}>Importar template geral dos painéis</button>
          </div>
        )}
      </aside>
      <section className="stage">
        <div className="stage-bar">
          {d.kind !== 'video' && <span className="muted small">Arrasta um painel para cima de outro para trocarem de lugar.</span>}
          <div className="grow" />
          {d.kind === 'video' ? <label className="small muted"><input type="checkbox" checked={strip} onChange={(e) => setStrip(e.target.checked)} /> <span>Template no centro</span></label>
            : <label className="small muted"><input type="checkbox" checked={bare} onChange={(e) => setBare(e.target.checked)} /> <span>Remover seleção</span></label>}
          <button className="btn ghost" disabled={!hist.at} onClick={undo} title="Desfazer (Ctrl+Z)" aria-label="Desfazer"><Icon name="undo" size={16} /></button>
          <button className="btn ghost" disabled={hist.at >= hist.steps.length - 1} onClick={redo} title="Refazer (Ctrl+Y)" aria-label="Refazer"><Icon name="redo" size={16} /></button>
          {doomed ? <button className="btn small ghost danger" disabled={busy} onClick={() => void remove()}>Apagar</button> : null}
          <button className="btn small primary" disabled={busy} onClick={() => void save()}>{busy ? 'A criar o vídeo…' : 'Guardar no jogo'}</button>
          <button className="btn small" onClick={() => void close()}>Fechar</button>
        </div>
        <AbPreviewView d={d} sel={at} mark={!bare} tick={tick} redraw={redraw} video={film} centre={own} strip={strip} carpets={rugs} carpet={cp} pick={pickBoard} swap={(a, b) => swap(boardPanel(a), boardPanel(b))} place={(b, p) => swap(p, boardPanel(b))}>
          {shot && (carpet || (d.kind !== 'video' && panel)) && (
            <PanelCanvas width={Math.round(PW * span)} res={carpet ? carpet.rect[3] / PH : 2} name={carpet ? `${t('Tapete')} ${carpetNo(carpet.face)}` : panel!.name} shot={shot} layer={lid} tick={tick} redraw={redraw}
              pick={(id) => { setLid(id); setTab('layers') }}
              move={(id, x, y) => editLayer(id, (l) => { l.x = x; l.y = y }, 'move' + id)}
              zoom={(id, k) => editLayer(id, (l) => { l.h = Math.max(0.05, Math.min(10, l.h * k)) }, 'size' + id)} />
          )}
        </AbPreviewView>
      </section>
    </div>
  )
}

/** the picture being edited: drag its layers, the wheel zooms the selected one */
function PanelCanvas({ width, res, name, shot, layer, tick, redraw, pick, move, zoom }: {
  /** canvas pixels per unit of the drawing */
  res: number
  width: number; name: string; shot: AbShot; layer: string | null; tick: number; redraw: () => void
  pick: (id: string | null) => void; move: (id: string, x: number, y: number) => void; zoom: (id: string, k: number) => void
}): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null)
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null)
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.setTransform(res, 0, 0, res, 0, 0)
    ctx.clearRect(0, 0, width, PH)
    drawShot(ctx, shot, width, redraw)
    const l = shot.layers.find((x) => x.id === layer)
    const r = l && layerRect(ctx, l, width)
    if (r) { ctx.strokeStyle = '#ffd400'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.setLineDash([]) }
  }, [shot, width, res, layer, tick, redraw])
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const b = ref.current!.getBoundingClientRect()
    return { x: (e.clientX - b.left) / b.width, y: (e.clientY - b.top) / b.height }
  }
  return (
    <figure className="ab-panel" style={{ width: `${Math.max(30, Math.min(94, (width / PW) * 52))}%` }}>
      <figcaption className="muted small" data-notr>{name}</figcaption>
      <canvas ref={ref} className={shot.bg === 'transparent' ? 'ab-clear' : undefined} width={Math.round(width * res)} height={Math.round(PH * res)} style={{ aspectRatio: `${width} / ${PH}` }}
        onPointerDown={(e) => {
          const p = at(e), ctx = ref.current!.getContext('2d')!
          const hit = [...shot.layers].reverse().find((l) => { const r = layerRect(ctx, l, width); return r && p.x * width >= r.x && p.x * width <= r.x + r.w && p.y * PH >= r.y && p.y * PH <= r.y + r.h })
          pick(hit?.id ?? null)
          if (hit) { drag.current = { id: hit.id, dx: p.x - hit.x, dy: p.y - hit.y }; e.currentTarget.setPointerCapture(e.pointerId) }
        }}
        onPointerMove={(e) => { if (drag.current) { const p = at(e); move(drag.current.id, p.x - drag.current.dx, p.y - drag.current.dy) } }}
        onPointerUp={() => { drag.current = null }}
        onPointerCancel={() => { drag.current = null }}
        onWheel={(e) => { if (layer) zoom(layer, e.deltaY < 0 ? 1.06 : 1 / 1.06) }} />
          </figure>
  )
}

function General({ d, at, comps, teams, change, canName, pickPanel }: {
  d: AbDesign; at: number; comps: CompCatalog['comps']; teams: TeamInfo[]; change: (fn: (n: AbDesign) => void, merge?: string) => void; canName: boolean; pickPanel: (i: number) => void
}): JSX.Element {
  const add = (compeid: number, hometeamid: number): void => change((n) => { if (!n.conds.some((c) => c.compeid === compeid && c.hometeamid === hometeamid)) n.conds.push({ compeid, hometeamid }) })
  const groups = d.panels.map((_, i) => i).filter((i) => d.panels[i].cat === 'group')
  // the group whose positions the numbers below change
  const g = d.panels[at]?.cat === 'group' ? at : groups[0]
  const toggle = (side: Side, k: number): void => {
    // a panel of its own that this leaves without a position goes away, moving the ones after it
    const was = d.slots[side][k]
    const gone = was !== g && d.panels[was]?.cat === 'solo' && uses(d, was) === 1 && was < g
    change((n) => toggleSlot(n, side, k, g))
    pickPanel(gone ? g - 1 : g)
  }
  return (
    <div className="layers-panel ab-video">
      <label className="small muted">Nome <input className="search" value={d.label} onChange={(e) => { const v = e.target.value; change((n) => { n.label = v; if (canName) n.name = slug(v) }, 'label') }} /></label>
      {d.kind !== 'video' && (
        <Row label="Tipo"><select className="ab-kind" value={d.kind} onChange={(e) => { const v = e.target.value as Kind; change((n) => { n.kind = v }) }}>{(['static', 'anim'] as const).map((k) => <option key={k} value={k}>{KINDS[k]}</option>)}</select></Row>
      )}
      {d.kind === 'video' ? (
        <>
          {d.base && <div className="muted small"><span>Placards do adboard de base</span> <span data-notr>{d.base}</span></div>}
          <div className="small muted">Modelo</div>
          <ModelRadios model={d.model} set={(v) => { if (d.base) localStorage.setItem(MODEL_KEY + d.base, v); change((n) => { n.model = v; n.central = v !== 'loop' }) }} />
        </>
      ) : <>
        <label className="small"><input type="checkbox" checked={d.central} onChange={(e) => { const on = e.target.checked; pickPanel(0); change((n) => setCentral(n, on)) }} /> <span>Adboard central (lateral oposta à câmara)</span></label>
        <label className="small"><input type="checkbox" checked={d.separators} onChange={(e) => { const on = e.target.checked; change((n) => { n.separators = on }) }} /> <span>Separadores entre painéis</span></label>
        {d.kind === 'anim' && <>
          <Row label="Transição"><select value={d.trans} onChange={(e) => { const v = e.target.value as Trans; change((n) => { n.trans = v }) }}>{TRANS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
          <Row label="Duração da transição (s)"><input type="number" min={0.1} max={10} step={0.1} value={d.transSecs} onChange={(e) => { const v = Math.max(0.1, Math.min(10, Number(e.target.value) || 0.1)); change((n) => { n.transSecs = v }, 'transSecs') }} /></Row>
          <Row label="Tempo entre imagens (s)"><input type="number" min={0.5} max={120} step={0.5} value={d.secs} onChange={(e) => { const v = Math.max(0.5, Number(e.target.value) || 0.5); change((n) => { n.secs = v }, 'secs') }} /></Row>
        </>}
        <hr />
        <Row label="Disposição"><select className="ab-mode" value={d.mode} onChange={(e) => { const v = e.target.value as Mode; change((n) => setMode(n, v, v === 'groups' ? 6 : undefined)); pickPanel(0) }}>{MODE_LABELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Row>
        {d.mode === 'groups' && <>
          <Row label="Quantos grupos"><input type="number" min={1} max={24} value={groups.length} onChange={(e) => { const v = Number(e.target.value); if (v >= 1) { change((n) => setGroups(n, v)); pickPanel(0) } }} /></Row>
          <div className="muted small">Escolhe o grupo e clica nas posições para as pôr ou tirar.</div>
          <div className="ab-groups">
            {groups.map((i) => <button key={i} className={g === i ? 'on' : ''} style={{ borderBottomColor: d.panels[i].shots[0].bg }} onClick={() => pickPanel(i)} data-notr>{d.panels[i].name}</button>)}
          </div>
          {SIDES.map((side) => (
            <div key={side} className="ab-chips">
              <span className="small muted">{SIDE_LABELS[side]}</span>
              <input type="number" min={1} max={SIDE_MAX[side]} value={d.slots[side].length} aria-label={SIDE_LABELS[side]} onChange={(e) => { const v = Number(e.target.value); if (v >= 1) change((n) => setCount(n, side, v), 'count' + side) }} />
              <div>
                {d.slots[side].map((p, k) => (
                  <button key={k} className={p === g ? 'on' : ''} aria-pressed={p === g} title={d.panels[p]?.name} style={{ borderBottomColor: d.panels[p]?.shots[0].bg }} onClick={() => toggle(side, k)} data-notr>{k + 1}</button>
                ))}
              </div>
            </div>
          ))}
        </>}
      </>}
      <hr />
      <div className="small muted">Em que jogos aparece este adboard</div>
      {d.conds.map((c, i) => (
        <div key={i} className="lrow ab-lrow">
          <span className="lr-name" data-notr>{c.hometeamid >= 0 ? teams.find((t) => t.id === c.hometeamid)?.name ?? `#${c.hometeamid}` : comps.find((x) => x.id === c.compeid)?.name ?? `#${c.compeid}`}</span>
          <button className="btn tiny ghost danger" title="Retirar regra" onClick={() => change((n) => { n.conds.splice(i, 1) })}><Icon name="trash" size={12} /></button>
        </div>
      ))}
      {!d.conds.length && <div className="muted small">Sem regras, o jogo não o mostra.</div>}
      <select value="" onChange={(e) => { if (e.target.value) add(Number(e.target.value), -1) }}>
        <option value="">＋ Competição…</option>
        {[...comps].sort((a, b) => a.name.localeCompare(b.name, 'pt')).map((c) => <option key={c.id} value={c.id} data-notr>{c.name}</option>)}
      </select>
      <select value="" onChange={(e) => { if (e.target.value) add(-1, Number(e.target.value)) }}>
        <option value="">＋ Equipa da casa…</option>
        {[...teams].sort((a, b) => a.name.localeCompare(b.name, 'pt')).map((t) => <option key={t.id} value={t.id} data-notr>{t.name}</option>)}
      </select>
    </div>
  )
}

/** the controls of the selected picture or text */
function LayerProps({ l, span, stretch, edit }: { l: AbLayer; span: number; /** carpets: width and height apart */ stretch: boolean; edit: (fn: (l: AbLayer) => void, merge: string) => void }): JSX.Element {
  const set = (fn: (x: AbLayer) => void, key: string): void => edit(fn, key + l.id)
  const fit = (cover: boolean): void => void loadImage(l.src!).then((im) => {
    const k = ((PW * span) / PH) * (im.naturalHeight / im.naturalWidth)
    edit((x) => { x.x = 0.5; x.y = 0.5; x.rot = 0; delete x.sx; x.h = cover ? Math.max(1, k) : Math.min(1, k) }, '')
  })
  return (
    <div className="ab-props">
      {l.kind === 'text' ? <>
        <Row label="Texto"><input value={l.text ?? ''} onChange={(e) => { const v = e.target.value; set((x) => { x.text = v; delete x.auto }, 'text') }} /></Row>
        <Row label="Letra"><select value={l.font} data-notr onChange={(e) => { const v = e.target.value; set((x) => { x.font = v }, 'font') }}>{FONTS.map((f) => <option key={f}>{f}</option>)}</select></Row>
        <Row label="Cor do texto"><ColorInput value={l.color ?? '#ffffff'} onChange={(v) => set((x) => { x.color = v }, 'color')} /></Row>
      </> : <>
        <Row label="Cor"><select value={l.tint ?? 'original'} onChange={(e) => { const v = e.target.value as 'original' | 'mono'; set((x) => { x.tint = v }, 'tint') }}><option value="original">Cor original</option><option value="mono">Uma cor</option></select></Row>
        {l.tint === 'mono' && <Row label="Cor do logo"><ColorInput value={l.color ?? '#ffffff'} onChange={(v) => set((x) => { x.color = v }, 'color')} /></Row>}
      </>}
      <Row label="Contorno"><Slider value={l.outline ?? 0} min={0} max={30} onChange={(v) => set((x) => { x.outline = v }, 'outline')} /></Row>
      {!!l.outline && <Row label="Cor do contorno"><ColorInput value={l.outlineColor ?? '#000000'} onChange={(v) => set((x) => { x.outlineColor = v }, 'outlineColor')} /></Row>}
      {stretch ? <>
        <Row label="Tamanho horizontal"><Slider value={Math.round(l.h * (l.sx ?? 1) * 100)} min={5} max={1000} onChange={(v) => set((x) => { x.sx = v / 100 / x.h }, 'width')} /></Row>
        {/* the width stays put while the height changes */}
        <Row label="Tamanho vertical"><Slider value={Math.round(l.h * 100)} min={5} max={1000} onChange={(v) => set((x) => { x.sx = (x.h * (x.sx ?? 1)) / (v / 100); x.h = v / 100 }, 'size')} /></Row>
      </> : <Row label="Tamanho"><Slider value={Math.round(l.h * 100)} min={5} max={1000} onChange={(v) => set((x) => { x.h = v / 100 }, 'size')} /></Row>}
      <Row label="Esquerda / direita"><Slider value={Math.round((l.x - 0.5) * 100)} min={-100} max={100} snaps={[0]} onChange={(v) => set((x) => { x.x = 0.5 + v / 100 }, 'x')} /></Row>
      <Row label="Baixo / cima"><Slider value={Math.round((0.5 - l.y) * 100)} min={-100} max={100} snaps={[0]} onChange={(v) => set((x) => { x.y = 0.5 - v / 100 }, 'y')} /></Row>
      <Row label="Rotação"><Slider value={l.rot ?? 0} min={-180} max={180} snaps={[0]} onChange={(v) => set((x) => { x.rot = v }, 'rot')} /></Row>
      <div className="btn-row">
        <button className="btn small" onClick={() => edit((x) => { x.x = 0.5; x.y = 0.5; x.rot = 0 }, '')}>Centrar</button>
        {l.kind === 'img' && <button className="btn small" title="A imagem tapa o painel todo" onClick={() => fit(true)}>Preencher</button>}
        {l.kind === 'img' && <button className="btn small" title="A imagem cabe toda no painel" onClick={() => fit(false)}>Ajustar</button>}
      </div>
    </div>
  )
}
