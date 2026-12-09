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
  if (game.turn?.isMyTurn) return players.find(p => String(p.playerId) === String(game.playerId))
  const candidates = players.filter(p => p.active && String(p.playerId) !== String(game.playerId))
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
      isMe: !!defender && String(defender.playerId) === String(game.playerId),
    }
  })

  if (JSON.stringify(lanes) !== JSON.stringify(game.data.CombatLanes.lanes)) {
    game.data.CombatLanes.lanes = lanes
    combatLog("refreshLanes: active", active?.pseudo ?? active?.playerId, "/ lanes", lanes.map(l => l.pseudo + (l.isMe ? " (me)" : "")).join(", "))
  }
}

/** Nombre d'adversaires dont le siège (position) est connu */
function knownOpponentCount() {
  return combatPlayers().filter(p => String(p.playerId) !== String(game.playerId)).length
}

/**
 * S'il manque le siège d'au moins un adversaire, incrémente CombatEnd.seatRequest : chaque adversaire qui voit une
 * nouvelle valeur y répond une fois en renvoyant son propre siège (voir combatOnOpponent).
 */
function requestMissingSeats() {
  const expected = Math.max(0, (game.turn?.totalPlayers ?? 1) - 1)
  const known = knownOpponentCount()
  if (known >= expected) return
  game.data.CombatEnd.seatRequest = (game.data.CombatEnd.seatRequest ?? 0) + 1
  combatLog("requestMissingSeats:", known, "/", expected, "opponent seat(s) known -> request", game.data.CombatEnd.seatRequest)
}

/** onPlayersReady de CombatEnd */
async function combatInit() {
  combatSync()
  await toggleAttackLanes()
  refreshLanes()
  requestMissingSeats()
}

/** onNewTurn de CombatEnd : le joueur actif change, et un joueur a pu rejoindre ou quitter la partie */
async function combatNewTurn() {
  combatSync()
  await toggleAttackLanes()
  refreshLanes()
  requestMissingSeats()
}

/**
 * onOpponentUpdate de CombatEnd : enregistre le siège de l'adversaire puis recalcule les couloirs.
 * Deux cas renvoient notre propre siège à tous, chacun une seule fois, sans boucle :
 * - première réception d'un joueur : son id est ajouté à CombatEnd.knownPlayers (ce joueur a pu manquer notre siège),
 *   même si sa position n'est pas encore connue ;
 * - nouvelle demande de siège de sa part (seatRequest) : elle est notée dans CombatEnd.answeredRequests.
 * La position et le pseudo viennent du siège publié, sinon de opponentGame.turn.orderPosition et opponentGame.pseudo.
 */
function combatOnOpponent(opponentGame) {
  const seat = opponentGame?.data?.CombatEnd
  const rawId = seat?.playerId ?? opponentGame?.playerId
  combatSync()
  if (!combatIsSet(rawId)) {
    combatLog("combatOnOpponent: player unknown yet", seat)
    return
  }
  const playerId = String(rawId)

  const known = game.data.CombatEnd.knownPlayers ?? []
  if (!known.includes(playerId)) {
    game.data.CombatEnd.knownPlayers = [...known, playerId]
    combatLog("combatOnOpponent: new player", playerId, "-> my seat is sent again")
  }

  const request = seat?.seatRequest ?? 0
  const answered = game.data.CombatEnd.answeredRequests ?? {}
  if (request > (answered[playerId] ?? 0)) {
    game.data.CombatEnd.answeredRequests = { ...answered, [playerId]: request }
    combatLog("combatOnOpponent: seat request", request, "from", playerId, "-> my seat is sent again")
  }

  const position = seat?.position ?? opponentGame?.turn?.orderPosition
  if (!combatIsSet(position)) {
    combatLog("combatOnOpponent: position unknown yet for", playerId)
    return
  }

  const players = { ...(game.data.CombatLanes.players ?? {}) }
  const entry = {
    position,
    pseudo: seat?.pseudo || opponentGame?.pseudo || "",
    active: seat ? !!seat.active : !!opponentGame?.turn?.isMyTurn,
    activeSince: seat?.activeSince ?? -1,
  }
  for (const [id, p] of Object.entries(players)) {
    if (id !== playerId && p?.position === entry.position) delete players[id]
  }
  if (JSON.stringify(players[playerId]) !== JSON.stringify(entry)) {
    players[playerId] = entry
    game.data.CombatLanes.players = players
  }

  refreshLanes()
}

