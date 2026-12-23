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

const BOT_NAMES = ["아리스", "모모이", "미도리", "유즈"] as const;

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
  now: number
): void {
  state.noticeSeq += 1;
  state.lastNotice = {
    id: state.noticeSeq,
    text,
    tone,
    createdAt: now,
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
  const cleanName = name.trim().slice(0, 18) || "용사";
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
    return { ok: false, error: "이미 진행 중인 게임입니다." };
  }

  if (state.players.length >= MAX_PLAYERS) {
    return { ok: false, error: `방이 가득 찼습니다 (최대 ${MAX_PLAYERS}명).` };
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

  pushNotice(state, `${cleanName} 님이 테이블에 착석했습니다.`, "info", now);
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
    return { ok: false, error: "닉네임을 1글자 이상 입력해 주세요." };
  }
  const player = state.players.find((p) => p.id === playerId && !p.isBot);
  if (!player) {
    return { ok: false, error: "플레이어를 찾을 수 없습니다." };
  }
  const prevName = player.name;
  player.name = cleanName;
  if (prevName !== cleanName) {
    pushNotice(state, `${prevName} → ${cleanName}(으)로 닉네임을 변경했습니다.`, "info", now);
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
    return { ok: false, error: "대기실에서만 AI를 추가할 수 있습니다." };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: "방장만 AI를 추가할 수 있습니다." };
  }
  if (state.players.length >= MAX_PLAYERS) {
    return { ok: false, error: `최대 ${MAX_PLAYERS}명까지 참가할 수 있습니다.` };
  }

  const usedNames = new Set(state.players.map((p) => p.name));
  const botName =
    BOT_NAMES.find((n) => !usedNames.has(`🤖 ${n}`)) ??
    `🤖 AI-${state.players.length + 1}`;
  const displayName = botName.startsWith("🤖") ? botName : `🤖 ${botName}`;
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

  pushNotice(state, `${displayName} 봇이 참가했습니다.`, "info", now);
  return { ok: true };
}

export function removeBotPlayer(
  state: GameRoomState,
  requesterId: string,
  botId: string,
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: "대기실에서만 AI를 제거할 수 있습니다." };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: "방장만 AI를 제거할 수 있습니다." };
  }
  const idx = state.players.findIndex((p) => p.id === botId && p.isBot);
  if (idx === -1) {
    return { ok: false, error: "해당 AI를 찾을 수 없습니다." };
  }
  const [removed] = state.players.splice(idx, 1);
  reindexSeats(state);
  pushNotice(state, `${removed.name} 봇이 퇴장했습니다.`, "info", now);
  return { ok: true };
}

export function shuffleLobbySeats(
  state: GameRoomState,
  requesterId: string,
  now: number,
  rng: RngFn = cryptoRng
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: "대기실에서만 자리를 바꿀 수 있습니다." };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: "방장만 자리를 바꿀 수 있습니다." };
  }
  if (state.players.length < MIN_PLAYERS) {
    return { ok: false, error: "2명 이상일 때 자리를 섞을 수 있습니다." };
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
  pushNotice(state, "🔀 테이블 좌석을 무작위로 섞었습니다!", "info", now);
  return { ok: true };
}

export function updateRoomSettings(
  state: GameRoomState,
  requesterId: string,
  patch: { jokerMode?: JokerMode; turnDurationSec?: number },
  now: number
): { ok: boolean; error?: string } {
  if (state.phase !== "lobby") {
    return { ok: false, error: "게임 시작 전에만 설정을 변경할 수 있습니다." };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: "방장만 규칙을 변경할 수 있습니다." };
  }
  if (
    patch.jokerMode &&
    (patch.jokerMode === "differential" ||
      patch.jokerMode === "classic" ||
      patch.jokerMode === "devil")
  ) {
    state.settings.jokerMode = patch.jokerMode;
    const modeLabel =
      patch.jokerMode === "differential"
        ? "조커 규칙: 차등형 (컬러 조커 포함 시 전체 참)"
        : patch.jokerMode === "classic"
          ? "조커 규칙: 정통형 (모든 조커 1장만 참)"
          : "😈 데빌 모드: 컬러 조커가 악마 카드! 공개 시 무조건 참 + 제출자 외 전원 방아쇠 사격!";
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
    return { ok: false, error: "이미 게임이 진행 중입니다." };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: "방장만 게임을 시작할 수 있습니다." };
  }
  if (state.players.length < MIN_PLAYERS) {
    return { ok: false, error: `최소 ${MIN_PLAYERS}명이 필요합니다.` };
  }
  if (state.players.length > MAX_PLAYERS) {
    return { ok: false, error: `최대 ${MAX_PLAYERS}명까지 가능합니다.` };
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
    return { ok: false, error: "종료된 게임에서만 대기실로 돌아갈 수 있습니다." };
  }
  if (state.hostId !== requesterId) {
    return { ok: false, error: "방장만 새 게임을 준비할 수 있습니다." };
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

  pushNotice(state, "대기실로 돌아왔습니다. 새 게임을 준비하세요!", "info", now);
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
    customNotice ?? `라운드 ${state.roundNumber} — 이번 판 목표는 [ ${state.targetRank} ] 입니다!`,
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
    return { ok: false, error: "지금은 카드를 낼 수 없는 상태입니다." };
  }
  if (state.turnPlayerId !== playerId) {
    return { ok: false, error: "당신의 차례가 아닙니다." };
  }

  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.alive || player.roundStatus !== "active") {
    return { ok: false, error: "행동할 수 없는 플레이어입니다." };
  }

  const uniqueIds = Array.from(new Set(cardIds));
  const maxAllowed = Math.min(MAX_SUBMIT_CARDS, player.hand.length);
  if (uniqueIds.length < 1 || uniqueIds.length > maxAllowed) {
    return {
      ok: false,
      error: `카드는 1장 이상, 최대 ${maxAllowed}장까지 제출할 수 있습니다.`,
    };
  }

  const playedCards: Card[] = [];
  for (const id of uniqueIds) {
    const found = player.hand.find((c) => c.id === id);
    if (!found) {
      return { ok: false, error: "보유하지 않은 카드가 포함되어 있습니다." };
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
      `⏱️ 시간 초과! ${player.name} 님이 카드 1장을 자동 제출했습니다.`,
      "warning",
      now
    );
  } else {
    pushNotice(
      state,
      `${player.name} 님이 ${state.targetRank} ${playedCards.length}장을 내려놓았습니다.`,
      "info",
      now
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
    return { ok: false, error: "지금은 거짓말을 선언할 수 없습니다." };
  }
  if (state.turnPlayerId !== playerId) {
    return { ok: false, error: "당신의 차례가 아닙니다." };
  }
  if (!state.lastPlay) {
    return { ok: false, error: "빈 테이블에서는 거짓말을 선언할 수 없습니다." };
  }
  if (state.lastPlay.playerId === playerId) {
    return { ok: false, error: "본인이 낸 카드는 의심할 수 없습니다." };
  }

  executeDoubt(state, playerId, now, false);
  return { ok: true };
}

