/**
 * Shareable kit file (`.kitlab`): one or more kits of a team with everything they use (layers, colours, fabrics, numbers,
 * names, sponsors, crest, brand and all the images), packed by the app core (kitlab.rs) as a ZIP with `kit.json` and
 * `assets/` (images shared by the kits are stored once). Importing never trusts the file: the app core checks the ZIP,
 * this module checks every kit, and the kits go through the same format migrations as any saved kit.
 * Format 1 had one kit (`kit`); format 2 has a list (`kits`). Both are read.
 */
import { t } from './i18n'
import { create } from 'zustand'
import type { Asset, KitDesign, LogoPlacement, TeamProject } from './model/design'
import { KIT_VERSION, SLOT_LABEL, kitAssetIds, migrateKit, migrateProject, remapKitAssets, slotOrder, uid } from './model/design'
import type { KitlabRaw } from '@shared/ipc'
import type { TeamInfo } from '@shared/types'
import { SYSTEM_FONTS } from './compositor/numbers'
import { askConfirm } from './ui/dialogs'
import { exportProject, newTeamProject, useApp, type UserTemplate } from './state'

export const KITLAB_FORMAT = 2
const MAX_KITS = 32

export interface ParsedKit {
  slot: string
  /** templates: the template's name and brand tag */
  name?: string
  brand?: string
  kit: KitDesign // migrated to the current format, asset ids as in the file
  /** the crest / brand images of this kit (asset ids as in the file) */
  crestId?: string
  brandId?: string
  sponsors: number
}

export interface ParsedKitlab {
  name: string
  team: string
  /** 'templates': kit templates (Templates in the Kits tab), else kits of a team */
  kind: 'team' | 'templates'
  kits: ParsedKit[]
  assets: Record<string, Asset> // by the file's asset ids
  missingFonts: string[]
  missingAssets: number
}

/** Which kit of the file (index in `kits`) goes to which slot of the team. */
export interface KitlabPick { kit: number; slot: string }
export interface KitlabChoices { crest: boolean; brand: boolean; sponsors: boolean }

/** The open .kitlab dialogs (export: kits of a project; import: a parsed file and the team it was opened for). */
/** What the export dialog offers: kits of a team (key = slot) or kit templates (key = template id). */
export interface KitlabSource {
  kind: 'team' | 'templates'
  name: string
  team: string
  /** kits of a team: whose numbers, name and competition badge the previews take */
  teamId?: number
  items: { key: string; label: string; kit: KitDesign; brand?: string }[]
  assets: Record<string, Asset>
  /** the team's crest / brand, given to kits made from a game texture */
  crestId?: string
  brandId?: string
}

export const teamSource = (project: TeamProject): KitlabSource => ({
  kind: 'team', name: project.teamName, team: project.teamName, teamId: project.teamId, assets: project.assets,
  items: project.kits.map((k) => ({ key: k.slot, label: SLOT_LABEL[k.slot] ?? k.slot, kit: k })),
  crestId: project.crestAssetId, brandId: project.kits.map(brandIdOf).find((id) => id && project.assets[id])
})

export const useKitlabUi = create<{
  exp: { source: KitlabSource; keys: string[] } | null
  imp: { file: ParsedKitlab; teamId?: number } | null
}>(() => ({ exp: null, imp: null }))

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export const crestIdOf = (k: KitDesign): string | undefined => k.logos.crest?.assetId ?? k.logos.shortsCrest?.assetId
export const brandIdOf = (k: KitDesign): string | undefined =>
  k.logos.brand?.assetId ?? k.logos.shortsBrand?.assetId ?? k.logos.socksBrand?.assetId ?? k.logos.sleeveBadges?.find((b) => b.brand && b.assetId)?.assetId

