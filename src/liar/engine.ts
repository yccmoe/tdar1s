import { formatString, STRINGS } from "./strings";
import type {
  Card,
  ClientGameSnapshot,
  GameRoomState,
  JokerMode,
  PlayerState,
  ResolutionState,
  RoomNotice,
  ShotOutcome,
  Suit,
  TargetRank,
} from "./types";

export const TARGET_RANKS: readonly TargetRank[] = ["K", "Q", "J", "A", "2"];
export const SUITS: readonly Suit[] = ["S", "H", "D", "C"];
export const MAX_PLAYERS = 4;
export const MIN_PLAYERS = 2;
export const HAND_SIZE = 5;
export const MAX_SUBMIT_CARDS = 3;
export const REVOLVER_CHAMBERS = 6;
export const ROUND_INTRO_MS = 2100;
export const DEFAULT_TURN_DURATION_SEC = 20;
export const DEFAULT_DISCONNECT_GRACE_SEC = 15;
export const HUMAN_TRIGGER_TIMEOUT_MS = 12_000;
export const BOT_TRIGGER_MIN_MS = 100;
export const BOT_TRIGGER_MAX_MS = 2000;
export const SHOT_RESULT_HIT_MS = 2200;
export const SHOT_RESULT_SAFE_MS = 1650;

export type RngFn = () => number;

/** Cryptographically unbiased uniform float in [0, 1) */
export function cryptoRng(): number {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return arr[0] / 0x100000000;
}

export function randomInt(maxExclusive: number, rng: RngFn = cryptoRng): number {
  return Math.floor(rng() * maxExclusive);
}

/** 2.1 Fixed 22-card deck: K, Q, J, A, 2 × 4 suits (20) + B&W Joker (1) + Color Joker (1) */
export function createDeck(): Card[] {
  const deck: Card[] = [];
  for (const rank of TARGET_RANKS) {
    for (const suit of SUITS) {
      deck.push({
        id: `${rank}_${suit}`,
        kind: "normal",
        rank,
        suit,
      });
    }
  }
  deck.push({ id: "JOKER_BW", kind: "joker_bw" });
  deck.push({ id: "JOKER_COLOR", kind: "joker_color" });
  return deck;
}

export function shuffle<T>(items: readonly T[], rng: RngFn = cryptoRng): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1, rng);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function createInitialRoomState(roomId: string): GameRoomState {
  return {
    roomId,
    hostId: null,
    phase: "lobby",
    settings: {
      jokerMode: "differential",
      turnDurationSec: DEFAULT_TURN_DURATION_SEC,
      disconnectGraceSec: DEFAULT_DISCONNECT_GRACE_SEC,
    },
    roundNumber: 0,
    players: [],
    targetRank: null,
    tablePileCount: 0,
    lastPlay: null,
    turnPlayerId: null,
    firstPlayerId: null,
    turnDeadline: null,
    phaseDeadline: null,
    botActionAt: null,
    pendingBotCardIds: null,
    emptyRoomDeadline: null,
    resolution: null,
    winnerId: null,
    noticeSeq: 0,
    lastNotice: null,
  };
}

function pushNotice(
  state: GameRoomState,
  text: string,
  tone: RoomNotice["tone"],
  now: number,
  routine = false
): void {
  state.noticeSeq += 1;
  state.lastNotice = {
    id: state.noticeSeq,
    text,
    tone,
    createdAt: now,
    ...(routine ? { routine: true } : {}),
  };
}

function reindexSeats(state: GameRoomState): void {
  state.players.forEach((p, idx) => {
    p.seatIndex = idx;
  });
}

function getAlivePlayers(state: GameRoomState): PlayerState[] {
  return state.players.filter((p) => p.alive);
}

function getActivePlayersWithCards(state: GameRoomState): PlayerState[] {
  return state.players.filter((p) => p.alive && p.roundStatus === "active" && p.hand.length > 0);
}

function getNextClockwisePlayer(
  state: GameRoomState,
  fromSeatIndex: number,
  predicate: (p: PlayerState) => boolean
): PlayerState | null {
  const total = state.players.length;
  if (total === 0) return null;
  for (let offset = 1; offset <= total; offset++) {
    const idx = (fromSeatIndex + offset) % total;
    const candidate = state.players[idx];
    if (candidate && predicate(candidate)) {
      return candidate;
    }
  }
  return null;
}

function scheduleBotIfNeeded(state: GameRoomState, now: number, rng: RngFn): void {
  state.botActionAt = null;
  if (state.phase !== "playing" || !state.turnPlayerId) return;
  const current = state.players.find((p) => p.id === state.turnPlayerId);
  if (current?.isBot && current.alive) {
    // Realistic thinking time 1.2s ~ 2.4s
    const delayMs = 1200 + Math.floor(rng() * 1200);
    state.botActionAt = now + delayMs;
  }
}

