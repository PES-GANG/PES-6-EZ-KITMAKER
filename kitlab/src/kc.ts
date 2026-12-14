/**
 * window.kc on top of Tauri: same API as the Electron preload (src/shared/ipc.ts), so the UI is unchanged.
 * Binary results come back as raw ArrayBuffers; big uploads (export, saveFile) go as one packed raw body:
 * [u32 headerLen][header JSON][blob…], header.blobs = byte lengths.
 */
import { t } from './i18n'
import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { KcApi, MeshDto } from '@shared/ipc'
import type { RgbaImage, TeamExport } from '@shared/types'

const bytes = (b: ArrayBuffer | Uint8Array | number[]): Uint8Array =>
  b instanceof Uint8Array ? b : b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b)

/** [u32 w][u32 h][rgba…] or empty → null */
function rgba(b: ArrayBuffer): RgbaImage | null {
  if (!b || b.byteLength < 8) return null
  const v = new DataView(b)
  return { width: v.getUint32(0, true), height: v.getUint32(4, true), data: new Uint8Array(b, 8) }
}

function pack(header: Record<string, unknown>, blobs: Uint8Array[]): Uint8Array {
  const h = new TextEncoder().encode(JSON.stringify({ ...header, blobs: blobs.map((b) => b.byteLength) }))
  const total = 4 + h.byteLength + blobs.reduce((s, b) => s + b.byteLength, 0)
  const out = new Uint8Array(total)
  new DataView(out.buffer).setUint32(0, h.byteLength, true)
  out.set(h, 4)
  let p = 4 + h.byteLength
  for (const b of blobs) { out.set(b, p); p += b.byteLength }
  return out
}

function packTeam(t: TeamExport): { team: object; blobs: Uint8Array[] } {
  const blobs: Uint8Array[] = []
  const ref = (img?: RgbaImage): { width: number; height: number; blob: number } | undefined => {
    if (!img) return undefined
    blobs.push(bytes(img.data as Uint8Array))
    return { width: img.width, height: img.height, blob: blobs.length - 1 }
  }
  const team = {
    teamId: t.teamId, teamName: t.teamName, league: t.league, emblem: ref(t.emblem),
    kits: t.kits.map((k) => ({ slot: k.slot, kit: ref(k.kit), back: ref(k.back), leg: ref(k.leg), name: ref(k.name), chest: ref(k.chest), config: k.config, format: k.format, competition: k.competition || undefined }))
  }
  return { team, blobs }
}

const call = <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => invoke<T>(cmd, args)

