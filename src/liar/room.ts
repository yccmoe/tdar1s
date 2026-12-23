import { DurableObject } from "cloudflare:workers";
import {
  addBotPlayer,
  advanceAfterResolution,
  chooseBotAction,
  createInitialRoomState,
  declareDoubt,
  eliminateDisconnectedPlayer,
  finishRoundIntro,
  handleTurnTimeout,
  joinPlayer,
  markPlayerDisconnected,
  playCards,
  removeBotPlayer,
  renamePlayer,
  resetToLobby,
  serializeRoomForPlayer,
  setSelectionPreview,
  startGame,
  updateRoomSettings,
} from "./engine";
import type { ClientMessage, GameRoomState, ServerMessage } from "./types";

interface SocketAttachment {
  playerId: string;
  name: string;
  roomId: string;
}

const STORAGE_KEY = "liar_room_state_v1";

export class LiarGameRoom extends DurableObject {
  private stateCache: GameRoomState | null = null;

  private async loadState(roomIdHint?: string): Promise<GameRoomState> {
    if (this.stateCache) {
      return this.stateCache;
    }
    const stored = await this.ctx.storage.get<GameRoomState>(STORAGE_KEY);
    if (stored) {
      this.stateCache = stored;
      return stored;
    }
    const fresh = createInitialRoomState(roomIdHint ?? "ROOM");
    this.stateCache = fresh;
    await this.ctx.storage.put(STORAGE_KEY, fresh);
    return fresh;
  }

  private async persistAndSync(state: GameRoomState, now: number): Promise<void> {
    this.stateCache = state;
    await this.ctx.storage.put(STORAGE_KEY, state);
    await this.scheduleNextAlarm(state);
    this.broadcastState(state, now);
  }

  private async scheduleNextAlarm(state: GameRoomState): Promise<void> {
    const candidates: number[] = [];

    if (state.phaseDeadline !== null) candidates.push(state.phaseDeadline);
    if (state.turnDeadline !== null) candidates.push(state.turnDeadline);
    if (state.botActionAt !== null) candidates.push(state.botActionAt);

    for (const p of state.players) {
      if (p.disconnectDeadline !== null) {
        candidates.push(p.disconnectDeadline);
      }
    }

    if (candidates.length === 0) {
      await this.ctx.storage.deleteAlarm();
      return;
    }

    const earliest = Math.min(...candidates);
    await this.ctx.storage.setAlarm(earliest);
  }