/** 3. Truth / Lie judgment with Differential (default), Classic, and Devil Joker modes */
export function evaluatePlay(
  cards: readonly Card[],
  targetRank: TargetRank,
  jokerMode: JokerMode
): { isTruth: boolean; colorJokerTriggered: boolean; devilTriggered: boolean } {
  if (cards.length === 0) {
    return { isTruth: false, colorJokerTriggered: false, devilTriggered: false };
  }

  const hasColorJoker = cards.some((c) => c.kind === "joker_color");
  if ((jokerMode === "differential" || jokerMode === "devil") && hasColorJoker) {
    const hadNonTargetNormal = cards.some(
      (c) => c.kind === "normal" && c.rank !== targetRank
    );
    return {
      isTruth: true,
      colorJokerTriggered: hadNonTargetNormal,
      devilTriggered: jokerMode === "devil",
    };
  }

  const allValid = cards.every((c) => {
    if (c.kind === "joker_bw" || c.kind === "joker_color") return true;
    return c.rank === targetRank;
  });

  return { isTruth: allValid, colorJokerTriggered: false, devilTriggered: false };
}

export function joinPlayer(
  state: GameRoomState,
  playerId: string,
  name: string,
  now: number
): { ok: boolean; error?: string } {
  const cleanName = name.trim().slice(0, 18) || STRINGS.table.defaultName;
  const existing = state.players.find((p) => p.id === playerId);
  if (existing) {
    existing.name = cleanName;
    existing.connected = true;
    existing.disconnectedAt = null;
    existing.disconnectDeadline = null;
    if (!state.hostId) {
      state.hostId = existing.id;
    }
    return { ok: true };
  }

  if (state.phase !== "lobby") {
    return { ok: false, error: STRINGS.errors.gameInProgress };
  }

  if (state.players.length >= MAX_PLAYERS) {
    return { ok: false, error: formatString(STRINGS.errors.roomFull, { max: MAX_PLAYERS }) };
  }

  state.players.push({
    id: playerId,
    name: cleanName,
    seatIndex: state.players.length,
    isBot: false,
    alive: true,
    roundStatus: "active",
    hand: [],
    selectedCount: 0,
    revolver: { bulletChamber: 0, chambersFired: 0 },
    connected: true,
    disconnectedAt: null,
    disconnectDeadline: null,
  });

  if (!state.hostId) {
    state.hostId = playerId;
  }

  pushNotice(state, formatString(STRINGS.notices.joined, { name: cleanName }), "info", now);
  return { ok: true };
}

export function renamePlayer(
  state: GameRoomState,
  playerId: string,
  newName: string,
  now: number
): { ok: boolean; error?: string; name?: string } {
  const cleanName = newName.trim().slice(0, 18);
  if (!cleanName) {
    return { ok: false, error: STRINGS.errors.emptyNickname };
  }
  const player = state.players.find((p) => p.id === playerId && !p.isBot);
  if (!player) {
    return { ok: false, error: STRINGS.errors.playerNotFound };
  }
  const prevName = player.name;
  player.name = cleanName;
  if (prevName !== cleanName) {
    pushNotice(
      state,
      formatString(STRINGS.notices.renamed, { prevName, newName: cleanName }),
      "info",
      now
    );
  }
  return { ok: true, name: cleanName };
}

export function setSelectionPreview(
  state: GameRoomState,
  playerId: string,
  count: number
): { ok: boolean; changed: boolean } {
  if (state.phase !== "playing" || state.turnPlayerId !== playerId) {
    return { ok: true, changed: false };
  }
  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.alive || player.roundStatus !== "active") {
    return { ok: true, changed: false };
  }
  const maxAllowed = Math.min(MAX_SUBMIT_CARDS, player.hand.length);
  const clamped = Math.max(0, Math.min(maxAllowed, Math.floor(Number(count) || 0)));
  const prev = player.selectedCount ?? 0;
  if (prev === clamped) {
    return { ok: true, changed: false };
  }
  player.selectedCount = clamped;
  return { ok: true, changed: true };
}

export function addBotPlayer(
  state: GameRoomState,
  requesterId: string,
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: STRINGS.errors.addBotLobbyOnly };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: STRINGS.errors.addBotHostOnly };
  }
  if (state.players.length >= MAX_PLAYERS) {
    return {
      ok: false,
      error: formatString(STRINGS.errors.maxPlayersReached, { max: MAX_PLAYERS }),
    };
  }

  const usedNames = new Set(state.players.map((p) => p.name));
  const botPrefix = STRINGS.bots.prefix;
  const availableName = STRINGS.bots.names.find((n) => !usedNames.has(`${botPrefix}${n}`));
  const displayName = availableName
    ? `${botPrefix}${availableName}`
    : `${STRINGS.bots.fallbackPrefix}${state.players.length + 1}`;
  const botId = `bot_${state.players.length + 1}_${now.toString(36)}`;

  state.players.push({
    id: botId,
    name: displayName,
    seatIndex: state.players.length,
    isBot: true,
    alive: true,
    roundStatus: "active",
    hand: [],
    selectedCount: 0,
    revolver: { bulletChamber: 0, chambersFired: 0 },
    connected: true,
    disconnectedAt: null,
    disconnectDeadline: null,
  });

  pushNotice(state, formatString(STRINGS.notices.botAdded, { name: displayName }), "info", now);
  return { ok: true };
}

export function removeBotPlayer(
  state: GameRoomState,
  requesterId: string,
  botId: string,
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: STRINGS.errors.removeBotLobbyOnly };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: STRINGS.errors.removeBotHostOnly };
  }
  const idx = state.players.findIndex((p) => p.id === botId && p.isBot);
  if (idx === -1) {
    return { ok: false, error: STRINGS.errors.botNotFound };
  }
  const [removed] = state.players.splice(idx, 1);
  reindexSeats(state);
  pushNotice(
    state,
    formatString(STRINGS.notices.botRemoved, { name: removed.name }),
    "info",
    now
  );
  return { ok: true };
}

