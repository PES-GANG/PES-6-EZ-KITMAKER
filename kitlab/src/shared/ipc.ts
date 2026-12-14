/** Typed IPC surface exposed to the renderer as window.kc */
import type { GameStatus, TeamInfo, RgbaImage, TeamExport, SnapshotInfo } from './types'

export interface MeshDto { positions: Float32Array; normals: Float32Array | null; uvs: Float32Array; indices: Uint16Array }

/** Defaults for new kits (Settings tab). `preset` = JSON of a saved kit design (without logos / numbers). */
export interface KitDefaults {
  templates?: { home?: string; away?: string; third?: string; gk?: string }
  collar?: number
  shortsModel?: number
  tight?: boolean
  chestNumber?: 'auto' | 'always' | 'never'
  shine?: number
  preset?: string
  /** own template per kit type, made in the editor (KitDesign JSON without logos / numbers / slot / base) */
  presets?: Partial<Record<PresetType, string>>
}
export type PresetType = 'home' | 'away' | 'third' | 'fourth' | 'gk'

export interface UpdateInfo { version: string; url: string; notes: string; size: number }

/** A guide line of the 2D texture view: horizontal or vertical, at `pos` texture px, with a small tag. */
export type GuidePart = 'shirt' | 'sleeves' | 'shorts' | 'socks' | 'collar' | 'armband'
export interface Guide { id: string; axis: 'h' | 'v'; pos: number; label: string; /** the textures it shows on (none = everywhere) */ parts?: GuidePart[]; /** the preset it came from */ preset?: string }

export interface Settings {
  /** brand tag of each PNG kit texture (path → brand key) */
  pngBrands?: Record<string, string>
  guidePresets?: { name: string; guides: Guide[] }[]
  guideColor?: string
  /** colour of the guides that came from a preset */
  guidePresetColor?: string
  /** names of the presets whose guides do not move */
  guideLocked?: string[]
  /** the name tags on the guides (default shown) */
  guideTags?: boolean
  /** angle step (degrees) a drag locks to while Shift is held (default 45) */
  snapAngle?: number
  gameRoot?: string
  optionFile?: string
  /** "id:name" of stored teams the user told the world-mismatch check to leave alone */
  worldIgnored?: string[]
  logoFolders: string[]
  defaultFormat: 'DXT5' | 'BC7'
  exportSize?: 512 | 1024 | 2048 | 4096 // kit texture size written for the game (default 2048)
  lang: 'pt' | 'en' | 'es' | 'fr' | 'de' | 'it'
  /** default folder for "Exportar" (kit-server layout) and whether to ask each time (undefined = ask) */
  kitExportDir?: string
  kitExportAsk?: boolean
  defaults?: KitDefaults
  /** colours the design grids preview with (1st, 2nd, 3rd colour) and the plain kit under them */
  previewColors?: string[]
  previewBase?: string
  /** save the open team every N minutes (0 / undefined = off) */
  autoSave?: 0 | 2 | 5 | 10 | 15
  /** ffmpeg.exe for the adboard videos (beta); empty = the one on the PATH */
  ffmpeg?: string
  /** look for a new version when the program opens (default on) */
  autoUpdateCheck?: boolean
  /** keyboard shortcuts the user changed: command id → key combo (null = none); the rest keep their defaults */
  shortcuts?: Record<string, string | null>
}

export interface LibraryItem { path: string; name: string; folder: string }

export interface NumberSet { id: string; label: string; back?: string; leg?: string; name?: string }

export interface DraftInfo { teamId: number; savedAt: string; exportedAt?: string; thumbs: Record<string, string> }

export type AbPicks = { comps: Record<string, string>; teams: Record<string, string> }
export type KitlabRaw = { kit: unknown; assets: Record<string, { name: string; dataUrl: string; w: number; h: number }> }
export interface ExportResult { ok: boolean; message: string; folder?: string; snapshotId?: string }

