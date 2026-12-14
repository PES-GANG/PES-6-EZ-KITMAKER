/** Image helpers: asset loading, logo tinting, palette extraction, recolouring and logo cleaning. */
import type { Asset, LogoTint } from '../model/design'
import { hexToRgb, rgbToHex, luminance } from '../model/design'
import { partAt } from './uv'
import { clusterRects, inpaintRects, type Shape } from './inpaint'

export type Img = ImageBitmap | HTMLCanvasElement | OffscreenCanvas
const cache = new Map<string, Promise<ImageBitmap>>()

/** Decoded images are cached by content (asset ids like "crest" repeat across teams). */
export function loadAsset(a: Asset): Promise<ImageBitmap> {
  let p = cache.get(a.dataUrl)
  if (!p) {
    // images over 2048 px are decoded at 2048 (the texture size): a 6000 px pattern was 140 MB of memory
    p = fetch(a.dataUrl).then((r) => r.blob()).then(async (b) => {
      const bmp = await createImageBitmap(b)
      const m = Math.max(bmp.width, bmp.height)
      if (m <= 2048) return bmp
      const k = 2048 / m
      const out = await createImageBitmap(bmp, { resizeWidth: Math.round(bmp.width * k), resizeHeight: Math.round(bmp.height * k), resizeQuality: 'high' })
      bmp.close()
      return out
    })
    cache.set(a.dataUrl, p)
    // (previews of a big library would otherwise keep hundreds of bitmaps)
    while (cache.size > 48) cache.delete(cache.keys().next().value!)
  }
  return p
}

export const imgW = (i: Img): number => (i as ImageBitmap).width
export const imgH = (i: Img): number => (i as ImageBitmap).height

export function canvas(w: number, h: number): OffscreenCanvas { return new OffscreenCanvas(w, h) }
export function ctx2d(c: OffscreenCanvas): OffscreenCanvasRenderingContext2D {
  return c.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D
}

/** Recolour a logo: original | mono (single colour) | auto (dark on light, white on dark) | white | black. */
export function tintLogo(img: Img, mode: LogoTint, bg: string, color?: string): Img {
  if (mode === 'original') return img
  const c = canvas(imgW(img), imgH(img))
  const g = ctx2d(c)
  g.drawImage(img as CanvasImageSource, 0, 0)
  if (mode === 'bw') {
    // monochrome: keep the logo's detail as greys
    const id = g.getImageData(0, 0, c.width, c.height), d = id.data
    for (let i = 0; i < d.length; i += 4) { const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = y }
    g.putImageData(id, 0, 0)
    return c
  }
  g.globalCompositeOperation = 'source-in'
  g.fillStyle = mode === 'mono' ? color ?? '#ffffff' : mode === 'white' ? '#ffffff' : mode === 'black' ? '#111111' : luminance(bg) > 150 ? '#111111' : '#ffffff'
  g.fillRect(0, 0, c.width, c.height)
  return c
}

/** Remove a flat background (e.g. white JPEG backdrop) by flood-filling from the corners. */
export function removeBackground(img: Img, tolerance = 28): OffscreenCanvas {
  const w = imgW(img), h = imgH(img)
  const c = canvas(w, h), g = ctx2d(c)
  g.drawImage(img as CanvasImageSource, 0, 0)
  const id = g.getImageData(0, 0, w, h), d = id.data
  const seen = new Uint8Array(w * h)
  const stack: number[] = [0, w - 1, (h - 1) * w, h * w - 1]
  const ref = [d[0], d[1], d[2]]
  while (stack.length) {
    const p = stack.pop()!
    if (seen[p]) continue
    seen[p] = 1
    const q = p * 4
    if (Math.abs(d[q] - ref[0]) + Math.abs(d[q + 1] - ref[1]) + Math.abs(d[q + 2] - ref[2]) > tolerance * 3 && d[q + 3] > 10) continue
    d[q + 3] = 0
    const x = p % w, y = (p / w) | 0
    if (x > 0) stack.push(p - 1)
    if (x < w - 1) stack.push(p + 1)
    if (y > 0) stack.push(p - w)
    if (y < h - 1) stack.push(p + w)
  }
  g.putImageData(id, 0, 0)
  return c
}

/** Crop transparent borders. */
export function trim(img: Img): Img {
  const w = imgW(img), h = imgH(img)
  const c = canvas(w, h), g = ctx2d(c)
  g.drawImage(img as CanvasImageSource, 0, 0)
  const d = g.getImageData(0, 0, w, h).data
  let x0 = w, y0 = h, x1 = -1, y1 = -1
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  if (x1 < 0 || (x0 === 0 && y0 === 0 && x1 === w - 1 && y1 === h - 1)) return img
  const o = canvas(x1 - x0 + 1, y1 - y0 + 1)
  ctx2d(o).drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height)
  return o
}