/** Réglage propre à chaque joueur : engager mes cartes quand elles entrent dans une section d'attaque (activé par défaut) */
function isAutoTapOn() {
  return game.data.CombatEnd.autoTap !== false
}

/** Bouton au-dessus de End attack : active ou désactive l'engagement automatique des attaquants */
function toggleAutoTap() {
  game.data.CombatEnd.autoTap = !isAutoTapOn()
  combatLog("toggleAutoTap:", game.data.CombatEnd.autoTap)
}

/**
 * onCardsEnter des sections d'attaque, pour mes cartes :
 * - retient la section d'où vient chaque carte (card.position.section, telle qu'elle était avant d'entrer), dans
 *   CombatEnd.origins ; une carte qui passe d'une section d'attaque à une autre garde l'origine déjà enregistrée ;
 * - si l'engagement automatique est activé, engage les cartes arrivées depuis une autre section que l'attaque.
 */
async function rememberOrigin(attackSection, transitionCards) {
  const mine = (transitionCards ?? []).filter(card => String(card?.owner) === String(game.playerId))
  if (mine.length === 0) return

  const origins = { ...(game.data.CombatEnd.origins ?? {}) }
  const toTap = []
  let changed = false
  for (const card of mine) {
    const from = card.position?.section
    if (ATTACK_SECTIONS.includes(from)) continue

    if (BATTLEFIELD_SECTIONS.includes(from)) {
      origins[card.id] = { section: from }
      changed = true
    } else {
      combatLog("rememberOrigin: origin", from, "is not a battlefield section for card", card.id, "entering", attackSection)
    }

    if (!card.isTapped) toTap.push(card)
  }
  if (changed) game.data.CombatEnd.origins = origins

  if (isAutoTapOn() && toTap.length > 0) {
    combatLog("rememberOrigin: tapping", toTap.length, "attacker(s)")
    await functions.updateCards(toTap, { isTapped: true })
    await functions.repositionCards()
  }
}

/** Bouton End attack : renvoie mes cartes des sections d'attaque vers la section d'où elles viennent */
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
      byDestination[destination].push(card)
      delete origins[card.id]
    }
  }

  const destinations = Object.keys(byDestination)
  if (destinations.length === 0) {
    combatLog("endAttack: no attacking card of mine")
    return
  }

  for (const destination of destinations) {
    combatLog("endAttack:", byDestination[destination].length, "card(s) back to", destination)
    await functions.moveCards(byDestination[destination], destination)
  }

  game.data.CombatEnd.origins = origins
  await functions.repositionCards()
}

// ─────────────────────────────── Taxe de commandant (EDH) ───────────────────────────────
// Un compteur par carte présente dans ma zone Commander au début de la partie (1, ou 2 avec un partenaire, jamais plus).
// Chaque sortie de la carte de la zone Commander ajoute 1 au compteur (nombre de fois où la taxe {2} s'applique).

/** Nombre maximum de compteurs de taxe (commandant + partenaire ou background) */
const MAX_COMMANDER_TAX_COUNTERS = 2

/** Clé stable d'une carte de commandant : l'id de la carte dans la liste des cartes, sinon l'id d'instance */
function commanderKey(card) {
  return functions.getCardData(card)?.id ?? card?.id
}