export function shuffleLobbySeats(
  state: GameRoomState,
  requesterId: string,
  now: number,
  rng: RngFn = cryptoRng
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: STRINGS.errors.shuffleLobbyOnly };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: STRINGS.errors.shuffleHostOnly };
  }
  if (state.players.length < MIN_PLAYERS) {
    return { ok: false, error: STRINGS.errors.shuffleMinPlayers };
  }

  const prevOrder = state.players.map((p) => p.id).join(",");
  let nextPlayers = shuffle(state.players, rng);
  // Try a few times so the visible order actually changes when >= 2 players
  for (let attempt = 0; attempt < 5; attempt++) {
    if (nextPlayers.map((p) => p.id).join(",") !== prevOrder) break;
    nextPlayers = shuffle(state.players, rng);
  }
  state.players = nextPlayers;
  reindexSeats(state);
  pushNotice(state, STRINGS.notices.seatsShuffled, "info", now);
  return { ok: true };
}

export function updateRoomSettings(
  state: GameRoomState,
  requesterId: string,
  patch: { jokerMode?: JokerMode; turnDurationSec?: number },
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: STRINGS.errors.settingsLobbyOnly };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: STRINGS.errors.settingsHostOnly };
  }
  if (
    patch.jokerMode &&
    (patch.jokerMode === "differential" ||
      patch.jokerMode === "classic" ||
      patch.jokerMode === "devil")
  ) {
    state.settings.jokerMode = patch.jokerMode;
    const modeLabel = STRINGS.lobby.jokerModes[patch.jokerMode].notice;
    pushNotice(state, modeLabel, patch.jokerMode === "devil" ? "danger" : "info", now);
  }
  if (patch.turnDurationSec !== undefined) {
    const clamped = Math.max(15, Math.min(30, Math.round(patch.turnDurationSec)));
    state.settings.turnDurationSec = clamped;
  }
  return { ok: true };
}

/** 4.1 Game Init */
export function startGame(
  state: GameRoomState,
  requesterId: string,
  now: number,
  rng: RngFn = cryptoRng
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby" && state.phase !== "finished") {
    return { ok: false, error: STRINGS.errors.gameInProgress };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: STRINGS.errors.startHostOnly };
  }
  if (state.players.length < MIN_PLAYERS) {
    return { ok: false, error: formatString(STRINGS.errors.minPlayers, { min: MIN_PLAYERS }) };
  }
  if (state.players.length > MAX_PLAYERS) {
    return { ok: false, error: formatString(STRINGS.errors.maxPlayers, { max: MAX_PLAYERS }) };
  }

  // Keep the lobby seat order (use '자리바꾸기' in lobby to randomize seating)
  reindexSeats(state);

  // Give each player a fresh 6-chamber revolver with 1 random live bullet
  for (const player of state.players) {
    player.alive = true;
    player.roundStatus = "active";
    player.hand = [];
    player.selectedCount = 0;
    player.revolver = {
      bulletChamber: randomInt(REVOLVER_CHAMBERS, rng),
      chambersFired: 0,
    };
    player.disconnectedAt = null;
    player.disconnectDeadline = null;
  }

  state.roundNumber = 0;
  state.winnerId = null;
  state.resolution = null;

  // Choose random first player for round 1
  const firstPlayer = state.players[randomInt(state.players.length, rng)];
  startNewRound(state, firstPlayer.id, now, rng);
  return { ok: true };
}

/** Reset finished game back to lobby for rematch */
export function resetToLobby(
  state: GameRoomState,
  requesterId: string,
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "finished") {
    return { ok: false, error: STRINGS.errors.rematchFinishedOnly };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: STRINGS.errors.rematchHostOnly };
  }

  // Remove disconnected human players when returning to lobby
  state.players = state.players.filter((p) => p.isBot || p.connected);
  reindexSeats(state);

  for (const p of state.players) {
    p.alive = true;
    p.roundStatus = "active";
    p.hand = [];
    p.selectedCount = 0;
    p.revolver = { bulletChamber: 0, chambersFired: 0 };
    p.disconnectedAt = null;
    p.disconnectDeadline = null;
  }

  if (!state.players.some((p) => p.id === state.hostId && !p.isBot)) {
    const nextHuman = state.players.find((p) => !p.isBot);
    state.hostId = nextHuman?.id ?? null;
  }

  state.phase = "lobby";
  state.roundNumber = 0;
  state.targetRank = null;
  state.tablePileCount = 0;
  state.lastPlay = null;
  state.turnPlayerId = null;
  state.firstPlayerId = null;
  state.turnDeadline = null;
  state.phaseDeadline = null;
  state.botActionAt = null;
  state.pendingBotCardIds = null;
  state.resolution = null;
  state.winnerId = null;

  pushNotice(state, STRINGS.notices.returnedToLobby, "info", now);
  return { ok: true };
}

