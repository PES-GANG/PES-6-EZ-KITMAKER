/**
 * Auto kit maker: a whole shirt from a product photo (front, optionally back), painted straight in the kit's own UV
 * layout (compositor/uv.ts, measured on the game's models) so the preview is what the game shows.
 */
import { canvas, ctx2d } from './compositor/images'

type C = OffscreenCanvas
export interface PhotoKit { tex: C; main: string; accent: string; sleeves: boolean }

const hex = (r: number, g: number, b: number): string => '#' + [r, g, b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')

interface Cut { img: ImageData; fg: Uint8Array; x0: number; y0: number; x1: number; y1: number }

/** The shirt without its plain background: only what is connected to the border counts as background, so white
 *  stripes inside a shirt photographed on white stay. */
function cutOut(photo: CanvasImageSource & { width: number; height: number }): Cut | null {
  const k = Math.min(1, 1100 / Math.max(photo.width, photo.height))
  const w = Math.max(1, Math.round(photo.width * k)), h = Math.max(1, Math.round(photo.height * k))
  const g = ctx2d(canvas(w, h))
  g.drawImage(photo, 0, 0, w, h)
  const img = g.getImageData(0, 0, w, h), d = img.data
  const corners: number[][] = [[], [], []]
  for (const [cx, cy] of [[0, 0], [w - 8, 0], [0, h - 8], [w - 8, h - 8]])
    for (let y = cy; y < cy + 8; y++) for (let x = cx; x < cx + 8; x++) {
      const i = (Math.max(0, Math.min(h - 1, y)) * w + Math.max(0, Math.min(w - 1, x))) * 4
      for (let c = 0; c < 3; c++) corners[c].push(d[i + c])
    }
  const bg = corners.map((v) => v.sort((a, b) => a - b)[v.length >> 1])
  const isBg = (p: number): boolean => d[p * 4 + 3] <= 40 || Math.hypot(d[p * 4] - bg[0], d[p * 4 + 1] - bg[1], d[p * 4 + 2] - bg[2]) <= 26
  const out = new Uint8Array(w * h), stack: number[] = []
  const push = (p: number): void => { if (!out[p] && isBg(p)) { out[p] = 1; stack.push(p) } }
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x) }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1) }
  while (stack.length) {
    const p = stack.pop()!, x = p % w
    if (x > 0) push(p - 1)
    if (x < w - 1) push(p + 1)
    if (p >= w) push(p - w)
    if (p < w * (h - 1)) push(p + w)
  }
  const fg = new Uint8Array(w * h)
  for (let p = 0; p < w * h; p++) fg[p] = out[p] ? 0 : 1
  // drop the rim pixels: they are blended with the background and would be smeared into the filled areas
  for (let r = 0; r < 2; r++) {
    const was = fg.slice()
    for (let p = w; p < w * (h - 1); p++) if (was[p] && !(was[p - 1] && was[p + 1] && was[p - w] && was[p + w])) fg[p] = 0
  }
  let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0
  for (let p = 0; p < w * h; p++) {
    if (!fg[p]) continue
    n++
    const x = p % w, y = (p - x) / w
    x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1)
  }
  return n < 400 ? null : { img, fg, x0, y0, x1, y1 }
}

/** x range of the body alone: measured below the sleeve cuffs. */
function bodySpan(c: Cut): [number, number] {
  const w = c.img.width, spans: [number, number][] = []
  for (const f of [0.62, 0.7, 0.78]) {
    const y = Math.floor(c.y0 + (c.y1 - c.y0) * f)
    let a = -1, b = -1
    for (let x = 0; x < w; x++) if (c.fg[y * w + x]) { if (a < 0) a = x; b = x + 1 }
    if (a >= 0) spans.push([a, b])
  }
  if (!spans.length) return [c.x0 + (c.x1 - c.x0) * 0.19, c.x0 + (c.x1 - c.x0) * 0.81]
  return [Math.min(...spans.map((s) => s[0])), Math.max(...spans.map((s) => s[1]))]
}

/** The pixels of `c` where `keep` is true, as a canvas with a transparent surround. */
function masked(c: Cut, keep: (x: number, y: number) => boolean): C {
  const w = c.img.width, h = c.img.height, d = new Uint8ClampedArray(c.img.data)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d[(y * w + x) * 4 + 3] = c.fg[y * w + x] && keep(x, y) ? 255 : 0
  const o = canvas(w, h)
  ctx2d(o).putImageData(new ImageData(d, w, h), 0, 0)
  return o
}

