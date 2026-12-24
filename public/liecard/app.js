import { sound } from "./audio.js";
import { VfxCanvas } from "./vfx.js";

const SUIT_SYMBOL = { S: "♠", H: "♥", D: "♦", C: "♣" };
const RED_SUITS = new Set(["H", "D"]);

// DOM References
const stageEl = document.getElementById("stage");
const screenFlashEl = document.getElementById("screen-flash");
const vfx = new VfxCanvas(document.getElementById("vfx-canvas"));

const roomChipEl = document.getElementById("room-chip");
const roomCodeTextEl = document.getElementById("room-code-text");
const modeBadgeEl = document.getElementById("mode-badge");
const muteBtnEl = document.getElementById("mute-btn");
const rulesBtnEl = document.getElementById("rules-btn");

const opponentsRowEl = document.getElementById("opponents-row");
const opponentHandStageEl = document.getElementById("opponent-hand-stage");
const tableNoticeEl = document.getElementById("table-notice");
const targetPlaqueEl = document.getElementById("target-plaque");
const plaqueRankEl = document.getElementById("plaque-rank");
const pileStackEl = document.getElementById("pile-stack");
const pileClaimEl = document.getElementById("pile-claim");

const selfNameEl = document.getElementById("self-name");
const btnEditNameEl = document.getElementById("btn-edit-name");
const selfStatusEl = document.getElementById("self-status");
const selfRevolverEl = document.getElementById("self-revolver");
const timerPillEl = document.getElementById("timer-pill");
const timerTextEl = document.getElementById("timer-text");
const timerFillEl = document.getElementById("timer-fill");
const myHandEl = document.getElementById("my-hand");
const btnSubmitEl = document.getElementById("btn-submit");
const btnDoubtEl = document.getElementById("btn-doubt");
const revolverCtaLabelEl = document.getElementById("revolver-cta-label");

const gateOverlayEl = document.getElementById("gate-overlay");
const inputNameEl = document.getElementById("input-name");
const inputRoomEl = document.getElementById("input-room");
const btnCreateRoomEl = document.getElementById("btn-create-room");
const btnJoinRoomEl = document.getElementById("btn-join-room");

const lobbyOverlayEl = document.getElementById("lobby-overlay");
const lobbyRoomCodeEl = document.getElementById("lobby-room-code");
const lobbyMyNameEl = document.getElementById("lobby-my-name");
const btnLobbyEditNameEl = document.getElementById("btn-lobby-edit-name");
const rosterListEl = document.getElementById("roster-list");
const jokerDescEl = document.getElementById("joker-desc");
const btnJokerDiffEl = document.getElementById("btn-joker-diff");
const btnJokerClassicEl = document.getElementById("btn-joker-classic");
const btnJokerDevilEl = document.getElementById("btn-joker-devil");
const btnTimer15El = document.getElementById("btn-timer-15");
const btnTimer20El = document.getElementById("btn-timer-20");
const btnAddBotEl = document.getElementById("btn-add-bot");
const btnShuffleSeatsEl = document.getElementById("btn-shuffle-seats");
const btnCopyInviteEl = document.getElementById("btn-copy-invite");
const btnStartGameEl = document.getElementById("btn-start-game");

const revealOverlayEl = document.getElementById("reveal-overlay");
const revealKickerEl = document.getElementById("reveal-kicker");
const revealHeadlineEl = document.getElementById("reveal-headline");
const revealCardsRowEl = document.getElementById("reveal-cards-row");
const verdictBannerEl = document.getElementById("verdict-banner");
const verdictStampEl = document.getElementById("verdict-stamp");
const verdictSubEl = document.getElementById("verdict-sub");
const shotBoxEl = document.getElementById("shot-box");
const shotCylinderWrapEl = document.getElementById("shot-cylinder-wrap");
const shotLabelEl = document.getElementById("shot-label");
const shotOddsEl = document.getElementById("shot-odds");
const triggerActionBarEl = document.getElementById("trigger-action-bar");
const btnPullTriggerEl = document.getElementById("btn-pull-trigger");

const winnerOverlayEl = document.getElementById("winner-overlay");
const winnerNameEl = document.getElementById("winner-name");
const winnerSubEl = document.getElementById("winner-sub");
const btnRematchEl = document.getElementById("btn-rematch");

const nicknameModalEl = document.getElementById("nickname-modal");
const inputEditNameEl = document.getElementById("input-edit-name");
const btnSaveNameEl = document.getElementById("btn-save-name");
const btnCancelNameEl = document.getElementById("btn-cancel-name");

const rulesModalEl = document.getElementById("rules-modal");
const rulesListEl = document.getElementById("rules-list");
const btnCloseRulesEl = document.getElementById("btn-close-rules");
const terminatedOverlayEl = document.getElementById("terminated-overlay");
const terminatedReasonEl = document.getElementById("terminated-reason");
const errorToastEl = document.getElementById("error-toast");

// Centralized editable strings catalog loaded from /liecard/strings.json
let stringsCatalog = null;

function getStringRaw(path) {
  if (!stringsCatalog) return undefined;
  return path.split(".").reduce((acc, key) => (acc && typeof acc === "object" ? acc[key] : undefined), stringsCatalog);
}

function t(path, vars = {}, fallback = "") {
  const raw = getStringRaw(path);
  const template = typeof raw === "string" ? raw : fallback;
  if (!template) return "";
  return template.replace(/\{(\w+)\}/g, (match, key) =>
    key in vars ? String(vars[key]) : match
  );
}

async function loadStrings() {
  try {
    const res = await fetch("/liecard/strings.json", { cache: "no-cache" });
    if (res.ok) {
      stringsCatalog = await res.json();
    }
  } catch {
    // Keep inline HTML / fallback strings if offline
  }
}

function applyStaticStrings() {
  if (!stringsCatalog) return;
  const pageTitle = getStringRaw("meta.pageTitle");
  if (typeof pageTitle === "string" && pageTitle) {
    document.title = pageTitle;
  }

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const val = getStringRaw(key);
    if (typeof val === "string") {
      el.textContent = val;
    }
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    const val = getStringRaw(key);
    if (typeof val === "string") {
      el.setAttribute("placeholder", val);
    }
  });

  if (btnTimer15El) btnTimer15El.textContent = t("lobby.timerOption", { sec: 15 }, "15초");
  if (btnTimer20El) btnTimer20El.textContent = t("lobby.timerOption", { sec: 20 }, "20초");

  const ruleItems = getStringRaw("rulesModal.items");
  if (rulesListEl && Array.isArray(ruleItems) && ruleItems.length > 0) {
    rulesListEl.innerHTML = ruleItems
      .map(
        (item) =>
          `<li><strong>${escapeHtml(item.title || "")}</strong>: ${item.body || ""}</li>`
      )
      .join("");
  }
}

// Unique per-tab identity & monotonic timestamp for permanent old-tab disposal
const TAB_ID =
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `tab_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`;
const TAB_CREATED_AT = Date.now();
const tabChannel =
  typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("liar_tab_sync") : null;

// Client Session State
let ws = null;
let reconnectTimer = null;
let sessionTerminated = false;
let roomId = null;
let signedToken = null;
let tgInitData = "";
let serverOffsetMs = 0;
let currentNickname = "";

let gameState = null;
let selectedCardIds = [];
let prevOpponentSelectCounts = new Map();
let lastSpotlightPlayerId = null;
let lastRoundIntroPlayed = 0;
let lastPileCount = 0;
let lastNoticeIdShown = 0;
let noticeHideTimer = null;
let lastResolutionStartedAt = 0;
let lastResolutionStageKey = "";
let lastWinnerHandled = false;
let revealTimers = [];
let toastTimer = null;

// Initialize Telegram Mini App if running inside Telegram
function initTelegramWebApp() {
  const twa = window.Telegram?.WebApp;
  if (!twa) return;
  try {
    twa.ready();
    twa.expand();
    twa.setHeaderColor?.("#120c09");
    twa.setBackgroundColor?.("#0e1c16");
    if (twa.initData) {
      tgInitData = twa.initData;
    }
    const startParam = twa.initDataUnsafe?.start_param;
    if (startParam && !roomId) {
      roomId = startParam.replace(/^room_/i, "").toUpperCase();
    }
    const user = twa.initDataUnsafe?.user;
    if (user?.first_name) {
      const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ").trim();
      if (fullName) {
        inputNameEl.value = fullName.slice(0, 18);
      }
    }
  } catch {
    // Ignore outside Telegram
  }
}