/** Dominant colours (k-means on opaque pixels). */
export function palette(img: Img, k = 4, region?: (x: number, y: number) => boolean): { color: string; share: number }[] {
  const w = imgW(img), h = imgH(img)
  // nearest-neighbour sampling: smoothing would blend neighbouring colours into ones the kit does not have
  const scale = Math.min(1, 640 / Math.max(w, h))
  const sw = Math.max(1, Math.round(w * scale)), sh = Math.max(1, Math.round(h * scale))
  const c = canvas(sw, sh), g = ctx2d(c)
  g.imageSmoothingEnabled = false
  g.drawImage(img as CanvasImageSource, 0, 0, sw, sh)
  const d = g.getImageData(0, 0, sw, sh).data
  // colour histogram (16 levels per channel): only colours that really occupy area count, so anti-aliased edges
  // and averages of two colours never show up as a "colour of the kit"
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>()
  let total = 0
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const q = (y * sw + x) * 4
    if (d[q + 3] < 250) continue
    if (region && !region(x / scale, y / scale)) continue
    const key = ((d[q] >> 4) << 8) | ((d[q + 1] >> 4) << 4) | (d[q + 2] >> 4)
    const b = bins.get(key)
    if (b) { b.n++; b.r += d[q]; b.g += d[q + 1]; b.b += d[q + 2] } else bins.set(key, { n: 1, r: d[q], g: d[q + 1], b: d[q + 2] })
    total++
  }
  if (!total) return []
  const left = [...bins.values()].map((b) => ({ n: b.n, c: [b.r / b.n, b.g / b.n, b.b / b.n] })).sort((a, b) => b.n - a.n)
  const out: { color: string; share: number }[] = []
  const R = 62 // radius that a colour absorbs (folds, shading, compression noise)
  const d2 = (a: number[], b: number[]): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  while (out.length < k) {
    // the strongest remaining colour = the one with the most pixels around it (only the 150 biggest bins are candidates)
    let best = -1, bestN = 0
    for (let i = 0, seen = 0; i < left.length && seen < 150; i++) {
      if (!left[i].n) continue
      seen++
      let n = 0
      for (const o of left) { if (o.n && d2(o.c, left[i].c) < (R * 0.6) ** 2) n += o.n }
      if (n > bestN) { bestN = n; best = i }
    }
    if (best < 0 || bestN / total < 0.015) break
    // its colour is the densest bin in the neighbourhood (a real colour of the image), not an average
    const ref = left[best].c
    let share = 0
    for (const o of left) if (o.n && d2(o.c, ref) < R * R) { share += o.n; o.n = 0 }
    out.push({ color: rgbToHex(ref[0], ref[1], ref[2]), share: share / total })
  }
  return out
}

/**
 * Shift colours of an image: each pixel moves by (to - from) weighted by its closeness to `from`,
 * so shading, folds and fine fabric detail are kept. `part` limits the change to one kit part.
 */
export function recolor(g: OffscreenCanvasRenderingContext2D, w: number, h: number, maps: { from: string; to: string; part?: string }[]): void {
  if (!maps.length) return
  const id = g.getImageData(0, 0, w, h), d = id.data
  const ms = maps.map((m) => ({ f: hexToRgb(m.from), t: hexToRgb(m.to), part: m.part }))
  const R = 90 // colour radius
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const q = (y * w + x) * 4
      let dr = 0, dg = 0, db = 0, wsum = 0
      let p: string | null = null
      for (const m of ms) {
        if (m.part) { p ??= partAt((x * 2048) / w, (y * 2048) / h); if (p !== m.part) continue }
        const dist = Math.sqrt((d[q] - m.f[0]) ** 2 + (d[q + 1] - m.f[1]) ** 2 + (d[q + 2] - m.f[2]) ** 2)
        if (dist >= R) continue
        const wt = 1 - dist / R
        dr += (m.t[0] - m.f[0]) * wt; dg += (m.t[1] - m.f[1]) * wt; db += (m.t[2] - m.f[2]) * wt; wsum += wt
      }
      if (!wsum) continue
      const k = Math.min(1, wsum) / wsum
      d[q] += dr * k; d[q + 1] += dg * k; d[q + 2] += db * k
    }
  }
  g.putImageData(id, 0, 0)
}

/** Filled rectangles kept between renders (the fill takes a moment): the key says which picture and which rectangles came before. */
const filled = new Map<string, { x: number; y: number; img: ImageData }>()