/** A team with kits of ours in KitCreatorData	eams (its active version, else the newest) — see ui/WorldMismatch.tsx */
export interface StoredTeam { id: number; name: string; league: string; snapshot: string; active: boolean; slots: string[]; draftOnly: boolean; thumbs: Record<string, string> }
export interface RemapReq { from: number; to: number; name: string; league: string }
export interface KitFolder { folder: string; leaf: string; slots: string[] }
export interface KitIssue { teamId: number; folder: string; slot: string; severity: 'error' | 'warn'; code: string; detail: string }
export interface CompGroup { name: string; label: string; ids: number[] }
export interface MapLine { id: number; folder: string; ours: boolean }

export interface KcApi {
  getSettings(): Promise<Settings>
  getVersion(): Promise<string>
  checkUpdate(auto?: boolean): Promise<UpdateInfo | null>
  installUpdate(url: string, version: string): Promise<void>
  onUpdateProgress(cb: (pct: number) => void): () => void
  saveSettings(s: Partial<Settings>): Promise<Settings>
  pickFolder(title?: string): Promise<string | null>
  pickFiles(filters: { name: string; extensions: string[] }[], multi?: boolean): Promise<string[]>
  saveFile(defaultName: string, data: Uint8Array): Promise<string | null>
  /** A 2048 × 2048 PSD; each layer is 2048 × 2048 RGBA, the bottom one first. */
  savePsd(defaultName: string, layers: { name: string; data: Uint8Array | Uint8ClampedArray }[]): Promise<string | null>
  /** A PSD flattened onto 2048 × 2048 without the layer called `skip` and without hidden layers. */
  readPsdFlat(path: string, skip: string): Promise<RgbaImage | null>
  /** A GIMP .xcf flattened the same way (needs GIMP 3 installed: it does the reading). */
  readXcfFlat(path: string, skip: string): Promise<RgbaImage | null>

  openGame(root: string): Promise<GameStatus>
  listTeams(): Promise<TeamInfo[]>
  thumbStamp(teamId: number, slot: string): Promise<string>
  thumbGet(name: string, stamp: string): Promise<Uint8Array | null>
  thumbPut(name: string, stamp: string, png: Uint8Array): Promise<void>
  readKitTexture(teamId: number, slot: string, part: 'kit' | 'back' | 'leg' | 'name' | 'chest', mip: number): Promise<RgbaImage | null>
  readEmblem(teamId: number): Promise<Uint8Array | null>
  readModel(name: string): Promise<MeshDto[]>
  listCollars(): Promise<number[]>
  listNumberSets(): Promise<NumberSet[]>
  /** teams whose number textures are identical, as one list of team ids per group */
  listNumberGroups(): Promise<number[][]>

  listFonts(): Promise<string[]>
  userFontFiles(): Promise<[string, boolean, string][]>
  readFile(path: string): Promise<Uint8Array>
  decodeImageFile(path: string): Promise<RgbaImage | null> // DDS / FTEX → RGBA (PNG etc. are decoded in the renderer)
  fetchUrl(url: string): Promise<{ data: Uint8Array; mime: string }>
  listLibrary(): Promise<LibraryItem[]>
  /** pattern / graphic libraries: category folders are created on first call */
  listTextures(kind: 'patterns' | 'graphics'): Promise<{ root: string; categories: string[]; items: { path: string; name: string; category: string }[] }>

