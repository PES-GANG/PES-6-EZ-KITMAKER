import type React from 'react'
import type { KitDesign, TeamProject, Asset, OverlayLayer, Fill } from '../../model/design'
import type { GlyphAtlas } from '../../compositor/decorate'
import type { CamView } from '../../three/KitViewer'
import type { Tab, Fly } from './consts'

/** What every editor tab needs from the Editor (the kit being edited and the ways to change it). */
export interface TabCtx {
  tab: Tab
  kit: KitDesign
  project: TeamProject
  assets: Record<string, Asset>
  atlases: Record<string, GlyphAtlas | undefined>
  up: (fn: (k: KitDesign) => KitDesign) => void
  setProject: (fn: (p: TeamProject) => TeamProject, record?: boolean) => void
  setActiveSlot: (s: string) => void
  notify: (kind: 'ok' | 'err', text: string) => void
  addAsset: (a: Asset) => void
  go: (view: CamView, force?: boolean) => void
  setFly: (f: Fly | null) => void
  /** kit.config value (a number, or the default) and its setter */
  cfg: (key: string, d: number) => number
  setCfg: (key: string, v: number | string) => void
  setLayer: (id: string, fn: (l: OverlayLayer) => OverlayLayer) => void
  setFill: (part: 'shirt' | 'sleeves' | 'shorts' | 'socks', f: Fill) => void
  /** onPointerDown handler that points the 3D camera at a view */
  at: (view: CamView) => (e: React.PointerEvent) => void
}
