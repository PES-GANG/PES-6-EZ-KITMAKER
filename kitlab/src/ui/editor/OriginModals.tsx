/**
 * The pop-ups of Geral → Ponto de partida: import an external file (image texture or a kit of a .kitlab), copy a kit of
 * another team or a template (app designs, game textures, PNG textures), copy another kit of this team, and save the
 * open kit as a template with its brand.
 */
import { useEffect, useMemo, useState } from 'react'
import type { TeamInfo } from '@shared/types'
import { useApp, assetFromFile, previewAssetFromFile, rawAssetFromFile, type UserTemplate } from '../../state'
import type { Asset, KitDesign, LogoPlacement, Logos, TeamProject } from '../../model/design'
import { defaultDesign, kitAssetIds, migrateKit, migrateProject, remapKitAssets, slotLabel, slotOrder, uid } from '../../model/design'
import { rgbaToCanvas, canvasToDataUrl } from '../../compositor/images'
import { kitPreview3d } from '../../previews'
import { applyKitlab, brandIdOf, parseKitlab, type ParsedKitlab } from '../../kitlab'
import { brandKey, libraryBrands, rootBrand } from '../../model/brands'
import { useTemplates } from '../Templates'
import { stripLogos } from './helpers'
import type { TabCtx } from './ctx'

/** Settings that belong to the numbers and the name (copied with them). */
export const NUMBER_KEYS = ['Name', 'NameShape', 'NameY', 'NameSize', 'NameStretch', 'BackNumberY', 'BackNumberSize', 'BackNumberSpacing', 'BackNumberType', 'ChestNumberX', 'ChestNumberY', 'ChestNumberSize', 'ShortsNumberSide', 'ShortsNumberX', 'ShortsNumberY', 'ShortsNumberSize']

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

