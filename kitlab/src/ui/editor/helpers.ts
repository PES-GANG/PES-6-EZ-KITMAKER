import type { KitDesign, OverlayLayer, LogoPlacement } from '../../model/design'
import { PANEL_STYLES, solid } from '../../model/design'
import { TORSO_PATTERNS, SHORTS_PATTERNS, TEXTURES } from '../../compositor/patterns'
import { COLLAR_DESIGNS } from '../../compositor/compose'
import { palette, type Img } from '../../compositor/images'
import { partAt } from '../../compositor/uv'
import { designDef, dp } from '../../compositor/designs'
import type { PartNumSpec } from '../../model/design'
import { SHAPES, CAT_ORDER, PANEL_LABEL, PANELS } from './consts'

export const catRank = (c: string): number => { const i = CAT_ORDER.indexOf(c); return i < 0 ? CAT_ORDER.length : i }
/** Folders of the Graphics library (and the built-in groups) merged into the panel's categories. */
export function graphicCat(c: string): string {
  const k = c.toLowerCase()
  if (/^(riscas?|listas?|risca única|lista única|chevron|ondas?|zigue)/.test(k)) return 'Riscas'
  if (/^(degrad|gradiente)/.test(k)) return 'Gradientes'
  if (/^(faixas?|xadrez|cruz|quartos|metades)/.test(k)) return 'Faixas & Xadrez'
  if (/^gola/.test(k)) return 'Gola'
  if (/^(padr|formas?)/.test(k)) return 'Padrões & Formas'
  return c
}
export function layerLabel(L: OverlayLayer | undefined): string {
  if (!L) return '—' // a row still anchored to a layer that was deleted
  if (L.name) return L.name
  if (L.kind === 'panel') return PANELS.find((p) => p[0] === L.panel)?.[1] ?? 'Painel'
  if (L.kind === 'group') return 'Grupo'
  if (L.kind === 'design') return designDef(L.design).label
  if (L.kind === 'vector') return 'Caneta'
  if (L.kind === 'collar') return 'Gola · ' + (COLLAR_DESIGNS.find((c) => c[0] === L.collarStyle)?.[1] ?? '')
  if (L.kind === 'freeform') return 'Pincel'
  if (L.kind === 'image' && L.fit === 'tile') return 'Padrão personalizado'
  return L.kind === 'pattern' ? `Design: ${(L.part === 'shorts' ? SHORTS_PATTERNS : TORSO_PATTERNS).find((t) => t[0] === L.pattern)?.[1] ?? L.pattern}`
    : L.kind === 'texture' ? TEXTURES.find((t) => t[0] === L.pattern)?.[1] ?? 'Textura'
      : L.kind === 'text' ? `“${L.text}”` : L.kind === 'image' ? (L.fit === 'part' ? 'Imagem (peça inteira)' : L.fit === 'uv' ? 'Textura' : 'Imagem/textura') : SHAPES.find((s) => s[0] === L.shape)?.[1] ?? 'Forma'
}
export function readWidth(): number { try { return Number(localStorage.getItem('kc.sidebar')) || 480 } catch { return 480 } }

export function partPalettes(img: Img): Record<string, string[]> {
  const k = (img as ImageBitmap).width / 2048
  const out: Record<string, string[]> = {}
  for (const part of ['shirt', 'sleeves', 'collar', 'shorts', 'socks']) out[part] = palette(img, 5, (x, y) => partAt(x / k, y / k) === part).filter((p) => p.share > 0.03).map((p) => p.color)
  return out
}

export const partSpec = (k: KitDesign, part: 'chest' | 'leg'): PartNumSpec => k.numbers[part] ?? { mode: 'same', fill: k.numbers.fill, outline: k.numbers.outline, outlineWidth: k.numbers.outlineWidth, font: k.numbers.font }
export const newLogo = (size: number, extra: Partial<LogoPlacement> = {}): LogoPlacement => ({ enabled: true, tint: 'auto', size, dx: 0, dy: 0, ...extra })

/** Colour slots a design layer uses (designs with "Número de cores" use that many). */
export function designCols(L: OverlayLayer): number {
  const def = designDef(L.design)
  return def.params.some((x) => x.key === 'n') ? Math.min(def.colors, Math.max(1, Math.round(Number(dp<number>(L, 'n'))))) : def.colors
}
/** "Ombro · Riscas (2 cores)": every panel is labelled the same way. */
export function panelLabel(L: OverlayLayer): string {
  const st = PANEL_STYLES.find((x) => x[0] === (L.pstyle ?? 'solid'))?.[1] ?? 'Liso'
  return (PANEL_LABEL[L.panel ?? 'sides'] ?? 'Painel') + ' · ' + st
}
/** The kit without the crest, brand and sponsors (the layer previews show only the design). */
export const stripLogos = (k: KitDesign): KitDesign => ({ ...k, logos: { ...k.logos, sponsors: [], backSponsors: [], sleeveBadges: [], crest: { ...k.logos.crest, enabled: false }, brand: { ...k.logos.brand, enabled: false } } })
