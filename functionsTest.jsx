function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function getRolesForPlayerCount(count) {
  if (roleDistribution[count]) {
    return [...roleDistribution[count]];
  }
  // Moins de 4 joueurs (ou cas non prévu) : pas de vraie répartition,
  // juste de quoi ne pas planter, en cyclant sur les catégories connues.
  const categories = Object.keys(treacheryCards);
  const roles = [];
  for (let i = 0; i < count; i++) {
    roles.push(categories[i % categories.length]);
  }
  return roles;
}

async function iniRoles() {
  if (!game.isHost) return
  const totalPlayers = game.turn.totalPlayers;
  const roles = shuffleArray(getRolesForPlayerCount(totalPlayers));

  const availableIdsByCategory = {};
  for (const category of Object.keys(treacheryCards)) {
    availableIdsByCategory[category] = shuffleArray(treacheryCards[category]);
  }

  const playerRoleCards = [];
  for (let i = 0; i < totalPlayers; i++) {
    const type = roles[i];
    const pool = availableIdsByCategory[type];
    const id = pool && pool.length > 0 ? pool.pop() : null;
    playerRoleCards.push({ id, type });
  }

  game.data.IdentityManager.playerRoleCards = playerRoleCards;
}

async function createRoleCard() {
  const myIndex = game.turn.orderPosition
  const myCard = game.data.IdentityManager.playerRoleCards[myIndex]
  if (!myCard) return
  const c = await functions.createCard("treachery-" + myCard.id, "Identity")
  if (myCard.type === "Leader") {
    await functions.updateCards([c], { hiddenTo: { "status": "no" } })
  }
  await functions.updateCards([c], { owner: game.playerId })
  await functions.repositionCards()
}

async function tryCreateRoleCard() {
  if (game.data.MyIdentity?.hasRoleBeenCreated) return
  if (!game.data.MyIdentity?.playersReady) return
  const roleCards = game.data.IdentityManager?.playerRoleCards
  if (!roleCards || roleCards.length === 0) return

  await createRoleCard()
  game.data.MyIdentity.hasRoleBeenCreated = true
}

async function revealRole() {
  if (cards?.Identity?.length === 0) return
  const myCard = cards?.Identity[0]
  await functions.updateCards([myCard], { hiddenTo: { "status": "no" } })
  await functions.createCardEffect(myCard)
}


const roleDistribution = {
  1: ["Leader"],
  2: ["Leader", "Traitor"],
  3: ["Leader", "Traitor", "Assassin"],
  4: ["Leader", "Traitor", "Assassin", "Assassin"],
  5: ["Leader", "Traitor", "Assassin", "Assassin", "Guardian"],
};

const treacheryCards = {
  "Guardian": [
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
    "10",
    "11",
    "12",
    "13",
    "14",
    "15",
    "16",
    "17",
    "18"
  ],
  "Traitor": [
    "19",
    "20",
    "21",
    "22",
    "23",
    "24",
    "25",
    "26",
    "27",
    "28",
    "29",
    "30"
  //  "31" wearer of mask
  ],
  "Assassin": [
    "32",
    "33",
    "34",
    "35",
    "36",
    "37",
    "38",
    "39",
    "40",
    "41",
    "42",
    "43",
    "44",
    "45",
    "46",
    "47",
    "48",
    "49"
  ],
  "Leader": [
    "50",
    "51",
    "52",
    "53",
    "54",
    "55",
    "56",
    "57",
    "58",
    "59",
    "60",
    "61",
    "62"
  ]
}
// ─────────────────────────────── Combat (EDH) ───────────────────────────────
// Zone partagée : une section d'attaque par défenseur (Attack1..3), dans l'ordre de la table à partir du joueur actif.
// Chaque joueur publie son siège (id, position, pseudo, joueur actif) dans son bloc CombatEnd ; chaque client calcule
// ensuite lui-même les étiquettes des couloirs (CombatLanes.lanes) et celui où il est le défenseur (isMe).

const ATTACK_SECTIONS = ["Attack1", "Attack2", "Attack3"]
/** Clé des nœuds optionnels du layout pour les couloirs 2 et 3 (le couloir 1 est toujours affiché) */
const OPTIONAL_LANE_KEYS = { 2: "Attack lane 2", 3: "Attack lane 3" }
/** Section où revient une carte attaquante dont la section d'origine n'a pas été enregistrée */
const DEFAULT_ORIGIN_SECTION = "Creatures"

function combatLog(...args) {
  console.log("[Combat]", ...args)
}

function combatIsSet(value) {
  return value !== null && value !== undefined
}

