/**
 * Kit models from the CometKITpreviewer template (converted to GLB, see public/models/models.json). Same UV layout as
 * the game: shirt normal/tight (in/out), short/long sleeves (normal/Kappa, with/without captain armband), PC collars
 * 1–133, shorts body + side panel 1–16, socks.
 */
import * as THREE from 'three'

export interface CometEntry { name: string; file: string; smooth: string | null; kind: string; id: number | null; tris: number }

let index: Promise<CometEntry[] | null> | null = null
export function cometIndex(): Promise<CometEntry[] | null> {
  index ??= fetch('/models/models.json').then((r) => (r.ok ? r.json() : null)).catch(() => null)
  return index
}

const geoCache = new Map<string, Promise<THREE.BufferGeometry | null>>()

/** Minimal GLB reader for our own exports: POSITION, NORMAL, TEXCOORD_0 + indices. */
export function loadGlb(file: string): Promise<THREE.BufferGeometry | null> {
  let p = geoCache.get(file)
  if (!p) {
    p = fetch('/models/' + file).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => {
      if (!b) return null
      const dv = new DataView(b)
      const jl = dv.getUint32(12, true)
      const j = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 20, jl)))
      const bin = 20 + jl + 8
      const acc = (i: number): Float32Array | Uint16Array | Uint32Array => {
        const a = j.accessors[i], v = j.bufferViews[a.bufferView]
        const n = a.count * ({ VEC3: 3, VEC2: 2, SCALAR: 1 } as Record<string, number>)[a.type]
        const off = bin + (v.byteOffset ?? 0)
        if (a.componentType === 5126) return new Float32Array(b.slice(off, off + n * 4))
        if (a.componentType === 5123) return new Uint16Array(b.slice(off, off + n * 2))
        return new Uint32Array(b.slice(off, off + n * 4))
      }
      const prim = j.meshes[0].primitives[0]
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.BufferAttribute(acc(prim.attributes.POSITION), 3))
      g.setAttribute('normal', new THREE.BufferAttribute(acc(prim.attributes.NORMAL), 3))
      g.setAttribute('uv', new THREE.BufferAttribute(acc(prim.attributes.TEXCOORD_0), 2))
      g.setIndex(new THREE.BufferAttribute(acc(prim.indices), 1))
      return g
    }).catch(() => null)
    geoCache.set(file, p)
  }
  return p
}

/** The collar model file used for a collar id (the requested one, or the nearest the template has) and its UV box. */
export async function collarModel(id: number): Promise<{ file: string; box: [number, number, number, number] } | null> {
  const idx = await cometIndex()
  if (!idx) return null
  const cs = idx.filter((e) => e.kind === 'collar_pc' && e.id != null)
  if (!cs.length) return null
  const e = cs.reduce((best, c) => (Math.abs(c.id! - id) < Math.abs(best.id! - id) ? c : best), cs[0])
  return { file: e.file, box: (e as unknown as { uvBox: [number, number, number, number] }).uvBox }
}

const fitted = new Map<string, Promise<THREE.BufferGeometry | null>>()
/**
 * The collar model for the 3D view with its chest part (flaps / lining, UV y < 1860) re-mapped: each of those
 * vertices samples the shirt texel straight behind it. The 2D texture stays exactly as the game uses it; only the
 * preview model is adjusted so the flaps show the shirt design where they sit.
 */
