/**
 * Preview-only: paints a sample name and numbers on a kit texture the way the game overlays them
 * (the game draws them at runtime from the _back/_leg/_name textures + config.txt, they are not part of the kit texture).
 * Back name / number and shorts number were measured in game on ruler-grid kits (chest number measured on national-team ruler kits: Y 0 = texture y 1600, 17.25 px per step up; X 14 px per step).
 */
import type { Box } from './numbers'
import { NUMBER_DEFAULTS as ND } from '../model/design'
import { canvas, ctx2d } from './images'
import { SEAM } from './uv'

export interface GlyphAtlas { img: OffscreenCanvas; boxes: Box[]; chars: string }

export interface DecorateInput {
  back?: GlyphAtlas // digits 0-9
  leg?: GlyphAtlas // digits 0-9
  chest?: GlyphAtlas // own chest digits (else back)
  name?: GlyphAtlas // A-Z .
  config: Record<string, number | string>
  playerName: string
  number: string
  /** the competition badge the game draws on the sleeves (SleeveBadge\<comp>adge.ftex); placed by Right/LeftShortX/Y of config.txt */
  badge?: CanvasImageSource
  /** which sleeves show it (off until the sleeve is switched on in the Logos tab) */
  badgeSides?: { left: boolean; right: boolean }
  /** only this part (shininess map of the 3D preview) */
  only?: 'back' | 'name' | 'chest' | 'leg' | 'badge'
}

const num = (c: Record<string, number | string>, k: string, d: number): number => {
  const v = Number(c[k])
  return Number.isFinite(v) ? v : d
}

/** Back number box and name height in the back's own units (the same ones `draw` uses): the name is under the number when its centre is lower. */
const backLayout = (get: (k: string, d: number) => number): { numTop: number; numH: number; nameH: number } => {
  const numH = 108 + get('BackNumberSize', ND.BackNumberSize) * 9.33
  return { numTop: 455 - get('BackNumberY', ND.BackNumberY) * 13.35, numH, nameH: 60 + get('NameSize', ND.NameSize) * 4 }
}
export const nameBelow = (get: (k: string, d: number) => number): boolean => {
  const { numTop, numH } = backLayout(get)
  return 855 - get('NameY', ND.NameY) * 19.3 > numTop + numH / 2
}
/** NameY that puts the name just above / under the back number. */
export const nameYFor = (below: boolean, get: (k: string, d: number) => number): number => {
  const { numTop, numH, nameH } = backLayout(get)
  const centre = below ? numTop + numH + nameH / 2 + 20 : numTop - nameH / 2 - 20
  return Math.max(0, Math.min(39, Math.round((855 - centre) / 19.3)))
}

/**
 * Draw a string from an atlas, centred on (0,0) of the current transform. `h` is the height of the glyphs, or with
 * `cell` of the whole atlas row, as the game scales it (the file's own margins above and below the glyphs show).
 */
function drawString(g: OffscreenCanvasRenderingContext2D, a: GlyphAtlas, text: string, h: number, spacing: number, stretch = 1, maxW = Infinity, cell = false): void {
  const row = a.img.height / (a.chars.length > 10 ? 2 : 1) // the name atlas has two rows
  const glyphs = [...text.toUpperCase()].map((ch) => {
    const i = a.chars.indexOf(ch)
    return i >= 0 ? a.boxes[i] : null
  })
  const widths = glyphs.map((b) => (b ? ((b.x1 - b.x0) / (cell ? row : Math.max(1, b.y1 - b.y0))) * h * stretch : h * (cell ? 0.15 : 0.35)))
  let total = widths.reduce((s, w) => s + w, 0) + spacing * Math.max(0, glyphs.length - 1)
  const k = total > maxW ? maxW / total : 1
  total *= k
  let x = -total / 2
  glyphs.forEach((b, i) => {
    const w = widths[i] * k
    if (b) g.drawImage(a.img, b.x0, cell ? Math.floor(b.y0 / row) * row : b.y0, b.x1 - b.x0, cell ? row : b.y1 - b.y0, x, -h / 2, w, h)
    x += w + spacing * k
  })
}

export function decorateKit(tex: OffscreenCanvas, inp: DecorateInput): OffscreenCanvas {
  const out = canvas(tex.width, tex.height)
  const g = ctx2d(out)
  g.drawImage(tex, 0, 0)
  g.drawImage(decorationOverlay(inp), 0, 0, tex.width, tex.height)
  return out
}

/** Transparent 2048² canvas with only the sample name / numbers (composited on the GPU as the last pass). */
export function decorationOverlay(inp: DecorateInput): OffscreenCanvas {
  const out = new OffscreenCanvas(2048, 2048)
  const g = out.getContext('2d')!
  draw(g, inp)
  return out
}

/**
 * Sleeve badge (calibrated on in-game captures): X 0..31 runs round the arm (14 = middle of the outer face, 7 and 21 near the edges,
 * 0 and 31 out of sight), Y 0..31 down the arm from the shoulder (12 = mid sleeve, ~20 = at the cuff, 28 = past it). The values mean the same on both
 * sleeves and on short and long sleeves (the long sleeve has the short one's spot at the same place on the arm, see LONG_BADGES in compose.ts).
 */