function getGuestId() {
  let pid = localStorage.getItem("liar_guest_pid");
  if (!pid) {
    pid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    localStorage.setItem("liar_guest_pid", pid);
  }
  return pid;
}

function getSavedName() {
  return localStorage.getItem("liar_guest_name") || "";
}

function showToast(message, isOk = false) {
  errorToastEl.textContent = message;
  errorToastEl.classList.toggle("toast-ok", isOk);
  errorToastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    errorToastEl.classList.remove("show");
  }, 2600);
}

function renderCylinderSvg(chambersFired, size = 22) {
  const r = 16;
  const cx = 20;
  const cy = 20;
  const orbit = 10.2;
  let holes = "";
  for (let i = 0; i < 6; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI * 2) / 6;
    const x = (cx + Math.cos(angle) * orbit).toFixed(2);
    const y = (cy + Math.sin(angle) * orbit).toFixed(2);
    const spent = i < chambersFired;
    const fill = spent ? "#171412" : "#d9b465";
    const stroke = spent ? "#4b4036" : "#fff1c9";
    holes += `<circle cx="${x}" cy="${y}" r="3.4" fill="${fill}" stroke="${stroke}" stroke-width="0.9"/>`;
  }
  return `
    <svg class="cylinder-svg" style="width:${size}px;height:${size}px" viewBox="0 0 40 40" aria-hidden="true">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="#2b2725" stroke="#b9934c" stroke-width="1.8"/>
      <circle cx="${cx}" cy="${cy}" r="3" fill="#b9934c"/>
      ${holes}
    </svg>
  `;
}

function renderCardElement(
  card,
  { interactive = false, selectedIndex = -1, disabled = false, jokerMode = null } = {}
) {
  const el = document.createElement(interactive ? "button" : "div");
  if (interactive) el.type = "button";
  el.className = "play-card";

  const activeMode = jokerMode || gameState?.settings?.jokerMode || "differential";

  let rankText = "";
  let suitText = "";
  let centerPip = "";
  let jokerTag = "";

  if (card.kind === "normal") {
    rankText = card.rank;
    suitText = SUIT_SYMBOL[card.suit] || "";
    centerPip = suitText;
    if (RED_SUITS.has(card.suit)) {
      el.classList.add("suit-red");
    }
  } else if (card.kind === "joker_bw") {
    el.classList.add("kind-joker-bw");
    rankText = "J";
    suitText = "☾";
    centerPip = "🃏";
    jokerTag = t("cards.jokerBwTag", {}, "흑백 조커");
  } else if (activeMode === "devil") {
    el.classList.add("kind-devil");
    rankText = "D";
    suitText = "😈";
    centerPip = "😈";
    jokerTag = t("cards.devilTag", {}, "악마 카드");
  } else {
    el.classList.add("kind-joker-color");
    rankText = "J";
    suitText = "★";
    centerPip = "🎭";
    jokerTag = t("cards.jokerColorTag", {}, "컬러 조커");
  }

  if (selectedIndex >= 0) el.classList.add("selected");
  if (disabled) el.classList.add("disabled");

  el.innerHTML = `
    <div class="card-corner top">
      <span class="card-rank">${rankText}</span>
      <span class="card-suit">${suitText}</span>
    </div>
    <div class="card-center-art">
      <span class="card-center-pip">${centerPip}</span>
      ${jokerTag ? `<span class="card-joker-tag">${escapeHtml(jokerTag)}</span>` : ""}
    </div>
    <div class="card-corner bottom">
      <span class="card-rank">${rankText}</span>
      <span class="card-suit">${suitText}</span>
    </div>
    ${interactive ? `<span class="card-select-pin">${selectedIndex >= 0 ? selectedIndex + 1 : ""}</span>` : ""}
  `;

  if (interactive) {
    el.dataset.cardId = card.id;
    el.addEventListener("click", () => toggleSelectCard(card.id));
  }
  return el;
}

function toggleSelectCard(cardId) {
  if (!gameState || gameState.phase !== "playing" || gameState.turnPlayerId !== gameState.selfId) {
    return;
  }
  sound.unlock();
  const maxAllowed = Math.min(3, gameState.myHand.length);
  const idx = selectedCardIds.indexOf(cardId);
  if (idx >= 0) {
    selectedCardIds.splice(idx, 1);
  } else {
    if (selectedCardIds.length >= maxAllowed) {
      showToast(t("toasts.maxCards", { max: maxAllowed }, `최대 ${maxAllowed}장까지 선택할 수 있습니다.`));
      return;
    }
    selectedCardIds.push(cardId);
  }
  sound.playCardPick();
  sound.haptic("light");
  sendMsg({ type: "select_preview", count: selectedCardIds.length });
  renderMyHand();
  renderActionButtons();
}

async function fetchSavedProfile() {
  const url = new URL("/api/liar/profile", window.location.origin);
  if (tgInitData) {
    url.searchParams.set("initData", tgInitData);
  } else if (signedToken) {
    url.searchParams.set("token", signedToken);
  } else {
    url.searchParams.set("pid", getGuestId());
  }
  try {
    const res = await fetch(url.toString());
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function persistNickname(rawName, { broadcastRename = true } = {}) {
  const cleanName = (rawName || "").trim().replace(/\s+/g, " ").slice(0, 18);
  if (!cleanName) {
    showToast(t("toasts.emptyNickname", {}, "닉네임을 1글자 이상 입력해 주세요."));
    return null;
  }

  localStorage.setItem("liar_guest_name", cleanName);
  currentNickname = cleanName;
  inputNameEl.value = cleanName;
  if (lobbyMyNameEl) lobbyMyNameEl.textContent = cleanName;

  try {
    const payload = { nickname: cleanName };
    if (tgInitData) {
      payload.initData = tgInitData;
    } else if (signedToken) {
      payload.token = signedToken;
    } else {
      payload.pid = getGuestId();
    }
    const res = await fetch("/api/liar/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.nickname) {
        currentNickname = data.nickname;
        localStorage.setItem("liar_guest_name", data.nickname);
      }
    }
  } catch {
    // Keep local fallback if offline
  }

  if (broadcastRename && ws && ws.readyState === WebSocket.OPEN) {
    sendMsg({ type: "rename", name: currentNickname });
  }
  return currentNickname;
}

const GLOBAL_ACTIVE_TAB_KEY = "liar_active_tab_global";

function getGlobalActiveTab() {
  try {
    const raw = localStorage.getItem(GLOBAL_ACTIVE_TAB_KEY);
    if (!raw) return null;
    if (raw.startsWith("{")) {
      return JSON.parse(raw);
    }
    return { tabId: raw, roomId: null, ts: 0 };
  } catch {
    return null;
  }
}

function getSupersededReason(otherRoomId) {
  if (otherRoomId && roomId && otherRoomId !== roomId) {
    return t(
      "terminated.otherGameReason",
      {},
      "같은 기기에서 다른 게임에 새로 접속하여 이 연결이 자동으로 폐기되었습니다."
    );
  }
  return t(
    "terminated.sameDeviceReason",
    {},
    "같은 기기의 새 창에서 접속하여 이 연결이 자동으로 폐기되었습니다."
  );
}

function isTabSuperseded() {
  if (sessionTerminated) return true;
  if (!roomId) return false;
  const active = getGlobalActiveTab();
  return Boolean(active?.tabId && active.tabId !== TAB_ID);
}

function claimActiveTab(targetRoomId) {
  if (!targetRoomId) return;
  const record = { tabId: TAB_ID, roomId: targetRoomId, ts: TAB_CREATED_AT };
  try {
    localStorage.setItem(GLOBAL_ACTIVE_TAB_KEY, JSON.stringify(record));
  } catch {
    // Ignore storage errors
  }
  if (tabChannel) {
    try {
      tabChannel.postMessage({ type: "takeover", ...record });
    } catch {
      // Ignore BroadcastChannel errors
    }
  }
}

function terminateSession(reason) {
  if (sessionTerminated) return;
  sessionTerminated = true;
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  clearRevealSequence();

  if (ws) {
    const closing = ws;
    ws = null;
    try {
      closing.close(1000, "superseded_local");
    } catch {
      // Ignore
    }
  }

  if (terminatedReasonEl && reason) {
    terminatedReasonEl.textContent = reason;
  }
  terminatedOverlayEl?.classList.remove("hidden");
}

if (tabChannel) {
  tabChannel.addEventListener("message", (event) => {
    const data = event.data;
    // Evict any older open game connection on this device (same room OR a different room!)
    if (data?.type === "takeover" && data.tabId !== TAB_ID && roomId) {
      terminateSession(getSupersededReason(data.roomId));
    }
  });
}

window.addEventListener("storage", (event) => {
  if (!roomId) return;
  if (event.key === GLOBAL_ACTIVE_TAB_KEY && event.newValue) {
    const active = getGlobalActiveTab();
    if (active?.tabId && active.tabId !== TAB_ID) {
      terminateSession(getSupersededReason(active.roomId));
    }
  }
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && isTabSuperseded()) {
    const active = getGlobalActiveTab();
    terminateSession(getSupersededReason(active?.roomId));
  }
});