/** Every transparent pixel takes the nearest opaque one of its column (stripes keep running to the edge). */
function fillColumns(src: C, base: [number, number, number]): C {
  const w = src.width, h = src.height, g = ctx2d(src)
  const img = g.getImageData(0, 0, w, h), d = img.data
  for (let x = 0; x < w; x++) {
    const ok: number[] = []
    for (let y = 0; y < h; y++) if (d[(y * w + x) * 4 + 3] > 200) ok.push(y)
    let j = 0
    for (let y = 0; y < h; y++) {
      const i = (y * w + x) * 4
      if (d[i + 3] > 200) { d[i + 3] = 255; continue }
      while (j + 1 < ok.length && Math.abs(ok[j + 1] - y) <= Math.abs(ok[j] - y)) j++
      const s = ok.length ? (ok[j] * w + x) * 4 : -1
      for (let c = 0; c < 3; c++) d[i + c] = s < 0 ? base[c] : d[s + c]
      d[i + 3] = 255
    }
  }
  g.putImageData(img, 0, 0)
  return src
}

function crop(src: C, x: number, y: number, w: number, h: number, W: number, H: number): C {
  const o = canvas(W, H), g = ctx2d(o)
  g.imageSmoothingQuality = 'high'
  g.drawImage(src, x, y, w, h, 0, 0, W, H)
  return o
}

/** The shirt body, shoulder line to hem, at the size of the torso in the texture. */
function body(c: Cut, base: [number, number, number]): C {
  const [a, b] = bodySpan(c)
  const part = masked(c, (x) => x >= a && x < b)
  return fillColumns(crop(part, a, c.y0, b - a, c.y1 - c.y0, 640, 910), base)
}

/** One sleeve laid along x (viewer's left: cuff left, shoulder right; mirrored for the other), or null. */
function sleeve(c: Cut, left: boolean, base: [number, number, number]): C | null {
  const [a, b] = bodySpan(c), w = c.img.width
  const bottom = Math.floor(c.y0 + (c.y1 - c.y0) * 0.55)
  const mine = (x: number, y: number): boolean => y < bottom && (left ? x < a : x >= b)
  let n = 0, mx = 0, my = 0
  for (let y = c.y0; y < bottom; y++) for (let x = c.x0; x < c.x1; x++) if (c.fg[y * w + x] && mine(x, y)) { n++; mx += x; my += y }
  if (n < 300) return null
  mx /= n; my /= n
  let xx = 0, yy = 0, xy = 0
  for (let y = c.y0; y < bottom; y++) for (let x = c.x0; x < c.x1; x++) if (c.fg[y * w + x] && mine(x, y)) { xx += (x - mx) ** 2; yy += (y - my) ** 2; xy += (x - mx) * (y - my) }
  // main axis of the sleeve, pointing away from the body
  let t = 0.5 * Math.atan2(2 * xy, xx - yy)
  if (Math.cos(t) < 0 !== left) t += Math.PI
  const part = masked(c, mine)
  const D = Math.ceil(Math.hypot(w, c.img.height))
  const rot = canvas(D, D), g = ctx2d(rot)
  g.translate(D / 2, D / 2)
  g.rotate((left ? Math.PI : 0) - t)
  g.drawImage(part, -mx, -my)
  const d = g.getImageData(0, 0, D, D).data
  let x0 = D, y0 = D, x1 = 0, y1 = 0
  for (let y = 0; y < D; y++) for (let x = 0; x < D; x++) if (d[(y * D + x) * 4 + 3] > 200) { x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1) }
  if (x1 <= x0 || y1 <= y0) return null
  return fillColumns(crop(rot, x0, y0, x1 - x0, y1 - y0, 340, 266), base)
}