export function collarFitted(collarFile: string, shirtFile: string): Promise<THREE.BufferGeometry | null> {
  const key = collarFile + '|' + shirtFile
  let p = fitted.get(key)
  if (!p) {
    p = Promise.all([loadGlb(collarFile), loadGlb(shirtFile)]).then(([cg, sg]) => {
      if (!cg || !sg) return null
      const cp = cg.getAttribute('position').array as Float32Array, cu = cg.getAttribute('uv').array as Float32Array
      const sp = sg.getAttribute('position').array as Float32Array, su = sg.getAttribute('uv').array as Float32Array, si = sg.getIndex()!.array
      // shirt triangles near the neck only
      const tris: number[] = []
      for (let t = 0; t < si.length; t += 3) { const y = sp[si[t] * 3 + 1]; if (y > 1.25) tris.push(t) }
      const sub = (a: number[], b: number[]): number[] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
      const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
      const P = (arr: Float32Array, i: number): number[] => [arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]]
      // closest point on a triangle → barycentric (Ericson, Real-Time Collision Detection)
      const closest = (p: number[], a: number[], b: number[], c: number[]): [number, number, number, number] => {
        const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a)
        const d1 = dot(ab, ap), d2 = dot(ac, ap)
        let u: number, v: number, w: number
        if (d1 <= 0 && d2 <= 0) { u = 1; v = 0; w = 0 } else {
          const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp)
          if (d3 >= 0 && d4 <= d3) { u = 0; v = 1; w = 0 } else {
            const vc = d1 * d4 - d3 * d2
            if (vc <= 0 && d1 >= 0 && d3 <= 0) { const t = d1 / (d1 - d3); u = 1 - t; v = t; w = 0 } else {
              const cp2 = sub(p, c), d5 = dot(ab, cp2), d6 = dot(ac, cp2)
              if (d6 >= 0 && d5 <= d6) { u = 0; v = 0; w = 1 } else {
                const vb = d5 * d2 - d1 * d6
                if (vb <= 0 && d2 >= 0 && d6 <= 0) { const t = d2 / (d2 - d6); u = 1 - t; v = 0; w = t } else {
                  const va = d3 * d6 - d5 * d4
                  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const t = (d4 - d3) / (d4 - d3 + (d5 - d6)); u = 0; v = 1 - t; w = t } else {
                    const den = 1 / (va + vb + vc); v = vb * den; w = vc * den; u = 1 - v - w
                  }
                }
              }
            }
          }
        }
        const q = [a[0] * u + b[0] * v + c[0] * w, a[1] * u + b[1] * v + c[1] * w, a[2] * u + b[2] * v + c[2] * w]
        const d = sub(p, q)
        return [dot(d, d), u, v, w]
      }
      // a smooth (linear) map position → shirt UV fitted on the shirt's own front / back around the neck: it also
      // covers the neck opening, where there is no shirt behind the flaps to project onto
      const fit = (side: number): ((x: number, y: number) => [number, number]) | null => {
        let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0, syy = 0, su0 = 0, sv0 = 0, sxu = 0, syu = 0, sxv = 0, syv = 0
        for (let i = 0; i < sp.length / 3; i++) {
          const x = sp[i * 3], y = sp[i * 3 + 1], z = sp[i * 3 + 2]
          if (z * side <= 0.02 || y < 1.2 || Math.abs(x) > 0.16) continue
          const u = su[i * 2], v = su[i * 2 + 1]
          if (v * 2048 > 1860 || u * 2048 < 704 || u * 2048 > 1344) continue // torso texels only
          n++; sx += x; sy += y; sxx += x * x; sxy += x * y; syy += y * y; su0 += u; sv0 += v; sxu += x * u; syu += y * u; sxv += x * v; syv += y * v
        }
        if (n < 6) return null
        // normal equations for [a b c]·[x y 1]
        const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]]
        const solve = (r: number[]): number[] => {
          const det = (m: number[][]): number => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0])
          const D = det(M)
          return [0, 1, 2].map((k) => det(M.map((row, i) => row.map((v, j) => (j === k ? r[i] : v)))) / D)
        }
        const A = solve([sxu, syu, su0]), B = solve([sxv, syv, sv0])
        return (x, y) => [A[0] * x + A[1] * y + A[2], B[0] * x + B[1] * y + B[2]]
      }
      const front = fit(1), back = fit(-1)
      const lookup = (vi: number): [number, number] => {
        const p = P(cp, vi)
        const f = p[2] >= 0 ? front : back
        if (f) return f(p[0], p[1])
        let best = Infinity, out: [number, number] = [cu[vi * 2], cu[vi * 2 + 1]]
        for (const t of tris) {
          const i0 = si[t], i1 = si[t + 1], i2 = si[t + 2]
          const [d, u, v, w] = closest(p, P(sp, i0), P(sp, i1), P(sp, i2))
          if (d < best) { best = d; out = [su[i0 * 2] * u + su[i1 * 2] * v + su[i2 * 2] * w, su[i0 * 2 + 1] * u + su[i1 * 2 + 1] * v + su[i2 * 2 + 1] * w] }
        }
        return out
      }
      const g = cg.clone()
      const uvs = new Float32Array(cu)
      for (let vi = 0; vi < uvs.length / 2; vi++) {
        if (cu[vi * 2 + 1] * 2048 >= 1860) continue
        const [u, v] = lookup(vi)
        uvs[vi * 2] = u; uvs[vi * 2 + 1] = v
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
      return g
    }).catch(() => null)
    fitted.set(key, p)
  }
  return p
}