function sendMsg(payload) {
  if (sessionTerminated || isTabSuperseded()) {
    const active = getGlobalActiveTab();
    terminateSession(getSupersededReason(active?.roomId));
    return;
  }
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    showToast(t("toasts.reconnecting", {}, "서버 연결을 복구 중입니다..."));
    return;
  }
  ws.send(JSON.stringify(payload));
}

function connectToRoom(targetRoomId, playerName) {
  if (sessionTerminated) return;
  const nextRoom = targetRoomId.trim().toUpperCase();
  // Claim this tab as authoritative for this room on this device (evicting any older open tab immediately!)
  claimActiveTab(nextRoom);
  roomId = nextRoom;

  const defaultName = t("table.defaultName", {}, "용사");
  const cleanName = (playerName || currentNickname || getSavedName() || defaultName)
    .trim()
    .slice(0, 18);
  currentNickname = cleanName;
  localStorage.setItem("liar_guest_name", cleanName);

  // Update browser URL cleanly to /liecard/<roomId> without reloading
  const newUrl = new URL(window.location.href);
  newUrl.pathname = `/liecard/${encodeURIComponent(roomId)}`;
  newUrl.searchParams.delete("room");
  window.history.replaceState({}, "", newUrl.toString());

  roomCodeTextEl.textContent = roomId;
  lobbyRoomCodeEl.textContent = roomId;
  gateOverlayEl.classList.add("hidden");

  if (ws) {
    try {
      ws.close(1000, "switching");
    } catch {
      // Ignore
    }
    ws = null;
  }
  clearTimeout(reconnectTimer);

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = new URL(`${proto}//${window.location.host}/ws/liar/${encodeURIComponent(roomId)}`);
  wsUrl.searchParams.set("tabId", TAB_ID);
  wsUrl.searchParams.set("tabTs", String(TAB_CREATED_AT));

  if (tgInitData) {
    wsUrl.searchParams.set("initData", tgInitData);
    if (cleanName) wsUrl.searchParams.set("name", cleanName);
  } else if (signedToken) {
    wsUrl.searchParams.set("token", signedToken);
    if (cleanName) wsUrl.searchParams.set("name", cleanName);
  } else {
    wsUrl.searchParams.set("pid", getGuestId());
    wsUrl.searchParams.set("name", cleanName);
  }

  const socket = new WebSocket(wsUrl.toString());
  ws = socket;

  socket.addEventListener("open", () => {
    if (sessionTerminated || isTabSuperseded()) {
      terminateSession(
        t(
          "terminated.staleReason",
          {},
          "다른 창에서 새로 접속하여 이전 연결이 자동 폐기되었습니다."
        )
      );
      return;
    }
    sendMsg({ type: "ping" });
  });

  socket.addEventListener("message", (event) => {
    if (sessionTerminated) return;
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }

    if (msg.type === "kicked") {
      terminateSession(
        msg.reason ||
          t(
            "terminated.serverKickReason",
            {},
            "다른 창 또는 기기에서 새로 접속하여 이 연결이 폐기되었습니다."
          )
      );
      return;
    }

    if (msg.type === "pong") {
      serverOffsetMs = msg.serverNow - Date.now();
      return;
    }

    if (msg.type === "error") {
      showToast(msg.message);
      return;
    }

    if (msg.type === "state") {
      serverOffsetMs = msg.state.serverNow - Date.now();
      onStateUpdate(msg.state);
    }
  });

  socket.addEventListener("close", (ev) => {
    if (ws !== socket) return;
    if (sessionTerminated || ev.code === 4000 || ev.code === 4001 || isTabSuperseded()) {
      terminateSession(
        t(
          "terminated.defaultReason",
          {},
          "다른 창 또는 기기에서 새로 접속하여 이전 연결이 자동으로 종료되었습니다."
        )
      );
      return;
    }
    reconnectTimer = setTimeout(() => {
      if (!sessionTerminated && roomId && !isTabSuperseded()) {
        connectToRoom(roomId, currentNickname || cleanName);
      }
    }, 1800);
  });
}

function getPlayerById(id) {
  return gameState?.players.find((p) => p.id === id) || null;
}

function getSeatScreenCoords(playerId) {
  if (playerId === gameState?.selfId) {
    const rect = selfRevolverEl.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top };
  }
  const seatEl = opponentsRowEl.querySelector(`[data-player-id="${CSS.escape(playerId)}"]`);
  if (seatEl) {
    const rect = seatEl.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }
  return { x: window.innerWidth / 2, y: window.innerHeight * 0.38 };
}

function clearRevealSequence() {
  for (const t of revealTimers) clearTimeout(t);
  revealTimers = [];
}

function onStateUpdate(nextState) {
  const prevState = gameState;
  gameState = nextState;

  // Keep synced self nickname updated
  const me = getPlayerById(gameState.selfId);
  if (me?.name) {
    currentNickname = me.name;
    inputNameEl.value = me.name;
  }

  // Play soft card-pick rustle when another player readies cards on their turn
  if (gameState.phase === "playing") {
    for (const p of gameState.players) {
      if (p.id === gameState.selfId) continue;
      const prevCount = prevOpponentSelectCounts.get(p.id) ?? 0;
      const nextCount = p.selectedCount ?? 0;
      if (nextCount !== prevCount && nextCount > 0) {
        sound.playCardPick();
      }
      prevOpponentSelectCounts.set(p.id, nextCount);
    }
  } else {
    prevOpponentSelectCounts.clear();
  }

  // Prune any selected cards no longer in hand
  const handIds = new Set(gameState.myHand.map((c) => c.id));
  selectedCardIds = selectedCardIds.filter((id) => handIds.has(id));
  if (gameState.phase !== "playing" || gameState.turnPlayerId !== gameState.selfId) {
    selectedCardIds = [];
  }

  // Trigger audio cues on state transitions
  if (gameState.phase === "round_intro" && gameState.roundNumber !== lastRoundIntroPlayed) {
    lastRoundIntroPlayed = gameState.roundNumber;
    lastPileCount = 0;
    lastWinnerHandled = false;
    clearRevealSequence();
    sound.playDeal();
    targetPlaqueEl.classList.remove("flipping");
    void targetPlaqueEl.offsetWidth;
    targetPlaqueEl.classList.add("flipping");
  }

  if (
    gameState.phase === "playing" &&
    gameState.tablePileCount > lastPileCount &&
    prevState?.phase === "playing"
  ) {
    sound.playCardPlace();
  }
  lastPileCount = gameState.tablePileCount;

  // Render all UI regions
  renderTopBar();
  renderLobby();
  renderOpponents();
  renderOpponentSpotlight();
  renderCenterTable();
  renderSelfDock();
  renderWinner();

  // Trigger / Update Doubt Spotlight & Interactive Revolver Shooting Sequence
  if (gameState.phase === "resolving" && gameState.resolution) {
    syncResolutionUi(gameState.resolution);
  } else {
    revealOverlayEl.classList.add("hidden");
    triggerActionBarEl?.classList.add("hidden");
    shotCylinderWrapEl.classList.remove("spin", "spinning-idle", "hammer-click", "recoil");
    lastResolutionStageKey = "";
    clearRevealSequence();
  }
}

