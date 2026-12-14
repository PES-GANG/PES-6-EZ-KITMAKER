import type { AbCarpet } from '../../shared/ipc'
/**
 * The boards as the game shows them: seen from above, each side in a line at the real proportion, the video that
 * feeds them and the player. Click a board to pick its panel; drag one onto another to swap; drop a panel on one.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { LEN, VIEW, atlas, duration, reading, renderAtlas, shown, sourceShots, type AbDesign, type Shown } from './abModel'

const S = 14
// the boards sit a little further out than in the game, so the carpets have grass round them
const OUT = 1.05
const wide = (b: Shown): { x: number; len: number } => ({ x: b.x * OUT, len: b.len * (1 + (OUT - 1) * Math.abs(Math.cos(b.rot))) })
const LINES = ['Lateral', 'Baliza direita', 'Baliza esquerda']
const clock = (t: number): string => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}.${Math.floor((t * 10) % 10)}`

export function AbPreviewView({ children, d, sel, mark: marked, tick, redraw, video, centre, strip, carpets, carpet, pick, swap, place }: {
  /** shown over the middle of the pitch (the panel being edited) */
  children?: React.ReactNode
  d: AbDesign; sel: number; tick: number; redraw: () => void
  /** outline the boards of the selected panel */
  mark: boolean
  /** data URL of the video (video adboards) */
  video: string | null
  /** the central board's own video or picture (data URL) */
  centre: string | null
  /** show the whole video over the pitch */
  strip: boolean
  /** the carpets on the grass and the one being edited */
  carpets: { face: string; rect: [number, number, number, number]; width: number; height: number; places: AbCarpet['places']; pic: HTMLCanvasElement }[]
  carpet: string | null
  pick: (board: number) => void; swap: (a: number, b: number) => void; place: (board: number, panel: number) => void
}): JSX.Element {
  const stadium = useRef<HTMLCanvasElement>(null)
  const lines = useRef<(HTMLCanvasElement | null)[]>([])
  const film = useRef<HTMLVideoElement>(null)
  const own = useRef<HTMLVideoElement & HTMLImageElement>(null)
  const frame = useRef(document.createElement('canvas'))
  const from = useRef<number | null>(null)
  const [playing, setPlaying] = useState(false)
  const [t, setT] = useState(0)
  const [filmSecs, setFilmSecs] = useState(1)
  const boards = useMemo(() => shown(d), [d])
  const plan = useMemo(() => (d.kind === 'video' ? null : atlas(d)), [d])
  const pictures = useMemo(() => (plan ? sourceShots(d, plan, redraw) : []), [d, plan, tick, redraw])
  const work = useRef<HTMLCanvasElement[]>([])
  const total = d.kind === 'video' ? filmSecs : duration(d)
  const lineBoards = useMemo(() => [0, 1, 2].map((side) => reading(boards, side)), [boards])

  const paint = (time: number): void => {
    let src: CanvasImageSource | null = null, W = 0, H = 0
    if (d.kind === 'video') {
      const v = film.current
      // while it seeks there is no frame to draw: keep the last picture instead of blanking the boards
      if (v && v.videoWidth && (v.seeking || v.readyState < 2)) return
      if (v && v.readyState >= 2) { src = v; W = v.videoWidth; H = v.videoHeight }
    } else if (plan) {
      renderAtlas(d, plan, time, pictures, frame.current, work.current)
      src = frame.current; W = frame.current.width; H = frame.current.height
    }
    const board = (ctx: CanvasRenderingContext2D, b: Shown, x: number, y: number, w: number, h: number, mark: number): void => {
      const c = own.current
      const [from, fw, fh] = !b.centre ? [src, W, H] : !c ? [null, 0, 0] : [c, c.videoWidth ?? c.naturalWidth, c.videoHeight ?? c.naturalHeight]
      if (b.fixed || !from || !fw) {
        ctx.fillStyle = b.fixed ? '#4a4a4a' : '#333'; ctx.fillRect(x, y, w, h)
      } else {
        // a video row touches the next one: stay inside it, or scaling picks up the neighbour
        const [px, py] = d.kind === 'video' ? [0.5, 1] : [0, 0]
        ctx.drawImage(from, b.uv[0] * fw + px, b.uv[1] * fh + py, b.uv[2] * fw - 2 * px, b.uv[3] * fh - 2 * py, x, y, w, h)
      }
      // top and bottom only, so a panel over several boards is not cut up
      if (marked && b.panels.includes(sel)) { ctx.fillStyle = '#ffd400'; ctx.fillRect(x, y, w, 3 * mark); ctx.fillRect(x, y + h - 3 * mark, w, 3 * mark) }
    }
    const ctx = stadium.current?.getContext('2d')
    if (ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, VIEW.w * S, VIEW.h * S)
      ctx.setTransform(S, 0, 0, S, -VIEW.x0 * S, -VIEW.z0 * S)
      ctx.fillStyle = '#1f5c33'; ctx.fillRect(-59, -36, 118, 72)
      ctx.strokeStyle = '#ffffff99'; ctx.lineWidth = 0.25
      ctx.strokeRect(-52.5, -34, 105, 68)
      ctx.beginPath(); ctx.moveTo(0, -34); ctx.lineTo(0, 34); ctx.stroke()
      ctx.beginPath(); ctx.arc(0, 0, 9.15, 0, Math.PI * 2); ctx.stroke()
      for (const x of [-52.5, 36]) ctx.strokeRect(x, -20.15, 16.5, 40.3)
      for (const r of carpets) for (const p of r.places) {
        drawPlace(ctx, p, r)
        if (marked && r.face === carpet) {
          const xs = p.points.map((q) => q[0]), zs = p.points.map((q) => q[1])
          ctx.strokeStyle = '#ffd400'; ctx.lineWidth = 0.4
          ctx.strokeRect(Math.min(...xs), Math.min(...zs), Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs))
        }
      }
      drawGoals(ctx)
      for (const b of boards) {
        const { x, len } = wide(b)
        ctx.save()
        ctx.translate(x, b.z); ctx.rotate(b.rot)
        board(ctx, b, -len / 2, -VIEW.depth / 2, len, VIEW.depth, 1 / S)
        ctx.restore()
      }
    }
    lineBoards.forEach((list, k) => {
      const c = lines.current[k]?.getContext('2d')
      let x = 0
      if (c) for (const b of list) { board(c, b, x, 0, b.line, 36, 1); x += b.line }
    })
  }
  const paintRef = useRef(paint)
  paintRef.current = paint

  useEffect(() => { paintRef.current(t) })
  // the boards follow every frame the video presents (first load and seeks included)
  useEffect(() => {
    const v = film.current
    if (!v) return
    let id = 0
    const on = (): void => { paintRef.current(v.currentTime); id = v.requestVideoFrameCallback(on) }
    id = v.requestVideoFrameCallback(on)
    return () => v.cancelVideoFrameCallback(id)
  }, [video, d.kind])
  useEffect(() => {
    const both = [film.current, own.current?.play ? own.current : null]
    if (!playing) { for (const x of both) x?.pause(); return }
    for (const x of both) void x?.play()
    let raf = 0
    let last = performance.now()
    const step = (now: number): void => {
      const dt = (now - last) / 1000
      last = now
      setT((x) => (film.current ? film.current.currentTime : (x + dt) % total))
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, total, video])

  const seek = (v: number): void => { setT(v); if (film.current) film.current.currentTime = v; const c = own.current; if (c?.play && c.duration) c.currentTime = v % c.duration }
  const hitStadium = (e: { clientX: number; clientY: number }): number | null => {
    const r = stadium.current!.getBoundingClientRect()
    const x = VIEW.x0 + ((e.clientX - r.left) / r.width) * VIEW.w, z = VIEW.z0 + ((e.clientY - r.top) / r.height) * VIEW.h
    const i = boards.findIndex((b) => {
      // in the board's own axes; boards are thin on screen, so the hit area is a bit deeper
      const w = wide(b)
      const along = (x - w.x) * Math.cos(b.rot) + (z - b.z) * Math.sin(b.rot), across = (z - b.z) * Math.cos(b.rot) - (x - w.x) * Math.sin(b.rot)
      return Math.abs(along) <= w.len / 2 && Math.abs(across) <= 1.5
    })
    return i < 0 ? null : i
  }
  const hitLine = (e: { clientX: number; currentTarget: EventTarget }, side: number): number | null => {
    const r = (e.currentTarget as HTMLCanvasElement).getBoundingClientRect()
    const list = lineBoards[side]
    let at = ((e.clientX - r.left) / r.width) * list.reduce((a, b) => a + b.line, 0)
    const hit = list.find((b) => (at -= b.line) <= 0) ?? list[list.length - 1]
    return boards.indexOf(hit)
  }
  const handlers = (hit: (e: React.PointerEvent | React.DragEvent) => number | null) => ({
    onPointerDown: (e: React.PointerEvent) => { const b = hit(e); from.current = b; if (b != null) pick(b) },
    onPointerUp: (e: React.PointerEvent) => { const b = hit(e); if (from.current != null && b != null) swap(from.current, b); from.current = null },
    onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('text/ab-panel')) e.preventDefault() },
    onDrop: (e: React.DragEvent) => { const p = e.dataTransfer.getData('text/ab-panel'), b = hit(e); if (p && b != null) { e.preventDefault(); place(b, Number(p)) } }
  })

  return (
    <>
      <div className="ab-stage">
      <div className="ab-field">
        <canvas ref={stadium} className="ab-stadium" width={VIEW.w * S} height={VIEW.h * S} {...handlers(hitStadium)} />
        <div className="ab-overlay">
          {children}
          {d.kind === 'video' && video && (
            <figure className={'ab-panel ab-film' + (strip ? '' : ' off')}>
              <figcaption className="muted small">Vídeo</figcaption>
              <video ref={film} src={video} muted loop playsInline
                onLoadedMetadata={(e) => setFilmSecs(e.currentTarget.duration || 1)} onLoadedData={() => paintRef.current(0)} onSeeked={() => paintRef.current(t)} onCanPlay={() => paintRef.current(t)} />
            </figure>
          )}
          {centre && (centre.startsWith('blob:')
            ? <video ref={own} src={centre} className="ab-own" muted loop playsInline onLoadedData={() => paintRef.current(t)} onSeeked={() => paintRef.current(t)} />
            : <img ref={own} src={centre} className="ab-own" alt="" onLoad={() => paintRef.current(t)} />)}
        </div>
      </div>
      <div className="ab-lines">
        {LINES.map((label, k) => (
          <div key={label} className="ab-line">
            <span className="muted small">{label}</span>
            <div className="ab-scroll"><canvas ref={(c) => { lines.current[k] = c }} width={Math.round(lineBoards[k].reduce((a, b) => a + b.line, 0))} height={36} {...handlers((e) => hitLine(e, k))} /></div>
          </div>
        ))}
      </div>
      </div>
      {d.kind !== 'static' && (
        <div className="ab-player">
          <button className="btn small" onClick={() => setPlaying((v) => !v)}>{playing ? 'Parar' : 'Reproduzir'}</button>
          <input type="range" min={0} max={total} step={0.05} value={Math.min(t, total)} aria-label="Momento do vídeo" onChange={(e) => seek(Number(e.target.value))} />
          <span className="muted small" data-notr>{clock(t)} / {clock(total)}</span>
        </div>
      )}
    </>
  )
}