  /** keepAs: only store a version with this name, without writing it to the game */
  exportTeam(t: TeamExport, projectJson: string, thumbPng?: Uint8Array, keepAs?: string): Promise<ExportResult>
  /** writes the team's kits in the Sider kit-server layout into `dest` (does not touch the game) */
  exportKitserver(t: TeamExport, dest: string): Promise<string>
  restoreOriginal(teamId: number): Promise<ExportResult>
  listSnapshots(teamId: number): Promise<SnapshotInfo[]>
  saveSnapshot(teamId: number, name: string, fromSnapshot?: string): Promise<SnapshotInfo>
  renameSnapshot(teamId: number, id: string, name: string): Promise<void>
  deleteSnapshot(teamId: number, id: string): Promise<void>
  activateSnapshot(teamId: number, id: string): Promise<ExportResult>
  loadSnapshotProject(teamId: number, id: string): Promise<string | null>
  listStoredTeams(): Promise<StoredTeam[]>
  readStoredKit(teamId: number, slot: string, mip: number): Promise<RgbaImage | null>
  /** moves the stored kits of old team ids to new ones (world update); returns one message per team that failed */
  remapTeams(maps: RemapReq[]): Promise<string[]>
  /** kit-server side: map.txt lines, team folders in content\kits (not ours), one kit texture of a folder, and "id → folder" entries (our map.txt section) */
  listMapLines(): Promise<MapLine[]>
  listKitFolders(): Promise<KitFolder[]>
  checkKits(): Promise<KitIssue[]>
  readRefereeFolder(folder: string, n: number, mip: number): Promise<RgbaImage | null>
  listCompGroups(): Promise<CompGroup[]>
  /** Competitions tab: catalogue, previews (PNG data URL), edits (stored in KitCreatorData and written to the Sider maps), share pack */
  compList(): Promise<CompCatalog>
  // adboards (beta)
  abList(): Promise<AbList>
  /** a small video (data URL) of a pattern or of a video file, for the editor's player */
  abCarpets(name: string): Promise<AbCarpet[]>
  abPlayer(source: string): Promise<string>
  /** 'loop' | 'centre' | 'sides': which of the editor's board layouts a pattern's models use */
  abLayout(name: string): Promise<string>
  /** one picture per second of the first `secs` seconds of a pattern's video, stacked */
  abPreview(name: string, secs: number): Promise<AbPreview>
  abLoad(name: string): Promise<unknown>
  abSave(design: unknown, strips: string[]): Promise<string>
  abDelete(name: string): Promise<void>
  abExportVideo(name: string, dest: string): Promise<void>
  /** which pattern each competition and club shows, and the picks made in the Competitions tab */
  /** the ffmpeg in use and whether the app installed its own copy; `size` is the download in bytes */
  ffmpegInfo(): Promise<{ ours: boolean; found: string | null; size: number }>
  /** downloads and installs ffmpeg into KitCreatorData (only on the user's click) */
  ffmpegInstall(): Promise<Settings>
  ffmpegRemove(): Promise<Settings>
  onFfmpegProgress(cb: (pct: number) => void): () => void
  abAssigned(): Promise<{ now: AbPicks; mine: AbPicks }>
  abAssign(kind: 'comp' | 'team', id: number, pattern: string | null): Promise<void>
  compPreview(kind: 'stadium' | 'ball' | 'logo' | 'badge' | 'coach' | 'emblem' | 'scoreboard', key: string): Promise<string | null>
  compSet(id: number, patch: CompPatch): Promise<CompState>
  compTeamStadium(teamId: number, pick: StadiumPick | null): Promise<CompState>
  compTeamSet(teamId: number, patch: TeamPatch): Promise<CompState>
  compResetAll(): Promise<void>
  /** true: Competitions tab changes saved in the app that the game does not have yet */
  compPending(): Promise<boolean>
  compApply(): Promise<void>
  /** Scoreboards tab: look inside a pack (AFP files), preview textures (PNG data URL), edit the app's own copies (KitCreator_*) */
  sbFiles(folder: string): Promise<SbFile[]>
  sbInspect(folder: string, rel: string): Promise<SbInspect>
  sbTexture(folder: string, rel: string, index: number): Promise<string>
  sbMakeCopy(src: string, name: string): Promise<string>
  sbImport(path: string, name: string): Promise<string>
  sbVariants(folder: string): Promise<SbVariant[]>
  sbTeamColors(): Promise<SbTeamColor[]>
  sbAddVariantFile(folder: string, variant: string, rel: string): Promise<void>
  sbReplaceTexture(folder: string, rel: string, index: number, path: string): Promise<void>
  sbExportTexture(folder: string, rel: string, index: number): Promise<string | null>
  sbPlateColors(folder: string, rel: string, uv: number): Promise<SbColor[]>
  sbRecolor(folder: string, rel: string, uv: number, from: [number, number, number], to: [number, number, number], tol: number): Promise<number>
  sbSetUv(folder: string, rel: string, uv: number, rect: [number, number, number, number]): Promise<void>
  sbSetShape(folder: string, rel: string, index: number, vertices: [number, number][]): Promise<void>
  sbScene(folder: string, rel: string, scene: string, states: Record<string, string>, emblems: [number, number] | null, icons?: string[], noGuides?: boolean, hidden?: string[]): Promise<SbSceneView>
  sbExportImages(folder: string, images: SbImage[], dir: string): Promise<number>
  sbPieces(folder: string, rel: string, scene: string, states: Record<string, string>, hidden: string[]): Promise<SbPiece[]>
  sbExportPsd(folder: string, groups: { name: string; x: number; y: number; pieces: SbPiece[] }[], background: string | null, dir: string): Promise<number>
  sbImportImages(folder: string, dir: string): Promise<{ changed: number; /** to undo it with sbSwapImages */ backup: string | null }>
  /** Swaps the files an import changed with the copies kept from before it: once undoes it, again redoes it. */
  sbSwapImages(folder: string, id: string): Promise<void>
  sbImageUsage(folder: string, scenes: [string, string][]): Promise<SbImage[]>
  sbAnim(folder: string, rel: string, scene: string, states: Record<string, string>, emblems: [number, number] | null, icons: string[] | undefined, target: string, from: string, max?: number, hidden?: string[]): Promise<SbSceneView[]>
  compExport(): Promise<string | null>
  compImport(): Promise<string[] | null>
  readCompBadge(code: string): Promise<RgbaImage | null>
  teamBadge(teamId: number): Promise<string | null>
  listBadgeComps(teamId: number): Promise<{ code: string; label: string }[]>
  readFolderKit(folder: string, slot: string, mip: number): Promise<RgbaImage | null>
  mapFolders(maps: { to: number; folder: string }[]): Promise<string[]>
  exportSnapshotZip(teamId: number, id: string): Promise<string | null>
  backupOriginalZip(teamId: number): Promise<string | null>
  openPath(p: string): Promise<string>