/** 4.2 Round Start — preserves revolver cylinder states across rounds */
export function startNewRound(
  state: GameRoomState,
  firstPlayerId: string,
  now: number,
  rng: RngFn = cryptoRng,
  customNotice?: string
): void {
  const alivePlayers = getAlivePlayers(state);
  if (alivePlayers.length <= 1) {
    state.phase = "finished";
    state.winnerId = alivePlayers[0]?.id ?? null;
    state.turnPlayerId = null;
    state.turnDeadline = null;
    state.phaseDeadline = null;
    state.botActionAt = null;
    state.pendingBotCardIds = null;
    return;
  }

  state.roundNumber += 1;

  // Shuffle fixed 22-card deck completely
  const deck = shuffle(createDeck(), rng);
  let cursor = 0;

  for (const player of state.players) {
    player.selectedCount = 0;
    if (player.alive) {
      player.roundStatus = "active";
      player.hand = deck.slice(cursor, cursor + HAND_SIZE);
      cursor += HAND_SIZE;
    } else {
      player.roundStatus = "dead";
      player.hand = [];
    }
  }

  // Pick random target rank WITHOUT subtracting from the 22-card deck
  state.targetRank = TARGET_RANKS[randomInt(TARGET_RANKS.length, rng)];
  state.tablePileCount = 0;
  state.lastPlay = null;
  state.resolution = null;

  const first =
    state.players.find((p) => p.id === firstPlayerId && p.alive) ?? alivePlayers[0];
  state.firstPlayerId = first.id;
  state.turnPlayerId = first.id;
  state.phase = "round_intro";
  state.phaseDeadline = now + ROUND_INTRO_MS;
  state.turnDeadline = null;
  state.botActionAt = null;
  state.pendingBotCardIds = null;

  pushNotice(
    state,
    customNotice ??
      formatString(STRINGS.notices.roundStart, {
        round: state.roundNumber,
        rank: state.targetRank,
      }),
    "info",
    now
  );
}

/** Transition from round_intro -> playing */
export function finishRoundIntro(
  state: GameRoomState,
  now: number,
  rng: RngFn = cryptoRng
): void {
  if (state.phase !== "round_intro") return;
  const alive = getAlivePlayers(state);
  if (alive.length <= 1) {
    state.phase = "finished";
    state.winnerId = alive[0]?.id ?? null;
    state.phaseDeadline = null;
    state.turnDeadline = null;
    state.botActionAt = null;
    return;
  }

  // Ensure turnPlayerId is still alive
  let turnPlayer = state.players.find((p) => p.id === state.turnPlayerId && p.alive);
  if (!turnPlayer) {
    turnPlayer = alive[0];
    state.turnPlayerId = turnPlayer.id;
  }

  state.phase = "playing";
  state.phaseDeadline = null;
  state.turnDeadline = now + state.settings.turnDurationSec * 1000;
  scheduleBotIfNeeded(state, now, rng);
}

/** 4.3 Action A — Submit 1..3 cards face-down (and check 4.4 Forced Doubt) */
export function playCards(
  state: GameRoomState,
  playerId: string,
  cardIds: string[],
  now: number,
  rng: RngFn = cryptoRng,
  options?: { autoPlayed?: boolean }
): { ok: boolean; error?: string } {
  if (state.phase !== "playing") {
    return { ok: false, error: STRINGS.errors.cannotPlayNow };
  }
  if (state.turnPlayerId !== playerId) {
    return { ok: false, error: STRINGS.errors.notYourTurn };
  }

  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.alive || player.roundStatus !== "active") {
    return { ok: false, error: STRINGS.errors.cannotAct };
  }

  const uniqueIds = Array.from(new Set(cardIds));
  const maxAllowed = Math.min(MAX_SUBMIT_CARDS, player.hand.length);
  if (uniqueIds.length < 1 || uniqueIds.length > maxAllowed) {
    return {
      ok: false,
      error: formatString(STRINGS.errors.invalidCardCount, { max: maxAllowed }),
    };
  }

  const playedCards: Card[] = [];
  for (const id of uniqueIds) {
    const found = player.hand.find((c) => c.id === id);
    if (!found) {
      return { ok: false, error: STRINGS.errors.cardNotOwned };
    }
    playedCards.push(found);
  }

  // If the previous submitter had already emptied their hand and wasn't doubted,
  // choosing Action A confirms their safe escape for this round!
  if (state.lastPlay) {
    const prevPlayer = state.players.find((p) => p.id === state.lastPlay!.playerId);
    if (prevPlayer && prevPlayer.alive && prevPlayer.hand.length === 0) {
      prevPlayer.roundStatus = "escaped";
    }
  }

  // Remove submitted cards from current player's hand
  const playedSet = new Set(uniqueIds);
  player.hand = player.hand.filter((c) => !playedSet.has(c.id));
  player.selectedCount = 0;
  state.tablePileCount += playedCards.length;
  state.lastPlay = {
    playerId: player.id,
    cards: playedCards,
    count: playedCards.length,
    autoPlayed: Boolean(options?.autoPlayed),
  };

  if (options?.autoPlayed) {
    pushNotice(
      state,
      formatString(STRINGS.notices.autoPlayed, { name: player.name }),
      "warning",
      now
    );
  } else {
    pushNotice(
      state,
      formatString(STRINGS.notices.played, {
        name: player.name,
        rank: state.targetRank ?? "",
        count: playedCards.length,
      }),
      "info",
      now,
      true
    );
  }

  // 4.4 Forced Doubt rule:
  // If current player just emptied their hand AND only 1 other active player still holds cards,
  // immediately auto-trigger Doubt on behalf of that last remaining active player.
  if (player.hand.length === 0) {
    const othersWithCards = getActivePlayersWithCards(state).filter(
      (p) => p.id !== player.id
    );
    if (othersWithCards.length === 1) {
      executeDoubt(state, othersWithCards[0].id, now, true);
      return { ok: true };
    }
  }

  // Advance clockwise to the next active player who still holds >= 1 card
  const nextPlayer = getNextClockwisePlayer(
    state,
    player.seatIndex,
    (p) => p.alive && p.roundStatus === "active" && p.hand.length > 0
  );

  if (!nextPlayer) {
    // Fallback safety: if nobody else holds cards, force doubt from next alive player
    const fallbackChallenger = getNextClockwisePlayer(
      state,
      player.seatIndex,
      (p) => p.alive && p.id !== player.id
    );
    if (fallbackChallenger) {
      executeDoubt(state, fallbackChallenger.id, now, true);
      return { ok: true };
    }
  }

  state.turnPlayerId = nextPlayer!.id;
  state.turnDeadline = now + state.settings.turnDurationSec * 1000;
  scheduleBotIfNeeded(state, now, rng);
  return { ok: true };
}