/** both goals from above: posts on the goal line, the net behind it */
function drawGoals(ctx: CanvasRenderingContext2D): void {
  const half = 3.66, depth = 2.2
  for (const side of [-1, 1]) {
    const line = side * 52.5, back = line + side * depth
    ctx.strokeStyle = '#ffffff66'; ctx.lineWidth = 0.08
    ctx.beginPath()
    for (let z = -half + 0.61; z < half; z += 0.61) { ctx.moveTo(line, z); ctx.lineTo(back, z) }
    for (let k = 1; k < 4; k++) { const x = line + side * depth * (k / 4); ctx.moveTo(x, -half); ctx.lineTo(x, half) }
    ctx.stroke()
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 0.3
    ctx.beginPath(); ctx.moveTo(line, -half); ctx.lineTo(back, -half); ctx.lineTo(back, half); ctx.lineTo(line, half); ctx.stroke()
    ctx.fillStyle = '#ffffff'
    for (const z of [-half, half]) { ctx.beginPath(); ctx.arc(line, z, 0.4, 0, Math.PI * 2); ctx.fill() }
  }
}

/** one carpet mesh on the pitch: each triangle takes its part of the picture */
function drawPlace(ctx: CanvasRenderingContext2D, p: AbCarpet['places'][number], r: { rect: [number, number, number, number]; width: number; height: number; pic: HTMLCanvasElement }): void {
  const [rx, ry, rw, rh] = r.rect
  for (let i = 0; i + 2 < p.tris.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => p.points[p.tris[i + k]])
    // picture pixels of each corner, then the affine that takes them to the grass
    const [s, q, u] = [a, b, c].map((v) => [((v[2] * r.width - rx) / rw) * r.pic.width, ((v[3] * r.height - ry) / rh) * r.pic.height])
    const [ux, uy, vx, vy] = [q[0] - s[0], q[1] - s[1], u[0] - s[0], u[1] - s[1]], det = ux * vy - vx * uy
    if (!det) continue
    const m11 = ((b[0] - a[0]) * vy - (c[0] - a[0]) * uy) / det, m21 = ((c[0] - a[0]) * ux - (b[0] - a[0]) * vx) / det
    const m12 = ((b[1] - a[1]) * vy - (c[1] - a[1]) * uy) / det, m22 = ((c[1] - a[1]) * ux - (b[1] - a[1]) * vx) / det
    ctx.save()
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.closePath(); ctx.clip()
    ctx.transform(m11, m12, m21, m22, a[0] - m11 * s[0] - m21 * s[1], a[1] - m12 * s[0] - m22 * s[1])
    ctx.drawImage(r.pic, 0, 0)
    ctx.restore()
  }
}