  saveDraft(teamId: number, projectJson: string, thumbs: Record<string, string>, exported?: boolean): Promise<void>
  loadDraft(teamId: number): Promise<string | null>
  /** named shirt templates (KitCreatorData/templates): JSON of { id, name, date, kit, assets } */
  saveUserTemplate(id: string, json: string): Promise<void>
  /** .kitlab: writes the file (save dialog; null = cancelled) / reads and checks one */
  exportKitlab(name: string, manifest: string, assets: { id: string; dataUrl: string }[], previews: { id: string; dataUrl: string }[]): Promise<string | null>
  /** texture analyser: splits a kit texture (PNG data URL) into colour masks and details (see analyze.ts) */
  /** texture analyser, phase B: a flat-colour mask (PNG data URL) as closed Bézier paths in texture px */
  vectorizeMask(dataUrl: string, opts: { tolerance?: number; minArea?: number; corner?: number }): Promise<unknown>
  analyzeTexture(dataUrl: string, opts: { colors?: number; sensitivity?: number }): Promise<unknown>
  readKitlab(path: string): Promise<KitlabRaw>
  /** the bytes of a .kitlab dropped on the window */
  readKitlabBytes(data: Uint8Array): Promise<KitlabRaw>
  listUserTemplates(): Promise<string[]>
  /** saved layer sets (KitCreatorData/layers): JSON of { id, name, date, layers, assets, thumb } */
  saveUserLayers(id: string, json: string): Promise<void>
  listUserLayers(): Promise<string[]>
  deleteUserLayers(id: string): Promise<void>
  deleteUserTemplate(id: string): Promise<void>
  /** full kit textures (PNG / JPG) in KitCreatorData/templates */
  listTemplateImages(): Promise<{ path: string; name: string; category: string }[]>
  renameTemplateImage(path: string, name: string): Promise<string>
  deleteTemplateImage(path: string): Promise<void>
  templateDirPath(): Promise<string>
  /** colour of the screen pixel under the mouse (eyedropper) */
  screenPixel(): Promise<string>
  /** why the game may not show this team's kit-server kits (unlicensed club), or null */
  licenceHint(teamId: number): Promise<string | null>
  deleteDraft(teamId: number): Promise<void>
  listDrafts(): Promise<DraftInfo[]>