/** How many sponsor / badge images the kit places (not counting the crest and the brand). */
export function sponsorCount(k: KitDesign): number {
  const L = k.logos
  const lists = [L.sponsors, L.backSponsors, L.shortsSponsors, L.socksSponsors, L.sleeveBadges?.filter((b) => !b.brand)]
  const single = [L.sponsor, L.backSponsor, L.sleeveBadge, L.shortsSponsor]
  return lists.reduce((n, l) => n + (l ?? []).filter((x) => x.assetId).length, 0) + single.filter((x) => x?.assetId).length
}

/** Takes every sponsor and non-brand sleeve badge off the kit (in place). */
function dropSponsors(L: KitDesign['logos']): void {
  const off = (lp: LogoPlacement): LogoPlacement => ({ ...lp, assetId: undefined, enabled: false })
  L.sponsors = []; L.backSponsors = []; L.shortsSponsors = []; L.socksSponsors = []
  L.sleeveBadges = (L.sleeveBadges ?? []).filter((b) => b.brand)
  L.sponsor = off(L.sponsor); L.backSponsor = off(L.backSponsor); L.sleeveBadge = off(L.sleeveBadge)
  if (L.shortsSponsor) L.shortsSponsor = off(L.shortsSponsor)
}

// ---------------------------------------------------------------- export
export interface ExportOutcome { path: string | null; assets: number }

export interface BuiltKitlab { fileName: string; manifest: string; assets: { id: string; dataUrl: string }[] }

/**
 * The manifest and images of these items of the source. Crest and brand are always included, also for kits that come from the game.
 * `template`: only the brand, the numbers / name and the design go in (no crest, sponsors or other badges).
 */