function renderTopBar() {
  roomCodeTextEl.textContent = gameState.roomId;
  const mode = gameState.settings.jokerMode;
  modeBadgeEl.classList.toggle("devil", mode === "devil");
  const defaultBadge =
    mode === "devil" ? "😈 데빌 모드" : mode === "classic" ? "조커: 정통형" : "조커: 차등형";
  modeBadgeEl.textContent = t(`lobby.jokerModes.${mode}.badge`, {}, defaultBadge);
}

function renderLobby() {
  if (gameState.phase !== "lobby") {
    lobbyOverlayEl.classList.add("hidden");
    return;
  }
  lobbyOverlayEl.classList.remove("hidden");
  lobbyRoomCodeEl.textContent = gameState.roomId;

  const me = getPlayerById(gameState.selfId);
  if (lobbyMyNameEl) {
    lobbyMyNameEl.textContent = me?.name || currentNickname || t("table.defaultName", {}, "용사");
  }

  const isHost = gameState.hostId === gameState.selfId;

  // Roster slots (up to 4 seats) with clockwise seat numbers
  rosterListEl.innerHTML = "";
  for (let i = 0; i < 4; i++) {
    const p = gameState.players[i];
    const row = document.createElement("div");
    if (!p) {
      row.className = "roster-item empty";
      row.textContent = t(
        "lobby.emptySeat",
        { seat: i + 1 },
        `${i + 1}번 빈 좌석 (친구 초대 또는 AI 추가)`
      );
    } else {
      row.className = "roster-item";
      const left = document.createElement("div");
      left.className = "roster-left";

      const seatNum = document.createElement("span");
      seatNum.className = "seat-order-num";
      seatNum.textContent = String(i + 1);
      left.appendChild(seatNum);

      const nameSpan = document.createElement("span");
      nameSpan.textContent = p.name;
      left.appendChild(nameSpan);

      if (p.id === gameState.hostId) {
        const tag = document.createElement("span");
        tag.className = "host-tag";
        tag.textContent = t("lobby.hostTag", {}, "방장");
        left.appendChild(tag);
      }
      if (p.id === gameState.selfId) {
        const meTag = document.createElement("span");
        meTag.className = "host-tag";
        meTag.textContent = t("lobby.selfTag", {}, "나");
        left.appendChild(meTag);
      }
      row.appendChild(left);

      if (p.isBot && isHost) {
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "bot-remove-btn";
        rm.textContent = t("lobby.btnRemoveBot", {}, "제거");
        rm.addEventListener("click", () => sendMsg({ type: "remove_bot", botId: p.id }));
        row.appendChild(rm);
      }
    }
    rosterListEl.appendChild(row);
  }

  // Settings toggles (차등형 / 정통형 / 데빌)
  const mode = gameState.settings.jokerMode;
  btnJokerDiffEl.classList.toggle("active", mode === "differential");
  btnJokerClassicEl.classList.toggle("active", mode === "classic");
  btnJokerDevilEl.classList.toggle("active", mode === "devil");
  btnJokerDiffEl.disabled = !isHost;
  btnJokerClassicEl.disabled = !isHost;
  btnJokerDevilEl.disabled = !isHost;

  const fallbackDesc =
    mode === "devil"
      ? "😈 데빌 모드: 컬러 조커가 '악마 카드'가 되어 공개 시 무조건 참이며, 제출자를 제외한 생존자 전원이 방아쇠를 1번씩 당깁니다!"
      : mode === "classic"
        ? "정통형: 흑백 조커와 컬러 조커 모두 자기 자신 1장만 참으로 인정합니다."
        : "차등형: 흑백 조커는 1장만 참, 컬러 조커가 포함되면 함께 낸 일반 카드까지 전부 참으로 판정합니다.";
  jokerDescEl.textContent = t(`lobby.jokerModes.${mode}.desc`, {}, fallbackDesc);

  const sec = gameState.settings.turnDurationSec;
  btnTimer15El.classList.toggle("active", sec <= 15);
  btnTimer20El.classList.toggle("active", sec > 15);
  btnTimer15El.disabled = !isHost;
  btnTimer20El.disabled = !isHost;

  btnAddBotEl.disabled = !isHost || gameState.players.length >= 4;
  btnShuffleSeatsEl.disabled = !isHost || gameState.players.length < 2;
  btnStartGameEl.disabled = !isHost || gameState.players.length < 2;
  btnStartGameEl.textContent = !isHost
    ? t("lobby.btnWaitingHost", {}, "방장이 게임을 시작하길 기다리는 중...")
    : gameState.players.length < 2
      ? t("lobby.btnNeedMinPlayers", {}, "최소 2명 이상 필요합니다")
      : t("lobby.btnStart", { count: gameState.players.length }, `게임 시작 (${gameState.players.length}인)`);
}

function getClockwiseOpponents() {
  const players = gameState.players;
  const selfIdx = players.findIndex((p) => p.id === gameState.selfId);
  if (selfIdx === -1) return players;

  const ordered = [];
  for (let offset = 1; offset < players.length; offset++) {
    ordered.push(players[(selfIdx + offset) % players.length]);
  }
  return ordered;
}

function renderOpponents() {
  const opponents = getClockwiseOpponents();
  opponentsRowEl.innerHTML = "";

  for (const p of opponents) {
    const isTurn = gameState.phase === "playing" && gameState.turnPlayerId === p.id;

    const card = document.createElement("div");
    card.className = "seat-card";
    card.dataset.playerId = p.id;
    if (isTurn) card.classList.add("is-turn");
    if (!p.alive) card.classList.add("is-dead");
    else if (p.roundStatus === "escaped") card.classList.add("is-escaped");

    let statusClass = "alive";
    let statusLabel = t("table.status.alive", {}, "생존");
    if (!p.alive) {
      statusClass = "dead";
      statusLabel = t("table.status.dead", {}, "탈락·관전");
    } else if (!p.connected && !p.isBot) {
      statusClass = "dc";
      statusLabel = t("table.status.dc", {}, "재접속 대기");
    } else if (p.roundStatus === "escaped") {
      statusClass = "escaped";
      statusLabel = t("table.status.escaped", {}, "안전 탈출");
    }

    const oddsText = p.alive ? `1/${Math.max(1, p.remainingChambers)}` : "💀";
    const dangerClass = p.alive && p.remainingChambers <= 2 ? "danger" : "";

    card.innerHTML = `
      <div class="seat-head">
        <span class="seat-name">${escapeHtml(p.name)}</span>
        <span class="seat-status ${statusClass}">${escapeHtml(statusLabel)}</span>
      </div>
      <div class="seat-metrics">
        <div class="mini-hand">
          <span class="hand-count-text">${p.alive ? `🃏 ${p.handCount}` : "-"}</span>
        </div>
        <div class="revolver-badge ${dangerClass}">
          ${renderCylinderSvg(p.chambersFired, 18)}
          <span class="revolver-odds">${oddsText}</span>
        </div>
      </div>
      <div class="seat-turn-bar"><div class="seat-turn-bar-fill" data-turn-bar="${p.id}"></div></div>
    `;
    opponentsRowEl.appendChild(card);
  }
}

function pickSpotlightOpponent() {
  if (!gameState || gameState.phase === "lobby") return null;
  const opponents = getClockwiseOpponents();
  if (opponents.length === 0) return null;

  // 1. If an opponent is currently taking their turn -> spotlight them!
  if (
    (gameState.phase === "playing" || gameState.phase === "round_intro") &&
    gameState.turnPlayerId &&
    gameState.turnPlayerId !== gameState.selfId
  ) {
    const activeOpp = opponents.find((p) => p.id === gameState.turnPlayerId);
    if (activeOpp) return { player: activeOpp, isActiveTurn: gameState.phase === "playing" };
  }

  // 2. When it's our turn and an opponent just submitted cards -> keep that opponent across from us (recessed)
  if (gameState.lastPlay && gameState.lastPlay.playerId !== gameState.selfId) {
    const accusedOpp = opponents.find((p) => p.id === gameState.lastPlay.playerId);
    if (accusedOpp) return { player: accusedOpp, isActiveTurn: false };
  }

  // 3. Fallback: keep previously spotlighted alive opponent, or first clockwise alive opponent
  const prevOpp = lastSpotlightPlayerId
    ? opponents.find((p) => p.id === lastSpotlightPlayerId && p.alive)
    : null;
  const fallback = prevOpp || opponents.find((p) => p.alive) || opponents[0];
  return { player: fallback, isActiveTurn: false };
}

