/**
 * Content-aware fill: straight stripes / hoops are carried through the hole along their own slope (lineFill); anything else is filled
 * with PatchMatch inpainting, as in Wexler et al. / Barnes et al.): the hole is filled with patches copied from the
 * pixels around it. Coarse to fine: the hole is solved on a small copy of the picture first (onion-peel start), then refined at every
 * finer level by repeating "find the most similar patch outside the hole" (PatchMatch) and "every hole pixel takes the mean of the
 * patches that cover it". Deterministic (seeded), so the same selection always gives the same result.
 */
interface Lv { w: number; h: number; d: Uint8ClampedArray; hole: Uint8Array }

const mulberry = (seed: number): (() => number) => {
  let a = seed >>> 0
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

/** Half size; a pixel is a hole only when its whole 2x2 block is, and the others average the valid pixels of the block. */
function down(a: Lv): Lv {
  const w = Math.max(1, a.w >> 1), h = Math.max(1, a.h >> 1)
  const d = new Uint8ClampedArray(w * h * 4), hole = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let n = 0, r = 0, g = 0, b = 0, al = 0
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const sx = Math.min(a.w - 1, x * 2 + dx), sy = Math.min(a.h - 1, y * 2 + dy), i = sy * a.w + sx
      if (a.hole[i]) continue
      n++; r += a.d[i * 4]; g += a.d[i * 4 + 1]; b += a.d[i * 4 + 2]; al += a.d[i * 4 + 3]
    }
    const o = y * w + x
    if (!n) { hole[o] = 1; continue }
    d[o * 4] = r / n; d[o * 4 + 1] = g / n; d[o * 4 + 2] = b / n; d[o * 4 + 3] = al / n
  }
  return { w, h, d, hole }
}

/** Start for the coarsest level: the hole grows in from its border, each ring taking the mean of the pixels next to it. */
function peel(a: Lv): void {
  const { w, h, d, hole } = a
  const done = new Uint8Array(w * h)
  let left = 0
  for (let i = 0; i < w * h; i++) { if (hole[i]) left++; else done[i] = 1 }
  if (left === w * h) return
  while (left > 0) {
    const set: [number, number, number, number, number][] = []
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x
      if (done[i]) continue
      let n = 0, r = 0, g = 0, b = 0, al = 0
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1]) {
        if (j < 0 || !done[j]) continue
        n++; r += d[j * 4]; g += d[j * 4 + 1]; b += d[j * 4 + 2]; al += d[j * 4 + 3]
      }
      if (n) set.push([i, r / n, g / n, b / n, al / n])
    }
    if (!set.length) break
    for (const [i, r, g, b, al] of set) { d[i * 4] = r; d[i * 4 + 1] = g; d[i * 4 + 2] = b; d[i * 4 + 3] = al; done[i] = 1; left-- }
  }
}