export function buildKitlabFrom(src: KitlabSource, keys: string[], version: string, template = false): BuiltKitlab {
  const chosen = src.items.filter((it) => keys.includes(it.key))
  if (src.kind === 'team') chosen.sort((a, b) => slotOrder(a.kit.slot, b.kit.slot))
  if (!chosen.length) throw new Error('Escolhe pelo menos um equipamento.')
  const has = (id?: string): string | undefined => (id && src.assets[id] ? id : undefined)
  const kits = chosen.map((it) => {
    const k = clone(it.kit)
    if (template) {
      const L = k.logos
      L.crest = { ...L.crest, assetId: undefined, enabled: false }
      L.shortsCrest = { ...L.shortsCrest, assetId: undefined, enabled: false }
      dropSponsors(L)
    }
    // kits made from a game texture have no logos of their own: give them the team's crest and brand so the file has them
    const crestId = template ? undefined : crestIdOf(k) ?? has(src.crestId)
    if (crestId && !k.logos.crest.assetId) k.logos.crest.assetId = crestId
    const brandId = brandIdOf(k) ?? has(src.brandId)
    if (brandId && !k.logos.brand.assetId) k.logos.brand.assetId = brandId
    return { it, k, crestId, brandId }
  })
  const ids = [...new Set(kits.flatMap(({ k }) => [...kitAssetIds(k)]))].filter((id) => src.assets[id])
  const map: Record<string, string> = {}
  ids.forEach((id, i) => { map[id] = 'a' + (i + 1) })
  const crests = new Set(kits.map((x) => x.crestId)), brands = new Set(kits.map((x) => x.brandId))
  const one = chosen.length === 1 ? (src.kind === 'templates' ? t(chosen[0].label) : `${src.team} ${chosen[0].kit.slot}`) : src.name
  const manifest = {
    format: 'kitlab',
    formatVersion: KITLAB_FORMAT,
    app: version,
    kind: src.kind,
    name: one,
    team: src.team,
    kits: kits.map(({ it, k, crestId, brandId }) => ({
      slot: k.slot,
      ...(src.kind === 'templates' ? { name: it.label, brand: it.brand ?? '' } : {}),
      contains: { crest: !!(crestId && map[crestId]), brand: !!(brandId && map[brandId]), sponsors: sponsorCount(k) },
      kit: remapKitAssets(k, map)
    })),
    assets: Object.fromEntries(ids.map((id) => {
      const a = src.assets[id]
      const role = crests.has(id) ? 'crest' : brands.has(id) ? 'brand' : undefined
      return [map[id], { name: a.name, w: a.w, h: a.h, role }]
    }))
  }
  const base = (template ? one + ' (template)' : one).replace(/[\\/:*?"<>|]+/g, '_').trim() || 'kit'
  return { fileName: base + '.kitlab', manifest: JSON.stringify(manifest), assets: ids.map((id) => ({ id: map[id], dataUrl: src.assets[id].dataUrl })) }
}

/** The manifest and images of these kits (slots) of the project. */
export const buildKitlab = (project: TeamProject, slots: string[], version: string): BuiltKitlab => buildKitlabFrom(teamSource(project), slots, version)

/** Writes the items as one `.kitlab` (save dialog). */
export async function exportKitlab(src: KitlabSource, keys: string[], version: string, template = false, previews: { id: string; dataUrl: string }[] = []): Promise<ExportOutcome> {
  const b = buildKitlabFrom(src, keys, version, template)
  return { path: await window.kc.exportKitlab(b.fileName, b.manifest, b.assets, previews), assets: b.assets.length }
}

const SHARE_WARN = 'O ficheiro .kitlab leva o emblema, a marca e todas as imagens dos kits. Logótipos e marcas oficiais podem ter direitos de autor: partilha-o só se tiveres esse direito. Exportar?'
/** The copyright note, asked once (every time when the browser storage is off). */
export async function kitlabShareOk(): Promise<boolean> {
  try {
    if (localStorage.getItem('kc.kitlabWarned')) return true
    if (!(await askConfirm(SHARE_WARN, { ok: 'Exportar' }))) return false
    localStorage.setItem('kc.kitlabWarned', '1')
    return true
  } catch { return askConfirm(SHARE_WARN, { ok: 'Exportar' }) }
}

// ---------------------------------------------------------------- import
const NEWER = 'Este ficheiro foi feito numa versão mais recente do PES KitLab. Atualiza a app para o abrir.'

/** Checks what the app core read from a `.kitlab`. Throws an Error with a message for the user when it is not usable. */
export function checkKitlab(r: KitlabRaw): ParsedKitlab {
  const m = r.kit
  if (!isObj(m) || m.format !== 'kitlab') throw new Error('Este ficheiro não é um kit do PES KitLab.')
  if (typeof m.formatVersion !== 'number' || m.formatVersion > KITLAB_FORMAT) throw new Error(NEWER)
  const entries: Record<string, unknown>[] = Array.isArray(m.kits) ? m.kits.map((x) => (isObj(x) ? x : {})) : [{ kit: m.kit }]
  const raws = entries.map((e) => e.kit)
  const str = (v: unknown): string | undefined => (typeof v === 'string' ? v.slice(0, 120) : undefined)
  if (!raws.length) throw new Error('O ficheiro não tem nenhum equipamento.')
  if (raws.length > MAX_KITS) throw new Error('O ficheiro tem equipamentos a mais.')
  const kits = raws.map((raw): KitDesign => {
    if (!isObj(raw) || typeof raw.slot !== 'string' || !Array.isArray(raw.layers) || !isObj(raw.logos) || !isObj(raw.colors)) throw new Error('Um kit dentro do ficheiro está incompleto.')
    if (typeof raw.v === 'number' && raw.v > KIT_VERSION) throw new Error(NEWER)
    let kit: KitDesign
    try { kit = migrateKit(clone(raw) as unknown as KitDesign) } catch { throw new Error('Um kit dentro do ficheiro não é válido.') }
    if (!/^[pg]\d{1,2}$/.test(kit.slot)) throw new Error('Um kit dentro do ficheiro tem um equipamento desconhecido.')
    return kit
  })
  const info = isObj(m.assets) ? m.assets : {}
  const assets: Record<string, Asset> = {}
  for (const [id, a] of Object.entries(r.assets)) {
    const meta = isObj(info[id]) ? (info[id] as Record<string, unknown>) : {}
    assets[id] = { id, name: (typeof meta.name === 'string' ? meta.name : a.name).slice(0, 120), dataUrl: a.dataUrl, w: a.w, h: a.h }
  }
  const missingAssets = new Set(kits.flatMap((k) => [...kitAssetIds(k)]).filter((id) => !assets[id])).size
  const have = new Set(SYSTEM_FONTS.map((f) => f.toLowerCase()))
  const fonts = kits.flatMap((kit) => [kit.numbers?.fontAsset ? undefined : kit.numbers?.font, kit.numbers?.chest?.font, kit.numbers?.leg?.font, kit.armband?.font, ...kit.layers.map((l) => l.font)])
  const missingFonts = [...new Set(fonts.filter((f): f is string => typeof f === 'string' && f.length > 0 && !have.has(f.toLowerCase())))]
  const has = (id: string | undefined): string | undefined => (id && assets[id] ? id : undefined)
  return {
    name: typeof m.name === 'string' ? m.name.slice(0, 120) : kits[0].slot,
    team: typeof m.team === 'string' ? m.team.slice(0, 120) : '',
    kind: m.kind === 'templates' ? 'templates' : 'team',
    kits: kits.map((kit, i) => ({ slot: kit.slot, name: str(entries[i].name), brand: str(entries[i].brand)?.toLowerCase().replace(/[^a-z0-9_]/g, ''), kit, crestId: has(crestIdOf(kit)), brandId: has(brandIdOf(kit)), sponsors: sponsorCount(kit) })),
    assets, missingFonts, missingAssets
  }
}

/** Reads a `.kitlab` from disk and checks it. */
export async function parseKitlab(path: string): Promise<ParsedKitlab> {
  return checkKitlab(await window.kc.readKitlab(path))
}

/** Picks a `.kitlab` and opens the import dialog (for `teamId` when given). */
export async function pickKitlab(teamId?: number): Promise<void> {
  try {
    const [path] = await window.kc.pickFiles([{ name: 'PES KitLab', extensions: ['kitlab'] }])
    if (path) useKitlabUi.setState({ imp: { file: await parseKitlab(path), teamId } })
  } catch (e) { useApp.getState().notify('err', String((e as Error).message ?? e)) }
}

/** A `.kitlab` dropped on the window: opens the import dialog. */
export async function dropKitlab(f: File): Promise<void> {
  try {
    const file = checkKitlab(await window.kc.readKitlabBytes(new Uint8Array(await f.arrayBuffer())))
    const p = useApp.getState().project
    useKitlabUi.setState({ imp: { file, teamId: p && p.teamId > 0 && useApp.getState().teams.some((t) => t.id === p.teamId) ? p.teamId : undefined } })
  } catch (e) { useApp.getState().notify('err', String((e as Error).message ?? e)) }
}

/** The team's own crest and brand (the images other kits of the team use). */
export function teamLogos(project: TeamProject): { crest?: Asset; brand?: Asset } {
  const crest = project.crestAssetId ? project.assets[project.crestAssetId] : undefined
  const brandId = project.kits.map(brandIdOf).find((id) => id && project.assets[id])
  return { crest, brand: brandId ? project.assets[brandId] : undefined }
}

/** Slots a kit of this kind can go to: players p1 … p12, goalkeepers g1 … g4. */
export const slotFamily = (slot: string): string => (slot.startsWith('g') ? 'g' : 'p')

/**
 * The project with the picked kits of the file in their slots (replacing what was there). Positions, sizes and colours
 * always come from the file; the choices only decide which images are used for the crest, the brand and the sponsors.
 * Every image that comes in gets a new id, so nothing already in the project is overwritten.
 */
export function applyKitlab(project: TeamProject, f: ParsedKitlab, picks: KitlabPick[], c: KitlabChoices): TeamProject {
  const idMap: Record<string, string> = {}
  for (const id of Object.keys(f.assets)) { let n = uid(); while (project.assets[n] || Object.values(idMap).includes(n)) n = uid(); idMap[id] = n }
  const { crest: teamCrest, brand: teamBrand } = teamLogos(project)
  const use = (lp: LogoPlacement, a: Asset | undefined): LogoPlacement => (a ? { ...lp, assetId: a.id } : { ...lp, assetId: undefined, enabled: false })
  const kits = picks.map(({ kit: i, slot }) => {
    const kit = remapKitAssets(clone(f.kits[i].kit), idMap)
    kit.slot = slot
    const L = kit.logos
    if (!c.crest) {
      L.crest = use(L.crest, teamCrest)
      L.shortsCrest = use(L.shortsCrest, teamCrest)
    }
    if (!c.brand) {
      L.brand = use(L.brand, teamBrand)
      L.shortsBrand = use(L.shortsBrand, teamBrand)
      L.socksBrand = use(L.socksBrand, teamBrand)
      L.sleeveBadges = (L.sleeveBadges ?? []).flatMap((b) => (!b.brand ? [b] : teamBrand ? [{ ...b, assetId: teamBrand.id }] : []))
    }
    if (!c.sponsors) dropSponsors(L)
    return kit
  })
  // only the images the kits still use come into the project
  const fresh: Record<string, Asset> = {}
  for (const [fid, a] of Object.entries(f.assets)) fresh[idMap[fid]] = { ...a, id: idMap[fid] }
  const assets = { ...project.assets }
  for (const kit of kits) for (const id of kitAssetIds(kit)) if (!assets[id] && fresh[id]) assets[id] = fresh[id]
  const slots = new Set(picks.map((p) => p.slot))
  return { ...project, kits: [...project.kits.filter((k) => !slots.has(k.slot)), ...kits].sort((a, b) => slotOrder(a.slot, b.slot)), assets }
}

/** The team's current set the imported kits join: its saved work, else the version in the game, else the game's own kits. */
export async function kitlabBase(team: TeamInfo): Promise<TeamProject> {
  const draft = await window.kc.loadDraft(team.id)
  if (draft) return migrateProject(JSON.parse(draft) as TeamProject)
  const snap = (await window.kc.listSnapshots(team.id)).find((x) => x.active && !x.fixed)
  const j = snap && (await window.kc.loadSnapshotProject(team.id, snap.id))
  if (j) return migrateProject(JSON.parse(j) as TeamProject)
  return newTeamProject(team, { fromGame: team.slots.length > 0 })
}

/** Imports the picked kits into `team` as a new version (its kits drawn and stored, not written to the game). */
export async function importKitlabVersion(team: TeamInfo, f: ParsedKitlab, picks: KitlabPick[], c: KitlabChoices, name: string, onStep?: (m: string) => void): Promise<void> {
  const base = await kitlabBase(team)
  await exportProject(applyKitlab(base, f, picks, c), onStep, name.trim() || 'Importado: ' + f.name)
}

/** Saves the picked kits of the file as kit templates (each with its own images), keeping their name and brand. */
export async function importKitlabTemplates(f: ParsedKitlab, picks: number[], brand?: string): Promise<number> {
  for (const i of picks) {
    const k = f.kits[i]
    const kit = { ...clone(k.kit), slot: 'p1' }
    const assets = Object.fromEntries([...kitAssetIds(kit)].filter((a) => f.assets[a]).map((a) => [a, f.assets[a]]))
    const id = uid() + Date.now().toString(36)
    const t: UserTemplate = { id, name: k.name || `${f.name} ${i + 1}`, date: new Date().toISOString(), kit, assets, brand: brand ?? k.brand ?? '' }
    await window.kc.saveUserTemplate(id, JSON.stringify(t))
  }
  return picks.length
}

// exposed for scripted verification runs (KC_SCRIPT)
;(window as unknown as { __kcKitlab: object }).__kcKitlab = { buildKitlab, buildKitlabFrom, teamSource, importKitlabTemplates, checkKitlab, parseKitlab, applyKitlab, useKitlabUi }