/**
 * The game's collar models carry a "cap": a fan of long triangles from the V-neck's tip across the neck opening (all
 * textured with one texel row of the back-collar strip, so it carries no design). In 3D it showed as a filled disc inside
 * the collar; without it the neck is open and the inner side of the band still shows. Cached meshes are never changed.
 */
export function openCollar<T extends { positions: Float32Array; indices: ArrayLike<number> }>(m: T): T {
  const P = m.positions, I = m.indices, key = (i: number): string => P[i * 3].toFixed(3) + ',' + P[i * 3 + 1].toFixed(3) + ',' + P[i * 3 + 2].toFixed(3)
  const long: boolean[] = []
  const hub = new Map<string, number>()
  for (let t = 0; t < I.length; t += 3) {
    let mx = 0
    for (let k = 0; k < 3; k++) { const a = I[t + k], b = I[t + (k + 1) % 3]; mx = Math.max(mx, Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 1] - P[b * 3 + 1], P[a * 3 + 2] - P[b * 3 + 2])) }
    long.push(mx > 0.07)
    if (mx > 0.07) for (let k = 0; k < 3; k++) { const h = key(I[t + k]); hub.set(h, (hub.get(h) ?? 0) + 1) }
  }
  let tip = '', n = 0
  for (const [h, c] of hub) if (c > n) { tip = h; n = c }
  if (n < 8) return m // no fan in this collar
  const keep: number[] = []
  for (let t = 0; t < I.length; t += 3) {
    if (long[t / 3] || key(I[t]) === tip || key(I[t + 1]) === tip || key(I[t + 2]) === tip) continue
    keep.push(I[t], I[t + 1], I[t + 2])
  }
  return { ...m, indices: new Uint16Array(keep) }
}

const shortsFits = new Map<string, Promise<THREE.BufferGeometry | null>>()
/**
 * Shorts body + leg-end piece (MESH_pants_NNN) overlap in a ~3 cm band: both edges showed as a line on the thigh.
 * For the 3D view: the body loses the triangles hidden under the leg piece, and the leg piece's upper vertices are
 * placed on the body surface, and the two are returned as ONE mesh with the crease at the seam rounded off. The texture is not touched.
 */
