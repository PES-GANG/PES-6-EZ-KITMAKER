/**
 * 2D texture view: zoom (wheel, around the cursor), pan (drag with the hand tool, middle button or Space),
 * eyedropper (click copies the colour and applies it to the last colour field used).
 * Tools: M = hand, V = select / transform (handled by the editor overlay), I = eyedropper.
 * The toolbar sits in the stage bar (#tex-tool-slot). With the ruler on, dragging out of it makes a guide line.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { REGIONS, pathOf } from '../compositor/uv'
import { rgbToHex } from '../model/design'
import type { RefOverlay } from './reference'
import { createPortal } from 'react-dom'
import { useApp } from '../state'
import { Icon } from './icons'
import { GUIDE_COLOR, PRESET_COLOR, guideLocked, guideLines, guideTag, newGuide, useGuides } from './guides'
import { GuidePopup } from './GuidePopup'

export type Tool2D = 'hand' | 'select' | 'clean' | 'picker'

export interface TexViewProps {
  tex: HTMLCanvasElement | OffscreenCanvas | null
  version: number
  bg: string
  showBg: boolean
  /** UV islands of the current 3D models (white = used); the background is painted everywhere else */
  islands?: OffscreenCanvas | null
  /** contours of the kit template's parts, drawn over the texture */
  outline?: OffscreenCanvas | null
  tool: Tool2D
  setTool: (t: Tool2D) => void
  onPick: (hex: string) => void
  /** select tool: pointer events in texture px (0..2048) */
  onSelect?: (e: { type: 'down' | 'move' | 'up'; x: number; y: number; shift: boolean; tol: number }) => void
  overlay?: (g: CanvasRenderingContext2D, px: number) => void // draws selection boxes (in texture px, scale = px)
  /** reference image shown over / under the kit (editor only; never part of the texture) */
  reference?: { img: HTMLImageElement; o: RefOverlay } | null
}

const RULER = 18 // screen px

/** The reference picture in texture px: fitted into the 2048 square, then scaled, moved and turned. */
function paintRef(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, r: { img: HTMLImageElement; o: RefOverlay }): void {
  const { img, o } = r
  const k = Math.min(2048 / img.naturalWidth, 2048 / img.naturalHeight) * (o.scale / 100)
  const w = img.naturalWidth * k, h = img.naturalHeight * k
  g.save()
  g.globalAlpha = o.opacity / 100
  g.translate(1024 + o.dx, 1024 + o.dy)
  g.rotate((o.rot * Math.PI) / 180)
  g.drawImage(img, -w / 2, -h / 2, w, h)
  g.restore()
}

