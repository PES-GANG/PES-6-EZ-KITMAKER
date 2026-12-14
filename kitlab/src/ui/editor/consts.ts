import type { PanelKind, KitDesign, OverlayLayer, LogoTint, FabricZone, Zone, Logos, Asset } from '../../model/design'
import { solid } from '../../model/design'
import { TORSO_PATTERNS, SLEEVE_PATTERNS, SHORTS_PATTERNS, SOCKS_PATTERNS } from '../../compositor/patterns'
import { type CamView } from '../../three/KitViewer'
import { type IconName } from '../icons'
import { type PatternPart } from '../../previews'

export type Tab = 'origin' | 'shirt' | 'shorts' | 'socks' | 'armband' | 'logos' | 'numbers'
export const TAB_ICONS: Record<Tab, IconName> = { origin: 'gear', shirt: 'base', shorts: 'shorts', socks: 'sock', armband: 'armband', logos: 'logo', numbers: 'number' }
export const TAB_SHORT: Record<Tab, string> = { origin: 'Geral', shirt: 'Camisola', shorts: 'Calções', socks: 'Meias', armband: 'Capitão', logos: 'Logos', numbers: 'Números' }
export const TABS: [Tab, string, CamView][] = [['origin', 'Configurações', 'all'], ['shirt', 'Camisola', 'front'], ['shorts', 'Calções', 'shorts'], ['socks', 'Meias', 'socks'], ['armband', 'Braçadeira', 'sleeve'], ['logos', 'Logos', 'front'], ['numbers', 'Números', 'back']]
export const TINTS: [LogoTint, string][] = [['original', 'Cores originais'], ['bw', 'Preto e branco (monocromático)'], ['auto', 'Automático (contraste)'], ['mono', 'Uma cor'], ['white', 'Branco'], ['black', 'Preto']]
export const CLEAN_AREAS: [string, string][] = [['crest', 'Emblema'], ['brand', 'Marca'], ['sponsor', 'Patrocinador (peito)'], ['back', 'Patrocinador (costas)'], ['sleeves', 'Mangas'], ['shorts', 'Calções'], ['socks', 'Meias']]
export const SHAPES: [NonNullable<OverlayLayer['shape']>, string][] = [
  ['band', 'Faixa horizontal'], ['stripeH', 'Risca horizontal'], ['stripeV', 'Risca vertical'], ['panelSides', 'Painéis laterais'],
  ['shoulders', 'Ombros'], ['yoke', 'Peitilho em V'], ['hem', 'Bainha'], ['collarV', 'Decote em V']
]
export const STRIPED = ['stripes', 'pinstripes', 'hoops', 'thinHoops', 'halfHoops']
/** Categories of the built-in designs in the Designs panel. */
export const DESIGN_CAT: Record<string, string> = { vbands: 'Riscas', hbands: 'Faixas & Xadrez', checkers: 'Faixas & Xadrez', zigzag: 'Riscas', waves: 'Riscas', cross: 'Faixas & Xadrez', cross2: 'Faixas & Xadrez', cross2v2: 'Faixas & Xadrez', rect: 'Padrões & Formas', triangle: 'Padrões & Formas', circle: 'Padrões & Formas', shapes: 'Padrões & Formas' }
export const SHAPE_CAT: Record<string, string> = { band: 'Faixas & Xadrez', stripeH: 'Faixas & Xadrez', stripeV: 'Faixas & Xadrez', hem: 'Faixas & Xadrez', panelSides: 'Painéis Laterais', shoulders: 'Painéis de Ombro', yoke: 'Gola', collarV: 'Gola' }
/** Order of the Designs panel's categories (the rest after them). */
export const CAT_ORDER = ['Riscas', 'Faixas & Xadrez', 'Gradientes', 'Gola', 'Painéis', 'Painéis Laterais', 'Painéis de Ombro', 'Punhos', 'Padrões & Formas']
export const PANEL_LABEL: Record<string, string> = { sides: 'Lateral', shoulders: 'Ombro', cuffs: 'Punho', shortsHem: 'Bainha', shortsSides: 'Faixa lateral', sockFold: 'Dobra', sockTrim: 'Remate', neck: 'Gola' }
/** A fixed row at the bottom of the layer list (base, collar, sleeves…): opens its own settings. */
export interface FixedRow { id: string; label: string; icon: IconName; color?: string; setColor?: (c: string) => void; body: JSX.Element; cam?: CamView; movable?: boolean /* can be dragged among the layers, takes a mask */; mask?: string }
export const PANELS: [PanelKind, string, 'torso' | 'shorts' | 'socks', number][] = [
  ['cuffs', 'Punhos', 'torso', 40], ['sides', 'Painéis laterais', 'torso', 90], ['shoulders', 'Painéis de ombro', 'torso', 70], ['neck', 'Painel da gola', 'torso', 50],
  ['shortsHem', 'Bainha', 'shorts', 60], ['shortsSides', 'Faixa lateral', 'shorts', 50],
  ['sockFold', 'Dobra', 'socks', 84], ['sockTrim', 'Remate', 'socks', 16]
]
export const BLEND_OPTIONS: [string, string][] = [
  ['source-over', 'Normal'], ['darken', 'Escurecer'], ['multiply', 'Multiplicar'], ['color-burn', 'Queimar cor'],
  ['lighten', 'Aclarar'], ['screen', 'Clarear (ecrã)'], ['color-dodge', 'Subexpor cor'],
  ['overlay', 'Sobrepor'], ['soft-light', 'Luz suave'], ['hard-light', 'Luz forte'],
  ['difference', 'Diferença'], ['exclusion', 'Exclusão'],
  ['hue', 'Matiz'], ['saturation', 'Saturação'], ['color', 'Cor'], ['luminosity', 'Luminosidade']
]
export const SHIRT_MODELS: [number, string][] = [[144, 'Normal'], [151, 'Manga semi-longa'], [160, 'Largo'], [176, 'Clássico']]
export const COLLAR_STYLES: [NonNullable<KitDesign['collar']>['style'], string][] = [['solid', 'Uma cor'], ['tipped', 'Rebordo'], ['twoTone', 'Duas cores'], ['stripes2', 'Duas riscas'], ['stripes3', 'Três riscas']]
export const CUFF_STYLES: [NonNullable<KitDesign['cuffs']>['style'], string][] = [['none', 'Sem punho'], ['solid', 'Punho liso'], ['tipped', 'Rebordo'], ['stripes2', 'Duas riscas'], ['stripes3', 'Três riscas']]
export const ZONES: [Zone, string][] = [['front', 'Peito'], ['back', 'Costas'], ['sleeves', 'Mangas']]
export const PATTERN_LISTS: Record<PatternPart, [string, string][]> = { torso: TORSO_PATTERNS, sleeves: SLEEVE_PATTERNS, shorts: SHORTS_PATTERNS, socks: SOCKS_PATTERNS }
export const RECOLOR_PARTS: Record<string, [string, string][]> = { shirt: [['shirt', 'Camisola'], ['sleeves', 'Mangas'], ['collar', 'Gola']], shorts: [['shorts', 'Calções']], socks: [['socks', 'Meias']] }

