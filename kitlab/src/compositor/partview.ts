/**
 * One garment alone on the 2048 × 2048 sheet, for the 2D view and for editing it in an image program. The shirt's
 * short sleeves move a little away from the torso (the texture packs them against it); everything else stays put.
 */
import { REGIONS, S, rect, type Pt } from './uv'

export type PartView = 'shirt' | 'shorts' | 'socks'
interface Piece { poly: Pt[]; dx: number; dy: number }

const still = (polys: Pt[][]): Piece[] => polys.map((poly) => ({ poly, dx: 0, dy: 0 }))
const TORSO_RECT = { x0: 704, x1: 1344, y1: 1866 }
/** How far the short sleeves move towards the outside of the sheet in the one-garment view (close to the torso, clear of the long sleeves above). */
export const SLEEVE_DX = 150, SLEEVE_DY = -10

const PIECES: Record<PartView, Piece[]> = {
  shirt: [
    ...still([rect(TORSO_RECT.x0, 0, TORSO_RECT.x1, TORSO_RECT.y1), ...REGIONS.collar, ...REGIONS.longSleeves]),
    { poly: REGIONS.sleeves[0], dx: -SLEEVE_DX, dy: SLEEVE_DY },
    { poly: REGIONS.sleeves[1], dx: SLEEVE_DX, dy: SLEEVE_DY }
  ],
  shorts: still(REGIONS.shorts),
  socks: still(REGIONS.socks)
}

function trace(g: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D, poly: Pt[]): void {
  g.beginPath()
  poly.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
  g.closePath()
}

/** Draws `src` (a full kit sheet) rearranged into `into`. */
export function arrangePart(view: PartView, src: CanvasImageSource, into: OffscreenCanvas): OffscreenCanvas {
  const g = into.getContext('2d')!
  g.clearRect(0, 0, S, S)
  for (const p of PIECES[view]) {
    g.save()
    g.translate(p.dx, p.dy)
    trace(g, p.poly); g.clip()
    g.drawImage(src, 0, 0, S, S)
    g.restore()
  }
  return into
}

/** Calls `draw` again for each moved piece, shifted with it (selection boxes follow the sleeves). */
export function paintMoved(view: PartView, g: CanvasRenderingContext2D, draw: () => void): void {
  for (const p of PIECES[view]) {
    if (!p.dx && !p.dy) continue
    g.save()
    g.translate(p.dx, p.dy)
    trace(g, p.poly); g.clip()
    draw()
    g.restore()
  }
}

function inside(x: number, y: number, poly: Pt[]): boolean {
  let hit = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j]
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** The shift of the piece shown at a point of the view: texture position = view position − shift. */
export function viewShift(view: PartView, x: number, y: number): { dx: number; dy: number } {
  const p = PIECES[view].find((q) => (q.dx || q.dy) && inside(x - q.dx, y - q.dy, q.poly))
  return p ? { dx: p.dx, dy: p.dy } : { dx: 0, dy: 0 }
}

/**
 * Takes an edited view back to the texture layout (RGBA, 2048 × 2048, transparent outside the garment). `now` is the
 * texture the view was made from: where a moved sleeve and the torso share pixels, the one that was edited wins.
 */
export function restorePart(view: PartView, edited: Uint8ClampedArray, now: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(S * S * 4)
  const mask = (poly: Pt[]): Uint8ClampedArray => {
    const c = new OffscreenCanvas(S, S), g = c.getContext('2d', { willReadFrequently: true })!
    trace(g, poly); g.fill()
    return g.getImageData(0, 0, S, S).data
  }
  const differs = (a: Uint8ClampedArray, i: number, j: number): boolean =>
    Math.abs(a[i] - now[j]) + Math.abs(a[i + 1] - now[j + 1]) + Math.abs(a[i + 2] - now[j + 2]) > 24
  const taken = new Uint8Array(S * S)
  for (const p of [...PIECES[view]].sort((a, b) => Math.abs(a.dx) - Math.abs(b.dx))) {
    const m = mask(p.poly), moved = p.dx !== 0 || p.dy !== 0
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const k = y * S + x
      if (m[k * 4 + 3] < 128) continue
      const sx = x + p.dx, sy = y + p.dy
      if (sx < 0 || sy < 0 || sx >= S || sy >= S) continue
      const from = (sy * S + sx) * 4, to = k * 4
      if (moved && taken[k] && !(differs(edited, from, to) && !differs(edited, to, to))) continue
      taken[k] = 1
      out[to] = edited[from]; out[to + 1] = edited[from + 1]; out[to + 2] = edited[from + 2]; out[to + 3] = edited[from + 3]
    }
  }
  return out
}
