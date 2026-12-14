/**
 * The in-match screens of the "Cenários" mode: each view is a screenshot of the game (public/scenarios, 1920×1080) and the screen
 * elements of the pack with the stage position (px of the 1920×1080 screen) where the game puts the scene's origin. The positions were
 * measured against the screenshots; the pause menu, line-ups, kick-off card, results and the other full-screen scenes sit at 0,0.
 */
export interface ScLayer {
  id: string
  label: string
  file: string // file of the pack, relative to common/menu
  scene: string
  x: number
  y: number
  on?: boolean // default: on
  exclusive?: string // layers of the same group are shown one at a time
  pick?: string[] | '*' // state groups of the scene the user can choose ('*' = all)
  states?: Record<string, string>
  icons?: string[] // pause-menu icon files the buttons use (matchMenuIcon_<name>), in button order
  texts?: Record<string, string[]> // sample texts for this layer, by instance name (replace the general ones)
  scroll?: boolean // a horizontal scrollbar under the row moves the layer sideways (a row of buttons that runs past the screen)
  dx0?: number // scroll offset to start with
  dxOf?: string // follows the scroll of another layer
  with?: string // shown when that layer is on; not listed
  clip?: [number, number] // keep only this range of the scene, in scene px along x
  hide?: string[] // Scoreboards tab: parts of the scene another layer shows
  parent?: string // Scoreboards tab: listed inside that layer and shown only while it is on
  folder?: string // Scoreboards tab: listed under a layer of this name
  sub?: string // name inside the folder
}
export interface ScView { id: string; name: string; shot: string; clean?: string; /** the screenshot without the HUD */ layers: ScLayer[]; note?: string }
export interface Scenario { id: string; name: string; views: ScView[] }

const G2D = 'general/game2d.bin'
const PES = 'licence/game2dPes.bin'
const ENTER = 'licence/game2dPesEnter.bin'
const PAUSE = 'general/pauseMenu.bin'
const shot = (n: string): string => `scenarios/${n}.jpg`

/** Notice under the live scoreboard (card, goal, substitution, stats): the game shows one at a time. */
const indicator = (): ScLayer[] => [
  { id: 'card', label: 'Cartão', file: PES, scene: 'game2d_card', x: 99, y: 140, parent: 'score', exclusive: 'ind', pick: '*' },
  { id: 'goal', label: 'Golo', file: PES, scene: 'game2d_goal', x: 99, y: 140, parent: 'score', on: false, exclusive: 'ind', pick: '*' },
  { id: 'sub', label: 'Substituição', file: PES, scene: 'game2d_memberChange', x: 99, y: 140, parent: 'score', on: false, exclusive: 'ind', pick: '*' },
  { id: 'stats', label: 'Estatísticas', file: PES, scene: 'game2d_stats', x: 99, y: 140, parent: 'score', on: false, exclusive: 'ind', pick: '*' },
]
/** Line-up: no yellow-card marks on the players and the substitutes. */
const NO_CARDS = { player: 'status_none', c_member: 'status_none' }
/** The player plates carry the tactic of each team (level gauge, tactic buttons and balloon): no arrows moving, balloon off. */
const PLATE_STATES = { d_tactics_up: 'tactics_off', d_tactics_right: 'tactics_off', d_tactics_down: 'tactics_off', d_tactics_left: 'tactics_off', attackDefence: 'attackDefenceLevel_2', attackDefenceLevelChange: 'attackDefenceLevelChange_off', tacticsChange: 'tacticsChange_off', balloon_motion: 'tacticsBalloon_off' }
const plates = (): ScLayer[] => [
  { id: 'plateL', label: 'Jogador (esquerda)', folder: 'Jogador', sub: 'Esquerda', file: G2D, scene: 'game2d_namePlateLeft', states: PLATE_STATES, x: 101, y: 886 },
  { id: 'plateR', label: 'Jogador (direita)', folder: 'Jogador', sub: 'Direita', file: G2D, scene: 'game2d_namePlateRight', states: PLATE_STATES, x: 1222, y: 886 },
  { id: 'rader', label: 'Radar', file: G2D, scene: 'game2d_rader', x: 825, y: 810 },
]
/** The first button on screen sits at x -76 (as in the game); every button further along is 345 px to the right. */
/**
 * With more than five buttons the row has nine slots: two before the first button (the wrap-around ones, left of the screen) and one past
 * the last; each slot takes the label and icon of its button, so both lists start with the last two buttons.
 */