/** 4.3 Action B — Declare Doubt */
export function declareDoubt(
  state: GameRoomState,
  playerId: string,
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "playing") {
    return { ok: false, error: STRINGS.errors.cannotDoubtNow };
  }
  if (state.turnPlayerId !== playerId) {
    return { ok: false, error: STRINGS.errors.notYourTurn };
  }
  if (!state.lastPlay) {
    return { ok: false, error: STRINGS.errors.cannotDoubtEmpty };
  }
  if (state.lastPlay.playerId === playerId) {
    return { ok: false, error: STRINGS.errors.cannotDoubtSelf };
  }

  executeDoubt(state, playerId, now, false);
  return { ok: true };
}

/** 4.5 Resolve & Interactive Russian Roulette Trigger Sequence */
function executeDoubt(
  state: GameRoomState,
  challengerId: string,
  now: number,
  forced: boolean
): void {
  if (!state.lastPlay || !state.targetRank) return;
  for (const p of state.players) {
    p.selectedCount = 0;
  }

  const accusedId = state.lastPlay.playerId;
  const revealedCards = [...state.lastPlay.cards];
  const { isTruth, colorJokerTriggered, devilTriggered } = evaluatePlay(
    revealedCards,
    state.targetRank,
    state.settings.jokerMode
  );

  const challenger = state.players.find((p) => p.id === challengerId)!;
  const accused = state.players.find((p) => p.id === accusedId)!;

  // Determine shooter order (shots are NOT fired until each player pulls the trigger!):
  // - Devil triggered: ALL other alive players at the table pull their trigger once (clockwise from challenger)
  // - Normal Truth: challenger pulls trigger
  // - Normal Lie: accused pulls trigger
  const shooters: PlayerState[] = [];
  if (devilTriggered) {
    const total = state.players.length;
    for (let offset = 0; offset < total; offset++) {
      const idx = (challenger.seatIndex + offset) % total;
      const candidate = state.players[idx];
      if (candidate && candidate.alive && candidate.id !== accusedId) {
        shooters.push(candidate);
      }
    }
  } else {
    const singleId = isTruth ? challengerId : accusedId;
    const single = state.players.find((p) => p.id === singleId);
    if (single) shooters.push(single);
  }

  const primaryShooter = shooters[0];
  const shooterQueue = shooters.map((s) => s.id);

  const resolution: ResolutionState = {
    challengerId,
    accusedId,
    forced,
    revealedCards,
    targetRank: state.targetRank,
    jokerMode: state.settings.jokerMode,
    isTruth,
    colorJokerTriggered,
    devilTriggered,
    stage: "reveal",
    shooterQueue,
    currentShotIndex: 0,
    currentShooterId: null,
    triggerDeadline: null,
    shots: [],
    shooterId: primaryShooter.id,
    hit: false,
    chambersBefore: primaryShooter.revolver.chambersFired,
    chambersAfter: primaryShooter.revolver.chambersFired,
    startedAt: now,
  };

  state.phase = "resolving";
  state.resolution = resolution;
  state.turnDeadline = null;
  state.botActionAt = null;
  state.pendingBotCardIds = null;

  // Allow client to play card flips + verdict stamp before entering interactive trigger pull
  const revealDurationMs = 520 + revealedCards.length * 560 + 950;
  state.phaseDeadline = now + revealDurationMs;

  const prefix = devilTriggered
    ? STRINGS.notices.doubtPrefixDevil
    : forced
      ? STRINGS.notices.doubtPrefixForced
      : STRINGS.notices.doubtPrefixNormal;
  pushNotice(
    state,
    formatString(STRINGS.notices.doubtDeclared, {
      prefix,
      challenger: challenger.name,
      accused: accused.name,
    }),
    "danger",
    now
  );
}