function Modal({ title, wide, onClose, children }: { title: string; wide?: boolean; onClose: () => void; children: React.ReactNode }): JSX.Element {
  useEffect(() => {
    const k = (e: KeyboardEvent): void => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-bg" onPointerDown={onClose}>
      <div className={'modal kitlab-import origin-modal' + (wide ? ' wide' : '')} onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-head"><b>{title}</b><div className="grow" /><button className="btn ghost" onClick={onClose}>✕</button></div>
        <div className="kitlab-opts pad">{children}</div>
      </div>
    </div>
  )
}

/** One kit to pick: its 3D front (drawn once, `load`), a label, a click. */
function Pick({ label, sub, load, k, onPick }: { label: string; sub?: string; load: () => Promise<string>; k: string; onPick: () => void }): JSX.Element {
  const [src, setSrc] = useState('')
  useEffect(() => { let alive = true; load().then((u) => { if (alive) setSrc(u) }).catch(() => { if (alive) setSrc('-') }); return () => { alive = false } }, [k]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <button className="kitlab-kit origin-pick" onClick={onPick}>
      <div className="kitlab-prev">{src && src !== '-' ? <img src={src} alt="" /> : src ? <span className="muted small">—</span> : <span className="spinner" />}</div>
      <b>{label}</b>{sub && <span className="muted small">{sub}</span>}
    </button>
  )
}

const preview = (kit: KitDesign, assets: Record<string, Asset>, key: string): Promise<string> => kitPreview3d(stripLogos({ ...kit, slot: 'p1' }), assets, 'torso', key)

/**
 * The design of another kit (other team, template) in this kit: its images come in with new ids when an id is already
 * taken; this kit keeps its slot, competition, crest and sponsors (the brand comes from the source), and its numbers and
 * name unless `withNumbers`.
 */
export function copyDesign(ctx: TabCtx, src: KitDesign, srcAssets: Record<string, Asset>, withNumbers: boolean): void {
  const { assets, setProject, up } = ctx
  const map: Record<string, string> = {}
  for (const id of kitAssetIds(src)) if (srcAssets[id] && assets[id] && assets[id].dataUrl !== srcAssets[id].dataUrl) map[id] = uid()
  const d = migrateKit(remapKitAssets(clone(src), map))
  const fresh: Record<string, Asset> = {}
  for (const id of kitAssetIds(src)) if (srcAssets[id]) { const nid = map[id] ?? id; fresh[nid] = { ...srcAssets[id], id: nid } }
  // ids kept are free in this project or hold the same image
  setProject((p) => ({ ...p, assets: { ...p.assets, ...fresh } }), false)
  up((k) => {
    const L: Logos = { ...k.logos, brand: d.logos.brand, shortsBrand: d.logos.shortsBrand, socksBrand: d.logos.socksBrand, sleeveBadges: [...(k.logos.sleeveBadges ?? []).filter((b) => !b.brand), ...(d.logos.sleeveBadges ?? []).filter((b) => b.brand)] }
    const numCfg = Object.fromEntries(NUMBER_KEYS.filter((x) => k.config[x] !== undefined).map((x) => [x, k.config[x]]))
    return { ...d, slot: k.slot, competition: k.competition, logos: L, numbers: withNumbers ? d.numbers : k.numbers, config: withNumbers ? d.config : { ...Object.fromEntries(Object.entries(d.config).filter(([x]) => !NUMBER_KEYS.includes(x))), ...numCfg } }
  })
}

/** A full kit texture as this kit's base (layers, logos and numbers stay on top). */
function useAsBase(ctx: TabCtx, a: Asset, config?: Record<string, number | string>): void {
  ctx.addAsset(a)
  ctx.up((k) => ({ ...k, base: { ...k.base, kind: 'image', imageAssetId: a.id, recolor: [], clean: undefined, cleanLogos: undefined, cleanRects: undefined }, config: { ...k.config, ...config } }))
}

/** The settings of a game kit that go with its texture (collar, shirt / shorts model…). */
function gameKitConfig(team: TeamInfo, slot: string): Record<string, number | string> {
  const cfg: Record<string, number | string> = {}
  for (const [key, val] of Object.entries(team.slots.find((s) => s.slot === slot)?.config ?? {})) {
    if ((/File$|Color/i.test(key) && key !== 'UndershirtColor') || val === '') continue
    cfg[key] = Number.isFinite(Number(val)) ? Number(val) : val
  }
  return cfg
}

// ---------------------------------------------------------------- import an external file
export function ImportFileModal({ ctx, onClose }: { ctx: TabCtx; onClose: () => void }): JSX.Element {
  const { kit, project, setProject, notify } = ctx
  const [file, setFile] = useState<ParsedKitlab | null>(null)
  const [crest, setCrest] = useState(false)
  const [sponsors, setSponsors] = useState(true)
  const pick = async (): Promise<void> => {
    const [p] = await window.kc.pickFiles([{ name: 'Kits', extensions: ['png', 'dds', 'ftex', 'jpg', 'jpeg', 'webp', 'kitlab'] }])
    if (!p) return
    try {
      if (/\.kitlab$/i.test(p)) {
        const f = await parseKitlab(p)
        if (f.kits.length === 1) return take(f, 0)
        setFile(f)
        return
      }
      useAsBase(ctx, await assetFromFile(p, Infinity))
      notify('ok', 'Textura importada: ' + (p.split(/[\\/]/).pop() ?? ''))
      onClose()
    } catch (e) { notify('err', String((e as Error).message ?? e)) }
  }
  const take = (f: ParsedKitlab, i: number): void => {
    setProject((pr) => applyKitlab(pr, f, [{ kit: i, slot: kit.slot }], { crest, brand: true, sponsors }))
    notify('ok', 'Kit importado: ' + (f.kits[i].name ?? f.name))
    onClose()
  }
  return (
    <Modal title="Importar ficheiro externo" wide={!!file} onClose={onClose}>
      <div className="muted small">Uma textura do kit (PNG, DDS, FTEX, JPG, WebP no layout do kit) passa a ser a base deste kit. De um ficheiro .kitlab escolhes um dos kits, que substitui o kit aberto.</div>
      <label className="check"><input type="checkbox" checked={crest} onChange={(e) => setCrest(e.target.checked)} /> .kitlab: usar o emblema do ficheiro</label>
      <label className="check"><input type="checkbox" checked={sponsors} onChange={(e) => setSponsors(e.target.checked)} /> .kitlab: importar os patrocinadores</label>
      <div className="set-row"><button className="btn primary" onClick={pick}>Escolher ficheiro…</button></div>
      {file && (
        <div className="kitlab-kits">
          {file.kits.map((k, i) => <Pick key={i} k={'ext:' + file.name + i} label={k.name ?? slotLabel(project.teamId, k.slot)} load={() => preview(k.kit, file.assets, 'ext:' + file.name + ':' + i + ':' + JSON.stringify(k.kit).length)} onPick={() => take(file, i)} />)}
        </div>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------- copy from another kit of the app
type SrcKit = { key: string; label: string; sub: string; kit: KitDesign; assets: Record<string, Asset>; apply: () => Promise<void> | void }

export function CopyAppModal({ ctx, onClose }: { ctx: TabCtx; onClose: () => void }): JSX.Element {
  const { teams, drafts } = useApp()
  const { notify } = ctx
  const [tab, setTab] = useState<'teams' | 'templates'>('teams')
  const [q, setQ] = useState('')
  const [team, setTeam] = useState<TeamInfo | null>(null)
  const [withNumbers, setWithNumbers] = useState(false)
  const [kits, setKits] = useState<SrcKit[] | null>(null)
  const withNum = useMemo(() => ({ v: withNumbers }), [withNumbers])
  withNum.v = withNumbers
  const saved = useMemo(() => new Set(drafts.map((d) => d.teamId)), [drafts])
  const found = useMemo(() => {
    const t = q.trim().toLowerCase()
    const l = t ? teams.filter((x) => x.name.toLowerCase().includes(t) || String(x.id) === t || x.league.toLowerCase().includes(t)) : teams.filter((x) => saved.has(x.id))
    return l.filter((x) => x.slots.length || saved.has(x.id)).slice(0, 60)
  }, [teams, q, saved])
  const done = (msg: string): void => { notify('ok', msg); onClose() }
  // the kits of the chosen team: the ones made in the app (its saved work) and the game's
  useEffect(() => {
    if (!team) { setKits(null); return }
    let alive = true
    setKits(null)
    void (async () => {
      const out: SrcKit[] = []
      const j = await window.kc.loadDraft(team.id).catch(() => null)
      if (j) {
        const p: TeamProject = migrateProject(JSON.parse(j) as TeamProject)
        for (const k of [...p.kits].sort((a, b) => slotOrder(a.slot, b.slot))) out.push({ key: 'app:' + k.slot, label: slotLabel(team.id, k.slot), sub: 'Feito na app', kit: k, assets: p.assets, apply: () => { copyDesign(ctx, k, p.assets, withNum.v); done(`Kit copiado de ${team.name} (${slotLabel(team.id, k.slot)})`) } })
      }
      for (const s of [...team.slots].sort((a, b) => slotOrder(a.slot, b.slot))) {
        const img = await window.kc.readKitTexture(team.id, s.slot, 'kit', 0).catch(() => null)
        if (!img) continue
        const a: Asset = { id: uid(), name: `${team.name} ${slotLabel(team.id, s.slot)}`, dataUrl: await canvasToDataUrl(rgbaToCanvas(img)) }
        const kit = { ...defaultDesign(s.slot), layers: [], base: { kind: 'image' as const, imageAssetId: a.id, recolor: [] } }
        out.push({ key: 'game:' + s.slot, label: slotLabel(team.id, s.slot), sub: 'Kit do jogo', kit, assets: { [a.id]: a }, apply: () => { useAsBase(ctx, a, gameKitConfig(team, s.slot)); done(`Kit copiado de ${team.name} (${slotLabel(team.id, s.slot)})`) } })
      }
      if (alive) setKits(out)
    })()
    return () => { alive = false }
  }, [team]) // eslint-disable-line react-hooks/exhaustive-deps
  const { list: tpls, load } = useTemplates()
  const [imgs, setImgs] = useState<{ path: string; name: string; category: string }[]>([])
  useEffect(() => { if (tab === 'templates') { void load(); window.kc.listTemplateImages().then(setImgs).catch(() => setImgs([])) } }, [tab, load])
  return (
    <Modal title="Copiar de outro kit da app" wide onClose={onClose}>
      <div className="set-row">
        <div className="seg">
          <button className={tab === 'teams' ? 'active' : ''} onClick={() => setTab('teams')}>Equipas</button>
          <button className={tab === 'templates' ? 'active' : ''} onClick={() => setTab('templates')}>Templates</button>
        </div>
        <div className="grow" />
        <label className="check"><input type="checkbox" checked={withNumbers} onChange={(e) => setWithNumbers(e.target.checked)} /> Copiar também os números e o nome</label>
      </div>
      {tab === 'teams' && (
        <div className="origin-teams">
          <div className="origin-team-list">
            <input className="search" placeholder="Pesquisar equipa ou competição…" value={q} onChange={(e) => setQ(e.target.value)} />
            {!q && <div className="muted small">Equipas com kits feitos na app (pesquisa para ver todas)</div>}
            {found.map((t) => <button key={t.id} className={'btn small ghost copy-kit-row' + (team?.id === t.id ? ' active' : '')} onClick={() => setTeam(t)}>{t.name} <span className="muted">· {t.league}</span></button>)}
          </div>
          <div className="kitlab-kits">
            {!team && <div className="muted small pad">Escolhe uma equipa.</div>}
            {team && !kits && <span className="spinner" />}
            {team && kits && !kits.length && <div className="muted small pad">Esta equipa não tem kits.</div>}
            {kits?.map((s) => <Pick key={team!.id + s.key} k={team!.id + s.key} label={s.label} sub={s.sub} load={() => preview(s.kit, s.assets, 'copyapp:' + team!.id + ':' + s.key + ':' + (drafts.find((d) => d.teamId === team!.id)?.savedAt ?? ''))} onPick={() => void s.apply()} />)}
          </div>
        </div>
      )}
      {tab === 'templates' && (
        <div className="kitlab-kits">
          {tpls.map((t: UserTemplate) => <Pick key={t.id} k={'tpl:' + t.id + t.date} label={t.name} sub="Template" load={() => preview(t.kit, t.assets, 'utpl:' + t.id + t.date)} onPick={() => { copyDesign(ctx, t.kit, t.assets, withNumbers); done('Template carregado: ' + t.name) }} />)}
          {imgs.map((f) => <Pick key={f.path} k={'timg:' + f.path} label={f.name} sub={f.category ? 'Textura PNG · ' + f.category : 'Textura PNG'} load={async () => { const a = await previewAssetFromFile(f.path, 1024); return preview({ ...defaultDesign('p1'), layers: [], base: { kind: 'image', imageAssetId: a.id, recolor: [] } }, { [a.id]: a }, 'timg:' + f.path) }}
            onPick={async () => { useAsBase(ctx, await rawAssetFromFile(f.path)); done('Template carregado: ' + f.name) }} />)}
          {!tpls.length && !imgs.length && <div className="muted small pad">Ainda não há templates (Kits → Templates).</div>}
        </div>
      )}
    </Modal>
  )
}

// ---------------------------------------------------------------- copy from the same team
export function CopySameModal({ ctx, copyFrom, onClose }: { ctx: TabCtx; copyFrom: (slot: string, invert: boolean) => void; onClose: () => void }): JSX.Element {
  const { kit, project, assets } = ctx
  const [invert, setInvert] = useState(false)
  const others = project.kits.filter((k) => k.slot !== kit.slot)
  return (
    <Modal title="Copiar da mesma equipa" wide onClose={onClose}>
      <label className="check"><input type="checkbox" checked={invert} onChange={(e) => setInvert(e.target.checked)} /> Com as cores invertidas</label>
      <div className="kitlab-kits">
        {!others.length && <div className="muted small pad">A equipa não tem outros equipamentos.</div>}
        {others.map((k) => <Pick key={k.slot} k={'same:' + k.slot} label={slotLabel(project.teamId, k.slot)} load={() => kitPreview3d(k, assets, 'torso', 'same:' + project.teamId + ':' + k.slot + ':' + JSON.stringify(k).length)} onPick={() => { copyFrom(k.slot, invert); onClose() }} />)}
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------- save as template (name + brand)
export function SaveTemplateModal({ ctx, onClose }: { ctx: TabCtx; onClose: () => void }): JSX.Element {
  const { kit, project, assets, notify } = ctx
  const library = useApp((s) => s.library)
  const brands = useMemo(() => libraryBrands(library), [library])
  const guess = useMemo(() => { const a = assets[brandIdOf(kit) ?? '']; const k = a ? rootBrand(brandKey(a.name.replace(/\.[^.]+$/, '')), brands.map((b) => b.key)) : ''; return brands.some((b) => b.key === k) ? k : '' }, [brands, assets, kit])
  const [name, setName] = useState(`${project.teamName} ${slotLabel(project.teamId, kit.slot)}`)
  const [brand, setBrand] = useState(guess)
  const [q, setQ] = useState('')
  const save = async (): Promise<void> => {
    if (!name.trim()) return
    // without the crest and the sponsors; the brand stays
    const L = kit.logos
    const off = (lp: LogoPlacement): LogoPlacement => ({ ...lp, assetId: undefined, enabled: false })
    const logos: Logos = { ...L, crest: off(L.crest), shortsCrest: off(L.shortsCrest), sponsor: off(L.sponsor), backSponsor: off(L.backSponsor), sponsors: [], backSponsors: [], sleeveBadges: (L.sleeveBadges ?? []).filter((b) => b.brand), shortsSponsor: L.shortsSponsor ? off(L.shortsSponsor) : undefined, shortsSponsors: [] }
    const t = { ...kit, logos, armband: kit.armband ? { ...kit.armband, crest: false } : kit.armband }
    const used = kitAssetIds(t)
    const id = uid() + Date.now().toString(36)
    await window.kc.saveUserTemplate(id, JSON.stringify({ id, name: name.trim(), date: new Date().toISOString(), kit: t, assets: Object.fromEntries([...used].filter((a) => assets[a]).map((a) => [a, assets[a]])), brand }))
    void useTemplates.getState().load()
    notify('ok', 'Template guardado: ' + name.trim())
    onClose()
  }
  return (
    <Modal title="Guardar como template" onClose={onClose}>
      <div className="set-grid">
        <label>Nome</label>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save() }} />
        <label>Marca</label>
        <div className="kitlab-team">
          <input placeholder="Procurar marca" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={brand} onChange={(e) => setBrand(e.target.value)}>
            <option value="">Sem marca</option>
            {brands.filter((x) => !q || x.label.toLowerCase().includes(q.toLowerCase()) || x.key === brand).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
          </select>
        </div>
      </div>
      <div className="muted small">Guarda este equipamento (camadas, cores, gola, punhos, marca) sem o emblema nem os patrocinadores. Fica em Kits → Templates, na linha da marca.</div>
      <div className="set-row"><div className="grow" /><button className="btn" onClick={onClose}>Cancelar</button><button className="btn primary" disabled={!name.trim()} onClick={save}>Guardar</button></div>
    </Modal>
  )
}