/** Recopie dans CombatEnd l'identité du joueur et s'il est le joueur actif, seulement si une valeur change */
function combatSync() {
  const seat = game.data.CombatEnd
  if (combatIsSet(game.playerId) && seat.playerId !== game.playerId) seat.playerId = game.playerId
  const position = game.turn?.orderPosition
  if (combatIsSet(position) && seat.position !== position) seat.position = position
  if (game.pseudo && seat.pseudo !== game.pseudo) seat.pseudo = game.pseudo
  const active = !!game.turn?.isMyTurn
  if (seat.active !== active) {
    seat.active = active
    if (active) seat.activeSince = game.turn?.count ?? 0
  }
}

/** Affiche autant de couloirs que de défenseurs possibles (joueurs - 1, au moins 1) */
async function toggleAttackLanes() {
  const defenders = Math.max(1, (game.turn?.totalPlayers ?? 1) - 1)
  for (const [lane, key] of Object.entries(OPTIONAL_LANE_KEYS)) {
    await functions.toggleOptionalSection(key, defenders >= Number(lane))
  }
  combatLog("toggleAttackLanes:", defenders, "defender(s)")
}

/** Tous les joueurs connus (soi compris) avec une position */
function combatPlayers() {
  const players = { ...(game.data.CombatLanes.players ?? {}) }
  const me = game.data.CombatEnd
  if (combatIsSet(me.playerId) && combatIsSet(me.position)) {
    players[me.playerId] = { position: me.position, pseudo: me.pseudo, active: !!me.active, activeSince: me.activeSince ?? -1 }
  }
  return Object.entries(players)
    .map(([playerId, p]) => ({ playerId, ...p }))
    .filter(p => combatIsSet(p.position))
}

/**
 * Joueur actif : soi-même si c'est son tour ; sinon, parmi les adversaires marqués actifs, celui qui l'est devenu le plus
 * récemment (le joueur précédent peut ne pas encore avoir publié la fin de son tour).
 */
function activePlayer(players) {
  if (game.turn?.isMyTurn) return players.find(p => p.playerId === game.playerId)
  const candidates = players.filter(p => p.active && p.playerId !== game.playerId)
  candidates.sort((a, b) => (b.activeSince ?? -1) - (a.activeSince ?? -1))
  return candidates[0] ?? null
}

/**
 * Recalcule les couloirs : les défenseurs sont tous les joueurs sauf le joueur actif, dans l'ordre du tour à partir
 * de celui-ci (le joueur qui joue juste après lui en premier). L'ordre est le même pour tous les clients, puisque les
 * sections d'attaque sont communes. Un couloir sans défenseur connu garde l'étiquette "Opponent N".
 */
function refreshLanes() {
  const players = combatPlayers()
  const total = Math.max(1, game.turn?.totalPlayers ?? players.length)
  const active = activePlayer(players)

  const defenders = active
    ? players
        .filter(p => p.playerId !== active.playerId)
        .sort((a, b) => ((a.position - active.position + total) % total) - ((b.position - active.position + total) % total))
    : []

  const lanes = ATTACK_SECTIONS.map((_, i) => {
    const defender = defenders[i]
    return {
      pseudo: defender ? (defender.pseudo || `Player ${defender.position + 1}`) : `Opponent ${i + 1}`,
      isMe: !!defender && defender.playerId === game.playerId,
    }
  })

  if (JSON.stringify(lanes) !== JSON.stringify(game.data.CombatLanes.lanes)) {
    game.data.CombatLanes.lanes = lanes
    combatLog("refreshLanes: active", active?.pseudo ?? active?.playerId, "/ lanes", lanes.map(l => l.pseudo + (l.isMe ? " (me)" : "")).join(", "))
  }
}

/** onPlayersReady de CombatEnd */
async function combatInit() {
  combatSync()
  await toggleAttackLanes()
  refreshLanes()
}

/** onNewTurn de CombatEnd : le joueur actif change, et un joueur a pu rejoindre ou quitter la partie */
async function combatNewTurn() {
  combatSync()
  await toggleAttackLanes()
  refreshLanes()
}

/**
 * onOpponentUpdate de CombatEnd : enregistre le siège de l'adversaire puis recalcule les couloirs.
 * À la première réception d'un joueur, son id est ajouté à CombatEnd.knownPlayers : cette modification renvoie notre
 * propre siège à tous (ce joueur a pu le manquer). Elle n'a lieu qu'une fois par joueur, sans boucle.
 */