export function shortsFitted(bodyFile: string, hemFile: string): Promise<THREE.BufferGeometry | null> {
  const key = bodyFile + '|' + hemFile
  let p = shortsFits.get(key)
  if (!p) {
    p = Promise.all([loadGlb(bodyFile), loadGlb(hemFile)]).then(([bg, hg]) => {
      if (!bg || !hg) return null
      const hp = hg.getAttribute('position').array as Float32Array
      let top = -Infinity
      for (let i = 1; i < hp.length; i += 3) top = Math.max(top, hp[i])
      // the body's lower rim hangs over the leg piece and showed as a step: every body vertex below the leg piece's
      // top edge is pushed just inside the leg piece's surface, so the leg piece covers it (nothing is cut)
      const hi = hg.getIndex()!.array
      const tris: number[] = []
      for (let t = 0; t < hi.length; t += 3) tris.push(t)
      const H = (i: number): number[] => [hp[i * 3], hp[i * 3 + 1], hp[i * 3 + 2]]
      const sub = (a: number[], b: number[]): number[] => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
      const dot = (a: number[], b: number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
      const closest = (p: number[], a: number[], b: number[], c: number[]): number[] => {
        const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a)
        const d00 = dot(ab, ab), d01 = dot(ab, ac), d11 = dot(ac, ac), d20 = dot(ap, ab), d21 = dot(ap, ac)
        const den = d00 * d11 - d01 * d01 || 1e-12
        let v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den
        if (v < 0) v = 0
        if (w < 0) w = 0
        if (v + w > 1) { const k = v + w; v /= k; w /= k }
        return [a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w]
      }
      const bp = bg.getAttribute('position').array as Float32Array
      const body = bg
      // the leg piece's upper band eases onto the body's original surface, so its top edge is level with the body
      const B = (i: number): number[] => [bp[i * 3], bp[i * 3 + 1], bp[i * 3 + 2]]
      const bi = bg.getIndex()!.array
      const btris: number[] = []
      for (let t = 0; t < bi.length; t += 3) { const y = bp[bi[t] * 3 + 1]; if (y > top - 0.06 && y < top + 0.05) btris.push(t) }
      const np = new Float32Array(hp), band = 0.03
      for (let i = 0; i < np.length / 3; i++) {
        const p = [np[i * 3], np[i * 3 + 1], np[i * 3 + 2]]
        const wgt = Math.max(0, Math.min(1, (p[1] - (top - band)) / band))
        if (wgt <= 0) continue
        let best = Infinity, q = p
        for (const t of btris) {
          const c = closest(p, B(bi[t]), B(bi[t + 1]), B(bi[t + 2]))
          const d = dot(sub(p, c), sub(p, c))
          if (d < best) { best = d; q = c }
        }
        if (best > 0.0064) continue
        const e = wgt * wgt * (3 - 2 * wgt)
        np[i * 3] = p[0] + (q[0] - p[0]) * e; np[i * 3 + 2] = p[2] + (q[2] - p[2]) * e
      }
      // seam: the leg piece's top edge is put exactly on the body's lower rim (the body is subdivided, the leg piece is
      // not, so the two rims differed by a few mm and let the background or the shirt show through as a thin slit)
      const edgeCount = (idx: ArrayLike<number>, P: Float32Array): Map<string, [number, number, number]> => {
        const k = (i: number): string => P[i * 3].toFixed(4) + ',' + P[i * 3 + 1].toFixed(4) + ',' + P[i * 3 + 2].toFixed(4)
        const m = new Map<string, [number, number, number]>()
        for (let t = 0; t < idx.length; t += 3) for (const [a, b] of [[idx[t], idx[t + 1]], [idx[t + 1], idx[t + 2]], [idx[t + 2], idx[t]]]) {
          const ka = k(a), kb = k(b), key = ka < kb ? ka + '|' + kb : kb + '|' + ka, e = m.get(key)
          if (e) e[2]++; else m.set(key, [a, b, 1])
        }
        return m
      }
      const rim: [number[], number[]][] = []
      for (const [a, b, n] of edgeCount(bi, bp).values()) if (n === 1 && bp[a * 3 + 1] < top + 0.05 && bp[b * 3 + 1] < top + 0.05) rim.push([B(a), B(b)])
      const ringPos = new Map<string, number[]>() // hem top ring position → snapped position (all UV-split copies together)
      const posKey = (i: number): string => hp[i * 3].toFixed(4) + ',' + hp[i * 3 + 1].toFixed(4) + ',' + hp[i * 3 + 2].toFixed(4)
      for (const [a, b, n] of edgeCount(hi, hp).values()) {
        if (n !== 1) continue
        for (const v of [a, b]) {
          if (hp[v * 3 + 1] < top - 0.03 || ringPos.has(posKey(v))) continue
          let best = 0.03 * 0.03, q: number[] | null = null
          // onto the nearest rim VERTEX (not a point along a rim edge): the leg piece's ring is then a subset of the body's
          // rim, and mergeShorts splits the leg piece's top triangles at the other rim vertices (no T-junctions)
          for (const [s] of rim) {
            const d = dot(sub(H(v), s), sub(H(v), s))
            if (d < best) { best = d; q = s }
          }
          if (q) ringPos.set(posKey(v), q)
        }
      }
      const axis = (side: number): [number, number] => {
        let n = 0, x = 0, z = 0
        for (const [s] of rim) if (s[0] * side > 0) { n++; x += s[0]; z += s[2] }
        return [x / (n || 1), z / (n || 1)]
      }
      const axes = [axis(1), axis(-1)]
      for (let i = 0; i < np.length / 3; i++) {
        const q = ringPos.get(posKey(i))
        if (!q) continue
        np[i * 3] = q[0]; np[i * 3 + 1] = q[1]; np[i * 3 + 2] = q[2]
      }
      const hem = hg.clone()
      hem.setAttribute('position', new THREE.BufferAttribute(np, 3))
      const hemRing: number[] = []
      for (let i = 0; i < np.length / 3; i++) if (ringPos.has(posKey(i))) hemRing.push(i)
      return mergeShorts(body, hem, axes, hemRing)
    }).catch(() => null)
    shortsFits.set(key, p)
  }
  return p
}