/**
 * Erase logos inside rectangles with a content-aware fill (compositor/inpaint.ts): the area is rebuilt from patches of the pixels around it.
 * `key` names the picture; with it a rectangle already filled (with the same ones before it) is reused instead of calculated again.
 */
export function cleanRects(g: OffscreenCanvasRenderingContext2D, shapes: Shape[], key?: string): void {
  const done: Shape[] = []
  for (const cluster of clusterRects(shapes)) {
    done.push(...cluster)
    const k = key ? key + JSON.stringify(done) : ''
    const hit = k ? filled.get(k) : undefined
    if (hit) { g.putImageData(hit.img, hit.x, hit.y); continue }
    const out = inpaintRects(g, cluster, g.canvas.width, g.canvas.height)
    if (out && k) { filled.set(k, out); if (filled.size > 80) filled.delete(filled.keys().next().value as string) }
  }
}

export async function dataUrlFromBytes(bytes: Uint8Array, mime: string): Promise<string> {
  const blob = new Blob([bytes], { type: mime || 'application/octet-stream' })
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(blob) })
}

export function rgbaToCanvas(img: { width: number; height: number; data: Uint8Array }): OffscreenCanvas {
  const c = canvas(img.width, img.height)
  ctx2d(c).putImageData(new ImageData(new Uint8ClampedArray(img.data.buffer, img.data.byteOffset, img.data.length), img.width, img.height), 0, 0)
  return c
}

export async function canvasToDataUrl(c: OffscreenCanvas, type = 'image/png'): Promise<string> {
  const b = await c.convertToBlob({ type })
  return new Promise((res) => { const fr = new FileReader(); fr.onload = () => res(fr.result as string); fr.readAsDataURL(b) })
}

export function canvasRgba(c: OffscreenCanvas): Uint8Array {
  const d = ctx2d(c).getImageData(0, 0, c.width, c.height).data
  return new Uint8Array(d.buffer, d.byteOffset, d.length)
}

/** Squared Euclidean distance to the nearest `1` of `on` (Felzenszwalb & Huttenlocher), one value per cell. */
function distSq(on: Uint8Array, w: number, h: number): Float32Array {
  const INF = 1e12, d = new Float32Array(w * h)
  for (let i = 0; i < d.length; i++) d[i] = on[i] ? 0 : INF
  const n = Math.max(w, h), f = new Float32Array(n), z = new Float32Array(n + 1), v = new Int32Array(n)
  const pass = (len: number, at: (i: number) => number, set: (i: number, x: number) => void): void => {
    for (let i = 0; i < len; i++) f[i] = at(i)
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF
    for (let q = 1; q < len; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]) }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF
    }
    k = 0
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; set(q, (q - v[k]) * (q - v[k]) + f[v[k]]) }
  }
  for (let x = 0; x < w; x++) pass(h, (y) => d[y * w + x], (y, val) => { d[y * w + x] = val })
  for (let y = 0; y < h; y++) pass(w, (x) => d[y * w + x], (x, val) => { d[y * w + x] = val })
  return d
}

/**
 * The outline of a logo as its own picture, like Photoshop's outside stroke: a round band exactly `radius` image pixels
 * wide (true distance, so no scallops or gaps however thick). The result is `pad` px larger on every side
 * (`pad = outlinePad(radius)`); draw it under the logo, scaled by the same factor.
 */
export const outlinePad = (radius: number): number => Math.ceil(radius) + 2
export function outlineImage(img: Img, color: string, radius: number): OffscreenCanvas {
  const w = imgW(img), h = imgH(img), pad = outlinePad(radius), W = w + pad * 2, H = h + pad * 2
  const src = canvas(W, H), sg = ctx2d(src)
  sg.drawImage(img as CanvasImageSource, pad, pad)
  const px = sg.getImageData(0, 0, W, H).data
  const on = new Uint8Array(W * H)
  for (let i = 0; i < on.length; i++) on[i] = px[i * 4 + 3] > 127 ? 1 : 0
  const d = distSq(on, W, H)
  const cc = ctx2d(canvas(1, 1)); cc.fillStyle = color; cc.fillRect(0, 0, 1, 1)
  const [r, g, b] = cc.getImageData(0, 0, 1, 1).data
  const out = ctx2d(canvas(W, H)), id = out.createImageData(W, H), o = id.data
  for (let i = 0; i < on.length; i++) {
    const a = Math.max(0, Math.min(1, radius + 0.5 - Math.sqrt(d[i])))
    o[i * 4] = r; o[i * 4 + 1] = g; o[i * 4 + 2] = b; o[i * 4 + 3] = Math.round(a * 255)
  }
  out.putImageData(id, 0, 0)
  return out.canvas as OffscreenCanvas
}