/** `iters` rounds of PatchMatch (patches of (2r+1)² px) + voting on one level. */
function refine(a: Lv, iters: number, r: number, rnd: () => number): void {
  const { w, h, d, hole } = a
  const targets: number[] = []
  for (let i = 0; i < w * h; i++) if (hole[i]) targets.push(i)
  if (!targets.length) return
  // valid source centres: the whole patch lies inside the picture and touches no hole pixel
  const iw = w + 1
  const sum = new Int32Array(iw * (h + 1))
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sum[(y + 1) * iw + x + 1] = hole[y * w + x] + sum[y * iw + x + 1] + sum[(y + 1) * iw + x] - sum[y * iw + x]
  const srcOK = new Uint8Array(w * h)
  const srcList: number[] = []
  for (let y = r; y < h - r; y++) for (let x = r; x < w - r; x++) {
    const c = sum[(y + r + 1) * iw + x + r + 1] - sum[(y - r) * iw + x + r + 1] - sum[(y + r + 1) * iw + x - r] + sum[(y - r) * iw + x - r]
    if (!c) { srcOK[y * w + x] = 1; srcList.push(y * w + x) }
  }
  if (!srcList.length) return

  const nnf = new Int32Array(w * h), cost = new Float32Array(w * h)
  const ssd = (px: number, py: number, s: number, limit: number): number => {
    const sx = s % w, sy = (s / w) | 0
    let t = 0
    for (let dy = -r; dy <= r; dy++) {
      const ty = Math.min(h - 1, Math.max(0, py + dy)), so = (sy + dy) * w + sx
      for (let dx = -r; dx <= r; dx++) {
        const tx = Math.min(w - 1, Math.max(0, px + dx)), to = (ty * w + tx) * 4, sp = (so + dx) * 4
        const e0 = d[to] - d[sp], e1 = d[to + 1] - d[sp + 1], e2 = d[to + 2] - d[sp + 2]
        t += e0 * e0 + e1 * e1 + e2 * e2
      }
      if (t > limit) return t
    }
    return t
  }
  for (const i of targets) { nnf[i] = srcList[Math.floor(rnd() * srcList.length)]; cost[i] = ssd(i % w, (i / w) | 0, nnf[i], Infinity) }

  const acc = new Float32Array(w * h * 4), cnt = new Uint16Array(w * h)
  for (let it = 0; it < iters; it++) {
    const fwd = it % 2 === 0, dir = fwd ? -1 : 1
    for (let k = 0; k < targets.length; k++) {
      const i = targets[fwd ? k : targets.length - 1 - k], x = i % w, y = (i / w) | 0
      // propagation: the match of the neighbour already seen, shifted by one pixel
      const nx = x + dir, ny = y + dir
      if (nx >= 0 && nx < w && hole[y * w + nx]) {
        const s = nnf[y * w + nx], sx = (s % w) - dir, sy = (s / w) | 0
        if (sx >= 0 && sx < w && srcOK[sy * w + sx]) { const c = ssd(x, y, sy * w + sx, cost[i]); if (c < cost[i]) { cost[i] = c; nnf[i] = sy * w + sx } }
      }
      if (ny >= 0 && ny < h && hole[ny * w + x]) {
        const s = nnf[ny * w + x], sx = s % w, sy = ((s / w) | 0) - dir
        if (sy >= 0 && sy < h && srcOK[sy * w + sx]) { const c = ssd(x, y, sy * w + sx, cost[i]); if (c < cost[i]) { cost[i] = c; nnf[i] = sy * w + sx } }
      }
      // random search around the best match, the radius halving down to one pixel
      const bx = nnf[i] % w, by = (nnf[i] / w) | 0
      for (let rad = Math.max(w, h); rad >= 1; rad >>= 1) {
        const sx = bx + Math.round((rnd() * 2 - 1) * rad), sy = by + Math.round((rnd() * 2 - 1) * rad)
        if (sx < r || sx >= w - r || sy < r || sy >= h - r || !srcOK[sy * w + sx]) continue
        const c = ssd(x, y, sy * w + sx, cost[i]); if (c < cost[i]) { cost[i] = c; nnf[i] = sy * w + sx }
      }
    }
    // voting: every hole pixel takes the mean of what the patches covering it say
    acc.fill(0); cnt.fill(0)
    for (const i of targets) {
      const x = i % w, y = (i / w) | 0, sx = nnf[i] % w, sy = (nnf[i] / w) | 0
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        const qx = x + dx, qy = y + dy
        if (qx < 0 || qx >= w || qy < 0 || qy >= h || !hole[qy * w + qx]) continue
        const q = qy * w + qx, sp = ((sy + dy) * w + sx + dx) * 4
        acc[q * 4] += d[sp]; acc[q * 4 + 1] += d[sp + 1]; acc[q * 4 + 2] += d[sp + 2]; acc[q * 4 + 3] += d[sp + 3]; cnt[q]++
      }
    }
    for (const i of targets) if (cnt[i]) { d[i * 4] = acc[i * 4] / cnt[i]; d[i * 4 + 1] = acc[i * 4 + 1] / cnt[i]; d[i * 4 + 2] = acc[i * 4 + 2] / cnt[i]; d[i * 4 + 3] = acc[i * 4 + 3] / cnt[i] }
  }
}

type Rect = [number, number, number, number]

