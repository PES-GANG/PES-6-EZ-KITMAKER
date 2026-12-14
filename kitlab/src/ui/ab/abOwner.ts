/** Which competition or club an adboard pattern belongs to, and the order the lists follow. */
import type { AbPattern, CompCatalog } from '@shared/ipc'
import { t as tr } from '../../i18n'
import { askConfirm } from '../dialogs'
import type { TeamInfo } from '@shared/types'

export const OTHER = 'Outros'
const INTL = ['Competições internacionais (clubes)', 'Competições internacionais (seleções)']
/** the competition catalog's own "other" group goes with ours */
export const groupLabel = (g: string): string => (!g || g === 'Outras competições' || g === 'Outras equipas' ? OTHER : g)
/** international first, "other" last */
export const groupRank = (g: string): number => (g === OTHER ? 99 : INTL.includes(g) ? INTL.indexOf(g) : 10)

export interface Owner {
  group: string; title: string
  /** competitions: league divisions first, then the cups */
  order: number
  comp?: number; team?: number
}
type Comp = CompCatalog['comps'][number]

/** packs whose rules do not say (or say it wrong) */
const KNOWN: Record<string, { comp?: number; team?: number; group?: string; title?: string; order?: number }> = {
  p_global: { group: OTHER, title: 'Genérico do jogo' },
  arab_kingcup: { group: 'Arábia Saudita', title: "King's Cup", order: 10 },
  arab_supercup: { group: 'Arábia Saudita', title: 'Supertaça Saudita', order: 30 },
  eng_facup: { comp: 15 }, p_porliganos: { comp: 14 }, p_spasegundablue: { comp: 67 }, p_itaserieb: { comp: 69 },
  p_euroqualifiers: { comp: 28 }, p_fifaworldcup: { comp: 27 },
  p_uefachampions: { comp: 2 }, p_uefaeuropa: { comp: 3 }, p_uefaconference: { comp: 174 }, uefa_conference: { comp: 174 },
  esp_barcelona: { team: 108 }, p_sparealmadrid: { team: 109 }
}

export function ownerOf(p: Pick<AbPattern, 'name' | 'conds'>, comps: Comp[], teams: TeamInfo[]): Owner {
  const k = KNOWN[p.name]
  if (k?.title) return { group: k.group!, title: k.title, order: k.order ?? 0 }
  const ofComp = (c: Comp): Owner => ({ group: groupLabel(c.group), title: c.name, order: c.order, comp: c.id })
  const ofTeam = (t: TeamInfo): Owner => ({ group: groupLabel(t.country), title: t.name, order: 0, team: t.id })
  const club = teams.find((t) => t.id === k?.team)
  if (club) return ofTeam(club)
  const ids = k?.comp != null ? [k.comp] : p.conds.map((c) => c.compeid)
  const comp = comps.filter((c) => ids.includes(c.id)).sort((a, b) => a.order - b.order || a.id - b.id)[0]
  if (comp) return ofComp(comp)
  const clubs = teams.filter((t) => p.conds.some((c) => c.hometeamid === t.id))
  if (clubs.length === 1) return ofTeam(clubs[0])
  if (clubs.length) {
    // shown at every home game of many clubs: that is their league
    const tier = /(b|2)$/.test(p.name) ? 2 : 1
    const league = comps.find((c) => c.group === clubs[0].country && c.order === tier)
    return league ? ofComp(league) : { group: groupLabel(clubs[0].country), title: p.name, order: tier }
  }
  return { group: OTHER, title: p.name, order: 100 }
}

/** competitions by division then cups; clubs by name */
export const byOwner = (a: Owner, b: Owner): number => a.order - b.order || a.title.localeCompare(b.title, 'pt')

/** Asks, then deletes the adboard (ours or a pack's). True when it is gone. */
export async function deleteAdboard(name: string, title = name): Promise<boolean> {
  let msg = `${title}\n\n` + tr('Apagar este adboard? São apagados o vídeo, os modelos dos placards e as regras dos jogos, mesmo que tenha sido instalado fora da app. Esta ação é irremediável.')
  if (!(await askConfirm(msg, { ok: 'Apagar', danger: true }))) return false
  await window.kc.abDelete(name)
  return true
}