function buildSpotlightSlideEl(player, isActiveTurn) {
  const readyCount = isActiveTurn ? Math.min(player.selectedCount ?? 0, player.handCount) : 0;
  const count = Math.min(5, Math.max(0, player.handCount));

  const slide = document.createElement("div");
  slide.className = "opp-spotlight-slide";
  slide.dataset.spotlightId = player.id;
  if (!isActiveTurn) slide.classList.add("is-recessed");

  const statusText = !player.alive
    ? t("table.spotlight.dead", {}, "탈락")
    : player.roundStatus === "escaped"
      ? t("table.spotlight.escaped", {}, "안전 탈출")
      : readyCount > 0
        ? t("table.spotlight.readying", { count: readyCount }, `${readyCount}장 고르는 중...`)
        : isActiveTurn
          ? t("table.spotlight.activeTurn", {}, "차례 진행 중")
          : t("table.spotlight.waiting", {}, "대기 중");

  // Pick which card indices bob forward (centered symmetrically for visual drama!)
  const bobIndices = new Set();
  if (readyCount > 0 && count > 0) {
    const startIdx = Math.floor((count - readyCount) / 2);
    for (let i = 0; i < readyCount; i++) {
      bobIndices.add(startIdx + i);
    }
  }

  let fanHtml = "";
  const mid = (count - 1) / 2;
  for (let i = 0; i < count; i++) {
    const rot = ((i - mid) * 4.2).toFixed(1);
    const bobClass = bobIndices.has(i) ? " bobbing" : "";
    const delayStyle = bobIndices.has(i) ? `;animation-delay:${((i % 3) * 0.11).toFixed(2)}s` : "";
    fanHtml += `<div class="opp-big-card${bobClass}" style="--fan-rot:${rot}deg${delayStyle}"></div>`;
  }

  slide.innerHTML = `
    <div class="opp-spotlight-meta">
      <span>${escapeHtml(player.name)}</span>
      <span class="opp-spotlight-pill${readyCount > 0 ? " readying" : ""}">${escapeHtml(statusText)}</span>
    </div>
    <div class="opp-big-fan">${fanHtml}</div>
  `;
  return slide;
}

function renderOpponentSpotlight() {
  if (!opponentHandStageEl) return;

  const picked = pickSpotlightOpponent();
  if (!picked) {
    opponentHandStageEl.innerHTML = "";
    lastSpotlightPlayerId = null;
    return;
  }

  const { player, isActiveTurn } = picked;
  const switchedOpponent = lastSpotlightPlayerId !== null && lastSpotlightPlayerId !== player.id;

  const existingSlide = opponentHandStageEl.querySelector(
    ".opp-spotlight-slide:not(.slide-out-left)"
  );

  if (switchedOpponent && existingSlide) {
    // Slide previous opponent out to the left while next clockwise opponent slides in from the right!
    const ghost = existingSlide.cloneNode(true);
    ghost.classList.remove("slide-in-right");
    ghost.classList.add("slide-out-left");
    existingSlide.remove();
    opponentHandStageEl.appendChild(ghost);
    setTimeout(() => ghost.remove(), 400);

    const nextSlide = buildSpotlightSlideEl(player, isActiveTurn);
    nextSlide.classList.add("slide-in-right");
    opponentHandStageEl.appendChild(nextSlide);
  } else {
    // Update current spotlight opponent in-place (preserves smooth card bobbing without re-sliding)
    const nextSlide = buildSpotlightSlideEl(player, isActiveTurn);
    if (lastSpotlightPlayerId === null) {
      nextSlide.classList.add("slide-in-right");
    }
    if (existingSlide) {
      existingSlide.replaceWith(nextSlide);
    } else {
      opponentHandStageEl.appendChild(nextSlide);
    }
  }

  lastSpotlightPlayerId = player.id;
}

function renderCenterTable() {
  // Minimal field text: only flash table-notice briefly for important events (NOT routine card plays)
  const notice = gameState.lastNotice;
  if (notice && notice.id !== lastNoticeIdShown) {
    lastNoticeIdShown = notice.id;
    const isRoutinePlay =
      Boolean(notice.routine) ||
      (notice.tone === "info" && notice.text.includes("내려놓았습니다"));
    if (!isRoutinePlay && gameState.phase !== "lobby") {
      tableNoticeEl.textContent = notice.text;
      tableNoticeEl.className = `table-notice tone-${notice.tone}`;
      clearTimeout(noticeHideTimer);
      noticeHideTimer = setTimeout(() => {
        tableNoticeEl.classList.add("hidden");
      }, 2400);
    } else if (isRoutinePlay) {
      tableNoticeEl.classList.add("hidden");
    }
  } else if (gameState.phase === "lobby") {
    tableNoticeEl.classList.add("hidden");
  }

  // Target Signboard
  plaqueRankEl.textContent = gameState.targetRank ?? "?";

  // Submitted table pile — Half-overlapped visual spread so card count is readable at a glance!
  pileStackEl.innerHTML = "";
  if (gameState.tablePileCount === 0) {
    pileStackEl.innerHTML = `<div class="pile-placeholder"></div>`;
    pileClaimEl.textContent = "";
    pileClaimEl.classList.add("hidden");
  } else {
    const latestCount = gameState.lastPlay?.count ?? 1;
    const olderCount = Math.min(5, Math.max(0, gameState.tablePileCount - latestCount));
    const isMobile = window.innerWidth <= 480;
    const spreadStep = isMobile ? 28 : 38;

    // 1. Older cards loosely scattered underneath
    for (let i = 0; i < olderCount; i++) {
      const layer = document.createElement("div");
      layer.className = "pile-card-back older";
      const rot = (((i * 23 + gameState.roundNumber * 11) % 25) - 12);
      const dx = (((i * 17 + 5) % 26) - 13);
      const dy = (((i * 11) % 10) - 6);
      layer.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg)`;
      pileStackEl.appendChild(layer);
    }

    // 2. Latest thrown 1..3 cards spread half-overlapped horizontally with natural hand-tossed angle!
    const mid = (latestCount - 1) / 2;
    for (let i = 0; i < latestCount; i++) {
      const layer = document.createElement("div");
      layer.className = "pile-card-back latest fresh";
      const dx = Math.round((i - mid) * spreadStep);
      const dy = Math.round(((i % 2 === 0 ? -1 : 1) * 3) + Math.abs(i - mid) * 2);
      const rot = Math.round((i - mid) * 10 + (((gameState.tablePileCount + i) % 5) - 2) * 2);
      layer.style.setProperty("--tx", `${dx}px`);
      layer.style.setProperty("--ty", `${dy}px`);
      layer.style.setProperty("--rot", `${rot}deg`);
      layer.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg)`;
      pileStackEl.appendChild(layer);
    }

    const submitter = gameState.lastPlay ? getPlayerById(gameState.lastPlay.playerId) : null;
    if (submitter && gameState.lastPlay) {
      pileClaimEl.classList.remove("hidden");
      pileClaimEl.innerHTML = t(
        "table.pileClaim",
        { name: escapeHtml(submitter.name), count: gameState.lastPlay.count },
        `${escapeHtml(submitter.name)} <strong>+${gameState.lastPlay.count}</strong>`
      );
    } else {
      pileClaimEl.classList.add("hidden");
    }
  }
}

function renderSelfDock() {
  const me = getPlayerById(gameState.selfId);
  if (!me) {
    selfNameEl.textContent = t("table.spectatorName", {}, "관전자");
    selfStatusEl.className = "seat-status dead";
    selfStatusEl.textContent = t("table.status.spectator", {}, "관전");
    selfRevolverEl.innerHTML = "";
    renderMyHand();
    renderActionButtons();
    return;
  }

  selfNameEl.textContent = me.name;
  if (!me.alive) {
    selfStatusEl.className = "seat-status dead";
    selfStatusEl.textContent = t("table.status.deadSelf", {}, "탈락 · 관전 모드");
  } else if (me.roundStatus === "escaped") {
    selfStatusEl.className = "seat-status escaped";
    selfStatusEl.textContent = t("table.status.escapedSelf", {}, "이번 라운드 안전 탈출!");
  } else if (gameState.phase === "playing" && gameState.turnPlayerId === me.id) {
    selfStatusEl.className = "seat-status alive";
    selfStatusEl.textContent = t("table.status.myTurn", {}, "내 차례!");
  } else {
    selfStatusEl.className = "seat-status alive";
    selfStatusEl.textContent = t("table.status.alive", {}, "생존");
  }

  const oddsText = me.alive ? `1/${Math.max(1, me.remainingChambers)}` : "💀";
  selfRevolverEl.className = `revolver-badge ${me.alive && me.remainingChambers <= 2 ? "danger" : ""}`;
  selfRevolverEl.innerHTML = `
    ${renderCylinderSvg(me.chambersFired, 22)}
    <span class="revolver-odds">${oddsText}</span>
  `;

  renderMyHand();
  renderActionButtons();
}

