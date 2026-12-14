/** The 3D model's mesh laid out in the texture (UV wireframe): shirt, both sleeves, collar, shorts, socks. */
import { S } from './uv'
import { loadGlb, collarModel } from '../three/comet'

const cache = new Map<string, Promise<OffscreenCanvas>>()
const SOCKS = 'Asset/model/character/#Win/common_package_fpk/Assets/pes16/model/character/common/socks_long.fmdl'

export function uvWireframe(collar: number, shortsModel: number): Promise<OffscreenCanvas> {
  const key = collar + ':' + shortsModel
  let p = cache.get(key)
  if (!p) { p = build(collar, shortsModel); cache.set(key, p) }
  return p
}

async function build(collar: number, shortsModel: number): Promise<OffscreenCanvas> {
  const names = [
    'nocloth/#Win/shirt_out.fmdl', 'nocloth/#Win/sleeve_short_001.fmdl', 'nocloth/#Win/sleeve_long_001.fmdl',
    `nocloth/#Win/collar_${String(collar).padStart(3, '0')}.fmdl`, `cloth/#Win/pants_${String(shortsModel).padStart(3, '0')}.fmdl`, SOCKS
  ]
  const c = new OffscreenCanvas(S, S), g = c.getContext('2d')!
  g.strokeStyle = '#ffffff'; g.lineWidth = 1.2; g.lineJoin = 'round'
  const seen = new Set<number>()
  let drew = 0
  const drawEdges = (ix: ArrayLike<number>, uv: ArrayLike<number>): void => {
    g.beginPath()
    for (let i = 0; i + 2 < ix.length; i += 3) {
      const a = ix[i], b = ix[i + 1], d = ix[i + 2]
      for (const [p, q] of [[a, b], [b, d], [d, a]]) {
        const k = Math.min(p, q) * 70000 + Math.max(p, q)
        if (seen.has(k)) continue
        seen.add(k)
        g.moveTo(uv[p * 2] * S, uv[p * 2 + 1] * S); g.lineTo(uv[q * 2] * S, uv[q * 2 + 1] * S)
      }
    }
    g.stroke()
    seen.clear()
    drew++
  }
  for (const n of names) {
    const meshes = await window.kc.readModel(n).catch(() => [])
    for (const m of meshes) drawEdges(m.indices, m.uvs)
  }
  if (!drew) {
    const cm = await collarModel(collar)
    const sm = Math.max(1, Math.min(16, shortsModel || 1))
    const glbs = ['shirt_out.glb', '1_short_sleeve.glb', '5_long_sleeve.glb', cm?.file ?? 'mesh_collar_066.glb', '2_pants_out_sub.glb', `mesh_pants_${String(sm).padStart(3, '0')}.glb`, 'socks_long.glb']
    for (const f of glbs) {
      const geo = await loadGlb(f)
      if (!geo) continue
      const ix = geo.getIndex()?.array, uv = geo.getAttribute('uv')?.array
      if (ix && uv) drawEdges(ix, uv)
    }
  }
  return c
}