/** Runs of hole pixels down the columns (`vertical`) or along the rows: first index, step between pixels, length. */
function runs(a: Lv, vertical: boolean, bb: Rect): { i0: number; step: number; len: number }[] {
  const { w, hole } = a
  const out: { i0: number; step: number; len: number }[] = []
  const [x0, y0, x1, y1] = bb
  if (vertical) {
    for (let x = x0; x < x1; x++) for (let y = y0; y < y1; y++) {
      if (!hole[y * w + x]) continue
      let e = y; while (e < y1 && hole[e * w + x]) e++
      out.push({ i0: y * w + x, step: w, len: e - y }); y = e
    }
  } else {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      if (!hole[y * w + x]) continue
      let e = x; while (e < x1 && hole[y * w + e]) e++
      out.push({ i0: y * w + x, step: 1, len: e - x }); x = e
    }
  }
  return out
}

/** The pixels (mean of up to two) just before a run and just after it; null when the run touches the picture's edge or another hole. */
function ends(a: Lv, r: { i0: number; step: number; len: number }, vertical: boolean): [number[], number[]] | null {
  const { w, h, d, hole } = a
  const bx = r.i0 % w, by = (r.i0 / w) | 0
  const inside = (k: number): boolean => { const x = vertical ? bx : bx + k, y = vertical ? by + k : by; return x >= 0 && x < w && y >= 0 && y < h && !hole[y * w + x] }
  const grab = (k0: number, dk: number): number[] | null => {
    const v = [0, 0, 0, 0]; let n = 0
    for (let t = 0; t < 2; t++) {
      const k = k0 + dk * t
      if (!inside(k)) break
      const o = (vertical ? (by + k) * w + bx : by * w + bx + k) * 4
      for (let c = 0; c < 4; c++) v[c] += d[o + c]
      n++
    }
    return n ? v.map((x) => x / n) : null
  }
  const p = grab(-1, -1), q = grab(r.len, 1)
  return p && q ? [p, q] : null
}

/** Mean difference per channel between the two ends of every run; Infinity when a run has no end on one side. */
function edgeDiff(a: Lv, vertical: boolean, bb: Rect): number {
  let sum = 0, n = 0
  for (const r of runs(a, vertical, bb)) {
    const e = ends(a, r, vertical)
    if (!e) return Infinity
    for (let c = 0; c < 3; c++) { sum += Math.abs(e[0][c] - e[1][c]) * r.len; n += r.len }
  }
  return n ? sum / n : Infinity
}

/** Mean brightness change over 6 px across (gx) and down (gy) the picture, over the pixels that are not hole or near it (6 px skips the fabric's fine grain). */
function grads(a: Lv, bb: Rect): { gx: number; gy: number } {
  const { w, h, d, hole } = a
  const K = 6, R = 36 // only the ring of R px around the hole: what is further away (bars, other parts) says nothing about the lines in it
  let sx = 0, sy = 0, n = 0
  const l = (j: number): number => d[j * 4] + d[j * 4 + 1] + d[j * 4 + 2]
  for (let y = Math.max(K, bb[1] - R); y < Math.min(h - K, bb[3] + R); y++) for (let x = Math.max(K, bb[0] - R); x < Math.min(w - K, bb[2] + R); x++) {
    const i = y * w + x
    if (hole[i] || hole[i + K] || hole[i + K * w] || hole[i - K] || hole[i - K * w]) continue
    sx += Math.abs(l(i + K) - l(i - K)); sy += Math.abs(l(i + K * w) - l(i - K * w)); n++
  }
  return n ? { gx: sx / n, gy: sy / n } : { gx: 0, gy: 0 }
}

/**
 * Stripes / hoops: every run of hole is filled by carrying the line that arrives at one end over to the other, along the slope that
 * makes the two ends match best (a stripe that tapers or leans keeps doing so, and stays a straight edge). `vertical`: runs go down the columns.
 */