/**
 * Body + leg piece as a single mesh: one buffer, the seam made conforming (below) and the normals shared across it, so
 * each leg is one continuous surface. UVs are never touched.
 */
function mergeShorts(a: THREE.BufferGeometry, b: THREE.BufferGeometry, axes: [number, number][], hemRing: number[]): THREE.BufferGeometry {
  const F = (g: THREE.BufferGeometry, n: string): Float32Array => g.getAttribute(n).array as Float32Array
  const na = F(a, 'position').length / 3
  const nv = na + F(b, 'position').length / 3
  const cat = (n: string, k: number): Float32Array => { const o = new Float32Array(nv * k); o.set(F(a, n)); o.set(F(b, n), na * k); return o }
  const pos = cat('position', 3), nor = cat('normal', 3), uv = cat('uv', 2)
  const ia = a.getIndex()!.array, ib = b.getIndex()!.array
  const tri: number[] = Array.from(ia)
  // one surface per leg: the leg piece's top ring sits on body rim vertices; each of its top triangles is split at the
  // body rim vertices that lie between its two ring corners, so both pieces share every vertex along the seam (no
  // T-junction, no gap, no sliver). The split uses the body's own vertices (same UVs: the layout is continuous there).
  const pk = (i: number): string => Math.round(pos[i * 3] * 20000) + ',' + Math.round(pos[i * 3 + 1] * 20000) + ',' + Math.round(pos[i * 3 + 2] * 20000)
  const ringK = new Set(hemRing.map((i) => pk(i + na)))
  const rimA: number[][] = [[], []]
  {
    const cnt = new Map<string, [number, number, number]>(), seen = new Set<string>()
    for (let t = 0; t < ia.length; t += 3) for (const [p, q] of [[ia[t], ia[t + 1]], [ia[t + 1], ia[t + 2]], [ia[t + 2], ia[t]]]) {
      const k1 = pk(p), k2 = pk(q), k = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1, e = cnt.get(k)
      if (e) e[2]++; else cnt.set(k, [p, q, 1])
    }
    const lowY = Math.max(...hemRing.map((i) => pos[(i + na) * 3 + 1]), -Infinity) + 0.03
    for (const [p, q, n] of cnt.values()) if (n === 1 && pos[p * 3 + 1] < lowY && pos[q * 3 + 1] < lowY) for (const v of [p, q]) { const k = pk(v); if (!seen.has(k)) { seen.add(k); rimA[pos[v * 3] > 0 ? 0 : 1].push(v) } }
  }
  const wrap = (d: number): number => Math.atan2(Math.sin(d), Math.cos(d))
  const th = (i: number, s: number): number => Math.atan2(pos[i * 3 + 2] - axes[s][1], pos[i * 3] - axes[s][0])
  for (let t = 0; t < ib.length; t += 3) {
    const v = [ib[t] + na, ib[t + 1] + na, ib[t + 2] + na]
    let done = false
    for (let e = 0; e < 3 && !done; e++) {
      const x = v[e], y = v[(e + 1) % 3], w = v[(e + 2) % 3]
      if (!ringK.has(pk(x)) || !ringK.has(pk(y)) || pk(x) === pk(y)) continue
      const s = pos[x * 3] > 0 ? 0 : 1, t0 = th(x, s), d = wrap(th(y, s) - t0)
      if (Math.abs(d) > 1) continue
      const mid = rimA[s].map((a) => ({ a, f: wrap(th(a, s) - t0) / d })).filter((m) => m.f > 1e-6 && m.f < 1 - 1e-6 && pk(m.a) !== pk(x) && pk(m.a) !== pk(y)).sort((p, q) => p.f - q.f)
      if (!mid.length) continue
      const chain = [x, ...mid.map((m) => m.a), y]
      for (let k = 0; k + 1 < chain.length; k++) tri.push(chain[k], chain[k + 1], w)
      done = true
    }
    if (!done) tri.push(v[0], v[1], v[2])
  }
  const idx = new Uint32Array(tri)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  g.setIndex(new THREE.BufferAttribute(idx, 1))
  return smoothNormals(g)
}