const PAUSE_LABELS = ['Escolher Lados', 'Ajuda', 'Plano de Jogo', 'Repetição', 'Definições da Câmara', 'Definições de Sistema', 'Selecionar Equipa', 'Menu Principal']
const PAUSE_ICONS = ['sideSetting', 'operationList', 'gamePlan', 'replay', 'cameraSetting', 'generalSetting', 'toTeamSelect', 'toTopmenu']
const BTN0 = -76
const SLOT_BUTTONS = [6, 7, 0, 1, 2, 3, 4, 5, 6] // button of each of the nine slots of the row (two wrap-around ones in front)
const pausePage = (scene: string, label: string, dx0 = 0): ScLayer[] => [
  { id: 'info', label: 'Cabeçalho (equipas e resultado)', file: PAUSE, scene: 'pauseMenuInfo', x: 0, y: 0, pick: '*' },
  { id: 'page', label: label, file: PAUSE, scene: scene, x: 0, y: 0 },
  {
    id: 'sel', label: 'Botões do menu', file: PAUSE, scene: 'pauseMenuSelect4', x: BTN0, y: 0, pick: '*', scroll: true, dx0,
    states: { buttonGroup: 'setNumChoices_more' },
    icons: SLOT_BUTTONS.map((i) => PAUSE_ICONS[i]), texts: { itemName: SLOT_BUTTONS.map((i) => PAUSE_LABELS[i]) },
  },
  // the row has no slot after the last-but-one button: the eighth (Main Menu) is the wrap-around slot of a second copy, moved to the end
  {
    id: 'selEnd', label: 'Botão Menu Principal', file: PAUSE, scene: 'pauseMenuSelect4', x: BTN0 + 8 * 345, y: 0, with: 'sel', dxOf: 'sel', clip: [-172, 172],
    states: { buttonGroup: 'setNumChoices_more' },
    icons: SLOT_BUTTONS.map(() => PAUSE_ICONS[7]), texts: { itemName: SLOT_BUTTONS.map((_, k) => (k === 1 ? PAUSE_LABELS[7] : '')) },
  },
]

const EXTRA_NOTE = 'Ecrãs sem imagem do jogo própria: a posição é aproximada. Experimenta os estados de cada subcamada.'
const extra = (id: string, label: string, scene: string, x: number, y: number, file: string = G2D): ScLayer => ({ id, label, file, scene, x, y, pick: '*' })