function lineFill(a: Lv, vertical: boolean, bb: Rect): void {
  const { d } = a
  const rs = runs(a, vertical, bb).map((r) => ({ r, e: ends(a, r, vertical), u: vertical ? r.i0 % a.w : (r.i0 / a.w) | 0 })).filter((x): x is { r: { i0: number; step: number; len: number }; e: [number[], number[]]; u: number } => !!x.e)
  if (!rs.length) return
  const u0 = vertical ? bb[0] : bb[1], n = (vertical ? bb[2] : bb[3]) - u0
  // the line colours at each end, by line (the first run of the line)
  const E0: (number[] | null)[] = Array(n).fill(null), E1: (number[] | null)[] = Array(n).fill(null), LEN = Array(n).fill(0)
  for (const x of rs) if (!E0[x.u - u0]) { E0[x.u - u0] = x.e[0]; E1[x.u - u0] = x.e[1]; LEN[x.u - u0] = x.r.len }
  const at = (E: (number[] | null)[], u: number): number[] | null => {
    const i = Math.min(n - 1, Math.max(0, Math.floor(u))), f = u - Math.floor(u)
    const p = E[i] ?? null, q = E[Math.min(n - 1, i + 1)] ?? p
    if (!p) return null
    return p.map((v, c) => v * (1 - f) + (q ?? p)[c] * f)
  }
  // slope (px across per px along) that makes the end at one side match the other
  let best = 0, bestErr = Infinity
  for (let k = -40; k <= 40; k++) {
    const rho = k / 100
    let err = 0, cnt = 0
    for (let i = 0; i < n; i++) {
      const p = E0[i]
      if (!p || !LEN[i]) continue
      const q = at(E1, i + rho * LEN[i])
      if (!q) { err += 600; cnt++; continue }
      err += Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]); cnt++
    }
    if (cnt && err / cnt < bestErr - 1e-6) { bestErr = err / cnt; best = rho }
  }
  for (const x of rs) {
    const s = best * x.r.len, ui = x.u - u0
    for (let t = 0; t < x.r.len; t++) {
      const f = (t + 1) / (x.r.len + 1)
      const p = at(E0, ui - s * f) ?? x.e[0], q = at(E1, ui - s * f + s) ?? x.e[1]
      const o = (x.r.i0 + t * x.r.step) * 4
      for (let c = 0; c < 4; c++) d[o + c] = p[c] * (1 - f) + q[c] * f
    }
  }
}

/** A part to fill: its bounding box in texture px and, for a lasso selection, the outline (the box alone is a rectangle). */
export interface Shape { x0: number; y0: number; x1: number; y1: number; pts?: [number, number][] }

/** Groups of shapes whose boxes touch or overlap: each group is filled as one hole, so a neighbour's logo never leaks into the fill. */
export function clusterRects<T extends Shape>(shapes: T[]): T[][] {
  const g = shapes.map((_, i) => i)
  const find = (i: number): number => (g[i] === i ? i : (g[i] = find(g[i])))
  const gap = 4
  for (let i = 0; i < shapes.length; i++) for (let j = i + 1; j < shapes.length; j++) {
    const a = shapes[i], b = shapes[j]
    if (a.x0 - gap < b.x1 && b.x0 - gap < a.x1 && a.y0 - gap < b.y1 && b.y0 - gap < a.y1) g[find(j)] = find(i)
  }
  const out = new Map<number, T[]>()
  shapes.forEach((r, i) => { const k = find(i); out.set(k, [...(out.get(k) ?? []), r]) })
  return [...out.values()]
}