/** onPlayersReady de CommanderTax : crée un compteur par carte de ma zone Commander, sans écraser une partie en cours */
function initCommanderTax() {
  if ((game.data.CommanderTax.entries ?? []).length > 0) return
  const commanders = (cards?.Commander ?? [])
    .filter(card => String(card?.owner) === String(game.playerId))
    .slice(0, MAX_COMMANDER_TAX_COUNTERS)
  game.data.CommanderTax.entries = commanders.map(card => ({
    key: commanderKey(card),
    name: functions.getCardData(card)?.name ?? "",
    casts: 0,
  }))
  combatLog("initCommanderTax:", game.data.CommanderTax.entries.map(e => e.name).join(", ") || "no commander")
}

/** Cherche dans toutes mes sections la carte dont la clé de commandant vaut key */
function findMyCardByKey(key) {
  for (const sectionCards of Object.values(cards ?? {})) {
    for (const card of sectionCards ?? []) {
      if (String(card?.owner) !== String(game.playerId)) continue
      if (commanderKey(card) === key) return card
    }
  }
  return null
}

/** onCardsLeave de Commander : ajoute 1 au compteur de chacune de mes cartes de commandant qui quitte la zone, et l'annonce */
function commanderLeft(transitionCards) {
  const entries = [...(game.data.CommanderTax.entries ?? [])]
  let changed = false
  for (const card of transitionCards ?? []) {
    if (String(card?.owner) !== String(game.playerId)) continue
    const entry = entries.find(e => e.key === commanderKey(card))
    if (!entry) continue
    entry.casts = (entry.casts ?? 0) + 1
    changed = true
    combatLog("commanderLeft:", entry.name, "-> tax", entry.casts)
    functions.chatLog(`{{card}} tax is now at ${entry.casts}`, { card })
  }
  if (changed) game.data.CommanderTax.entries = entries
}

/** Modification manuelle d'un compteur de taxe */
function setCommanderTax(key, value) {
  const casts = Number(value) || 0
  const entries = (game.data.CommanderTax.entries ?? []).map(e => (e.key === key ? { ...e, casts } : e))
  game.data.CommanderTax.entries = entries

  const card = findMyCardByKey(key)
  if (card) {
    functions.chatLog(`{{card}} tax is now at ${casts}`, { card })
  } else {
    const name = entries.find(e => e.key === key)?.name ?? "Commander"
    functions.chatLog(`${name} tax is now at ${casts}`)
  }
}

// ─────────────────────────────── Marqueurs d'entrée sur le champ de bataille ───────────────────────────────
// Les cartes générées portent face.front._enterCounters / face.back._enterCounters (loyauté, défense, lore, niveau…).

/** Mes sections de champ de bataille (hors sections d'attaque) qui posent les marqueurs d'entrée */
const BATTLEFIELD_SECTIONS = ["Creatures", "Other", "Mana", "Temporary"]

/** Nombre de marqueurs d'entrée de la face visible d'une carte, ou undefined */
function enterCountersOf(card) {
  const face = functions.getCardData(card)?.face
  const visible = card?.isFlipped ? face?.back : face?.front
  return visible?._enterCounters
}

/**
 * onCardsEnter de mes sections de champ de bataille : pose sur le 1er compteur de chacune de mes cartes le nombre de
 * marqueurs avec lequel elle entre en jeu. Ignoré pour une carte qui vient déjà du champ de bataille (autre section du
 * plateau ou section d'attaque), qui garde ses marqueurs.
 */
async function enterWithCounters(section, transitionCards) {
  for (const card of transitionCards ?? []) {
    if (String(card?.owner) !== String(game.playerId)) continue
    const from = card.position?.section
    if (BATTLEFIELD_SECTIONS.includes(from) || ATTACK_SECTIONS.includes(from)) continue

    const value = enterCountersOf(card)
    if (!combatIsSet(value)) continue

    const counters = [{ value }, card.counters?.[1] ?? {}]
    combatLog("enterWithCounters:", functions.getCardData(card)?.name?.en ?? card.id, "enters", section, "with", value)
    await functions.updateCards([card], { counters })
    await functions.repositionCards()
  }
}