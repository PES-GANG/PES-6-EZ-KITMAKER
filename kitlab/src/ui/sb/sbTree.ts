/**
 * Layer tree of the Scoreboards editor. The live scoreboard is one scene, so its parts (panel, clock, stoppage time...) are described
 * here; the other scenes get their sub-layers from the state groups of the drawn scene.
 */
import type { SbStateGroup } from '@shared/ipc'

export interface SbPart {
  id: string
  label: string
  off?: boolean // starts switched off (the game shows it only now and then)
  title?: string
  hide?: string[] // what is not drawn while it is off (instance, image, parent/child or image< / image> halves)
  offStates?: Record<string, string> // states the rest of the scene takes while it is off
  onStates?: Record<string, string> // states taken while it is on (for a part the scene starts without)
  layers?: boolean // the layers drawn inside this one (the notices under the scoreboard) are listed here
  anim?: string // state group with the game's own entrance and exit
  variant?: { target: string; options: [string, string][]; def: string }
  text?: boolean // the game draws it (the preview shows sample text): never empty
  children?: SbPart[]
}

const digits = (target: string, prefix: string): SbPart['variant'] => ({ target, def: `${prefix}_2`, options: [1, 2, 3].map((n): [string, string] => [`${prefix}_${n}`, n === 1 ? '1 dígito' : `${n} dígitos`]) })
const cards = (id: string, label: string, side: string): SbPart => ({
  id, label, off: true, hide: [`cardNum_${side}`],
  variant: { target: `cardNum_${side}`, def: `cardNum_${side}1`, options: [1, 2, 3, 4].map((n): [string, string] => [`cardNum_${side}${n}`, n === 1 ? '1 cartão' : `${n} cartões`]) },
})

const HIDDEN_BY_PACK = 'Alguns packs não mostram esta parte (imagem vazia ou tapada pelo painel)'

/** The tactic of a team, drawn by its player plate. */
const plate = (): SbPart[] => [
  { id: 'yellow', label: 'Cartão amarelo', off: true, hide: ['yellowCard'], onStates: { yellowCard: 'yellowCard_on' } },
  { id: 'tactics', label: 'Táticas', children: [
    { id: 'buttons', label: 'Botões de táticas', hide: ['tactics'] },
    { id: 'arrows', label: 'Setas', hide: ['attackDefence'] },
    { id: 'balloon', label: 'Balão', off: true, hide: ['balloon_motion'], onStates: { balloon_motion: 'tacticsBalloon_on' } },
  ] },
]

/** Parts of a layer, by `view:layer`. */
export const PARTS: Record<string, SbPart[]> = {
  'live:score': [
    { id: 'logo', label: 'Logo da TV', hide: ['logo', 'game2dPes_score_plateMain>'] },
    { id: 'panel', label: 'Painel', hide: ['game2dPes_score_plateMain<', 'teamColor', 'teamScore_home', 'teamScore_away', 'teamNameHome', 'teamNameAway'] },
    { id: 'clock', label: 'Relógio', hide: ['time_texts_motion'], anim: 'time_texts_motion', children: [
      { id: 'digits', label: 'Dígitos', text: true, hide: ['time/numbers'], variant: digits('time', 'time_disit') },
      { id: 'loss', label: 'Tempo de descontos', off: true, hide: ['losstime/game2dPes_socre_plateTime', 'losstime/losstime', 'losstime_progress'], offStates: { time_texts: 'scoreTime_losstime_off' }, anim: 'losstime', variant: digits('losstime_progress', 'lossTime_disit') },
    ] },
    { id: 'extra', label: 'Adicionais', layers: true, children: [
      { id: 'agg', label: 'Resultado agregado', title: HIDDEN_BY_PACK, off: true, hide: ['aggregate'], anim: 'aggregate' },
      { id: 'cards', label: 'Cartões', title: HIDDEN_BY_PACK, children: [cards('cardsHome', 'Casa', 'home'), cards('cardsAway', 'Fora', 'away')] },
    ] },
    { id: 'emblem', label: 'Emblema da competição', title: 'O emblema que o jogo põe por cima; em alguns packs está pintado na própria imagem do painel e só sai alterando o PNG', hide: ['emblemCompe'], variant: { target: 'emblemCompe', def: 'emblemCompe_usual', options: [['emblemCompe_usual', 'Normal'], ['emblemCompe_wePesLogo', 'Logo PES']] } },
  ],
  'live:plateL': plate(),
  'live:plateR': plate(),
}

/** Every part, with the ones it sits inside. */
export const flatParts = (l: SbPart[], up: SbPart[] = []): [SbPart, SbPart[]][] => l.flatMap((p): [SbPart, SbPart[]][] => [[p, up], ...flatParts(p.children ?? [], [...up, p])])

export const OFF = /(^|_)(off|hide)$/
export const ON = /(^|_)on$/
export const SHOW = /(^|_)show$/
export const HIDE = /hide$/i
/** Groups that move a whole layer in and out: the layer's own eye plays them. */
export const MAIN = ['mainGroup', 'window', 'main', 'vi']

export const isMain = (g: SbStateGroup): boolean => MAIN.includes(g.target) && g.labels.some((x) => SHOW.test(x) || HIDE.test(x))
/** A group the game switches on and off: a sub-layer with only an eye. */
export const isSwitch = (g: SbStateGroup): boolean => g.labels.some((x) => OFF.test(x)) && g.labels.some((x) => ON.test(x) || SHOW.test(x))

/** The steady pose of a group that is off to begin with: its `on` label, else the last frame of its entrance. */
export function onState(g: SbStateGroup): string {
  const on = g.labels.find((x) => ON.test(x))
  if (on) return on
  const start = g.frames[g.labels.findIndex((x) => SHOW.test(x))] ?? 0
  const next = g.frames.filter((f) => f > start)
  return `#${(next.length ? Math.min(...next) : g.count) - 1}`
}

/** The parts with a picture of their own under a part (the part itself when it has one). */
export const leaves = (p: SbPart): SbPart[] => (!p.hide && p.children ? p.children.flatMap(leaves) : [p])
