/** Readable names for the files, scenes and states of a scoreboard pack (the game's own names are technical). */

const FILES: Record<string, string> = {
  'general/game2d': 'Elementos do jogo (nomes, planos, mensagens…)',
  'general/pauseMenu': 'Menu de pausa',
  'general/gamePlan': 'Plano de jogo',
  'general/gameSimulation': 'Simulação',
  'general/gamePlanAnime': 'Plano de jogo (animação)',
  'licence/game2dPes': 'Marcador e avisos em jogo',
  'licence/game2dPesEnter': 'Entrada em campo, árbitro e formações',
  'licence/game2dPesPk': 'Penáltis',
  'licence/resultTeamRecordPes': 'Resultados e estatísticas finais',
  'licence/licenceTexturePes': 'Imagens partilhadas',
  'licence/game2dPesCompeWinner': 'Vencedor da competição',
  'licence/game2dPesLayout': 'Layout',
}

const ICONS: Record<string, string> = {
  cameraSetting: 'Definições da câmara', gamePlan: 'Plano de jogo', generalSetting: 'Definições do sistema', highlight: 'Destaques',
  operationList: 'Lista de controlos', replay: 'Repetição', sideSetting: 'Escolher lados', toTeamSelect: 'Selecionar equipa',
  toTopmenu: 'Menu principal', friend: 'Amigos', matchCancel: 'Cancelar jogo', playerRecord: 'Dados individuais de jogo',
  resultCoopMatch: 'Resultado cooperativo', shop: 'Loja', tacticsData: 'Dados táticos', toVersusMenu: 'Menu de confronto',
  usePlayerSelect: 'Escolher jogador', userList: 'Lista de utilizadores', userRating: 'Avaliação', proceed: 'Continuar',
}

const SCENES: Record<string, string> = {
  game2d_score: 'Marcador em jogo', game2d_scoreDemo: 'Marcador de arranque e golo', game2d_demoTitle: 'Apresentação do jogo',
  game2d_card: 'Aviso de cartão', game2d_goal: 'Aviso de golo', game2d_memberChange: 'Substituição', game2d_memberChangeDemo: 'Substituição (grande)',
  game2d_player: 'Ficha do jogador', game2d_stats: 'Estatísticas rápidas', game2d_commentary: 'Comentadores', game2d_matchCard: 'Cartão do jogo (árbitro)',
  game2d_memberFormation: 'Formação', game2d_pkScore: 'Marcador dos penáltis', resultTeamRecordPes: 'Resultados do jogo',
  pauseMenu_teamRecord: 'Pausa: estatísticas das equipas', pauseMenu_attackingArea: 'Pausa: áreas de ataque', pauseMenu_ballWinning: 'Pausa: áreas de roubo de bola',
  pauseMenu_playerStats: 'Pausa: estatísticas dos jogadores', pauseMenu_rollControll: 'Pausa: controlo de funções', pauseMenu_timeline: 'Pausa: linha do tempo',
  pauseMenuInfo: 'Pausa: informação', pauseMenuSelect3: 'Pausa: botões (3)', pauseMenuSelect4: 'Pausa: botões (4)',
  game2d_attackDefenceLevelLeft: 'Nível ataque/defesa (esquerda)', game2d_attackDefenceLevelRight: 'Nível ataque/defesa (direita)', game2d_chat: 'Chat',
  game2d_gameSpeed: 'Velocidade do jogo', game2d_inplayChat: 'Chat em jogo', game2d_kickerSelect: 'Escolher marcador', game2d_message: 'Mensagem (táticas)',
  game2d_namePlateCoop: 'Nome do jogador (cooperativo)', game2d_namePlateLeft: 'Nome do jogador (esquerda)', game2d_namePlateRight: 'Nome do jogador (direita)',
  game2d_pause: 'Aviso de pausa', game2d_planLeft: 'Plano de jogo (esquerda)', game2d_planRight: 'Plano de jogo (direita)', game2d_playerStats: 'Estatísticas do jogador',
  game2d_quickMemberChangeLeft: 'Substituição rápida (esquerda)', game2d_quickMemberChangeRight: 'Substituição rápida (direita)', game2d_rader: 'Radar',
  game2d_setPlayDisplay: 'Bolas paradas', game2dCompeWinner: 'Vencedor da competição',
}

