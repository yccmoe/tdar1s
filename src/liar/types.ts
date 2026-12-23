export type TargetRank = "K" | "Q" | "J" | "A" | "2";
export type Suit = "S" | "H" | "D" | "C";
export type CardKind = "normal" | "joker_bw" | "joker_color";

export interface Card {
  id: string;
  kind: CardKind;
  rank?: TargetRank;
  suit?: Suit;
}

export type JokerMode = "differential" | "classic" | "devil";
export type RoundStatus = "active" | "escaped" | "dead";
export type GamePhase = "lobby" | "round_intro" | "playing" | "resolving" | "finished";

export interface RevolverState {
  /** 0..5 index of the live bullet chamber (strictly server-only while alive) */
  bulletChamber: number;
  /** Number of shots already fired (0..6). Next shot probability = 1 / (6 - chambersFired) */
  chambersFired: number;
}

export interface PlayerState {
  id: string;
  name: string;
  seatIndex: number;
  isBot: boolean;
  alive: boolean;
  roundStatus: RoundStatus;
  hand: Card[];
  /** Number of cards currently selected/readied by this player during their turn (0..3, count only — never card IDs) */
  selectedCount: number;
  revolver: RevolverState;
  connected: boolean;
  disconnectedAt: number | null;
  disconnectDeadline: number | null;
}

export interface LastPlay {
  playerId: string;
  cards: Card[];
  count: number;
  autoPlayed: boolean;
}

export interface ShotOutcome {
  shooterId: string;
  hit: boolean;
  chambersBefore: number;
  chambersAfter: number;
}

export type ResolutionStage = "reveal" | "awaiting_trigger" | "shot_result";

export interface ResolutionState {
  challengerId: string;
  accusedId: string;
  forced: boolean;
  revealedCards: Card[];
  targetRank: TargetRank;
  jokerMode: JokerMode;
  isTruth: boolean;
  colorJokerTriggered: boolean;
  devilTriggered: boolean;
  /** Current sub-stage: card flip reveal -> waiting for trigger pull -> shot outcome */
  stage: ResolutionStage;
  /** Ordered list of all shooter IDs (1 normally; all alive players except accused in Devil mode) */
  shooterQueue: string[];
  /** Index into shooterQueue currently resolving */
  currentShotIndex: number;
  /** Player currently expected to pull the trigger (null during reveal) */
  currentShooterId: string | null;
  /** Human auto-pull deadline timestamp (ms) while awaiting_trigger */
  triggerDeadline: number | null;
  /** Completed shots so far */
  shots: ShotOutcome[];
  /** Primary / most-recent shooter kept for convenience */
  shooterId: string;
  hit: boolean;
  chambersBefore: number;
  chambersAfter: number;
  startedAt: number;
}

export interface RoomSettings {
  jokerMode: JokerMode;
  turnDurationSec: number;
  disconnectGraceSec: number;
}

export interface RoomNotice {
  id: number;
  text: string;
  tone: "info" | "warning" | "danger" | "success";
  createdAt: number;
  routine?: boolean;
}

export interface GameRoomState {
  roomId: string;
  hostId: string | null;
  phase: GamePhase;
  settings: RoomSettings;
  roundNumber: number;
  players: PlayerState[];
  targetRank: TargetRank | null;
  tablePileCount: number;
  lastPlay: LastPlay | null;
  turnPlayerId: string | null;
  firstPlayerId: string | null;
  turnDeadline: number | null;
  phaseDeadline: number | null;
  botActionAt: number | null;
  pendingBotCardIds?: string[] | null;
  emptyRoomDeadline?: number | null;
  resolution: ResolutionState | null;
  winnerId: string | null;
  noticeSeq: number;
  lastNotice: RoomNotice | null;
}

/** Sanitized player view sent to clients (never exposes other players' hands or bulletChamber) */
export interface PublicPlayerView {
  id: string;
  name: string;
  seatIndex: number;
  isBot: boolean;
  alive: boolean;
  roundStatus: RoundStatus;
  handCount: number;
  selectedCount: number;
  chambersFired: number;
  remainingChambers: number;
  connected: boolean;
  disconnectDeadline: number | null;
}

export interface PublicLastPlay {
  playerId: string;
  count: number;
  autoPlayed: boolean;
}

export interface ClientGameSnapshot {
  roomId: string;
  hostId: string | null;
  selfId: string;
  phase: GamePhase;
  settings: RoomSettings;
  roundNumber: number;
  players: PublicPlayerView[];
  myHand: Card[];
  targetRank: TargetRank | null;
  tablePileCount: number;
  lastPlay: PublicLastPlay | null;
  turnPlayerId: string | null;
  turnDeadline: number | null;
  phaseDeadline: number | null;
  resolution: ResolutionState | null;
  winnerId: string | null;
  lastNotice: RoomNotice | null;
  serverNow: number;
}

export type ClientMessage =
  | { type: "update_settings"; jokerMode?: JokerMode; turnDurationSec?: number }
  | { type: "add_bot" }
  | { type: "remove_bot"; botId: string }
  | { type: "shuffle_seats" }
  | { type: "start_game" }
  | { type: "select_preview"; count: number }
  | { type: "play_cards"; cardIds: string[] }
  | { type: "doubt" }
  | { type: "pull_trigger" }
  | { type: "rename"; name: string }
  | { type: "rematch" }
  | { type: "ping" };

export type ServerMessage =
  | { type: "state"; state: ClientGameSnapshot }
  | { type: "error"; message: string }
  | { type: "kicked"; reason: string }
  | { type: "pong"; serverNow: number };