/** Main colour (the most common) and accent (the most vivid of the other frequent ones). */
function colours(c: Cut): { main: [number, number, number]; accent: [number, number, number] } {
  const bins = new Map<number, [number, number, number, number]>()
  const d = c.img.data
  for (let p = 0; p < c.fg.length; p += 3) {
    if (!c.fg[p]) continue
    const key = ((d[p * 4] >> 6) << 4) | ((d[p * 4 + 1] >> 6) << 2) | (d[p * 4 + 2] >> 6)
    const v = bins.get(key) ?? [0, 0, 0, 0]
    v[0] += d[p * 4]; v[1] += d[p * 4 + 1]; v[2] += d[p * 4 + 2]; v[3]++
    bins.set(key, v)
  }
  const all = [...bins.values()].sort((a, b) => b[3] - a[3])
  const rgb = (v: [number, number, number, number]): [number, number, number] => [v[0] / v[3], v[1] / v[3], v[2] / v[3]]
  const main = rgb(all[0])
  const total = all.reduce((s, v) => s + v[3], 0)
  const far = all.slice(1).filter((v) => v[3] > total * 0.04).map(rgb).filter((x) => Math.hypot(x[0] - main[0], x[1] - main[1], x[2] - main[2]) > 80)
  const vivid = (x: number[]): number => Math.max(...x) - Math.min(...x)
  const accent = far.sort((a, b) => vivid(b) - vivid(a))[0] ?? (main[0] + main[1] + main[2] > 384 ? [20, 20, 20] : [255, 255, 255])
  return { main, accent }
}

/** A back for a shirt photographed only from the front: its own stripes / hoops without the logos (the median of
 *  each column or row ignores them), whichever rebuilds the sides better. */
function backFromFront(front: C): C {
  const w = front.width, h = front.height, m = Math.round(w * 0.16)
  const d = ctx2d(front).getImageData(0, 0, w, h).data
  const med = (v: number[]): number => v.sort((a, b) => a - b)[v.length >> 1]
  const sides = [...Array(m).keys(), ...Array(m).keys()].map((x, i) => (i < m ? x : w - m + x))
  const rows = Array.from({ length: h }, (_, y) => [0, 1, 2].map((c) => med(sides.map((x) => d[(y * w + x) * 4 + c]))))
  const cols = Array.from({ length: w }, (_, x) => [0, 1, 2].map((c) => med(Array.from({ length: h }, (_, y) => d[(y * w + x) * 4 + c]))))
  let er = 0, ec = 0
  for (let y = 0; y < h; y += 3) for (const x of sides) for (let c = 0; c < 3; c++) {
    er += Math.abs(d[(y * w + x) * 4 + c] - rows[y][c]); ec += Math.abs(d[(y * w + x) * 4 + c] - cols[x][c])
  }
  const out = canvas(w, h), g = ctx2d(out)
  if (er <= ec) rows.forEach((v, y) => { g.fillStyle = hex(v[0], v[1], v[2]); g.fillRect(0, y, w, 1) })
  else cols.forEach((v, x) => { g.fillStyle = hex(v[0], v[1], v[2]); g.fillRect(x, 0, 1, h) })
  return out
}

/** Torso piece into the texture: x 704…1344, plus its edge columns out to the raglan shoulders. */
function putTorso(g: OffscreenCanvasRenderingContext2D, piece: C, y: number): void {
  g.drawImage(piece, 704, y)
  g.drawImage(piece, 0, 0, 1, piece.height, 640, y, 64, piece.height)
  g.drawImage(piece, piece.width - 1, 0, 1, piece.height, 1344, y, 64, piece.height)
}

/** A sleeve around the arm: upright on the front half (below `top`), mirrored upwards on the back half. */
function putSleeve(g: OffscreenCanvasRenderingContext2D, piece: C, x: number, w: number, top: number, half: number): void {
  g.drawImage(piece, x, top, w, half)
  g.save()
  g.translate(0, top)
  g.scale(1, -1)
  g.drawImage(piece, x, 0, w, half)
  g.restore()
}

/** How the shirt photo is placed on the torso: width / height in %, shift in texture px (down and right are +). */
export interface Fit { width: number; height: number; dx: number; dy: number }
/** A shirt wraps around the body, so the photo's full width on the front looks stretched: a bit narrower by default. */
export const DEFAULT_FIT: Fit = { width: 85, height: 100, dx: 0, dy: 0 }

/** The pieces cut from the photos; placing them (renderPhotoKit) is quick, so it can follow the sliders. */
export interface PhotoParts { front: C; back: C; frontPlain: C; backPlain: C; sleeve: (C | null)[]; main: string; accent: string }