const STATES: Record<string, string> = {
  show: 'a entrar', on: 'visível', hide: 'a sair', off: 'desligado', shortHide: 'saída curta', show_kickOff: 'entrada de arranque',
  transparent_show: 'a aparecer', transparent_on: 'visível', transparent_hide: 'a desaparecer', transparent_off: 'invisível',
  title_off: 'sem logo', title_pes: 'logo da TV (ESPN)', title_we: 'logo alternativo', emblemCompe_usual: 'emblema normal', emblemCompe_wePesLogo: 'logo PES / WE',
  info_card: 'cartão', info_injured: 'lesão', status_none: 'nenhuma', status_penalty_yellow: 'cartão amarelo', status_penalty_yellowToRed: 'segundo amarelo',
  status_penalty_red: 'cartão vermelho', manager_on: 'visível', manager_off: 'desligado', ready_off: 'desligado', ready_on: 'pronto',
  scroll_right: 'a deslocar à direita', scroll_left: 'a deslocar à esquerda', scroll_stop: 'parado', cursorOut: 'cursor fora', cursorOver: 'cursor sobre o botão',
  cursorDown: 'botão premido', cursorUp: 'botão solto', timeline_none: 'vazia', timeline_event: 'eventos', timeline_text: 'texto',
  _uniform_show: 'a entrar', _uniform_on: 'visível', _uniform_hide: 'a sair', _uniform_off: 'desligado',
  tactics_show: 'a entrar', tactics_on: 'visível', tactics_hide: 'a sair', tactics_off: 'desligada',
  tacticsBalloon_show: 'a entrar', tacticsBalloon_on: 'visível', tacticsBalloon_hide: 'a sair', tacticsBalloon_off: 'desligado',
  tacticsBalloonType_name: 'nome da tática', tacticsBalloonType_name_player: 'tática e jogador',
  tacticsChange_show: 'a mudar', tacticsChange_off: 'sem mudança', attackDefenceLevelChange_show: 'a mudar', attackDefenceLevelChange_off: 'sem mudança',
  homeScore_stop: 'parado', awayScore_stop: 'parado', setNumChoices_more: 'mais de cinco botões',
}
/** Patterns for the numbered or composed labels of the game (`time_disit_3`, `cardNum_home2`, `formation_5221`…). */
const STATE_RULES: [RegExp, (m: RegExpExecArray) => string][] = [
  [/^(?:time|lossTime)_disit_(\d)$/, (m) => `${m[1]} dígitos`],
  [/^cardNum_(?:home|away)(\d)$/, (m) => `${m[1]} cartões`],
  [/^scoreTime_(time|losstime|aggregate)_(show|shortHide|off)$/, (m) => `${{ time: 'tempo', losstime: 'descontos', aggregate: 'agregado' }[m[1]]}: ${STATES[m[2]]}`],
  [/^attackDefenceLevel_(\d)$/, (m) => `nível ${m[1]}`],
  [/^attackDefenceLevel_(\d)_(\d)$/, (m) => `nível ${m[1]} → ${m[2]}`],
  [/^status_yellow_(\d)$/, (m) => `${m[1]} amarelo(s)`],
  [/^scorePlayer_(\d)$/, (m) => `${m[1]} marcadores`],
  [/^(?:home|away)Score_scroll_(\d)$/, (m) => `a rolar até ${m[1]}`],
  [/^memberSub_(\d+)$/, (m) => `${m[1]} suplentes`],
  [/^setNumChoices_(\d)$/, (m) => `${m[1]} botões`],
  [/^formation_(\d+)$/, (m) => m[1].split('').join('-')],
  [/^lamp_(show|on|hide|off)$/, (m) => STATES[m[1]]],
  [/^frameIn(\w+)$/, () => 'a entrar'], [/^frameOut(\w+)$/, () => 'a sair'],
]
/** Readable names of the state groups of a scene (the instance that switches between the labels). */
const GROUPS: Record<string, string> = {
  window: 'Painel', mainGroup: 'Painel principal', main: 'Painel', vi: 'Entrada', card: 'Tipo de aviso', cardIcon: 'Ícone do cartão',
  time_texts_motion: 'Relógio (animação)', time_texts: 'Relógio e descontos', time: 'Dígitos do tempo', losstime: 'Tempo de descontos', losstime_progress: 'Dígitos dos descontos',
  aggregate: 'Resultado agregado', agreegate: 'Resultado agregado', scoreTime: 'Relógio', cardNum_home: 'Cartões da casa', cardNum_away: 'Cartões de fora',
  emblemCompe: 'Emblema da competição', logo: 'Logo da TV', c_member: 'Marcas dos suplentes', player: 'Marcas dos jogadores',
  formationItemText: 'Linhas da formação (texto)', formationValue: 'Linhas da formação (valor)', managerItemBase: 'Treinador (fundo)', managerItemText: 'Treinador (texto)',
  managerValue: 'Treinador (valor)', manager_value_color: 'Treinador (cor)', p_formation: 'Formação tática', c_formation: 'Camisolas',
  groupButton: 'Botões', p_button: 'Deslocamento dos botões', buttonGroup: 'Número de botões', c_button: 'Estado do cursor', listHeader: 'Cabeçalho da lista',
  attackDefence: 'Nível ataque / defesa', attackDefenceLevelChange: 'Mudança de nível', tacticsChange: 'Mudança de tática', balloon_motion: 'Balão da tática', balloon: 'Tipo de balão',
  d_tactics_up: 'Seta da tática (cima)', d_tactics_right: 'Seta da tática (direita)', d_tactics_down: 'Seta da tática (baixo)', d_tactics_left: 'Seta da tática (esquerda)',
  lamp_left: 'Luzes (esquerda)', lamp_right: 'Luzes (direita)', scoreDemo_short: 'Barra curta', scoreDemo_long: 'Barra longa',
  teamName_home: 'Nome da equipa da casa', teamName_away: 'Nome da equipa de fora', dGroup_scorePlayer_home: 'Marcadores da casa', dGroup_scorePlayer_away: 'Marcadores de fora',
  dGroupScoreHomeScroll: 'Golos da casa (rolo)', dGroupScoreAwayScroll: 'Golos de fora (rolo)', choice: 'Conteúdo da cronologia',
  plateBlue_managerName_left: 'Treinador (esquerda)', plateBlue_managerName_right: 'Treinador (direita)', headline: 'Título', c_item: 'Linhas da tabela',
}
/** `time_texts` → "Relógio e descontos"; unknown ones are split into words (`fooBar_baz` → "Foo bar baz"). */
export const groupName = (g: string): string => {
  if (GROUPS[g]) return GROUPS[g]
  const w = g.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase()
  return w.charAt(0).toUpperCase() + w.slice(1)
}

/** `licence/game2dPes.bin` → "Marcador e avisos em jogo"; icons `general/matchMenuIcon_tex/matchMenuIcon_replay.bin` → "Ícone: Repetição". */
export function fileName(rel: string): string {
  const k = rel.replace(/\.bin$/, '')
  if (FILES[k]) return FILES[k]
  const m = /matchMenuIcon_(\w+)$/.exec(k)
  if (m) return 'Ícone: ' + (ICONS[m[1]] ?? m[1])
  return k.split('/').slice(-1)[0]
}
/** `a+b+c` is a screen the game composes from several scenes (the pause menu); it is named after its page. */
export const sceneName = (n: string): string => (n.includes('+') ? `${SCENES[n.split('+')[1]] ?? n} (completo)` : SCENES[n] ?? n)
export const stateName = (l: string): string => {
  if (STATES[l]) return STATES[l]
  for (const [re, f] of STATE_RULES) { const m = re.exec(l); if (m) return f(m) }
  return STATES[l.replace(/^.*_(?=show|on|hide|off|shortHide)/, '')] ?? l.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ')
}