/** Fills the shapes of one group of `g` (a W×H canvas) from the pixels around them; returns what it wrote. */
export function inpaintRects(g: OffscreenCanvasRenderingContext2D, shapes: Shape[], W: number, H: number): { x: number; y: number; img: ImageData } | null {
  const rs = shapes.map((r) => ({ ...r, x0: Math.max(0, Math.round(r.x0)), y0: Math.max(0, Math.round(r.y0)), x1: Math.min(W, Math.round(r.x1)), y1: Math.min(H, Math.round(r.y1)) })).filter((r) => r.x1 - r.x0 > 2 && r.y1 - r.y0 > 2)
  if (!rs.length) return null
  const rx0 = Math.min(...rs.map((r) => r.x0)), ry0 = Math.min(...rs.map((r) => r.y0)), rx1 = Math.max(...rs.map((r) => r.x1)), ry1 = Math.max(...rs.map((r) => r.y1))
  const rw = rx1 - rx0, rh = ry1 - ry0
  const m = Math.max(40, Math.round(Math.max(rw, rh) * 0.8))
  const cx0 = Math.max(0, rx0 - m), cy0 = Math.max(0, ry0 - m), cx1 = Math.min(W, rx1 + m), cy1 = Math.min(H, ry1 + m)
  const cw = cx1 - cx0, ch = cy1 - cy0
  const img = g.getImageData(cx0, cy0, cw, ch)
  const hole = new Uint8Array(cw * ch)
  // rectangles are marked directly, lasso outlines are drawn into a scratch canvas and read back
  const lasso = rs.filter((r) => r.pts && r.pts.length > 2)
  const sc = lasso.length ? new OffscreenCanvas(cw, ch) : null
  const sg = sc?.getContext('2d', { willReadFrequently: true }) ?? null
  if (sg) { sg.fillStyle = '#fff'; for (const r of lasso) { sg.beginPath(); r.pts!.forEach(([x, y], i) => (i ? sg.lineTo(x - cx0, y - cy0) : sg.moveTo(x - cx0, y - cy0))); sg.closePath(); sg.fill() } }
  for (const r of rs) if (!(r.pts && r.pts.length > 2)) for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) hole[(y - cy0) * cw + x - cx0] = 1
  if (sg) { const m4 = sg.getImageData(0, 0, cw, ch).data; for (let i = 0; i < cw * ch; i++) if (m4[i * 4 + 3] > 127) hole[i] = 1 }
  const rnd = mulberry(rx0 * 73856093 ^ ry0 * 19349663 ^ rw * 83492791 ^ rh * 2654435761)
  // stripes or hoops: when the picture around the hole is made of straight lines, they are carried through it (lineFill) so they stay
  // straight and no blobs appear; any other picture gets the patch fill
  const a0: Lv = { w: cw, h: ch, d: img.data, hole }
  const bb: Rect = [rx0 - cx0, ry0 - cy0, rx1 - cx0, ry1 - cy0]
  const dV = edgeDiff(a0, true, bb), dH = edgeDiff(a0, false, bb)
  // which way the lines run is read from the picture around the hole: stripes change a lot across them and (almost) not along them
  const { gx, gy } = grads(a0, bb)
  const flat = gx + gy < 12
  const axis: 0 | 1 | 2 = flat ? (Math.min(dV, dH) <= 24 ? (dV <= dH ? 1 : 2) : 0) : gy * 2 <= gx && dV < Infinity ? 1 : gx * 2 <= gy && dH < Infinity ? 2 : 0
  if (axis) {
    lineFill(a0, axis === 1, bb)
    g.putImageData(img, cx0, cy0)
    return { x: cx0, y: cy0, img }
  }
  const levels: Lv[] = [a0]
  for (let big = Math.max(rw, rh); big > 40 && Math.min(levels[levels.length - 1].w, levels[levels.length - 1].h) > 64; big /= 2) levels.push(down(levels[levels.length - 1]))
  const top = levels.length - 1
  peel(levels[top])
  refine(levels[top], 6, 3, rnd)
  for (let k = top - 1; k >= 0; k--) {
    const f = levels[k], c = levels[k + 1]
    for (let y = 0; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const i = y * f.w + x
      if (!f.hole[i]) continue
      const j = Math.min(c.h - 1, y >> 1) * c.w + Math.min(c.w - 1, x >> 1)
      f.d[i * 4] = c.d[j * 4]; f.d[i * 4 + 1] = c.d[j * 4 + 1]; f.d[i * 4 + 2] = c.d[j * 4 + 2]; f.d[i * 4 + 3] = c.d[j * 4 + 3]
    }
    refine(f, k === 0 ? 3 : 4, k === 0 ? 2 : 3, rnd)
  }
  g.putImageData(img, cx0, cy0)
  return { x: cx0, y: cy0, img }
}