export type Fly =
  | { kind: 'template' } | { kind: 'pattern'; part: 'sleeves' | 'shorts' | 'socks' } | { kind: 'layerPattern'; layer: string }
  | { kind: 'collar'; winter?: boolean } | { kind: 'shirtModel' }
  | { kind: 'fabric'; id: string } | { kind: 'numberSet'; target: 'both' | 'numbers' | 'name' | 'chest' | 'leg' }

/** Layers copied with the right-click menu (kept while the app is open, so they can be pasted into another kit). */
/** Drag type of the layer list (rows, fixed rows, mask handles): other drops are ignored. */
export const KC_DRAG = 'application/x-kitlab-layer'
export const CAM_LABELS: Record<CamView, string> = { all: 'Kit completo', front: 'Camisola (frente)', back: 'Camisola (costas)', sleeve: 'Mangas', collar: 'Gola', shorts: 'Calções', socks: 'Meias', threeL: '¾ esquerda', side: 'Lado esquerdo', threeBack: '¾ costas', sideR: 'Lado direito', threeR: '¾ direita' }

/** Collar categories → the game's collar models in them (picked by eye from the model previews; buttons win over the neckline shape). */
export const COLLAR_SHAPES: [string, string, number[]][] = [
  ['round', 'Gola redonda', [1, 4, 13, 33, 37, 39, 43, 44, 48, 74, 91, 92, 109, 111, 128, 129, 132, 901, 905]],
  ['v', 'Gola em V', [2, 3, 10, 11, 15, 16, 17, 21, 23, 27, 31, 32, 35, 45, 47, 50, 54, 62, 68, 72, 87, 96, 98, 116, 119, 124, 126, 130, 133, 135, 136, 137, 138, 902, 906]],
  ['square', 'Gola quadrada', [12, 19, 22, 38, 40, 56, 57, 61, 69, 907, 908, 909, 910]],
  ['flaps', 'Gola com abas', [5, 6, 8, 9, 18, 20, 25, 26, 28, 30, 36, 51, 55, 58, 59, 66, 73, 76, 78, 80, 84, 94, 95, 97, 113, 115, 117, 118, 121, 123, 903, 904, 913, 914, 915]],
  ['asym', 'Gola assimétrica', [52, 53, 93, 112, 120, 122]],
  ['slit', 'Gola com fenda', [14, 24, 29, 34, 41, 42, 46, 49, 60, 65, 71, 75, 85, 88, 99, 101, 104, 105, 127, 131, 911]],
  ['buttons', 'Gola com botões', [7, 63, 64, 67, 70, 77, 79, 81, 82, 83, 86, 89, 103, 106, 108, 110, 114, 125, 912]],
  ['laces', 'Gola com cordões', [90, 100, 102, 107, 134]]
]

