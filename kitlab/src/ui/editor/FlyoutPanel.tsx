import { memo } from 'react'
import { fillMain } from '../../model/design'
import { TEMPLATES, applyTemplate } from '../../model/templates'
import { TORSO_PATTERNS } from '../../compositor/patterns'
import { FABRICS } from '../../compositor/fabric'
import { rgbaToCanvas } from '../../compositor/images'
import { findBoxes } from '../../compositor/numbers'
import { Flyout, PreviewGrid, type PreviewItem } from '../Picker'
import { kitPreview3d, templatePreview, patternPreview, collarPreview, shirtModelPreview, fabricPreview, numberSetPreview, cachedPreview } from '../../previews'
import { SHIRT_MODELS, PATTERN_LISTS, type Fly, COLLAR_SHAPES } from './consts'
import { stripLogos } from './helpers'
import type { TabCtx } from './ctx'
import type { NumberSet } from '@shared/ipc'
import type { KitDesign } from '../../model/design'
import { useApp } from '../../state'

export const FlyoutPanel = memo(function FlyoutPanel({ ctx, fly, collars, collarShape, setCollarShape, smallTex, collarKey, numberSets, numberGroups, nsQ, setNsQ, nsCat, setNsCat, favOnly, setFavOnly, favs, toggleFav, applyNumberSet, pvKit, PV, PVB }: {
  ctx: TabCtx; fly: Fly | null; collars: number[]; collarShape: string; setCollarShape: (s: string) => void
  smallTex: OffscreenCanvas | null; collarKey: string; numberSets: NumberSet[]; numberGroups: number[][]
  nsQ: string; setNsQ: (s: string) => void; nsCat: string; setNsCat: (s: string) => void; favOnly: boolean; setFavOnly: (v: boolean) => void; favs: string[]; toggleFav: (id: string) => void
  applyNumberSet: (id: string, target: 'both' | 'numbers' | 'name' | 'chest' | 'leg') => void
  pvKit: KitDesign; PV: string[]; PVB: string
}): JSX.Element | null {
  const { kit, assets, up, setFly, setLayer, setCfg } = ctx
  const teams = useApp((st) => st.teams)
  const F = kit.fills ?? {}
  let flyTitle = ''
  let flyExtra: JSX.Element | undefined
  let flyChips: JSX.Element | undefined
  let items: PreviewItem[] = []
  let value: string | undefined
  let pick: (id: string) => void = () => undefined
  const flyLayer = fly && 'layer' in fly ? kit.layers.find((l) => l.id === fly.layer) : undefined
  if (fly?.kind === 'template') {
    flyTitle = 'Templates completos'
    items = TEMPLATES.map((t) => ({ id: t.id, label: t.name, load: () => templatePreview(kit, t.id, assets) }))
    value = kit.templateId
    pick = (id) => up((k) => ({ ...applyTemplate(k, id, k.colors.shirt, k.colors.shirt2, k.colors.shirt3), logos: k.logos, numbers: k.numbers, fabrics: k.fabrics, armband: k.armband }))
  } else if (fly?.kind === 'pattern') {
    const part = fly.part
    const field = part === 'sleeves' ? 'sleevePattern' : part === 'shorts' ? 'shortsPattern' : 'socksPattern'
    flyTitle = { sleeves: 'Design das mangas', shorts: 'Design dos calções', socks: 'Design das meias' }[part]
    items = PATTERN_LISTS[part].map(([id, label]) => ({ id, label, load: () => kitPreview3d({ ...stripLogos(pvKit), [field]: { ...kit[field], id, color: PV[0], fill: undefined } }, assets, part === 'sleeves' ? 'torso' : part, 'pl:' + field + id + JSON.stringify([kit[field], PV, PVB])) }))
    value = kit[field].id
    pick = (id) => up((k) => ({ ...k, [field]: { ...k[field], id } }))
  } else if (fly?.kind === 'layerPattern' && flyLayer) {
    flyTitle = 'Designs'
    items = TORSO_PATTERNS.filter((t) => t[0] !== 'none').map(([id, label]) => ({ id, label, load: () => patternPreview({ ...kit, layers: [], torso: { id: 'none', color: flyLayer.color, count: flyLayer.count ?? 3, width: flyLayer.width ?? 40 } }, 'torso', id, assets) }))
    value = flyLayer.pattern
    pick = (id) => setLayer(flyLayer.id, (l) => ({ ...l, pattern: id }))
  } else if (fly?.kind === 'collar') {
    const every = collars.length ? collars : Array.from({ length: 130 }, (_, i) => i + 1)
    // categories by neckline (the rest under "Outras golas"); opening the screen shows one example of each
    const cats: [string, string, number[]][] = COLLAR_SHAPES.map(([k, n, ids]) => [k, n, ids.filter((x) => every.includes(x))] as [string, string, number[]])
    cats.push(['other', 'Outras golas', every.filter((n) => !COLLAR_SHAPES.some((c) => c[2].includes(n)))])
    const cat = cats.find((c) => c[0] === collarShape)
    const key = fly.winter ? 'WinterCollar' : 'Collar'
    const shown = Number(kit.config[key] ?? kit.config.Collar ?? 66)
    value = String(shown)
    // the normal collar drags the winter one along until they are set apart (WinterCollar is the collar of the long-sleeve version)
    pick = (id) => up((k) => ({ ...k, config: fly.winter ? { ...k.config, WinterCollar: Number(id) } : { ...k.config, Collar: Number(id), ...((k.config.WinterCollar ?? k.config.Collar) === k.config.Collar ? { WinterCollar: Number(id) } : {}) } }))
    if (cat) {
      flyTitle = `${cat[1]} (${cat[2].length})`
      items = cat[2].map((n) => ({ id: String(n), label: `Gola ${n}`, load: () => collarPreview(n, smallTex, collarKey) }))
      flyExtra = <button className="btn small" onClick={() => setCollarShape('')}>← Categorias</button>
    } else {
      flyTitle = `Golas — ${cats.length} categorias`
      items = cats.filter((c) => c[2].length).map((c) => ({ id: 'cat:' + c[0], label: `${c[1]} (${c[2].length})`, load: () => collarPreview(c[2].includes(shown) ? shown : c[2][0], smallTex, collarKey) }))
      value = 'cat:' + (cats.find((c) => c[2].includes(shown))?.[0] ?? '')
      pick = (id) => setCollarShape(id.slice(4))
    }
  } else if (fly?.kind === 'shirtModel') {
    flyTitle = 'Modelo da camisola'
    items = SHIRT_MODELS.map(([n, label]) => ({ id: String(n), label, load: () => shirtModelPreview(n, fillMain(F.shirt, kit.colors.shirt)) }))
    value = String(kit.config.ShirtModel ?? 144)
    pick = (id) => setCfg('ShirtModel', Number(id))
  } else if (fly?.kind === 'fabric') {
    const fid = fly.id
    const fab = kit.fabrics?.find((f) => f.id === fid)
    flyTitle = 'Texturas de tecido'
    items = FABRICS.map(([id, label]) => ({ id, label, load: () => fabricPreview(id, fillMain(F.shirt, kit.colors.shirt), fab?.opacity ?? 0.3, id === 'seams' ? 'multiply' : fab?.blend ?? 'soft-light', fab?.scale ?? 100) }))
    value = fab?.source
    pick = (id) => up((k) => ({ ...k, fabrics: (k.fabrics ?? []).map((f) => (f.id === fid ? { ...f, source: id, blend: id === 'seams' ? 'multiply' : f.blend === 'multiply' ? 'soft-light' : f.blend } : f)) }))
  } else if (fly?.kind === 'numberSet') {
    const target = fly.target
    const byId = new Map(teams.map((t) => [t.id, t]))
    // one entry per group of teams with identical numbers (the league sets are shared by many); a country chip lists the groups it has a team in
    const groups = numberGroups.map((g) => g.map((id) => byId.get(id)).filter((t): t is NonNullable<typeof t> => !!t)).filter((g) => g.length)
    const KITSERVER = 'Pastas do kit-server'
    flyTitle = { both: 'Números e letras', numbers: 'Números', name: 'Letras do nome', chest: 'Número do peito', leg: 'Número dos calções' }[target] + ` — de qualquer equipa do jogo (${numberSets.length + groups.length})`
    const countries = [...new Set(groups.flatMap((g) => g.map((t) => t.country)))].sort((a, b) => a.localeCompare(b, 'pt'))
    const cats = numberSets.length ? [...countries, KITSERVER] : countries
    const keys = new Map<string, string>()
    items = [
      ...(nsCat && nsCat !== KITSERVER ? [] : numberSets.map((s) => ({
        id: s.id, label: s.label, load: () => cachedPreview('numset-load:' + s.id, async () => {
          const b = s.back ? await window.kc.decodeImageFile(s.back) : null
          const n = s.name ? await window.kc.decodeImageFile(s.name) : null
          return numberSetPreview(s.id, b ? rgbaToCanvas(b) : null, n ? rgbaToCanvas(n) : null, findBoxes('back', b, b?.width), findBoxes('name', n, n?.width))
        })
      }))),
      ...(nsCat === KITSERVER ? [] : groups.flatMap((g) => {
        const shown = nsCat ? g.filter((t) => t.country === nsCat) : g
        if (!shown.length) return []
        const id = 'team:' + g[0].id
        keys.set(id, g.map((t) => t.name).join(' ').toLowerCase())
        return [{
          id, label: shown[0].name + (g.length > 1 ? ` +${g.length - 1}` : ''), load: () => cachedPreview('numset-load:' + id, async () => {
            const b = await window.kc.readKitTexture(g[0].id, 'p1', 'back', 0).catch(() => null)
            const n = await window.kc.readKitTexture(g[0].id, 'p1', 'name', 0).catch(() => null)
            return numberSetPreview(id, b ? rgbaToCanvas(b) : null, n ? rgbaToCanvas(n) : null, findBoxes('back', b, b?.width), findBoxes('name', n, n?.width))
          })
        }]
      }))
    ]
    // search + favourites (★, kept in KitCreatorData/settings.json)
    const q = nsQ.trim().toLowerCase()
    items = items
      .filter((it) => (!q || it.label.toLowerCase().includes(q) || it.id.toLowerCase().includes(q) || (keys.get(it.id) ?? '').includes(q)) && (!favOnly || favs.includes(it.id)))
      .map((it) => ({ ...it, starred: favs.includes(it.id), onStar: () => toggleFav(it.id) }))
      .sort((a, b) => Number(b.starred) - Number(a.starred))
    flyChips = (
      <div className="tp-chips">
        <button className={!nsCat ? 'on' : ''} onClick={() => setNsCat('')}>Todos</button>
        {cats.map((c) => <button key={c} className={nsCat === c ? 'on' : ''} onClick={() => setNsCat(c)}>{c}</button>)}
      </div>
    )
    flyExtra = (
      <>
        <input className="fly-search" placeholder="Pesquisar…" value={nsQ} onChange={(e) => setNsQ(e.target.value)} />
        <button className={'btn small' + (favOnly ? ' primary' : '')} title="Mostrar só os favoritos" onClick={() => setFavOnly(!favOnly)}>★</button>
      </>
    )
    pick = (id) => { applyNumberSet(id, target) }
  }
  if (!fly) return null
  return (
    <Flyout title={flyTitle} onClose={() => setFly(null)} extra={flyExtra}>
      {flyChips}
      <PreviewGrid items={items} value={value} onPick={pick} />
      {fly.kind === 'numberSet' && !items.length && <div className="muted pad">Nada encontrado.</div>}
    </Flyout>
  )
})