/** Move resolution into awaiting_trigger for the next queued shooter */
export function beginShooterAim(
  state: GameRoomState,
  now: number,
  rng: RngFn = cryptoRng
): void {
  if (state.phase !== "resolving" || !state.resolution) return;
  const res = state.resolution;

  // Skip any queued shooter who is no longer alive (e.g. disconnected/eliminated mid-sequence)
  while (res.currentShotIndex < res.shooterQueue.length) {
    const candidateId = res.shooterQueue[res.currentShotIndex];
    const candidate = state.players.find((p) => p.id === candidateId);
    if (candidate && candidate.alive) {
      res.stage = "awaiting_trigger";
      res.currentShooterId = candidate.id;
      res.shooterId = candidate.id;
      res.chambersBefore = candidate.revolver.chambersFired;
      res.chambersAfter = candidate.revolver.chambersFired;
      res.hit = false;

      if (candidate.isBot) {
        // Bot hesitates realistically for 0.1s ~ 2.0s before pulling the trigger
        const delayMs =
          BOT_TRIGGER_MIN_MS + Math.floor(rng() * (BOT_TRIGGER_MAX_MS - BOT_TRIGGER_MIN_MS));
        state.botActionAt = now + delayMs;
        res.triggerDeadline = null;
        state.phaseDeadline = null;
      } else {
        const timeoutMs = candidate.connected ? HUMAN_TRIGGER_TIMEOUT_MS : 1200;
        res.triggerDeadline = now + timeoutMs;
        state.phaseDeadline = res.triggerDeadline;
        state.botActionAt = null;
      }
      return;
    }
    res.currentShotIndex += 1;
  }

  // No remaining alive shooters in queue -> finish resolution
  advanceAfterResolution(state, now, rng);
}

/** Fire the current shooter's revolver (triggered by human button click, timeout, or bot alarm) */
export function pullTrigger(
  state: GameRoomState,
  playerId: string,
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "resolving" || !state.resolution || state.resolution.stage !== "awaiting_trigger") {
    return { ok: false, error: STRINGS.errors.cannotPullTrigger };
  }
  const res = state.resolution;
  if (res.currentShooterId !== playerId) {
    return { ok: false, error: STRINGS.errors.notYourTrigger };
  }
  const shooter = state.players.find((p) => p.id === playerId);
  if (!shooter) {
    return { ok: false, error: STRINGS.errors.playerNotFound };
  }

  const chambersBefore = shooter.revolver.chambersFired;
  const hit = chambersBefore === shooter.revolver.bulletChamber;
  shooter.revolver.chambersFired = Math.min(REVOLVER_CHAMBERS, chambersBefore + 1);
  if (hit) {
    shooter.alive = false;
    shooter.roundStatus = "dead";
  }

  const outcome: ShotOutcome = {
    shooterId: shooter.id,
    hit,
    chambersBefore,
    chambersAfter: shooter.revolver.chambersFired,
  };
  res.shots.push(outcome);
  res.stage = "shot_result";
  res.shooterId = shooter.id;
  res.hit = hit;
  res.chambersBefore = chambersBefore;
  res.chambersAfter = shooter.revolver.chambersFired;
  res.triggerDeadline = null;

  state.botActionAt = null;
  state.phaseDeadline = now + (hit ? SHOT_RESULT_HIT_MS : SHOT_RESULT_SAFE_MS);
  return { ok: true };
}

/** Advance resolving sub-stages on alarm tick (reveal -> awaiting_trigger -> shot_result -> next/end) */
export function advanceResolutionStep(
  state: GameRoomState,
  now: number,
  rng: RngFn = cryptoRng
): boolean {
  if (state.phase !== "resolving" || !state.resolution) return false;
  const res = state.resolution;

  if (res.stage === "reveal") {
    if (state.phaseDeadline !== null && state.phaseDeadline <= now) {
      beginShooterAim(state, now, rng);
      return true;
    }
    return false;
  }

  if (res.stage === "awaiting_trigger" && res.currentShooterId) {
    const shooter = state.players.find((p) => p.id === res.currentShooterId);
    if (shooter?.isBot && state.botActionAt !== null && state.botActionAt <= now) {
      pullTrigger(state, shooter.id, now);
      return true;
    }
    if (!shooter?.isBot && res.triggerDeadline !== null && res.triggerDeadline <= now) {
      pullTrigger(state, res.currentShooterId, now);
      return true;
    }
    return false;
  }

  if (res.stage === "shot_result") {
    if (state.phaseDeadline !== null && state.phaseDeadline <= now) {
      res.currentShotIndex += 1;
      if (res.currentShotIndex < res.shooterQueue.length) {
        beginShooterAim(state, now, rng);
      } else {
        advanceAfterResolution(state, now, rng);
      }
      return true;
    }
    return false;
  }

  return false;
}

/** 4.6 Round End -> Winner check or next Round Start */
export function advanceAfterResolution(
  state: GameRoomState,
  now: number,
  rng: RngFn = cryptoRng
): void {
  if (state.phase !== "resolving" || !state.resolution) return;

  const alivePlayers = getAlivePlayers(state);
  if (alivePlayers.length <= 1) {
    state.phase = "finished";
    state.winnerId = alivePlayers[0]?.id ?? null;
    state.turnPlayerId = null;
    state.turnDeadline = null;
    state.phaseDeadline = null;
    state.botActionAt = null;
    state.pendingBotCardIds = null;

    const winner = alivePlayers[0];
    if (winner) {
      pushNotice(
        state,
        formatString(STRINGS.notices.winner, { name: winner.name }),
        "success",
        now
      );
    }
    return;
  }

  let nextFirst: PlayerState | null = null;

  if (state.resolution.devilTriggered) {
    // First surviving victim of the Devil shot starts next round, else next clockwise alive from accused
    const survivingVictim = state.resolution.shots
      .map((s) => state.players.find((p) => p.id === s.shooterId))
      .find((p): p is PlayerState => Boolean(p && p.alive));
    if (survivingVictim) {
      nextFirst = survivingVictim;
    } else {
      const accused = state.players.find((p) => p.id === state.resolution!.accusedId);
      nextFirst = accused
        ? getNextClockwisePlayer(state, accused.seatIndex, (p) => p.alive)
        : alivePlayers[0];
    }
  } else {
    const shooter = state.players.find((p) => p.id === state.resolution!.shooterId);
    if (shooter && shooter.alive && !state.resolution.hit) {
      // Shooter survived -> shooter goes first next round
      nextFirst = shooter;
    } else if (shooter) {
      // Shooter died -> next alive player clockwise from dead shooter goes first
      nextFirst = getNextClockwisePlayer(state, shooter.seatIndex, (p) => p.alive);
    }
  }

  startNewRound(state, (nextFirst ?? alivePlayers[0]).id, now, rng);
}