export function preparePhoto(front: ImageBitmap, back?: ImageBitmap): PhotoParts {
  const f = cutOut(front)
  if (!f) throw new Error('Não encontrei a camisola na foto: usa uma foto de frente com fundo liso')
  const { main, accent } = colours(f)
  const fb = body(f, main)
  const frontPlain = backFromFront(fb)
  let bb = frontPlain, backPlain = frontPlain
  if (back) {
    const b = cutOut(back)
    if (!b) throw new Error('Não encontrei a camisola na foto de trás')
    bb = body(b, main)
    backPlain = backFromFront(bb)
  }
  return { front: fb, back: bb, frontPlain, backPlain, sleeve: [sleeve(f, true, main), sleeve(f, false, main)], main: hex(...main), accent: hex(...accent) }
}

/** The photo's body on the torso (shoulder seam to hem), over the shirt's own pattern so that a narrower or
 *  shorter photo leaves no bare edges. */
function placed(photo: C, plain: C, fit: Fit): C {
  const o = canvas(640, 1000), g = ctx2d(o)
  g.imageSmoothingQuality = 'high'
  g.drawImage(plain, 0, 0, 640, 1000)
  const w = 640 * fit.width / 100, h = 910 * fit.height / 100
  g.drawImage(photo, (640 - w) / 2 + fit.dx, fit.dy, w, h)
  return o
}

export function renderPhotoKit(p: PhotoParts, fit: Fit = DEFAULT_FIT): PhotoKit {
  const tex = canvas(2048, 2048), g = ctx2d(tex)
  putTorso(g, placed(p.front, p.frontPlain, fit), 960)
  g.save(); g.translate(2048, 960); g.rotate(Math.PI); putTorso(g, placed(p.back, p.backPlain, fit), 0); g.restore() // the back hangs upside down above the seam
  p.sleeve.forEach((s, i) => {
    if (!s) return
    const left = i === 0
    putSleeve(g, s, left ? 470 : 1284, 294, 952, 266) // short: cuff ≈ 470, shoulder 764 (mirrored on the other side)
    putSleeve(g, s, left ? 7 : 1348, 693, 392, 264) // long: top corners, shoulder ≈ 700 / 1348
  })
  return { tex, main: p.main, accent: p.accent, sleeves: p.sleeve.every(Boolean) }
}

// ---------------------------------------------------------------- shorts and socks

export type Garment = 'shirt' | 'shorts' | 'socks'
export const FIT_DEFAULTS: Record<Garment, Fit> = { shirt: DEFAULT_FIT, shorts: { width: 100, height: 100, dx: 0, dy: 0 }, socks: { width: 100, height: 100, dx: 0, dy: 0 } }

function cutOrThrow(photo: ImageBitmap, what: string): Cut {
  const c = cutOut(photo)
  if (!c) throw new Error(what)
  return c
}

/** The photo (over its own plain version, so nothing is left bare) squeezed or moved inside a W×H piece. */
function fitted(photo: C, plain: C, W: number, H: number, fit: Fit): C {
  const o = canvas(W, H), g = ctx2d(o)
  g.imageSmoothingQuality = 'high'
  g.drawImage(plain, 0, 0, W, H)
  const w = W * fit.width / 100, h = H * fit.height / 100
  g.drawImage(photo, (W - w) / 2 + fit.dx, (H - h) / 2 + fit.dy, w, h)
  return o
}

/** [front left half, front right half] and the same for the back (as seen in the photo), each 356 × 607. */
export interface ShortsParts { front: [C, C]; frontPlain: [C, C]; back: [C, C]; backPlain: [C, C] }

function legs(c: Cut): [C, C] {
  const all = masked(c, () => true)
  const mid = (c.x0 + c.x1) / 2
  const base = colours(c).main
  const half = (x: number): C => fillColumns(crop(all, x, c.y0, mid - c.x0, c.y1 - c.y0, 356, 607), base)
  return [half(c.x0), half(mid)]
}