/**
 * Normals from the faces, shared by every vertex at the same spot (UV splits and the body / leg piece / strip copies
 * alike), so each leg shades as one surface with no line where the pieces meet.
 */
function smoothNormals(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const P = g.getAttribute('position').array as Float32Array, I = g.getIndex()!.array, n = P.length / 3
  const key = (i: number): string => Math.round(P[i * 3] * 2000) + ',' + Math.round(P[i * 3 + 1] * 2000) + ',' + Math.round(P[i * 3 + 2] * 2000)
  const id = new Map<string, number>(), of = new Int32Array(n)
  for (let i = 0; i < n; i++) { const k = key(i); let v = id.get(k); if (v === undefined) { v = id.size; id.set(k, v) } of[i] = v }
  const acc = new Float64Array(id.size * 3)
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx // area-weighted
    for (const v of [I[t], I[t + 1], I[t + 2]]) { const o = of[v] * 3; acc[o] += nx; acc[o + 1] += ny; acc[o + 2] += nz }
  }
  const N = g.getAttribute('normal').array as Float32Array
  for (let i = 0; i < n; i++) {
    const o = of[i] * 3, l = Math.hypot(acc[o], acc[o + 1], acc[o + 2]) || 1
    N[i * 3] = acc[o] / l; N[i * 3 + 1] = acc[o + 1] / l; N[i * 3 + 2] = acc[o + 2] / l
  }
  return g
}

export interface CometOptions {
  tucked: boolean
  tight: boolean
  long: boolean
  kappa: boolean
  captain: boolean
  collar: number
  shortsModel: number
}

const pad3 = (n: number): string => String(n).padStart(3, '0')