/** 5. Turn timeout (AFK handling) */
export function handleTurnTimeout(
  state: GameRoomState,
  now: number,
  rng: RngFn = cryptoRng
): void {
  if (state.phase !== "playing" || !state.turnPlayerId) return;
  const player = state.players.find((p) => p.id === state.turnPlayerId);
  if (!player || !player.alive || player.hand.length === 0) return;

  // Normal turn timeout -> auto-play 1 random card from hand
  const randomCard = player.hand[randomInt(player.hand.length, rng)];
  playCards(state, player.id, [randomCard.id], now, rng, { autoPlayed: true });
}

/** 5. Mark player disconnected; starts grace period during active game */
export function markPlayerDisconnected(
  state: GameRoomState,
  playerId: string,
  now: number
): void {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.isBot) return;

  player.connected = false;

  if (state.phase === "lobby") {
    // In lobby, remove immediately so seats free up cleanly
    state.players = state.players.filter((p) => p.id !== playerId);
    reindexSeats(state);
    if (state.hostId === playerId) {
      const nextHuman = state.players.find((p) => !p.isBot);
      state.hostId = nextHuman?.id ?? null;
    }
    pushNotice(state, formatString(STRINGS.notices.leftLobby, { name: player.name }), "info", now);
    return;
  }

  if (state.phase === "finished") {
    return;
  }

  if (player.alive) {
    player.disconnectedAt = now;
    player.disconnectDeadline = now + state.settings.disconnectGraceSec * 1000;
    pushNotice(
      state,
      formatString(STRINGS.notices.disconnected, {
        name: player.name,
        sec: state.settings.disconnectGraceSec,
      }),
      "warning",
      now
    );
  }
}

/** 5. Eliminate player who failed to reconnect within grace period */
export function eliminateDisconnectedPlayer(
  state: GameRoomState,
  playerId: string,
  now: number,
  rng: RngFn = cryptoRng
): void {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.connected || !player.alive) return;

  const wasTheirTurn = state.turnPlayerId === player.id;
  const wasLastSubmitter = state.lastPlay?.playerId === player.id;
  const seatIndex = player.seatIndex;

  player.alive = false;
  player.roundStatus = "dead";
  player.hand = [];
  player.selectedCount = 0;
  player.disconnectedAt = null;
  player.disconnectDeadline = null;

  const alivePlayers = getAlivePlayers(state);
  if (alivePlayers.length <= 1) {
    state.phase = "finished";
    state.winnerId = alivePlayers[0]?.id ?? null;
    state.turnPlayerId = null;
    state.turnDeadline = null;
    state.phaseDeadline = null;
    state.botActionAt = null;
    const winner = alivePlayers[0];
    pushNotice(
      state,
      winner
        ? formatString(STRINGS.notices.dcWinner, { name: player.name, winner: winner.name })
        : formatString(STRINGS.notices.dcEnded, { name: player.name }),
      "success",
      now
    );
    return;
  }

  // Reassign host if needed
  if (state.hostId === player.id) {
    const nextHuman = state.players.find((p) => !p.isBot && p.connected);
    if (nextHuman) state.hostId = nextHuman.id;
  }

  if (state.phase === "playing") {
    if (wasTheirTurn || wasLastSubmitter) {
      // Spec 5: If a player disconnects on their turn and >= 2 survivors remain,
      // void the current round and start a fresh round.
      const nextFirst =
        getNextClockwisePlayer(state, seatIndex, (p) => p.alive) ?? alivePlayers[0];
      startNewRound(
        state,
        nextFirst.id,
        now,
        rng,
        formatString(STRINGS.notices.dcRoundVoided, { name: player.name })
      );
      return;
    }

    // If they weren't turn/lastSubmitter, check if forced doubt now applies
    if (state.lastPlay) {
      const prev = state.players.find((p) => p.id === state.lastPlay!.playerId);
      const othersWithCards = getActivePlayersWithCards(state).filter(
        (p) => p.id !== state.lastPlay!.playerId
      );
      if (prev && prev.hand.length === 0 && othersWithCards.length === 1) {
        executeDoubt(state, othersWithCards[0].id, now, true);
        return;
      }
    }
    pushNotice(
      state,
      formatString(STRINGS.notices.dcEliminated, { name: player.name }),
      "danger",
      now
    );
    return;
  }

  if (state.phase === "round_intro") {
    if (state.firstPlayerId === player.id || state.turnPlayerId === player.id) {
      const nextFirst =
        getNextClockwisePlayer(state, seatIndex, (p) => p.alive) ?? alivePlayers[0];
      state.firstPlayerId = nextFirst.id;
      state.turnPlayerId = nextFirst.id;
    }
    pushNotice(
      state,
      formatString(STRINGS.notices.dcEliminated, { name: player.name }),
      "danger",
      now
    );
  }
}