export const kc: KcApi & { launchGame(): Promise<string> } = {
  getSettings: () => call('get_settings'),
  getVersion: () => call('get_version'),
  checkUpdate: (auto) => call('check_update', { auto }),
  installUpdate: (url, version) => call('install_update', { url, version }),
  onUpdateProgress: (cb) => {
    let off: (() => void) | null = null
    let dead = false
    listen<number>('kc:update-progress', (e) => cb(e.payload)).then((u) => { if (dead) u(); else off = u })
    return () => { dead = true; off?.() }
  },
  saveSettings: (s) => call('save_settings', { s }),
  pickFolder: (title) => call('pick_folder', { title: title && t(title) }), // native dialogs are not reached by the DOM translation
  pickFiles: (filters, multi) => call('pick_files', { filters: filters.map((f) => ({ ...f, name: t(f.name) })), multi }),
  saveFile: (name, data) => invoke('save_file', pack({ name }, [bytes(data)])),
  savePsd: (name, layers) => invoke('save_psd', pack({ name, layers: layers.map((l, i) => ({ name: l.name, blob: i })) }, layers.map((l) => bytes(l.data)))),
  readPsdFlat: async (path, skip) => rgba(await call<ArrayBuffer>('read_psd_flat', { path, skip })),
  readXcfFlat: async (path, skip) => rgba(await call<ArrayBuffer>('read_xcf_flat', { path, skip })),

  openGame: (root) => call('open_game', { root }),
  listTeams: () => call('list_teams'),
  thumbStamp: (teamId, slot) => call('thumb_stamp', { teamId, slot }),
  thumbGet: async (name, stamp) => { const b = await call<ArrayBuffer>('thumb_get', { name, stamp }); return b && b.byteLength ? new Uint8Array(b) : null },
  thumbPut: (name, stamp, png) => invoke('thumb_put', pack({ name, stamp }, [png])),
  readKitTexture: async (teamId, slot, part, mip) => rgba(await call<ArrayBuffer>('read_kit_texture', { teamId, slot, part, mip })),
  readEmblem: async (teamId) => {
    const b = await call<ArrayBuffer>('read_emblem', { teamId })
    return b && b.byteLength ? new Uint8Array(b) : null
  },
  readModel: async (name) => {
    const ms = await call<{ positions: number[]; normals: number[] | null; uvs: number[]; indices: number[] }[]>('read_model', { name })
    return ms.map((m): MeshDto => ({
      positions: new Float32Array(m.positions), normals: m.normals ? new Float32Array(m.normals) : null,
      uvs: new Float32Array(m.uvs), indices: new Uint16Array(m.indices)
    }))
  },
  listCollars: () => call('list_collars'),
  listNumberSets: () => call('list_number_sets'),
  listNumberGroups: () => call('list_number_groups'),

  listFonts: () => call<string[]>('list_fonts'),
  userFontFiles: () => call<[string, boolean, string][]>('user_font_files'),
  readFile: async (path) => new Uint8Array(await call<ArrayBuffer>('read_file', { path })),
  decodeImageFile: async (path) => rgba(await call<ArrayBuffer>('decode_image_file', { path })),
  fetchUrl: async (url) => {
    const b = await call<ArrayBuffer>('fetch_url', { url })
    const n = new DataView(b).getUint32(0, true)
    return { mime: new TextDecoder().decode(new Uint8Array(b, 4, n)), data: new Uint8Array(b, 4 + n) }
  },
  listLibrary: () => call('list_library'),
  listTextures: (kind) => call('list_textures', { kind }),

  exportTeam: (t: TeamExport, projectJson, thumbPng, keepAs) => {
    const { team, blobs } = packTeam(t)
    let thumb: number | undefined
    if (thumbPng) { blobs.push(thumbPng); thumb = blobs.length - 1 }
    return invoke('export_team', pack({ team, project: projectJson, thumb, keepAs }, blobs))
  },
  exportKitserver: (t: TeamExport, dest) => {
    const { team, blobs } = packTeam(t)
    return invoke('export_kitserver', pack({ team, dest }, blobs))
  },
  restoreOriginal: (teamId) => call('restore_original', { teamId }),
  listSnapshots: (teamId) => call('list_snapshots', { teamId }),
  saveSnapshot: (teamId, name, fromSnapshot) => call('save_snapshot', { teamId, name, fromSnapshot }),
  renameSnapshot: (teamId, id, name) => call('rename_snapshot', { teamId, id, name }),
  deleteSnapshot: (teamId, id) => call('delete_snapshot', { teamId, id }),
  activateSnapshot: (teamId, id) => call('activate_snapshot', { teamId, id }),
  loadSnapshotProject: (teamId, id) => call('load_snapshot_project', { teamId, id }),
  listStoredTeams: () => call('list_stored_teams'),
  readStoredKit: async (teamId, slot, mip) => rgba(await call<ArrayBuffer>('read_stored_kit', { teamId, slot, mip })),
  remapTeams: (maps) => call('remap_teams', { maps }),
  listMapLines: () => call('list_map_lines'),
  listKitFolders: () => call('list_kit_folders'),
  checkKits: () => call('check_kits'),
  readRefereeFolder: async (folder, n, mip) => rgba(await call<ArrayBuffer>('read_referee_folder', { folder, n, mip })),
  listCompGroups: () => call('list_comp_groups'),
  compList: () => call('comp_list'),
  abList: () => call('ab_list'),
  abCarpets: (name) => call('ab_carpets', { name }),
  abPlayer: async (source) => URL.createObjectURL(new Blob([await call<ArrayBuffer>('ab_player', { source })], { type: 'video/webm' })),
  abLayout: (name) => call('ab_layout', { name }),
  abPreview: (name, secs) => call('ab_preview', { name, secs }),
  abLoad: (name) => call('ab_load', { name }),
  abSave: (design, strips) => call('ab_save', { design, strips }),
  abDelete: (name) => call('ab_delete', { name }),
  abExportVideo: (name, dest) => call('ab_export_video', { name, dest }),
  onFfmpegProgress: (cb) => {
    let off: (() => void) | null = null
    let dead = false
    listen<number>('kc:ffmpeg-progress', (e) => cb(e.payload)).then((u) => { if (dead) u(); else off = u })
    return () => { dead = true; off?.() }
  },
  ffmpegInfo: () => call('ffmpeg_info'),
  ffmpegInstall: () => call('ffmpeg_install'),
  ffmpegRemove: () => call('ffmpeg_remove'),
  abAssigned: () => call('ab_assigned'),
  abAssign: (kind, id, pattern) => call('ab_assign', { kind, id, pattern }),
  compPreview: (kind, key) => call('comp_preview', { kind, key }),
  compSet: (id, patch) => call('comp_set', { id, patch }),
  compTeamStadium: (teamId, pick) => call('comp_team_stadium', { teamId, pick }),
  compTeamSet: (teamId, patch) => call('comp_team_set', { teamId, patch }),
  compResetAll: () => call('comp_reset_all'),
  compPending: () => call('comp_pending'),
  compApply: () => call('comp_apply'),
  compExport: () => call('comp_export'),
  compImport: () => call('comp_import'),
  sbFiles: (folder) => call('sb_files', { folder }),
  sbInspect: (folder, rel) => call('sb_inspect', { folder, rel }),
  sbTexture: (folder, rel, index) => call('sb_texture', { folder, rel, index }),
  sbMakeCopy: (src, name) => call('sb_make_copy', { src, name }),
  sbImport: (path, name) => call('sb_import', { path, name }),
  sbVariants: (folder) => call('sb_variants', { folder }),
  sbTeamColors: () => call('sb_team_colors'),
  sbAddVariantFile: (folder, variant, rel) => call('sb_add_variant_file', { folder, variant, rel }),
  sbReplaceTexture: (folder, rel, index, path) => call('sb_replace_texture', { folder, rel, index, path }),
  sbExportTexture: (folder, rel, index) => call('sb_export_texture', { folder, rel, index }),
  sbPlateColors: (folder, rel, uv) => call('sb_plate_colors', { folder, rel, uv }),
  sbRecolor: (folder, rel, uv, from, to, tol) => call('sb_recolor', { folder, rel, uv, from, to, tol }),
  sbSetUv: (folder, rel, uv, rect) => call('sb_set_uv', { folder, rel, uv, rect }),
  sbSetShape: (folder, rel, index, vertices) => call('sb_set_shape', { folder, rel, index, vertices }),
  sbExportImages: (folder, images, dir) => call('sb_export_images', { folder, images, dir }),
  sbPieces: (folder, rel, scene, states, hidden) => call('sb_pieces', { folder, rel, scene, states, hidden }),
  sbExportPsd: (folder, groups, background, dir) => call('sb_export_psd', { folder, groups, background, dir }),
  sbImportImages: (folder, dir) => call('sb_import_images', { folder, dir }),
  sbSwapImages: (folder, id) => call('sb_swap_images', { folder, id }),
  sbImageUsage: (folder, scenes) => call('sb_image_usage', { folder, scenes }),
  sbAnim: (folder, rel, scene, states, emblems, icons, target, from, max, hidden) => call('sb_anim', { folder, rel, scene, states, emblems, icons: icons ?? null, target, from, max: max ?? null, hidden: hidden ?? null }),
  sbScene: (folder, rel, scene, states, emblems, icons, noGuides, hidden) => call('sb_scene', { folder, rel, scene, states, emblems, icons: icons ?? null, noGuides: noGuides ?? null, hidden: hidden ?? null }),
  readCompBadge: async (code) => rgba(await call<ArrayBuffer>('read_comp_badge', { code })),
  teamBadge: (teamId) => call('team_badge', { teamId }),
  listBadgeComps: (teamId) => call('list_badge_comps', { teamId }),
  readFolderKit: async (folder, slot, mip) => rgba(await call<ArrayBuffer>('read_folder_kit', { folder, slot, mip })),
  mapFolders: (maps) => call('map_folders', { maps }),
  exportSnapshotZip: (teamId, id) => call('export_snapshot_zip', { teamId, id }),
  backupOriginalZip: (teamId) => call('backup_original_zip', { teamId }),
  openPath: (p) => call('open_path', { p }),

  saveDraft: (teamId, projectJson, thumbs, exported) => call('save_draft', { teamId, projectJson, thumbs, exported }),
  loadDraft: (teamId) => call('load_draft', { teamId }),
  saveUserTemplate: (id, json) => call('save_user_template', { id, json }),
  exportKitlab: (name, manifest, assets, previews) => call('export_kitlab', { name, manifest, assets, previews }),
  readKitlab: (path) => call('read_kitlab', { path }),
  readKitlabBytes: (data) => invoke('read_kitlab_bytes', data),
  vectorizeMask: (dataUrl, opts) => call('vectorize_mask', { dataUrl, opts }),
  analyzeTexture: (dataUrl, opts) => call('analyze_texture', { dataUrl, opts }),
  listUserTemplates: () => call('list_user_templates'),
  deleteUserTemplate: (id) => call('delete_user_template', { id }),
  saveUserLayers: (id, json) => call('save_user_layers', { id, json }),
  listUserLayers: () => call('list_user_layers'),
  deleteUserLayers: (id) => call('delete_user_layers', { id }),
  listTemplateImages: () => call('list_template_images'),
  renameTemplateImage: (path, name) => call('rename_template_image', { path, name }),
  deleteTemplateImage: (path) => call('delete_template_image', { path }),
  screenPixel: () => call('screen_pixel'),
  licenceHint: (teamId) => call('licence_hint', { teamId }),
  templateDirPath: () => call('template_dir_path'),
  deleteDraft: (teamId) => call('delete_draft', { teamId }),
  listDrafts: () => call('list_drafts'),

  onProgress: (cb) => {
    let off: (() => void) | null = null
    let dead = false
    listen<string>('kc:progress', (e) => cb(e.payload)).then((u) => { if (dead) u(); else off = u })
    return () => { dead = true; off?.() }
  },
  launchGame: () => call('launch_game')
}

window.kc = kc
