import { useCallback, useMemo } from 'react'
import type { KitDesign, TeamProject } from '../../model/design'
import type { NamedColor } from '../ColorPicker'
import { pickColorTarget } from '../common'

/** What every colour field offers: the kit's own colours and the team's, "apply to all", and the eyedropper. */
export function useColorCtx(kit: KitDesign, project: TeamProject, notify: (kind: 'ok' | 'err', text: string) => void, swapColor: (from: string, to: string) => void) {
  const onPickColor = useCallback((hex: string) => {
    navigator.clipboard?.writeText(hex).catch(() => undefined)
    notify('ok', pickColorTarget(hex) ? `Cor ${hex} aplicada ao último campo de cor` : `Cor ${hex} copiada — clica num campo de cor para a usar`)
  }, [notify])
  // every colour already used by the team's kits, offered as swatches by all colour fields
  const teamColors = useMemo(() => {
    const set = new Set<string>()
    const walk = (v: unknown): void => {
      if (typeof v === 'string') { if (/^#[0-9a-f]{6}$/i.test(v)) set.add(v.toLowerCase()) }
      else if (Array.isArray(v)) v.forEach(walk)
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (k !== 'dataUrl') walk(x)
    }
    for (const k of project.kits) walk([k.colors, k.fills, k.collar, k.cuffs, k.layers, k.armband, k.numbers])
    return [...set].slice(0, 40)
  }, [project.kits])
  // colour picker: "apply to all" swaps one colour everywhere in this kit; presets = kit + team colours
  const colorCtx = {
    applyAll: (from: string, to: string): void => {
      swapColor(from, to)
      notify('ok', `${from} → ${to} em todo o equipamento`)
    },
    presets: [
      ...([['Camisola', kit.colors.shirt], ['Secundária', kit.colors.shirt2], ['Terciária', kit.colors.shirt3], ['Mangas', kit.colors.sleeves], ['Gola', kit.colors.collar], ['Calções', kit.colors.shorts], ['Meias', kit.colors.socks]] as [string, string][]).map(([name, color]) => ({ name: 'Kit · ' + name, color })),
      ...teamColors.map((color) => ({ name: 'Equipa · ' + color, color }))
    ] as NamedColor[]
  }
  return { onPickColor, teamColors, colorCtx }
}