/** Smart AI Bot decision maker for optional single-player / fill-in seats */
export function chooseBotAction(
  state: GameRoomState,
  botId: string,
  rng: RngFn = cryptoRng
): { action: "doubt" } | { action: "play"; cardIds: string[] } {
  const bot = state.players.find((p) => p.id === botId)!;
  const targetRank = state.targetRank!;

  // Consider doubting if there is a previous play
  if (state.lastPlay) {
    const myMatchingCount = bot.hand.filter(
      (c) =>
        c.kind === "joker_bw" ||
        c.kind === "joker_color" ||
        (c.kind === "normal" && c.rank === targetRank)
    ).length;

    const prevPlayer = state.players.find((p) => p.id === state.lastPlay!.playerId);
    const prevEmptiedHand = prevPlayer ? prevPlayer.hand.length === 0 : false;
    const myRemainingChambers = REVOLVER_CHAMBERS - bot.revolver.chambersFired;

    let doubtChance = 0.18;
    if (state.lastPlay.count === 2) doubtChance += 0.14;
    if (state.lastPlay.count === 3) doubtChance += 0.32;
    if (myMatchingCount >= 3) doubtChance += 0.25;
    if (myMatchingCount + state.lastPlay.count > 6) doubtChance = 0.92; // mathematically impossible to be all truth!
    if (prevEmptiedHand) doubtChance += 0.24;
    if (myRemainingChambers <= 2) doubtChance *= 0.65; // more cautious near bullet

    if (rng() < Math.min(0.95, doubtChance)) {
      return { action: "doubt" };
    }
  }

  const normalTargets = bot.hand.filter(
    (c) => c.kind === "normal" && c.rank === targetRank
  );
  const bwJokers = bot.hand.filter((c) => c.kind === "joker_bw");
  const colorJokers = bot.hand.filter((c) => c.kind === "joker_color");
  const junk = bot.hand.filter(
    (c) => c.kind === "normal" && c.rank !== targetRank
  );

  // Clever differential / devil mode play: bundle Color Joker (Devil) with 1-2 junk cards!
  if (
    (state.settings.jokerMode === "differential" || state.settings.jokerMode === "devil") &&
    colorJokers.length > 0 &&
    junk.length > 0 &&
    rng() < 0.78
  ) {
    const toBundle = junk.slice(0, Math.min(2, junk.length));
    return {
      action: "play",
      cardIds: [colorJokers[0].id, ...toBundle.map((c) => c.id)],
    };
  }

  const truthfulCards = [...normalTargets, ...bwJokers, ...colorJokers];

  // Play truthfully most of the time if we have matching cards
  if (truthfulCards.length > 0 && (junk.length === 0 || rng() < 0.78)) {
    const count =
      truthfulCards.length >= 2 && rng() < 0.45
        ? Math.min(2, truthfulCards.length)
        : 1;
    return {
      action: "play",
      cardIds: truthfulCards.slice(0, count).map((c) => c.id),
    };
  }

  // Otherwise bluff 1 (rarely 2) junk cards
  const bluffPool = junk.length > 0 ? junk : bot.hand;
  const bluffCount =
    bluffPool.length >= 2 && rng() < 0.22 ? 2 : 1;
  return {
    action: "play",
    cardIds: bluffPool.slice(0, bluffCount).map((c) => c.id),
  };
}

/** Produce a player-specific sanitized snapshot (never leaks hidden hands or bulletChamber) */
export function serializeRoomForPlayer(
  state: GameRoomState,
  viewerId: string,
  now: number
): ClientGameSnapshot {
  const viewer = state.players.find((p) => p.id === viewerId);
  return {
    roomId: state.roomId,
    hostId: state.hostId,
    selfId: viewerId,
    phase: state.phase,
    settings: { ...state.settings },
    roundNumber: state.roundNumber,
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      seatIndex: p.seatIndex,
      isBot: p.isBot,
      alive: p.alive,
      roundStatus: p.roundStatus,
      handCount: p.hand.length,
      selectedCount: p.selectedCount ?? 0,
      chambersFired: p.revolver.chambersFired,
      remainingChambers: Math.max(0, REVOLVER_CHAMBERS - p.revolver.chambersFired),
      connected: p.connected,
      disconnectDeadline: p.disconnectDeadline,
    })),
    myHand: viewer && viewer.alive ? [...viewer.hand] : [],
    targetRank: state.targetRank,
    tablePileCount: state.tablePileCount,
    lastPlay: state.lastPlay
      ? {
          playerId: state.lastPlay.playerId,
          count: state.lastPlay.count,
          autoPlayed: state.lastPlay.autoPlayed,
        }
      : null,
    turnPlayerId: state.turnPlayerId,
    turnDeadline: state.turnDeadline,
    phaseDeadline: state.phaseDeadline,
    resolution: state.resolution
      ? {
          ...state.resolution,
          revealedCards: [...state.resolution.revealedCards],
          shooterQueue: [...state.resolution.shooterQueue],
          shots: state.resolution.shots.map((s) => ({ ...s })),
        }
      : null,
    winnerId: state.winnerId,
    lastNotice: state.lastNotice ? { ...state.lastNotice } : null,
    serverNow: now,
  };
}