function renderMyHand() {
  myHandEl.innerHTML = "";
  const me = getPlayerById(gameState.selfId);

  if (!me || !me.alive) {
    myHandEl.innerHTML = `<div class="hand-empty-msg">${escapeHtml(
      t("table.handEmpty.dead", {}, "💀 탈락하여 관전 모드로 전환되었습니다.")
    )}</div>`;
    return;
  }
  if (me.roundStatus === "escaped") {
    myHandEl.innerHTML = `<div class="hand-empty-msg">${escapeHtml(
      t("table.handEmpty.escaped", {}, "✨ 손패를 모두 털어 이번 라운드에서 안전 탈출했습니다!")
    )}</div>`;
    return;
  }
  if (gameState.myHand.length === 0) {
    const emptyMsg =
      gameState.phase === "lobby"
        ? t("table.handEmpty.lobby", {}, "게임 시작을 기다리는 중...")
        : t("table.handEmpty.empty", {}, "남은 손패가 없습니다.");
    myHandEl.innerHTML = `<div class="hand-empty-msg">${escapeHtml(emptyMsg)}</div>`;
    return;
  }

  const isMyTurn = gameState.phase === "playing" && gameState.turnPlayerId === gameState.selfId;

  gameState.myHand.forEach((card) => {
    const selectedIndex = selectedCardIds.indexOf(card.id);
    const cardEl = renderCardElement(card, {
      interactive: true,
      selectedIndex,
      disabled: !isMyTurn,
    });
    myHandEl.appendChild(cardEl);
  });
}

function renderActionButtons() {
  const isMyTurn = gameState.phase === "playing" && gameState.turnPlayerId === gameState.selfId;
  const maxAllowed = Math.min(3, gameState.myHand.length);
  const canPlay = isMyTurn && selectedCardIds.length >= 1 && selectedCardIds.length <= maxAllowed;
  const canDoubt = isMyTurn && gameState.lastPlay !== null && gameState.lastPlay.playerId !== gameState.selfId;

  btnSubmitEl.disabled = !canPlay;
  btnSubmitEl.textContent =
    selectedCardIds.length > 0
      ? t(
          "table.btnSubmitSelected",
          { rank: gameState.targetRank ?? "", count: selectedCardIds.length },
          `${gameState.targetRank ?? ""} ${selectedCardIds.length}장 제출`
        )
      : t(
          "table.btnSubmitEmpty",
          { max: Math.max(1, maxAllowed) },
          `카드 제출 (1~${Math.max(1, maxAllowed)}장)`
        );

  btnDoubtEl.disabled = !canDoubt;
  btnDoubtEl.classList.toggle("armed", canDoubt);
  if (revolverCtaLabelEl) {
    revolverCtaLabelEl.classList.toggle("hidden", !canDoubt);
    revolverCtaLabelEl.textContent = canDoubt
      ? t("table.revolverArmedCta", {}, "거짓말! · 리볼버 클릭")
      : "";
  }
}

function applyVerdictBanner(res) {
  const accused = getPlayerById(res.accusedId);
  const queueLen =
    Array.isArray(res.shooterQueue) && res.shooterQueue.length > 0
      ? res.shooterQueue.length
      : Math.max(1, res.shots?.length ?? 1);

  if (res.devilTriggered) {
    verdictStampEl.className = "verdict-stamp devil";
    verdictStampEl.textContent = t("resolution.stampDevil", {}, "😈 악마 발동 · DEVIL!");
    verdictSubEl.textContent = t(
      "resolution.subDevil",
      { accused: accused?.name ?? "", count: queueLen },
      `무조건 참! ${accused?.name ?? ""} 외 생존자 전원(${queueLen}명)이 방아쇠를 당깁니다!`
    );
  } else {
    const primaryShooterId =
      res.shooterQueue?.[0] || res.currentShooterId || res.shooterId;
    const primaryShooter = getPlayerById(primaryShooterId);
    const shooterName = primaryShooter?.name ?? "";
    verdictStampEl.className = `verdict-stamp ${res.isTruth ? "truth" : "lie"}`;
    verdictStampEl.textContent = res.isTruth
      ? t("resolution.stampTruth", {}, "참 · TRUTH")
      : t("resolution.stampLie", {}, "거짓 · LIE!");
    verdictSubEl.textContent = res.isTruth
      ? res.colorJokerTriggered
        ? t(
            "resolution.subTruthColorJoker",
            { shooter: shooterName },
            `🎭 컬러 조커 효과로 전체 참! ${shooterName} 님이 방아쇠를 당깁니다.`
          )
        : t(
            "resolution.subTruthNormal",
            { shooter: shooterName },
            `모두 유효한 카드! 의심한 ${shooterName} 님이 방아쇠를 당깁니다.`
          )
      : t(
          "resolution.subLie",
          { shooter: shooterName },
          `거짓말 적발! 카드를 낸 ${shooterName} 님이 방아쇠를 당깁니다.`
        );
  }
  verdictBannerEl.classList.add("visible");
}

function buildRevealCards(res, immediateFlip = false) {
  revealCardsRowEl.innerHTML = "";
  return res.revealedCards.map((card) => {
    const slot = document.createElement("div");
    slot.className = immediateFlip ? "flip-slot flipped" : "flip-slot";
    const isCardGood =
      card.kind === "joker_color" ||
      card.kind === "joker_bw" ||
      card.rank === res.targetRank ||
      (res.isTruth && (res.colorJokerTriggered || res.devilTriggered));

    const cardFrontEl = renderCardElement(card, { jokerMode: res.jokerMode });
    slot.innerHTML = `
      <div class="flip-inner">
        <div class="flip-back"></div>
        <div class="flip-front ${isCardGood ? "card-verdict-good" : "card-verdict-bad"}"></div>
      </div>
    `;
    slot.querySelector(".flip-front").appendChild(cardFrontEl);
    revealCardsRowEl.appendChild(slot);
    return slot;
  });
}