  onProgress(cb: (msg: string) => void): () => void
  /** Starts Sider (if not running) and then the game. */
  launchGame(): Promise<string>
}

declare global {
  interface Window { kc: KcApi }
}

export interface StadiumPick { id: string; name: string; folder: string }
export interface BallPick { id: string; name: string; folder: string }
export interface CompAssign { stadium?: StadiumPick | null; scoreboard?: string | null; ball?: BallPick | null; logo?: boolean; badge?: boolean }
export interface TeamEdit { color1?: string | null; color2?: string | null; emblem?: boolean; name?: string | null; abbr?: string | null; coachKey?: number | null; coachName?: string | null; coachPhoto?: boolean; rivals?: number[] | null }
export interface TeamPatch { color1?: string | null; color2?: string | null; emblemPath?: string | null; name?: string | null; abbr?: string | null; coachKey?: number | null; coachName?: string | null; coachPhotoPath?: string | null; rivals?: number[] | null; reset?: boolean }
export interface CompState { comps: Record<number, CompAssign>; teamStadiums: Record<number, StadiumPick>; teams: Record<number, TeamEdit>; pending?: boolean }
export interface CompPatch { stadium?: StadiumPick | null; scoreboard?: string | null; ball?: BallPick | null; logoPath?: string | null; badgePath?: string | null; reset?: boolean }
export interface CompCatalog {
  comps: { id: number; name: string; fileName: string; teams: number[]; group: string; order: number; siderIds: number[]; now: [string, string, string] }[]
  stadiums: (StadiumPick & { group: string })[]
  balls: (BallPick & { preview: boolean; group: string })[]
  scoreboards: { folder: string; name: string; group: string; preview: boolean }[]
  state: CompState
  current: { stadiums: Record<number, string>; scoreboards: Record<number, string>; balls: Record<number, string>; teamStadiums: Record<number, string>; teamStadiumFolders: Record<number, string> }
  has: string[]
  coaches: [number, string][]
  teamCoach: Record<number, number>
  rivals: Record<number, number[]>
  teamColors: Record<number, [string, string]>
}

export interface SbFile { rel: string; textures: number; size: number }
export interface SbVariant { path: string; kind: string; files: number }
export interface SbTeamColor { color: string; teams: number[] }
export interface SbTex { index: number; name: string; width: number; height: number; format: string; editable: boolean }
export interface SbUv { index: number; tex: number; x1: number; y1: number; x2: number; y2: number; name: string | null }
export interface SbShape { index: number; name: string; vertices: [number, number][] }
export interface SbScene { name: string; width: number; height: number }
export interface SbInspect { textures: SbTex[]; uvs: SbUv[]; shapes: SbShape[]; scenes: SbScene[] }
export interface SbStateGroup { target: string; labels: string[]; current: string; frames: number[]; count: number }
export interface SbSlot { name: string; x: number; y: number }
export interface SbBox { scene: string; name: string; x: number; y: number; w: number; h: number; a: number; light: boolean }
export interface SbSceneView { fps: number; boxes: SbBox[]; image: string; width: number; height: number; originX: number; originY: number; scale: number; missing: string[]; groups: SbStateGroup[]; slots: SbSlot[] }
export interface SbImage { name: string; rel: string; tex: number; x: number; y: number; w: number; h: number }
/** A piece of a pack image a scene draws; `m` maps its pixels to scene px. */
export interface SbPiece extends SbImage { m: number[] }
export interface SbColor { rgb: [number, number, number]; count: number }

export interface AbPattern { name: string; source: 'pack' | 'game' | 'own'; conds: { compeid: number; hometeamid: number; pattern: string }[]; label: string | null }
export interface AbList { patterns: AbPattern[]; ffmpeg: string | null }
export interface AbPreview { url: string; count: number; width: number; height: number }
/** a carpet on the grass beside a goal: one texture, the part of it that shows and where it lies */
export interface AbCarpet {
  face: string
  side: 'left' | 'right'
  width: number
  height: number
  rect: [number, number, number, number]
  image: string | null
  places: { points: [number, number, number, number][]; tris: number[] }[]
}