/** GLB files (subdivided where available) for a kit configuration. */
export async function cometFiles(o: CometOptions): Promise<string[] | null> {
  const idx = await cometIndex()
  if (!idx) return null
  const byFile = new Map(idx.map((e) => [e.file, e]))
  const pick = (base: string): string | null => {
    const e = byFile.get(base + '.glb')
    return e ? e.smooth ?? e.file : null
  }
  const shirt = pick(`shirt_${o.tucked ? 'in' : 'out'}${o.tight ? '_tight' : ''}`)
  const cap = o.captain
  const sleeve = o.tight
    ? o.long
      ? (o.kappa ? (cap ? '4_long_kappa_with_captin' : '3_long_kappa') : cap ? '2_long_with_captin' : '1_long')
      : (o.kappa ? (cap ? '4_short_kappa_with_captin' : '3_short_kappa') : cap ? '2_short_with_captin' : '1_short')
    : o.long
      ? (o.kappa ? (cap ? '8_long_sleeve_kappa_with_captin' : '7_long_sleeve_kappa') : cap ? '6_long_sleeve_with_captin' : '5_long_sleeve')
      : (o.kappa ? (cap ? '4_short_sleeve_kappa_with_captin' : '3_short_sleeve_kappa') : cap ? '2_short_sleeve_with_captin' : '1_short_sleeve')
  // collar: the requested PC collar, or the nearest one the template has
  const collars = idx.filter((e) => e.kind === 'collar_pc' && e.id != null).map((e) => e.id!).sort((a, b) => a - b)
  const cid = collars.includes(o.collar) ? o.collar : collars.reduce((best, c) => (Math.abs(c - o.collar) < Math.abs(best - o.collar) ? c : best), collars[0] ?? 1)
  const shorts = pick(o.tucked ? '1_pants_in_sub' : o.tight ? '3_pants_out_tight' : '2_pants_out_sub')
  const sm = Math.max(1, Math.min(16, o.shortsModel || 1))
  return [shirt, pick(sleeve), `mesh_collar_${pad3(cid)}.glb`, shorts, `mesh_pants_${pad3(sm)}.glb`, pick('socks_long')].filter((f): f is string => !!f)
}

const islandCache = new Map<string, Promise<OffscreenCanvas | null>>()

/**
 * Where the current models actually sample the 2048² texture: every UV triangle filled white (slightly grown so
 * neighbouring triangles never leave cracks). Everything else is texture the kit never shows.
 */
export function uvIslands(o: CometOptions): Promise<OffscreenCanvas | null> {
  // the texture is the same with or without the captain's armband and with short or long sleeves:
  // show the islands of every variant so toggling them in the 3D view never changes the 2D view
  const key = JSON.stringify({ ...o, long: null, captain: null })
  let p = islandCache.get(key)
  if (!p) {
    p = (async () => {
      const variants = await Promise.all([false, true].map((long) => cometFiles({ ...o, long, captain: true })))
      if (!variants[0] || !variants[1]) return null
      const files = [...new Set([...variants[0], ...variants[1]])]
      // the base meshes have the same islands as the subdivided ones, with far fewer triangles
      const base = files.map((f) => f.replace(/_sd\.glb$/, '.glb'))
      const geos = await Promise.all(base.map(loadGlb))
      if (!geos.some(Boolean)) return null
      const c = new OffscreenCanvas(2048, 2048), g = c.getContext('2d')!
      g.fillStyle = g.strokeStyle = '#fff'
      g.lineWidth = 3
      g.lineJoin = 'round'
      for (const geo of geos) {
        if (!geo) continue
        const uv = geo.getAttribute('uv').array as Float32Array, idx = geo.getIndex()!.array
        g.beginPath()
        for (let t = 0; t < idx.length; t += 3) {
          const a = idx[t] * 2, b = idx[t + 1] * 2, d = idx[t + 2] * 2
          g.moveTo(uv[a] * 2048, uv[a + 1] * 2048); g.lineTo(uv[b] * 2048, uv[b + 1] * 2048); g.lineTo(uv[d] * 2048, uv[d + 1] * 2048); g.closePath()
        }
        g.fill(); g.stroke()
      }
      return c
    })().catch(() => null)
    islandCache.set(key, p)
  }
  return p
}