/** Spec 6 + Interactive Trigger Pull: reveal -> awaiting_trigger (200% spinning cylinder + button/bot hesitation) -> shot_result */
function syncResolutionUi(res) {
  revealOverlayEl.classList.remove("hidden");

  const stage = res.stage || "reveal";
  const shotIdx = res.currentShotIndex ?? 0;
  const totalShots = Math.max(1, res.shooterQueue?.length ?? res.shots?.length ?? 1);
  const stageKey = `${res.startedAt}:${stage}:${shotIdx}:${res.shots?.length ?? 0}`;

  const isNewResolution = res.startedAt !== lastResolutionStartedAt;
  if (isNewResolution) {
    clearRevealSequence();
    lastResolutionStartedAt = res.startedAt;
    lastResolutionStageKey = "";

    const challenger = getPlayerById(res.challengerId);
    const accused = getPlayerById(res.accusedId);
    revealKickerEl.textContent = res.forced
      ? t("resolution.kickerForced", {}, "⚡ 강제 검증 발동 (FINAL 2 PLAYERS)")
      : t("resolution.kickerDoubt", {}, "🚨 거짓말 선언 (DOUBT)");
    revealHeadlineEl.textContent = t(
      "resolution.headline",
      {
        challenger: challenger?.name ?? "플레이어",
        accused: accused?.name ?? "플레이어",
        rank: res.targetRank,
      },
      `${challenger?.name ?? "플레이어"} → ${accused?.name ?? "플레이어"} 의 카드 검증 (목표: ${res.targetRank})`
    );

    verdictBannerEl.classList.remove("visible");
    shotBoxEl.classList.remove("visible");
    triggerActionBarEl?.classList.add("hidden");
    shotCylinderWrapEl.classList.remove("spin", "spinning-idle", "hammer-click", "recoil");

    if (stage === "reveal") {
      const slots = buildRevealCards(res, false);
      sound.playDoubtStinger();
      slots.forEach((slot, idx) => {
        const timer = setTimeout(() => {
          slot.classList.add("flipped");
          sound.playCardFlip();
        }, 420 + idx * 540);
        revealTimers.push(timer);
      });
      const verdictAt = 420 + slots.length * 540 + 220;
      revealTimers.push(
        setTimeout(() => {
          applyVerdictBanner(res);
        }, verdictAt)
      );
    } else {
      // Joined or refreshed mid-shooting: show already-flipped cards & verdict immediately
      buildRevealCards(res, true);
      applyVerdictBanner(res);
    }
  }

  if (stageKey === lastResolutionStageKey) return;
  lastResolutionStageKey = stageKey;

  if (stage === "reveal") {
    return;
  }

  // Ensure cards are flipped and verdict banner is visible before showing the revolver cylinder
  clearRevealSequence();
  revealCardsRowEl.querySelectorAll(".flip-slot").forEach((slot) => slot.classList.add("flipped"));
  applyVerdictBanner(res);

  const stepTag = totalShots > 1 ? `[${Math.min(shotIdx + 1, totalShots)}/${totalShots}] ` : "";

  if (stage === "awaiting_trigger") {
    const shooterId = res.currentShooterId || res.shooterId;
    const shooter = getPlayerById(shooterId);
    const shooterName = shooter?.name ?? "";
    const isMeShooting = shooterId === gameState.selfId;
    const denom = Math.max(1, 6 - (res.chambersBefore ?? 0));

    shotBoxEl.classList.add("visible");
    shotCylinderWrapEl.classList.remove("spin", "hammer-click", "recoil");
    shotCylinderWrapEl.innerHTML = renderCylinderSvg(res.chambersBefore ?? 0, 132);
    void shotCylinderWrapEl.offsetWidth;
    shotCylinderWrapEl.classList.add("spinning-idle");

    shotLabelEl.className = "shot-label";
    if (isMeShooting) {
      shotLabelEl.textContent = t(
        "resolution.shotMyTurnPrompt",
        { step: stepTag, shooter: shooterName },
        `${stepTag}방아쇠를 당기세요!`
      );
      if (triggerActionBarEl && btnPullTriggerEl) {
        triggerActionBarEl.classList.remove("hidden");
        btnPullTriggerEl.disabled = false;
        btnPullTriggerEl.textContent = t("resolution.btnPullTrigger", {}, "🔫 방아쇠 당기기");
      }
      sound.haptic("medium");
    } else if (shooter?.isBot) {
      shotLabelEl.textContent = t(
        "resolution.shotBotThinking",
        { step: stepTag, shooter: shooterName },
        `${stepTag}${shooterName} 님이 방아쇠 앞에서 고민 중...`
      );
      triggerActionBarEl?.classList.add("hidden");
    } else {
      shotLabelEl.textContent = t(
        "resolution.shotHumanWaiting",
        { step: stepTag, shooter: shooterName },
        `${stepTag}${shooterName} 님이 방아쇠를 당기기를 기다리는 중...`
      );
      triggerActionBarEl?.classList.add("hidden");
    }

    shotOddsEl.textContent = t("resolution.shotOdds", { denom }, `격발 확률 1/${denom}`);
    return;
  }

  if (stage === "shot_result") {
    triggerActionBarEl?.classList.add("hidden");
    const latestShot = res.shots?.[res.shots.length - 1] || {
      shooterId: res.shooterId,
      hit: res.hit,
      chambersBefore: res.chambersBefore,
      chambersAfter: res.chambersAfter,
    };
    const shooter = getPlayerById(latestShot.shooterId);
    const shooterName = shooter?.name ?? "";

    shotBoxEl.classList.add("visible");
    shotCylinderWrapEl.classList.remove("spin", "spinning-idle", "hammer-click", "recoil");
    shotCylinderWrapEl.innerHTML = renderCylinderSvg(latestShot.chambersAfter, 132);
    void shotCylinderWrapEl.offsetWidth;

    if (latestShot.hit) {
      sound.playGunshot();
      shotCylinderWrapEl.classList.add("recoil");

      screenFlashEl.classList.remove("flash-bang");
      void screenFlashEl.offsetWidth;
      screenFlashEl.classList.add("flash-bang");

      stageEl.classList.remove("camera-shake");
      void stageEl.offsetWidth;
      stageEl.classList.add("camera-shake");

      const seatCoords = getSeatScreenCoords(latestShot.shooterId);
      vfx.burstCardConfetti(seatCoords.x, seatCoords.y, 58);

      shotLabelEl.className = "shot-label dead";
      shotLabelEl.textContent = t(
        "resolution.shotBang",
        { step: stepTag, shooter: shooterName },
        `${stepTag}💥 탕!   ${shooterName} 님 탈락!`
      );
      shotOddsEl.textContent = t(
        "resolution.shotBangDetail",
        { fired: latestShot.chambersAfter },
        `실탄 격발 (${latestShot.chambersAfter}/6번 약실)`
      );
    } else {
      sound.playClickEmpty();
      shotCylinderWrapEl.classList.add("hammer-click");

      const prevDenom = Math.max(1, 6 - latestShot.chambersBefore);
      const nextDenom = Math.max(1, 6 - latestShot.chambersAfter);
      shotLabelEl.className = "shot-label safe";
      shotLabelEl.textContent = t(
        "resolution.shotClick",
        { step: stepTag, shooter: shooterName },
        `${stepTag}딸깍... ${shooterName} 님 생존!`
      );
      shotOddsEl.textContent = t(
        "resolution.shotClickDetail",
        { prevDenom, nextDenom },
        `살아남았다..!      1/${prevDenom} → 1/${nextDenom}`
      );
    }
  }
}

function renderWinner() {
  if (gameState.phase !== "finished") {
    winnerOverlayEl.classList.add("hidden");
    return;
  }
  winnerOverlayEl.classList.remove("hidden");

  const winner = getPlayerById(gameState.winnerId);
  winnerNameEl.textContent = winner ? winner.name : t("winner.fallbackName", {}, "무승부");
  winnerSubEl.textContent = winner
    ? t(
        "winner.summary",
        { rounds: gameState.roundNumber },
        `총 ${gameState.roundNumber}라운드의 심리전 끝에 최후의 생존자가 되었습니다!`
      )
    : t("winner.emptySummary", {}, "게임이 종료되었습니다.");

  const isHost = gameState.hostId === gameState.selfId;
  btnRematchEl.disabled = !isHost;
  btnRematchEl.textContent = isHost
    ? t("winner.btnRematchHost", {}, "대기실로 돌아가기")
    : t("winner.btnRematchGuest", {}, "방장이 새 게임을 준비 중...");

  if (!lastWinnerHandled) {
    lastWinnerHandled = true;
    sound.playVictory();
    vfx.burstVictory();
  }
}