export const TEXT_PLACEMENTS: [string, string][] = [
  ['front', 'Frente'], ['back', 'Costas'], ['frontBack', 'Frente e costas'], ['sleeveL', 'Manga esquerda'], ['sleeveR', 'Manga direita'],
  ['sleeves', 'Ambas as mangas'], ['sleevesMirror', 'Ambas as mangas (espelhadas)'], ['sleevesInv', 'Ambas as mangas (invertidas)'],
  ['sideR', 'Lado direito'], ['sideL', 'Lado esquerdo'], ['sides', 'Lados'], ['sidesMirror', 'Lados (espelhados)'], ['sidesMirrorInv', 'Lados (espelhados invertidos)'],
  ['armband', 'Braçadeira de capitão'], ['backCollar', 'Gola']
]
/**
 * Library pattern → layer asset. Mostly grey images become a mask (dark or opaque drawing = pattern, light or
 * transparent = background) so the pattern takes the layer colour; coloured images are kept as they are.
 */
export const FRONT_Y = 1400 // vertical centre of the front frame (offsets are measured from here)
export const ROT_SNAPS = [-180, -135, -90, -45, 0, 45, 90, 135, 180]
export const FABRIC_ZONES: [FabricZone, string][] = [...ZONES, ['shorts', 'Calções'], ['socks', 'Meias']]
export type ListKey = 'sponsors' | 'backSponsors' | 'sleeveBadges' | 'shortsSponsors' | 'socksSponsors'
/** The graphics / patterns picker being shown: which kind, for which part, and the layer it replaces (if any). */
export type TexPick = { kind: 'patterns' | 'graphics'; part: 'torso' | 'shorts' | 'socks'; category?: string; replace?: string; /** what `replace` was when the panel opened ('' = adding), kept while the picks replace the layer */ from?: string }
/** A template saved in the app (KitCreatorData). */
export type UserTpl = { id: string; name: string; date: string; kit: KitDesign; assets: Record<string, Asset> }