export function TexView({ tex, version, bg, showBg, islands, outline, tool, setTool, onPick, onSelect, overlay, reference }: TexViewProps): JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const cv = useRef<HTMLCanvasElement>(null)
  const [view, setView] = useState({ z: 0, x: 0, y: 0 }) // z = 0 → fit
  const [size, setSize] = useState({ w: 800, h: 600 })
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; pan: boolean } | null>(null)
  const space = useRef(false)
  const [hover, setHover] = useState<string | null>(null)
  const { list: guides, show: showGuides, ruler, setList, setShow } = useGuides()
  const guideColor = useApp((s) => s.settings?.guideColor) ?? GUIDE_COLOR
  const guideTags = useApp((s) => s.settings?.guideTags) ?? true
  const presetColor = useApp((s) => s.settings?.guidePresetColor) ?? PRESET_COLOR
  const guideDrag = useRef<{ id: string; record: boolean } | null>(null) // record: the next change starts the undo step
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null) // right-click on a guide
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  useEffect(() => setSlot(document.getElementById('tex-tool-slot')), [])
  const bgLayer = useMemo(() => {
    if (!islands) return null
    const c = new OffscreenCanvas(2048, 2048), g = c.getContext('2d')!
    g.fillStyle = bg; g.fillRect(0, 0, 2048, 2048)
    g.globalCompositeOperation = 'destination-out'
    g.drawImage(islands, 0, 0)
    return c
  }, [islands, bg])

  useEffect(() => {
    const el = host.current!
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // fit scale and effective transform
  const fit = Math.min(size.w, size.h) / 2048 * 0.96
  const scale = view.z || fit
  const ox = view.z ? view.x : (size.w - 2048 * fit) / 2
  const oy = view.z ? view.y : (size.h - 2048 * fit) / 2

  useEffect(() => {
    const c = cv.current
    if (!c || !tex) return
    const dpr = window.devicePixelRatio || 1
    c.width = Math.round(size.w * dpr); c.height = Math.round(size.h * dpr)
    const g = c.getContext('2d')!
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, size.w, size.h)
    g.imageSmoothingEnabled = scale < 2
    g.save()
    g.translate(ox, oy)
    g.scale(scale, scale)
    const ref = reference?.o.on ? reference : null
    if (ref && !ref.o.above) paintRef(g, ref)
    g.drawImage(tex as CanvasImageSource, 0, 0, 2048, 2048)
    if (showBg && bgLayer) g.drawImage(bgLayer, 0, 0)
    else if (showBg) {
      // the parts of the texture the game never uses, so the kit pieces stand out
      g.save()
      g.fillStyle = bg
      const outside = new Path2D()
      outside.rect(0, 0, 2048, 2048)
      outside.rect(704, 40, 640, 1826)
      outside.addPath(pathOf(Object.values(REGIONS).flat()))
      g.fill(outside, 'evenodd')
      g.restore()
    }
    if (ref?.o.above) paintRef(g, ref)
    if (outline) { g.save(); g.globalAlpha = 0.55; g.drawImage(outline, 0, 0); g.restore() }
    g.strokeStyle = 'rgba(255,255,255,0.25)'
    g.lineWidth = 1 / scale
    g.strokeRect(0, 0, 2048, 2048)
    overlay?.(g, scale)
    g.restore()
    // guides and ruler in screen px, so lines and tags stay sharp at any zoom
    g.font = '11px Arial'; g.textBaseline = 'middle'
    const R = ruler ? RULER : 0
    if (showGuides) for (const l of guides) {
      const h = l.axis === 'h', o = h ? ox : oy, lines = guideLines(l)
      const place = (pos: number): number => Math.round((h ? oy : ox) + pos * scale) + 0.5
      const at = place(l.pos), segs = lines[0].segs
      const color = l.preset ? presetColor : guideColor
      g.strokeStyle = color; g.lineWidth = 1
      const line = (p: number, a: number, b: number): void => { g.beginPath(); if (h) { g.moveTo(a, p); g.lineTo(b, p) } else { g.moveTo(p, a); g.lineTo(p, b) } g.stroke() }
      // a guide of some parts only: solid over them; faint and dashed when it crosses none (so it can still be found)
      if (!l.parts && segs.length === 1) line(at, 0, h ? size.w : size.h)
      else if (lines.every((x) => !x.segs.length)) { g.save(); g.globalAlpha = 0.35; g.setLineDash([4, 6]); line(at, 0, h ? size.w : size.h); g.restore() }
      for (const [i, x] of lines.entries()) if (l.parts || i || segs.length > 1) for (const [a, b] of x.segs) line(place(x.pos), o + a * scale, o + b * scale)
      if (!guideTags) continue
      const text = guideTag(l), w = g.measureText(text).width + 8
      const start = l.parts && segs.length ? Math.max(R + 6, o + segs[0][0] * scale + 3) : R + (h ? 6 : 4)
      const x = h ? start : at + 3, y = h ? at - 15 : start
      g.fillStyle = color; g.fillRect(x, y, w, 14)
      g.fillStyle = '#000'; g.fillText(text, x + 4, y + 7.5)
    }
    if (ruler) {
      g.fillStyle = '#151820'; g.fillRect(0, 0, size.w, R); g.fillRect(0, 0, R, size.h)
      g.fillStyle = g.strokeStyle = '#8b93a3'; g.font = '9px Arial'; g.lineWidth = 1
      const major = [10, 20, 50, 100, 200, 500].find((s) => s * scale >= 45) ?? 1000
      for (let i = 0; (i * major) / 5 <= 2048; i++) {
        const v = (i * major) / 5, big = i % 5 === 0, len = big ? R : 5
        const px = ox + v * scale, py = oy + v * scale
        if (px > R) { g.beginPath(); g.moveTo(px, R); g.lineTo(px, R - len); g.stroke(); if (big) g.fillText(String(v), px + 3, 6) }
        if (py > R) { g.beginPath(); g.moveTo(R, py); g.lineTo(R - len, py); g.stroke(); if (big) { g.save(); g.translate(6, py + 3); g.rotate(Math.PI / 2); g.fillText(String(v), 0, 0); g.restore() } }
      }
      g.fillStyle = '#151820'; g.fillRect(0, 0, R, R)
    }
  }, [tex, version, size, scale, ox, oy, bg, showBg, bgLayer, outline, overlay, reference, guides, showGuides, ruler, guideColor, guideTags, presetColor])

  const local = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = cv.current!.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
  /** the guide under the pointer (screen px) */
  const guideAt = (e: { clientX: number; clientY: number }): string | undefined => {
    if (!showGuides) return undefined
    const p = local(e)
    return guides.find((l) => {
      const h = l.axis === 'h', t = ((h ? p.x - ox : p.y - oy)) / scale, lines = guideLines(l)
      // caught on the line itself or its mirror image (dragging that one is the same guide)
      return lines.some((x, i) => (i === 0 || (!h && Math.abs(x.pos - (2048 - l.pos)) < 1)) &&
        Math.abs(h ? p.y - (oy + x.pos * scale) : p.x - (ox + x.pos * scale)) <= 5 &&
        // a guide of some parts is only caught where it is drawn (anywhere along it near the ruler, where its tag may be)
        (!x.segs.length || x.segs.some(([a, b]) => t >= a - 60 / scale && t <= b)))
    })?.id
  }
  const startGuide = (e: React.PointerEvent): boolean => {
    if (e.button !== 0 || space.current) return false
    const p = local(e)
    if (ruler && (p.x < RULER || p.y < RULER)) {
      if (p.x < RULER && p.y < RULER) return true
      const axis = p.y < RULER ? 'h' : 'v'
      const t = toTex(e)
      const n = newGuide(axis, Math.round(axis === 'h' ? t.y : t.x), guides.length + 1)
      setList([...guides, n]); setShow(true)
      guideDrag.current = { id: n.id, record: false }
      return true
    }
    if (tool !== 'hand' && tool !== 'select') return false
    // a locked guide does not move: the drag goes to the tool underneath
    const found = guideAt(e), id = guides.some((g) => g.id === found && guideLocked(g)) ? undefined : found
    guideDrag.current = id ? { id, record: true } : null
    return !!id
  }
  const dragGuide = (e: React.PointerEvent): void => {
    const t = toTex(e), d = guideDrag.current!, all = useGuides.getState().list
    const l = all.find((x) => x.id === d.id)
    const pos = l && Math.max(0, Math.min(2048, Math.round(l.axis === 'h' ? t.y : t.x)))
    if (!l || pos === l.pos) return
    setList(all.map((x) => (x === l ? { ...x, pos: pos! } : x)), d.record)
    d.record = false
  }
  /** let go on the ruler or outside the view: the guide is removed */
  const endGuide = (e: React.PointerEvent): void => {
    const p = local(e), all = useGuides.getState().list, d = guideDrag.current!, l = all.find((x) => x.id === d.id)
    const edge = ruler ? RULER : 0
    if (l && (l.axis === 'h' ? p.y < edge || p.y > size.h : p.x < edge || p.x > size.w)) setList(all.filter((x) => x.id !== l.id), d.record)
    guideDrag.current = null
  }

  const toTex = (e: { clientX: number; clientY: number }): { x: number; y: number } => {
    const r = cv.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left - ox) / scale, y: (e.clientY - r.top - oy) / scale }
  }

  const sample = (x: number, y: number): string | null => {
    if (!tex || x < 0 || y < 0 || x >= 2048 || y >= 2048) return null
    const c = new OffscreenCanvas(1, 1), g = c.getContext('2d', { willReadFrequently: true })!
    const k = tex.width / 2048
    if (reference?.o.on) {
      // what is on screen: the kit with the reference over (or under) it
      g.translate(-Math.floor(x), -Math.floor(y))
      if (!reference.o.above) paintRef(g, reference)
      g.drawImage(tex as CanvasImageSource, 0, 0, 2048, 2048)
      if (reference.o.above) paintRef(g, reference)
    } else g.drawImage(tex as CanvasImageSource, Math.floor(x * k), Math.floor(y * k), 1, 1, 0, 0, 1, 1)
    const d = g.getImageData(0, 0, 1, 1).data
    return rgbToHex(d[0], d[1], d[2])
  }

  useEffect(() => {
    const kd = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return
      if (e.code === 'Space') { space.current = true; e.preventDefault() }
      if (e.ctrlKey || e.altKey || e.metaKey) return
      if (e.key === 'v' || e.key === 'V') setTool('select')
      else if (e.key === 'm' || e.key === 'M' || e.key === 'h' || e.key === 'H') setTool('hand')
      else if (e.key === 'i' || e.key === 'I') setTool('picker')
      else if (e.key === '0') setView({ z: 0, x: 0, y: 0 })
    }
    const ku = (e: KeyboardEvent): void => { if (e.code === 'Space') space.current = false }
    window.addEventListener('keydown', kd)
    window.addEventListener('keyup', ku)
    return () => { window.removeEventListener('keydown', kd); window.removeEventListener('keyup', ku) }
  }, [setTool])

  const zoomAt = (cx: number, cy: number, factor: number): void => {
    const nz = Math.max(0.1, Math.min(16, scale * factor))
    const tx = (cx - ox) / scale, ty = (cy - oy) / scale
    setView({ z: nz, x: cx - tx * nz, y: cy - ty * nz })
  }

  return (
    <div ref={host} className={'texview tool-' + tool} onWheel={(e) => {
      const r = cv.current!.getBoundingClientRect()
      zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15)
    }}>
      <canvas ref={cv} style={{ width: size.w, height: size.h }}
        onContextMenu={(e) => { e.preventDefault(); const id = guideAt(e); setMenu(id ? { id, ...local(e) } : null) }}
        onDoubleClick={(e) => { const id = guideAt(e); if (id) setMenu({ id, ...local(e) }) }}
        onPointerDown={(e) => {
          setMenu(null)
          if (e.button === 2) return
          try { (e.target as HTMLElement).setPointerCapture(e.pointerId) } catch { /* synthetic events */ }
          if (startGuide(e)) return
          const pan = tool === 'hand' || e.button === 1 || space.current
          drag.current = { x: e.clientX, y: e.clientY, vx: ox, vy: oy, pan }
          if (pan) return
          const p = toTex(e)
          // the exact texture colour; the screen pixel when the texture can't be read
          if (tool === 'picker') { const c = sample(p.x, p.y); if (c) onPick(c); else window.kc.screenPixel().then(onPick).catch(() => undefined) }
          else if (tool === 'select' || tool === 'clean') onSelect?.({ type: 'down', ...p, shift: e.shiftKey, tol: 10 / scale })
        }}
        onPointerMove={(e) => {
          const p = toTex(e)
          if (guideDrag.current) { dragGuide(e); return }
          if (tool === 'picker') setHover(sample(p.x, p.y))
          const d = drag.current
          if (!d) return
          if (d.pan) setView({ z: scale, x: d.vx + e.clientX - d.x, y: d.vy + e.clientY - d.y })
          else if (tool === 'select' || tool === 'clean') onSelect?.({ type: 'move', ...p, shift: e.shiftKey, tol: 10 / scale })
        }}
        onPointerUp={(e) => {
          if (guideDrag.current) { endGuide(e); drag.current = null; return }
          const d = drag.current
          drag.current = null
          if (d && !d.pan && (tool === 'select' || tool === 'clean')) onSelect?.({ type: 'up', ...toTex(e), shift: e.shiftKey, tol: 10 / scale })
        }} />
      {menu && <GuidePopup id={menu.id} x={Math.min(menu.x, size.w - 200)} y={Math.min(menu.y, size.h - 235)} onClose={() => setMenu(null)} />}
      {slot && createPortal(
        <div className="tex-tools">
          {([['hand', 'hand', 'Mão / navegar (M) — roda = zoom, arrastar = mover'], ['select', 'move', 'Selecionar / transformar (V): mexe no que a aba aberta edita; Shift prende o ângulo'], ['picker', 'picker', 'Conta-gotas (I): copia a cor para o último campo de cor usado']] as const).map(([t, icon, title]) => <button key={t} data-tool={t} className={tool === t ? 'active' : ''} title={title} aria-label={title} onClick={() => setTool(t)}><Icon name={icon} /></button>)}
          <span className="sep" />
          <button data-tool="guides" className={showGuides ? 'active' : ''} title="Mostrar / esconder as guias" aria-label="Mostrar / esconder as guias" onClick={() => setShow(!showGuides)}><Icon name="guides" /></button>
          <span className="sep" />
          <button title="Afastar" aria-label="Afastar" onClick={() => zoomAt(size.w / 2, size.h / 2, 1 / 1.25)}><Icon name="minus" /></button>
          <span className="zoom">{Math.round((scale / fit) * 100)}%</span>
          <button title="Aproximar" aria-label="Aproximar" onClick={() => zoomAt(size.w / 2, size.h / 2, 1.25)}><Icon name="plus" /></button>
          <button title="Ajustar à janela (0)" aria-label="Ajustar à janela (0)" onClick={() => setView({ z: 0, x: 0, y: 0 })}><Icon name="fit" /></button>
          {tool === 'picker' && hover && <span className="swatch" style={{ background: hover }} title={hover} />}
        </div>, slot)}
    </div>
  )
}