/** 4.5 Resolve & Russian Roulette Shoot */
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

  // Determine who shoots:
  // - Devil triggered: ALL other alive players at the table pull their trigger once (starting clockwise from challenger)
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

  const shots: ShotOutcome[] = [];
  for (const shooter of shooters) {
    const chambersBefore = shooter.revolver.chambersFired;
    const hit = chambersBefore === shooter.revolver.bulletChamber;
    shooter.revolver.chambersFired = Math.min(REVOLVER_CHAMBERS, chambersBefore + 1);
    if (hit) {
      shooter.alive = false;
      shooter.roundStatus = "dead";
    }
    shots.push({
      shooterId: shooter.id,
      hit,
      chambersBefore,
      chambersAfter: shooter.revolver.chambersFired,
    });
  }

  const primaryShot = shots[0];
  const anyHit = shots.some((s) => s.hit);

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
    shots,
    shooterId: primaryShot.shooterId,
    hit: primaryShot.hit,
    chambersBefore: primaryShot.chambersBefore,
    chambersAfter: primaryShot.chambersAfter,
    startedAt: now,
  };

  state.phase = "resolving";
  state.resolution = resolution;
  state.turnDeadline = null;
  state.botActionAt = null;
  state.pendingBotCardIds = null;

  // Duration allows client to play: spotlight + sequential flips + verdict + each victim's shot/confetti
  const shotsDurationMs =
    shots.length === 1
      ? anyHit
        ? 2300
        : 1700
      : shots.reduce((acc, s) => acc + (s.hit ? 1950 : 1550), 600);
  const revealDurationMs = 900 + revealedCards.length * 580 + 1300 + shotsDurationMs;
  state.phaseDeadline = now + revealDurationMs;

  const prefix = devilTriggered
    ? "😈 악마 발동! "
    : forced
      ? "⚡ 강제 검증 발동! "
      : "🚨 거짓말 선언! ";
  pushNotice(
    state,
    `${prefix}${challenger.name} 님이 ${accused.name} 님의 카드를 검증합니다.`,
    "danger",
    now
  );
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
      pushNotice(state, `🏆 ${winner.name} 님이 최후의 생존자로 우승했습니다!`, "success", now);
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
    pushNotice(state, `${player.name} 님이 대기실을 나갔습니다.`, "info", now);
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
      `📡 ${player.name} 님의 연결이 끊겼습니다. (${state.settings.disconnectGraceSec}초 내 재접속 대기)`,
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
        ? `🏆 ${player.name} 님의 이탈로 ${winner.name} 님이 우승했습니다!`
        : `${player.name} 님이 이탈하여 게임이 종료되었습니다.`,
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
        `⚠️ ${player.name} 님이 이탈하여 탈락 처리되었습니다. 라운드를 무효화하고 새 라운드를 시작합니다!`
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
    pushNotice(state, `💀 ${player.name} 님이 미접속으로 탈락했습니다.`, "danger", now);
    return;
  }

  if (state.phase === "round_intro") {
    if (state.firstPlayerId === player.id || state.turnPlayerId === player.id) {
      const nextFirst =
        getNextClockwisePlayer(state, seatIndex, (p) => p.alive) ?? alivePlayers[0];
      state.firstPlayerId = nextFirst.id;
      state.turnPlayerId = nextFirst.id;
    }
    pushNotice(state, `💀 ${player.name} 님이 미접속으로 탈락했습니다.`, "danger", now);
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
    resolution: state.resolution ? { ...state.resolution } : null,
    winnerId: state.winnerId,
    lastNotice: state.lastNotice ? { ...state.lastNotice } : null,
    serverNow: now,
  };
}