function drawSleeveBadges(g: OffscreenCanvasRenderingContext2D, inp: DecorateInput): void {
  const b = inp.badge
  if (!b) return
  const c = inp.config, D = 128, STEP_X = 16.7, STEP_Y = 8
  // config values → the spot calibrated first: the game's 7 / 14 / 21 sit where the preview first had 11 / 13 / 16 (X) and 12 / 20 where it had 17 / 31 (Y)
  const lerp = (v: number, a: number[], b: number[]): number => {
    const i = v <= a[1] ? 0 : 1
    return b[i] + ((v - a[i]) * (b[i + 1] - b[i])) / (a[i + 1] - a[i])
  }
  const cx = (v: number): number => lerp(v, [7, 14, 21], [11, 13, 16]), cy = (v: number): number => 17 + (v - 12) * 1.75
  const sides = [{ x: 'RightShortX', y: 'RightShortY', lx: 'RightLongX', ly: 'RightLongY', left: false }, { x: 'LeftShortX', y: 'LeftShortY', lx: 'LeftLongX', ly: 'LeftLongY', left: true }]
  for (const s of sides) for (const long of [false, true]) {
    if (!inp.badgeSides?.[s.left ? 'left' : 'right']) continue
    const bx = cx(num(c, long ? s.lx : s.x, s.left ? 0 : 14)), by = cy(num(c, long ? s.ly : s.y, s.left ? 31 : 12))
    const short = 740 - STEP_Y * by, round = 975 + (bx - 14) * STEP_X
    // long sleeve: the same spot on the arm, 0.93× along it and 560 px up in the island
    const along = long ? 691 - 0.93 * (762 - short) : short, y = long ? round - 560 : round
    g.save()
    g.translate(s.left ? 2048 - along : along, y)
    g.rotate(s.left ? -Math.PI / 2 : Math.PI / 2)
    g.drawImage(b, -D / 2, -D / 2, D, D)
    g.restore()
  }
}

function draw(g: OffscreenCanvasRenderingContext2D, inp: DecorateInput): void {
  const c = inp.config
  if (inp.only === 'badge') { drawSleeveBadges(g, inp); return }
  if (!inp.only) drawSleeveBadges(g, inp)

  // back (stored rotated 180° above the shoulder seam): local +y = down the player's back
  g.save()
  g.translate(1024, SEAM)
  g.rotate(Math.PI)
  // higher BackNumberY / NameY = higher on the back
  const numH = 108 + num(c, 'BackNumberSize', ND.BackNumberSize) * 9.33
  const numTop = 455 - num(c, 'BackNumberY', ND.BackNumberY) * 13.35
  const spacing = (num(c, 'BackNumberSpacing', ND.BackNumberSpacing) - 7) * 4
  const want = (p: string): boolean => !inp.only || inp.only === p
  if (inp.back && inp.number && want('back')) {
    g.save(); g.translate(0, numTop + numH / 2); drawString(g, inp.back, inp.number, numH, spacing, 1, Infinity, true); g.restore()
  }
  if (inp.name && inp.playerName && num(c, 'Name', 0) === 0 && want('name')) {
    const nameH = 60 + num(c, 'NameSize', ND.NameSize) * 4
    const stretch = 0.7 + num(c, 'NameStretch', ND.NameStretch) * 0.08
    // NameY is absolute: low values put the name under the number
    g.save()
    g.translate(0, 855 - num(c, 'NameY', ND.NameY) * 19.3)
    const shape = num(c, 'NameShape', 1)
    if (shape > 0) {
      // curved names: draw letter by letter on an arc
      const text = inp.playerName.toUpperCase()
      const r = 5200 / shape
      const each = Math.min(nameH * 0.54 * stretch, 520 / Math.max(1, text.length))
      ;[...text].forEach((ch, i) => {
        const a = ((i - (text.length - 1) / 2) * each) / r
        g.save()
        g.translate(Math.sin(a) * r, r - Math.cos(a) * r)
        g.rotate(a)
        drawString(g, inp.name!, ch, nameH, 0, stretch, Infinity, true)
        g.restore()
      })
    } else drawString(g, inp.name, inp.playerName, nameH, nameH * 0.12, stretch, 560, true)
    g.restore()
  }
  g.restore()

  // chest number (front, upright below the seam)
  const chestSize = num(c, 'ChestNumberSize', 14)
  const chestAtlas = inp.chest ?? inp.back
  if (chestAtlas && inp.number && chestSize > 0 && want('chest')) {
    const h = 30 + chestSize * 5
    g.save()
    g.translate(1024 + (num(c, 'ChestNumberX', 15) - 15) * 14, 1600 - num(c, 'ChestNumberY', 15) * 17.25)
    drawString(g, chestAtlas, inp.number, h, spacing * (h / numH))
    g.restore()
  }

  // shorts number: legs are stored rotated (right leg +90°, left leg -90°), front of the leg ≈ y 1745
  const shortsSize = num(c, 'ShortsNumberSize', ND.ShortsNumberSize)
  const legAtlas = inp.leg ?? inp.back
  if (legAtlas && inp.number && shortsSize > 0 && want('leg')) {
    const h = 68 + shortsSize * 3.6
    // higher X = towards the player's right (left on screen), higher Y = up
    // Sider: 0 = left, 1 = right (the player's legs; left = the island at texture x > 1024, as for the shorts logos)
    const left = num(c, 'ShortsNumberSide', ND.ShortsNumberSide) === 0
    g.save()
    const up = (num(c, 'ShortsNumberY', ND.ShortsNumberY) - 7) * 13, aside = (num(c, 'ShortsNumberX', ND.ShortsNumberX) - 7) * 8.4
    if (left) { g.translate(1875 - up, 1774 - aside); g.rotate(-Math.PI / 2) }
    else { g.translate(173 + up, 1774 - aside); g.rotate(Math.PI / 2) }
    drawString(g, legAtlas, inp.number, h, 2, 1, Infinity, true)
    g.restore()
  }
}