export const SCENARIOS: Scenario[] = [
  {
    id: 'game', name: 'Jogo',
    views: [{
      id: 'live', name: 'Marcador, avisos e táticas', shot: shot('game-plan'), clean: shot('game-plan-clean'),
      layers: [
        { id: 'score', label: 'Marcador', file: PES, scene: 'game2d_score', x: 95, y: 50, pick: '*', states: { window: '#0' /* not the game's see-through mode */, logo: 'title_pes', emblemCompe: 'emblemCompe_usual' } },
        ...indicator().map((l) => ({ ...l, on: false })),
        ...plates(),
      ],
      note: 'Os avisos por baixo do marcador (cartão, golo, substituição, estatísticas) aparecem um de cada vez.',
    }],
  },
  {
    id: 'goal', name: 'Marcador depois do golo',
    views: [{ id: 'goal', name: 'Barra do golo', shot: shot('goal-bar'), layers: [{ id: 'bar', label: 'Barra', file: PES, scene: 'game2d_scoreDemo', x: 192, y: 806, pick: '*' }] }],
  },
  {
    id: 'enter', name: 'Entrada em campo',
    views: [
      { id: 'home', name: 'Formação (casa)', shot: shot('formation-home'), layers: [{ id: 'form', label: 'Formação e suplentes', file: ENTER, scene: 'game2d_memberFormation', x: 0, y: 0, pick: '*', states: NO_CARDS }] },
      { id: 'away', name: 'Formação (fora)', shot: shot('formation-away'), layers: [{ id: 'form', label: 'Formação e suplentes', file: ENTER, scene: 'game2d_memberFormation', x: 0, y: 0, pick: '*', states: NO_CARDS }] },
      {
        id: 'ref', name: 'Cartão do árbitro', shot: shot('referee'),
        layers: [{ id: 'ref', label: 'Árbitro e assistentes', file: ENTER, scene: 'game2d_commentary', x: 1165, y: 765 }],
        clean: shot('referee-clean'),
      },
      { id: 'start', name: 'Início do jogo', shot: shot('match-card'), layers: [{ id: 'card', label: 'Cartão das equipas', file: ENTER, scene: 'game2d_matchCard', x: 0, y: 0, pick: '*' }] },
    ],
  },
  {
    id: 'pause', name: 'Menu de pausa',
    views: [
      { id: 'team', name: 'Estatísticas das equipas', shot: shot('pause-stats'), layers: pausePage('pauseMenu_teamRecord', 'Estatísticas das equipas') },
      { id: 'attack', name: 'Áreas de ataque', shot: shot('pause-attack'), layers: pausePage('pauseMenu_attackingArea', 'Áreas de ataque') },
      { id: 'ball', name: 'Áreas de roubo de bola', shot: shot('pause-ball'), layers: pausePage('pauseMenu_ballWinning', 'Áreas de roubo de bola') },
      { id: 'players', name: 'Estatísticas dos jogadores', shot: shot('pause-stats'), layers: pausePage('pauseMenu_playerStats', 'Estatísticas dos jogadores'), note: 'Sem imagem do jogo desta página: o fundo é o das estatísticas das equipas.' },
      { id: 'time', name: 'Cronologia', shot: shot('pause-stats'), layers: pausePage('pauseMenu_timeline', 'Cronologia'), note: 'Sem imagem do jogo desta página: o fundo é o das estatísticas das equipas.' },
      { id: 'roll', name: 'Rotação de controlo', shot: shot('pause-stats'), layers: pausePage('pauseMenu_rollControll', 'Rotação de controlo'), note: 'Sem imagem do jogo desta página: o fundo é o das estatísticas das equipas.' },
    ],
  },
  {
    id: 'pk', name: 'Penáltis',
    views: [{ id: 'pk', name: 'Marcador de penáltis', shot: shot('penalties'), layers: [{ id: 'pk', label: 'Marcador de penáltis', file: 'licence/game2dPesPk.bin', scene: 'game2d_pkScore', x: 188, y: 830, pick: '*' }] }],
  },
  {
    id: 'result', name: 'Resultado final',
    views: [
      { id: 'stats', name: 'Estatísticas do jogo', shot: shot('result-stats'), clean: shot('result-stats-clean'), layers: [{ id: 'res', label: 'Estatísticas', file: 'licence/resultTeamRecordPes.bin', scene: 'resultTeamRecordPes', x: 0, y: 0, pick: '*' }] },
      {
        id: 'final', name: 'Fim do jogo', shot: shot('result-final'), clean: shot('result-final-clean'),
        layers: [
          { id: 'info', label: 'Cabeçalho (equipas e resultado)', file: PAUSE, scene: 'pauseMenuInfo', x: 0, y: 0, pick: '*' },
          { id: 'page', label: 'Pontuações dos jogadores', file: PAUSE, scene: 'pauseMenu_playerStats', x: 0, y: 0 },
          {
            id: 'sel', label: 'Botões do menu', file: PAUSE, scene: 'pauseMenuSelect4', x: BTN0, y: 0, pick: '*',
            icons: ['highlight', 'playerRecord', 'proceed', 'toTeamSelect', 'toTopmenu'],
            texts: { itemName: ['Destaques', 'Dados individuais de jogo', 'Jogar de Novo', 'Selecionar Equipa', 'Menu Principal'] },
          },
        ],
      },
    ],
  },
  {
    // scenes with no screenshot of their own: the game-plan one is the backdrop and the positions are approximate
    id: 'extras', name: 'Extras em jogo',
    views: [
      { id: 'msg', name: 'Mensagens e avisos', shot: shot('game-plan'), clean: shot('game-plan-clean'), note: EXTRA_NOTE, layers: [
        extra('speed', 'Velocidade do jogo', 'game2d_gameSpeed', 60, 220),
        extra('inchat', 'Chat em jogo', 'game2d_inplayChat', 60, 380),
        extra('chat', 'Chat', 'game2d_chat', 60, 560),
        extra('msg', 'Mensagem (táticas)', 'game2d_message', 610, 140),
        extra('pause', 'Aviso de pausa', 'game2d_pause', 810, 500),
        extra('coop', 'Nome do jogador (cooperativo)', 'game2d_namePlateCoop', 845, 880),
      ] },
      { id: 'plan', name: 'Táticas e bolas paradas', shot: shot('game-plan'), clean: shot('game-plan-clean'), note: EXTRA_NOTE, layers: [
        extra('planL', 'Plano de jogo (esquerda)', 'game2d_planLeft', 101, 780),
        extra('planR', 'Plano de jogo (direita)', 'game2d_planRight', 1730, 780),
        extra('setplay', 'Bolas paradas', 'game2d_setPlayDisplay', 1420, 250),
        extra('pstats', 'Estatísticas do jogador', 'game2d_playerStats', 135, 330),
        extra('kicker', 'Escolher marcador', 'game2d_kickerSelect', 630, 230),
      ] },
      { id: 'subs', name: 'Substituições', shot: shot('game-plan'), clean: shot('game-plan-clean'), note: EXTRA_NOTE, layers: [
        { ...extra('quickL', 'Substituição rápida (esquerda)', 'game2d_quickMemberChangeLeft', 60, 500), states: { window: 'selectInPlayer', p_footer: 'selectInPlayer' } },
        { ...extra('quickR', 'Substituição rápida (direita)', 'game2d_quickMemberChangeRight', 1480, 500), states: { window: 'selectInPlayer', p_footer: 'selectInPlayer' } },
        extra('subBig', 'Substituição (grande)', 'game2d_memberChangeDemo', 445, 860, PES),
      ] },
      { id: 'intro', name: 'Apresentação', shot: shot('game-plan'), clean: shot('game-plan-clean'), note: EXTRA_NOTE, layers: [
        extra('title', 'Apresentação do jogo', 'game2d_demoTitle', 793, 480, PES),
        extra('player', 'Ficha do jogador', 'game2d_player', 561, 780, PES),
      ] },
      { id: 'sel3', name: 'Botões do menu (3)', shot: shot('pause-stats'), note: EXTRA_NOTE, layers: [extra('sel3', 'Botões do menu', 'pauseMenuSelect3', 0, 0, PAUSE)] },
      { id: 'pkEng', name: 'Penáltis (Inglaterra)', shot: shot('penalties'), note: 'Só existe nos packs que trazem o marcador de penáltis inglês.', layers: [extra('pkEng', 'Marcador de penáltis', 'game2d_pkScore', 25, 830, 'licence/game2dEnglandPk.bin')] },
    ],
  },
]