export function prepareShorts(front: ImageBitmap, back?: ImageBitmap): ShortsParts {
  const f = legs(cutOrThrow(front, 'Não encontrei os calções na foto: usa uma foto de frente com fundo liso'))
  const frontPlain: [C, C] = [backFromFront(f[0]), backFromFront(f[1])]
  if (!back) {
    // behind looks like the front without logos: each half of the photo keeps its outer side, plus the waistband
    const behind = ([0, 1] as const).map((i) => {
      const o = canvas(356, 607), g = ctx2d(o)
      g.drawImage(frontPlain[i], 0, 0)
      g.drawImage(f[i], 0, 0, 356, 55, 0, 0, 356, 55)
      return o
    }) as [C, C]
    return { front: f, frontPlain, back: behind, backPlain: behind }
  }
  const b = legs(cutOrThrow(back, 'Não encontrei os calções na foto de trás'))
  return { front: f, frontPlain, back: b, backPlain: [backFromFront(b[0]), backFromFront(b[1])] }
}

/** x runs along the leg (waist 640 → hem 33 on the player's right, mirrored on the left), y around it:
 *  back centre 1167, outer side 1590, inside front 1946 (compositor/uv.ts SHORTS_FRAME). */
export function renderShorts(p: ShortsParts, fit: Fit): C {
  const tex = canvas(2048, 2048), g = ctx2d(tex)
  g.imageSmoothingQuality = 'high'
  const put = (piece: C, right: boolean, y0: number, y1: number): void => {
    // y0 / y1: where the left and the right edge of the photo half land; waist and hem get a little bleed
    const waist = right ? 668 : 1380, hem = right ? 20 : 2028
    g.setTransform(0, (y1 - y0) / piece.width, (hem - waist) / piece.height, 0, waist, y0)
    g.drawImage(piece, 0, 0)
    g.setTransform(1, 0, 0, 1, 0, 0)
  }
  const at = (a: [C, C], b: [C, C], i: 0 | 1): C => fitted(a[i], b[i], 356, 607, fit)
  put(at(p.front, p.frontPlain, 0), true, 1590, 1962) // seen from the front, the left half is the player's right leg
  put(at(p.front, p.frontPlain, 1), false, 1962, 1590)
  put(at(p.back, p.backPlain, 0), false, 1590, 1160) // seen from behind, the left half is the player's left leg
  put(at(p.back, p.backPlain, 1), true, 1160, 1590)
  return tex
}

/** One sock from the photo as a rectangle (180 × 510), and its hoops all the way round. */
export interface SockParts { sock: C; round: C }

export function prepareSocks(photo: ImageBitmap): SockParts {
  const c = cutOrThrow(photo, 'Não encontrei a meia na foto: usa uma foto com fundo liso')
  const w = c.img.width
  // a pair in the photo: keep the first sock (columns with pixels, up to the first wide gap)
  let end = c.x1, seen = 0
  for (let x = c.x0; x < c.x1; x++) {
    let n = 0
    for (let y = c.y0; y < c.y1; y++) n += c.fg[y * w + x]
    if (n) seen++
    else if (seen > (c.x1 - c.x0) * 0.2) { end = x; break }
  }
  const only = masked(c, (x) => x < end)
  const base = colours(c).main
  // rows first (the heel sticks out sideways): turn, fill the columns, turn back
  const cut = crop(only, c.x0, c.y0, end - c.x0, c.y1 - c.y0, 180, 510)
  const turned = canvas(510, 180), tg = ctx2d(turned)
  tg.setTransform(0, 1, 1, 0, 0, 0); tg.drawImage(cut, 0, 0)
  fillColumns(turned, base)
  const sock = canvas(180, 510), sg = ctx2d(sock)
  sg.setTransform(0, 1, 1, 0, 0, 0); sg.drawImage(turned, 0, 0)
  return { sock, round: backFromFront(sock) }
}

export function renderSocks(p: SockParts, fit: Fit): C {
  const tex = canvas(2048, 2048), g = ctx2d(tex)
  g.imageSmoothingQuality = 'high'
  const w = 180 * fit.width / 100, h = 510 * fit.height / 100
  // the two islands of the texture, with the x of the front of each leg (compositor/uv.ts SOCK_FRAME)
  for (const [x0, front, side] of [[0, 264, 1], [1648, 1780, -1]]) {
    g.drawImage(p.round, x0, 630, 400, 530)
    g.save()
    g.beginPath(); g.rect(x0, 630, 400, 530); g.clip()
    g.drawImage(p.sock, front - w / 2 + side * fit.dx, 640 + fit.dy, w, h)
    g.restore()
  }
  return tex
}