  private broadcastState(state: GameRoomState, now: number): void {
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const attachment = ws.deserializeAttachment() as SocketAttachment | null;
      if (!attachment?.playerId) continue;
      const payload: ServerMessage = {
        type: "state",
        state: serializeRoomForPlayer(state, attachment.playerId, now),
      };
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // Ignore broken sockets; webSocketClose/webSocketError will clean up
      }
    }
  }

  private sendError(ws: WebSocket, message: string): void {
    const payload: ServerMessage = { type: "error", message };
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send error
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    // Optional lightweight room info endpoint
    if (request.headers.get("Upgrade") !== "websocket") {
      const roomId = url.searchParams.get("room") ?? "ROOM";
      const state = await this.loadState(roomId);
      return Response.json({
        roomId: state.roomId,
        phase: state.phase,
        playerCount: state.players.length,
        jokerMode: state.settings.jokerMode,
      });
    }

    const roomId = url.searchParams.get("room") ?? "ROOM";
    const playerId = url.searchParams.get("playerId") ?? "";
    const playerName = url.searchParams.get("playerName") ?? "용사";

    if (!playerId) {
      return new Response("Missing playerId", { status: 400 });
    }

    const now = Date.now();
    const state = await this.loadState(roomId);

    // Close any previous socket belonging to the exact same player (e.g. tab refresh)
    for (const existingWs of this.ctx.getWebSockets()) {
      const att = existingWs.deserializeAttachment() as SocketAttachment | null;
      if (att?.playerId === playerId) {
        try {
          existingWs.close(4000, "reconnected");
        } catch {
          // Ignore
        }
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);
    const attachment: SocketAttachment = {
      playerId,
      name: playerName,
      roomId: state.roomId,
    };
    server.serializeAttachment(attachment);

    const joinRes = joinPlayer(state, playerId, playerName, now);
    if (!joinRes.ok) {
      // Allow late-comer to view error and close gracefully (or spectate if desired)
      this.sendError(server, joinRes.error ?? "입장할 수 없습니다.");
      const snap: ServerMessage = {
        type: "state",
        state: serializeRoomForPlayer(state, playerId, now),
      };
      try {
        server.send(JSON.stringify(snap));
      } catch {
        // Ignore
      }
      return new Response(null, { status: 101, webSocket: client });
    }

    await this.persistAndSync(state, now);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    if (typeof rawMessage !== "string") return;

    let msg: ClientMessage;
    try {
      msg = JSON.parse(rawMessage) as ClientMessage;
    } catch {
      this.sendError(ws, "잘못된 메시지 형식입니다.");
      return;
    }

    if (msg.type === "ping") {
      const pong: ServerMessage = { type: "pong", serverNow: Date.now() };
      ws.send(JSON.stringify(pong));
      return;
    }

    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!att?.playerId) return;

    const now = Date.now();
    const state = await this.loadState(att.roomId);

    if (msg.type === "select_preview") {
      const res = setSelectionPreview(state, att.playerId, msg.count);
      if (res.changed) {
        this.stateCache = state;
        this.broadcastState(state, now);
      }
      return;
    }

    let result: { ok: boolean; error?: string } = { ok: false, error: "알 수 없는 명령입니다." };

    switch (msg.type) {
      case "update_settings":
        result = updateRoomSettings(
          state,
          att.playerId,
          { jokerMode: msg.jokerMode, turnDurationSec: msg.turnDurationSec },
          now
        );
        break;
      case "add_bot":
        result = addBotPlayer(state, att.playerId, now);
        break;
      case "remove_bot":
        result = removeBotPlayer(state, att.playerId, msg.botId, now);
        break;
      case "start_game":
        result = startGame(state, att.playerId, now);
        break;
      case "play_cards":
        result = playCards(state, att.playerId, msg.cardIds ?? [], now);
        break;
      case "doubt":
        result = declareDoubt(state, att.playerId, now);
        break;
      case "rename": {
        const renameRes = renamePlayer(state, att.playerId, msg.name ?? "", now);
        result = renameRes;
        if (renameRes.ok && renameRes.name) {
          ws.serializeAttachment({ ...att, name: renameRes.name });
        }
        break;
      }
      case "rematch":
        result = resetToLobby(state, att.playerId, now);
        break;
    }

    if (!result.ok) {
      this.sendError(ws, result.error ?? "요청을 처리할 수 없습니다.");
      return;
    }

    await this.persistAndSync(state, now);
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean
  ): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;

    // Reply to complete the closing handshake (per Cloudflare Hibernation WebSocket API docs)
    try {
      if (code >= 1000 && code < 5000 && ![1004, 1005, 1006, 1015].includes(code)) {
        ws.close(code, reason);
      } else {
        ws.close();
      }
    } catch {
      // Ignore if already closed
    }

    if (!att?.playerId) return;

    // If the user already reconnected on another socket, do not mark them disconnected
    const stillHasSocket = this.ctx.getWebSockets().some((other) => {
      if (other === ws) return false;
      const otherAtt = other.deserializeAttachment() as SocketAttachment | null;
      return otherAtt?.playerId === att.playerId;
    });
    if (stillHasSocket) return;

    const now = Date.now();
    const state = await this.loadState(att.roomId);
    markPlayerDisconnected(state, att.playerId, now);
    await this.persistAndSync(state, now);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    try {
      ws.close();
    } catch {
      // Ignore
    }
    if (!att?.playerId) return;

    const stillHasSocket = this.ctx.getWebSockets().some((other) => {
      if (other === ws) return false;
      const otherAtt = other.deserializeAttachment() as SocketAttachment | null;
      return otherAtt?.playerId === att.playerId;
    });
    if (stillHasSocket) return;

    const now = Date.now();
    const state = await this.loadState(att.roomId);
    markPlayerDisconnected(state, att.playerId, now);
    await this.persistAndSync(state, now);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const state = await this.loadState();
    let changed = false;

    // 1. Disconnect grace period expirations
    const expiredDisconnects = state.players
      .filter((p) => p.alive && !p.connected && p.disconnectDeadline !== null && p.disconnectDeadline <= now)
      .map((p) => p.id);

    for (const pid of expiredDisconnects) {
      eliminateDisconnectedPlayer(state, pid, now);
      changed = true;
    }

    // 2. Round intro completion -> playing
    if (state.phase === "round_intro" && state.phaseDeadline !== null && state.phaseDeadline <= now) {
      finishRoundIntro(state, now);
      changed = true;
    }

    // 3. Resolution animation completion -> next round or finished
    if (state.phase === "resolving" && state.phaseDeadline !== null && state.phaseDeadline <= now) {
      advanceAfterResolution(state, now);
      changed = true;
    }

    // 4. Playing phase: bot action or turn timeout (AFK)
    if (state.phase === "playing" && state.turnPlayerId) {
      const turnPlayer = state.players.find((p) => p.id === state.turnPlayerId);
      if (turnPlayer?.isBot && state.botActionAt !== null && state.botActionAt <= now) {
        if (state.pendingBotCardIds && state.pendingBotCardIds.length > 0) {
          const cardsToPlay = [...state.pendingBotCardIds];
          state.pendingBotCardIds = null;
          const res = playCards(state, turnPlayer.id, cardsToPlay, now);
          if (!res.ok) {
            handleTurnTimeout(state, now);
          }
          changed = true;
        } else {
          const decision = chooseBotAction(state, turnPlayer.id);
          if (decision.action === "doubt") {
            state.pendingBotCardIds = null;
            declareDoubt(state, turnPlayer.id, now);
          } else {
            // Telegraph card selection count for ~850ms so everyone sees the big cards bob!
            setSelectionPreview(state, turnPlayer.id, decision.cardIds.length);
            state.pendingBotCardIds = decision.cardIds;
            state.botActionAt = now + 850;
          }
          changed = true;
        }
      } else if (state.turnDeadline !== null && state.turnDeadline <= now) {
        state.pendingBotCardIds = null;
        handleTurnTimeout(state, now);
        changed = true;
      }
    }

    if (changed) {
      await this.persistAndSync(state, now);
    } else {
      await this.scheduleNextAlarm(state);
    }
  }
}