function combatOnOpponent(opponentGame) {
  const seat = opponentGame?.data?.CombatEnd
  const playerId = seat?.playerId ?? opponentGame?.playerId
  combatSync()
  if (!combatIsSet(playerId) || !combatIsSet(seat?.position)) {
    combatLog("combatOnOpponent: seat unknown yet", seat)
    return
  }

  const players = { ...(game.data.CombatLanes.players ?? {}) }
  const entry = {
    position: seat.position,
    pseudo: seat.pseudo || opponentGame?.pseudo || "",
    active: !!seat.active,
    activeSince: seat.activeSince ?? -1,
  }
  for (const [id, p] of Object.entries(players)) {
    if (id !== playerId && p?.position === entry.position) delete players[id]
  }
  if (JSON.stringify(players[playerId]) !== JSON.stringify(entry)) {
    players[playerId] = entry
    game.data.CombatLanes.players = players
  }

  const known = game.data.CombatEnd.knownPlayers ?? []
  if (!known.includes(playerId)) {
    game.data.CombatEnd.knownPlayers = [...known, playerId]
    combatLog("combatOnOpponent: new player", playerId, "-> my seat is sent again")
  }

  refreshLanes()
}

/**
 * onCardsEnter des sections d'attaque : retient la section et l'index d'où vient chacune de mes cartes
 * (card.position, telle qu'elle était avant d'entrer), dans CombatEnd.origins. Une carte qui passe d'une section
 * d'attaque à une autre garde l'origine déjà enregistrée.
 */
function rememberOrigin(attackSection, transitionCards) {
  const entered = transitionCards ?? []
  combatLog("rememberOrigin:", attackSection, entered.map(card => ({ id: card?.id, owner: card?.owner, position: card?.position })))
  const mine = entered.filter(card => String(card?.owner) === String(game.playerId))
  if (mine.length === 0) return

  const origins = { ...(game.data.CombatEnd.origins ?? {}) }
  let changed = false
  for (const card of mine) {
    const from = card.position?.section
    if (!combatIsSet(from)) {
      combatLog("rememberOrigin: no source section for card", card.id)
      continue
    }
    if (ATTACK_SECTIONS.includes(from)) continue
    origins[card.id] = { section: from, index: card.position?.index ?? null }
    changed = true
  }
  if (changed) {
    game.data.CombatEnd.origins = origins
    combatLog("rememberOrigin: origins", origins)
  }
}

/** Index d'arrivée des cartes sans index d'origine connu : après toutes les cartes de la section */
const END_OF_SECTION_INDEX = 1e6

/**
 * Index où replacer chaque carte d'une même destination, triées par index d'origine croissant.
 * Depuis le départ de ces cartes, celles restées dans la section ont été renumérotées : chaque carte partie avant
 * une autre a décalé celle-ci d'un cran. On retire donc à l'index d'origine le nombre de cartes revenantes parties
 * avant elle, puis 0.5 pour tomber juste avant la carte qui occupe maintenant cette place ; un petit décalage
 * départage les cartes qui tombent sur la même valeur. repositionCards retrie ensuite les index.
 */
function returnIndexes(entries) {
  let departedBefore = 0
  return entries.map((entry, order) => {
    if (!combatIsSet(entry.index)) return END_OF_SECTION_INDEX + order
    const index = entry.index - departedBefore - 0.5 + order * 0.001
    departedBefore++
    return index
  })
}

/**
 * Bouton End attack : renvoie mes cartes des sections d'attaque vers la section d'où elles viennent, à leur place
 * d'origine (updateCards de card.position, qui change aussi la section), puis replace les cartes.
 */
async function endAttack() {
  const origins = { ...(game.data.CombatEnd.origins ?? {}) }
  const byDestination = {}
  for (const section of ATTACK_SECTIONS) {
    for (const card of cards?.[section] ?? []) {
      if (String(card?.owner) !== String(game.playerId)) continue
      const origin = origins[card.id]
      if (!origin) combatLog("endAttack: no origin recorded for card", card.id, "-> " + DEFAULT_ORIGIN_SECTION)
      const destination = origin?.section ?? DEFAULT_ORIGIN_SECTION
      if (!byDestination[destination]) byDestination[destination] = []
      byDestination[destination].push({ card, index: origin?.index ?? null })
      delete origins[card.id]
    }
  }

  const destinations = Object.keys(byDestination)
  if (destinations.length === 0) {
    combatLog("endAttack: no attacking card of mine")
    return
  }

  for (const destination of destinations) {
    const entries = byDestination[destination].sort((a, b) => (a.index ?? Infinity) - (b.index ?? Infinity))
    const indexes = returnIndexes(entries)
    combatLog("endAttack:", entries.length, "card(s) back to", destination)
    for (let i = 0; i < entries.length; i++) {
      const position = { ...(entries[i].card.position ?? {}), section: destination, index: indexes[i] }
      combatLog("endAttack: updateCards", entries[i].card.id, "position", position)
      await functions.updateCards([entries[i].card], { position })
    }
  }

  game.data.CombatEnd.origins = origins
  await functions.repositionCards()
}