// Live 60fps Timer Loop (turn countdown + mint opponent bar + trigger pull countdown)
function tickTimers() {
  const nowServer = Date.now() + serverOffsetMs;

  if (gameState && gameState.phase === "playing" && gameState.turnDeadline) {
    const totalMs = gameState.settings.turnDurationSec * 1000;
    const remMs = Math.max(0, gameState.turnDeadline - nowServer);
    const pct = Math.max(0, Math.min(100, (remMs / totalMs) * 100));
    const secStr = (remMs / 1000).toFixed(1);
    const isMyTurn = gameState.turnPlayerId === gameState.selfId;
    const urgent = isMyTurn && remMs <= 5000;

    timerTextEl.textContent = `${secStr}s`;
    timerPillEl.classList.toggle("opponent-turn", !isMyTurn);
    timerPillEl.classList.toggle("urgent", urgent);
    timerFillEl.style.width = `${pct}%`;
    timerFillEl.classList.toggle("opponent-turn", !isMyTurn);
    timerFillEl.classList.toggle("urgent", urgent);

    const activeBar = opponentsRowEl.querySelector(
      `[data-turn-bar="${CSS.escape(gameState.turnPlayerId ?? "")}"]`
    );
    if (activeBar) {
      activeBar.style.transform = `scaleX(${pct / 100})`;
    }
  } else {
    timerTextEl.textContent = "--";
    timerPillEl.classList.remove("opponent-turn", "urgent");
    timerFillEl.style.width = "0%";
    timerFillEl.classList.remove("opponent-turn", "urgent");
  }

  // Live countdown while waiting for a human to pull the trigger
  if (
    gameState &&
    gameState.phase === "resolving" &&
    gameState.resolution?.stage === "awaiting_trigger" &&
    gameState.resolution.triggerDeadline
  ) {
    const remSec = Math.max(0, Math.ceil((gameState.resolution.triggerDeadline - nowServer) / 1000));
    const denom = Math.max(1, 6 - (gameState.resolution.chambersBefore ?? 0));
    shotOddsEl.textContent = t(
      "resolution.shotOddsTimer",
      { denom, sec: remSec },
      `격발 확률 1/${denom} · ${remSec}초`
    );
  }

  requestAnimationFrame(tickTimers);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function copyInviteLink() {
  if (!roomId) return;
  const inviteUrl = `${window.location.origin}/liecard/${encodeURIComponent(roomId)}`;
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(inviteUrl)
      .then(() =>
        showToast(
          t("toasts.inviteCopied", { url: inviteUrl }, `초대 링크 복사 완료! (${inviteUrl})`),
          true
        )
      )
      .catch(() =>
        showToast(t("toasts.inviteFallback", { roomId }, `방 코드: ${roomId}`), true)
      );
  } else {
    showToast(t("toasts.inviteFallback", { roomId }, `방 코드: ${roomId}`), true);
  }
}

// Event Bindings
muteBtnEl.addEventListener("click", () => {
  const muted = sound.toggleMute();
  muteBtnEl.textContent = muted ? "🔇" : "🔊";
});

rulesBtnEl.addEventListener("click", () => {
  rulesModalEl.classList.remove("hidden");
});

btnCloseRulesEl.addEventListener("click", () => {
  rulesModalEl.classList.add("hidden");
});

rulesModalEl.addEventListener("click", (e) => {
  if (e.target === rulesModalEl) rulesModalEl.classList.add("hidden");
});

roomChipEl.addEventListener("click", copyInviteLink);
btnCopyInviteEl.addEventListener("click", copyInviteLink);

function openNicknameModal() {
  const current =
    getPlayerById(gameState?.selfId)?.name ||
    currentNickname ||
    inputNameEl.value.trim() ||
    getSavedName() ||
    "";
  inputEditNameEl.value = current;
  nicknameModalEl.classList.remove("hidden");
  setTimeout(() => {
    inputEditNameEl.focus();
    inputEditNameEl.select();
  }, 40);
}

async function submitNicknameModal() {
  const saved = await persistNickname(inputEditNameEl.value, { broadcastRename: true });
  if (!saved) return;
  nicknameModalEl.classList.add("hidden");
  showToast(
    t("nicknameModal.savedToast", { name: saved }, `닉네임이 '${saved}'(으)로 저장되었습니다.`),
    true
  );
}

btnEditNameEl.addEventListener("click", openNicknameModal);
btnLobbyEditNameEl.addEventListener("click", openNicknameModal);
btnSaveNameEl.addEventListener("click", submitNicknameModal);
btnCancelNameEl.addEventListener("click", () => {
  nicknameModalEl.classList.add("hidden");
});
nicknameModalEl.addEventListener("click", (e) => {
  if (e.target === nicknameModalEl) nicknameModalEl.classList.add("hidden");
});
inputEditNameEl.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    submitNicknameModal();
  }
});

btnCreateRoomEl.addEventListener("click", async () => {
  sound.unlock();
  const rawName =
    inputNameEl.value.trim() || currentNickname || t("table.defaultName", {}, "용사");
  const name = (await persistNickname(rawName, { broadcastRename: false })) || rawName;
  try {
    const res = await fetch("/api/liar/rooms", { method: "POST" });
    const data = await res.json();
    connectToRoom(data.roomId, name);
  } catch {
    showToast(t("toasts.createRoomFailed", {}, "방을 생성하지 못했습니다."));
  }
});

btnJoinRoomEl.addEventListener("click", async () => {
  sound.unlock();
  const code = inputRoomEl.value.trim().toUpperCase();
  if (code.length < 3) {
    showToast(t("toasts.roomCodeTooShort", {}, "방 코드를 3자리 이상 입력해 주세요."));
    return;
  }
  const rawName =
    inputNameEl.value.trim() || currentNickname || t("table.defaultName", {}, "용사");
  const name = (await persistNickname(rawName, { broadcastRename: false })) || rawName;
  connectToRoom(code, name);
});

btnJokerDiffEl.addEventListener("click", () => {
  sendMsg({ type: "update_settings", jokerMode: "differential" });
});

btnJokerClassicEl.addEventListener("click", () => {
  sendMsg({ type: "update_settings", jokerMode: "classic" });
});

btnJokerDevilEl.addEventListener("click", () => {
  sendMsg({ type: "update_settings", jokerMode: "devil" });
});

btnTimer15El.addEventListener("click", () => {
  sendMsg({ type: "update_settings", turnDurationSec: 15 });
});

btnTimer20El.addEventListener("click", () => {
  sendMsg({ type: "update_settings", turnDurationSec: 20 });
});

btnAddBotEl.addEventListener("click", () => {
  sound.unlock();
  sendMsg({ type: "add_bot" });
});

btnShuffleSeatsEl.addEventListener("click", () => {
  sound.unlock();
  sound.playCardPick();
  sendMsg({ type: "shuffle_seats" });
});

btnStartGameEl.addEventListener("click", () => {
  sound.unlock();
  sendMsg({ type: "start_game" });
});

btnSubmitEl.addEventListener("click", () => {
  sound.unlock();
  if (selectedCardIds.length < 1) return;
  sendMsg({ type: "play_cards", cardIds: [...selectedCardIds] });
  selectedCardIds = [];
  renderMyHand();
  renderActionButtons();
});

btnDoubtEl.addEventListener("click", () => {
  sound.unlock();
  sound.playHammerCock();
  sendMsg({ type: "doubt" });
});

btnPullTriggerEl?.addEventListener("click", () => {
  sound.unlock();
  sound.playHammerCock();
  btnPullTriggerEl.disabled = true;
  sendMsg({ type: "pull_trigger" });
});

btnRematchEl.addEventListener("click", () => {
  sound.unlock();
  sendMsg({ type: "rematch" });
});

// Unlock Web Audio on first user interaction anywhere
window.addEventListener("pointerdown", () => sound.unlock(), { once: true });

// Bootstrap
async function bootstrap() {
  muteBtnEl.textContent = sound.muted ? "🔇" : "🔊";

  const params = new URLSearchParams(window.location.search);
  const pathMatch = window.location.pathname.match(/^\/liecard\/([A-Za-z0-9_-]{3,24})\/?$/i);
  const pathRoom = pathMatch ? decodeURIComponent(pathMatch[1]).toUpperCase() : null;
  const tgStartParam = params.get("tgWebAppStartParam")?.replace(/^room_/i, "").trim().toUpperCase() || null;
  roomId = pathRoom || params.get("room")?.trim().toUpperCase() || tgStartParam || null;
  signedToken = params.get("token") || null;

  initTelegramWebApp();

  // Load editable strings catalog + saved D1 nickname concurrently
  const [, profile] = await Promise.all([loadStrings(), fetchSavedProfile()]);
  applyStaticStrings();

  const savedRemoteName = profile?.savedNickname || "";
  const effectiveName =
    savedRemoteName ||
    inputNameEl.value.trim() ||
    getSavedName() ||
    profile?.defaultNickname ||
    "";

  if (effectiveName) {
    currentNickname = effectiveName;
    inputNameEl.value = effectiveName;
    localStorage.setItem("liar_guest_name", effectiveName);
  }
  if (roomId) {
    inputRoomEl.value = roomId;
  }

  // Auto-enter if authenticated via Telegram or already have room + saved nickname
  if (roomId && (tgInitData || signedToken || savedRemoteName || getSavedName())) {
    connectToRoom(roomId, currentNickname || getSavedName());
  } else {
    gateOverlayEl.classList.remove("hidden");
  }

  requestAnimationFrame(tickTimers);
}

bootstrap();
