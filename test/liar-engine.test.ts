import { describe, it, expect } from "vitest";
import {
  addBotPlayer,
  createDeck,
  createInitialRoomState,
  evaluatePlay,
  joinPlayer,
  startGame,
  finishRoundIntro,
  playCards,
  declareDoubt,
  beginShooterAim,
  pullTrigger,
  advanceResolutionStep,
  advanceAfterResolution,
  handleTurnTimeout,
  markPlayerDisconnected,
  eliminateDisconnectedPlayer,
  updateRoomSettings,
  serializeRoomForPlayer,
  renamePlayer,
  setSelectionPreview,
  shuffleLobbySeats,
  BOT_TRIGGER_MAX_MS,
  BOT_TRIGGER_MIN_MS,
  TARGET_RANKS,
} from "../src/liar/engine";
import type { Card } from "../src/liar/types";

const fixedRng = (val = 0.0) => () => val;

describe("Liar's Card Engine", () => {
  it("2.1 creates an exact fixed 22-card deck with 20 normal cards and 2 jokers", () => {
    const deck = createDeck();
    expect(deck).toHaveLength(22);

    const normals = deck.filter((c) => c.kind === "normal");
    const bw = deck.filter((c) => c.kind === "joker_bw");
    const color = deck.filter((c) => c.kind === "joker_color");

    expect(normals).toHaveLength(20);
    expect(bw).toHaveLength(1);
    expect(color).toHaveLength(1);

    for (const rank of TARGET_RANKS) {
      expect(normals.filter((c) => c.rank === rank)).toHaveLength(4);
    }
    expect(new Set(deck.map((c) => c.id)).size).toBe(22);
  });

  it("3. evaluates Truth/Lie properly in Differential, Classic, and Devil Joker modes", () => {
    const targetK: Card = { id: "K_S", kind: "normal", rank: "K", suit: "S" };
    const wrongQ: Card = { id: "Q_H", kind: "normal", rank: "Q", suit: "H" };
    const bwJoker: Card = { id: "JOKER_BW", kind: "joker_bw" };
    const colorJoker: Card = { id: "JOKER_COLOR", kind: "joker_color" };

    // Differential mode (default)
    expect(evaluatePlay([targetK, bwJoker], "K", "differential")).toEqual({
      isTruth: true,
      colorJokerTriggered: false,
      devilTriggered: false,
    });
    expect(evaluatePlay([wrongQ, bwJoker], "K", "differential")).toEqual({
      isTruth: false,
      colorJokerTriggered: false,
      devilTriggered: false,
    });
    expect(evaluatePlay([wrongQ, colorJoker], "K", "differential")).toEqual({
      isTruth: true,
      colorJokerTriggered: true,
      devilTriggered: false,
    });
    expect(evaluatePlay([targetK, colorJoker], "K", "differential")).toEqual({
      isTruth: true,
      colorJokerTriggered: false,
      devilTriggered: false,
    });

    // Classic mode (option toggle)
    expect(evaluatePlay([wrongQ, colorJoker], "K", "classic")).toEqual({
      isTruth: false,
      colorJokerTriggered: false,
      devilTriggered: false,
    });
    expect(evaluatePlay([targetK, colorJoker], "K", "classic")).toEqual({
      isTruth: true,
      colorJokerTriggered: false,
      devilTriggered: false,
    });
    expect(evaluatePlay([bwJoker, colorJoker], "K", "classic")).toEqual({
      isTruth: true,
      colorJokerTriggered: false,
      devilTriggered: false,
    });

    // Devil mode (Color Joker = Devil -> always Truth + devilTriggered)
    expect(evaluatePlay([wrongQ, colorJoker], "K", "devil")).toEqual({
      isTruth: true,
      colorJokerTriggered: true,
      devilTriggered: true,
    });
    expect(evaluatePlay([wrongQ, bwJoker], "K", "devil")).toEqual({
      isTruth: false,
      colorJokerTriggered: false,
      devilTriggered: false,
    });
  });

  it("4.1-4.3 deals 5 cards to each alive player, forbids doubting on empty table, and enforces hand limit", () => {
    const state = createInitialRoomState("ROOM1");
    joinPlayer(state, "p1", "Alice", 1000);
    joinPlayer(state, "p2", "Bob", 1000);
    joinPlayer(state, "p3", "Charlie", 1000);

    const started = startGame(state, "p1", 2000, fixedRng(0));
    expect(started.ok).toBe(true);
    expect(state.phase).toBe("round_intro");
    expect(state.targetRank).not.toBeNull();
    expect(state.players.every((p) => p.hand.length === 5)).toBe(true);

    finishRoundIntro(state, 5000, fixedRng(0));
    expect(state.phase).toBe("playing");

    const firstId = state.turnPlayerId!;
    // Cannot doubt on empty table
    expect(declareDoubt(state, firstId, 6000).ok).toBe(false);

    // Cannot submit 4 cards
    const firstPlayer = state.players.find((p) => p.id === firstId)!;
    expect(
      playCards(
        state,
        firstId,
        firstPlayer.hand.slice(0, 4).map((c) => c.id),
        6000,
        fixedRng(0)
      ).ok
    ).toBe(false);

    // Valid play of 3 cards
    const played = playCards(
      state,
      firstId,
      firstPlayer.hand.slice(0, 3).map((c) => c.id),
      6000,
      fixedRng(0)
    );
    expect(played.ok).toBe(true);
    expect(firstPlayer.hand).toHaveLength(2);
    expect(state.tablePileCount).toBe(3);

    // Cannot submit more cards than remaining hand (2)
    firstPlayer.hand = firstPlayer.hand.slice(0, 1);
    const secondId = state.turnPlayerId!;
    const secondPlayer = state.players.find((p) => p.id === secondId)!;
    secondPlayer.hand = secondPlayer.hand.slice(0, 2);
    expect(
      playCards(
        state,
        secondId,
        [secondPlayer.hand[0].id, secondPlayer.hand[1].id, "FAKE"],
        7000,
        fixedRng(0)
      ).ok
    ).toBe(false);
  });

  it("4.4 triggers automatic forced doubt when 2 active players remain and one empties their hand", () => {
    const state = createInitialRoomState("ROOM2");
    joinPlayer(state, "p1", "Alice", 1000);
    joinPlayer(state, "p2", "Bob", 1000);
    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    const firstId = state.turnPlayerId!;
    const secondId = state.players.find((p) => p.id !== firstId)!.id;
    const firstPlayer = state.players.find((p) => p.id === firstId)!;

    // Give first player only 2 cards, both matching targetRank so it's Truth
    const target = state.targetRank!;
    firstPlayer.hand = [
      { id: `${target}_S`, kind: "normal", rank: target, suit: "S" },
      { id: `${target}_H`, kind: "normal", rank: target, suit: "H" },
    ];

    const res = playCards(
      state,
      firstId,
      firstPlayer.hand.map((c) => c.id),
      6000,
      fixedRng(0)
    );
    expect(res.ok).toBe(true);
    expect(state.phase).toBe("resolving");
    expect(state.resolution).not.toBeNull();
    expect(state.resolution!.forced).toBe(true);
    expect(state.resolution!.challengerId).toBe(secondId);
    expect(state.resolution!.accusedId).toBe(firstId);
    expect(state.resolution!.isTruth).toBe(true);
    // Since it was Truth, challenger (secondId) shoots themselves
    expect(state.resolution!.shooterId).toBe(secondId);
  });

  it("4.3 confirms safe escape in 3-player game and then triggers forced doubt between final 2 active players", () => {
    const state = createInitialRoomState("ROOM3");
    joinPlayer(state, "p1", "A", 1000);
    joinPlayer(state, "p2", "B", 1000);
    joinPlayer(state, "p3", "C", 1000);
    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    const pA = state.players.find((p) => p.id === state.turnPlayerId)!;
    const pB = state.players[(pA.seatIndex + 1) % 3];
    const pC = state.players[(pA.seatIndex + 2) % 3];

    // pA empties hand with 1 card -> 2 others (pB, pC) still hold cards, so NO forced doubt yet
    pA.hand = [pA.hand[0]];
    playCards(state, pA.id, [pA.hand[0].id], 6000, fixedRng(0));
    expect(state.phase).toBe("playing");
    expect(pA.roundStatus).toBe("active"); // not escaped until pB chooses Action A
    expect(state.turnPlayerId).toBe(pB.id);

    // pB chooses Action A with their last card -> pA becomes Escaped, and now only pC has cards -> Forced Doubt by pC!
    pB.hand = [pB.hand[0]];
    playCards(state, pB.id, [pB.hand[0].id], 7000, fixedRng(0));
    expect(pA.roundStatus).toBe("escaped");
    expect(state.phase).toBe("resolving");
    expect(state.resolution!.forced).toBe(true);
    expect(state.resolution!.challengerId).toBe(pC.id);
    expect(state.resolution!.accusedId).toBe(pB.id);
  });

  it("4.5-4.6 preserves revolver chambers across rounds and assigns next first player properly", () => {
    const state = createInitialRoomState("ROOM4");
    joinPlayer(state, "p1", "A", 1000);
    joinPlayer(state, "p2", "B", 1000);
    joinPlayer(state, "p3", "C", 1000);
    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    const pA = state.players.find((p) => p.id === state.turnPlayerId)!;
    const pB = state.players[(pA.seatIndex + 1) % 3];
    const pC = state.players[(pA.seatIndex + 2) % 3];

    // Force live bullet into chamber index 1 (second shot) for pA
    pA.revolver.bulletChamber = 1;
    pA.revolver.chambersFired = 0;

    // Make pA play a Lie
    const wrongRank = TARGET_RANKS.find((r) => r !== state.targetRank)!;
    pA.hand[0] = { id: `${wrongRank}_C`, kind: "normal", rank: wrongRank, suit: "C" };
    playCards(state, pA.id, [pA.hand[0].id], 6000, fixedRng(0));

    // pB doubts -> Lie -> enters reveal, then awaiting_trigger for pA (NOT fired yet!)
    declareDoubt(state, pB.id, 7000);
    expect(state.resolution!.stage).toBe("reveal");
    expect(state.resolution!.shooterId).toBe(pA.id);
    expect(pA.revolver.chambersFired).toBe(0);

    // Reveal finishes -> awaiting_trigger for pA
    expect(advanceResolutionStep(state, state.phaseDeadline!, fixedRng(0))).toBe(true);
    expect(state.resolution!.stage).toBe("awaiting_trigger");
    expect(state.resolution!.currentShooterId).toBe(pA.id);

    // Wrong player cannot pull pA's trigger
    expect(pullTrigger(state, pB.id, 10000).ok).toBe(false);

    // pA pulls trigger -> chamber 0 (empty, survives!)
    expect(pullTrigger(state, pA.id, 10000).ok).toBe(true);
    expect(state.resolution!.stage).toBe("shot_result");
    expect(state.resolution!.hit).toBe(false);
    expect(pA.revolver.chambersFired).toBe(1);
    expect(pA.alive).toBe(true);

    // Advance to Round 2 -> surviving shooter pA must go first, revolver keeps chambersFired=1
    advanceAfterResolution(state, 13000, fixedRng(0));
    expect(state.phase).toBe("round_intro");
    expect(state.roundNumber).toBe(2);
    expect(state.firstPlayerId).toBe(pA.id);
    expect(pA.revolver.chambersFired).toBe(1);

    finishRoundIntro(state, 16000, fixedRng(0));

    // Round 2: pA lies again -> pB doubts -> pA pulls trigger on chamber 1 (LIVE BULLET -> dies!)
    const wrongRank2 = TARGET_RANKS.find((r) => r !== state.targetRank)!;
    pA.hand[0] = { id: `${wrongRank2}_D`, kind: "normal", rank: wrongRank2, suit: "D" };
    playCards(state, pA.id, [pA.hand[0].id], 17000, fixedRng(0));
    declareDoubt(state, pB.id, 18000);
    beginShooterAim(state, 20000, fixedRng(0));
    expect(pullTrigger(state, pA.id, 21000).ok).toBe(true);

    expect(state.resolution!.hit).toBe(true);
    expect(pA.alive).toBe(false);
    expect(pA.roundStatus).toBe("dead");

    // Advance to Round 3 -> clockwise next alive after dead pA is pB!
    advanceAfterResolution(state, 25000, fixedRng(0));
    expect(state.phase).toBe("round_intro");
    expect(state.firstPlayerId).toBe(pB.id);
    expect(pA.hand).toHaveLength(0);
    expect(pB.hand).toHaveLength(5);
    expect(pC.hand).toHaveLength(5);
  });

  it("5. handles AFK timeout by auto-playing 1 card and mid-turn disconnect by voiding round", () => {
    const state = createInitialRoomState("ROOM5");
    joinPlayer(state, "p1", "A", 1000);
    joinPlayer(state, "p2", "B", 1000);
    joinPlayer(state, "p3", "C", 1000);
    updateRoomSettings(state, "p1", { jokerMode: "classic", turnDurationSec: 15 }, 1500);
    expect(state.settings.jokerMode).toBe("classic");
    expect(state.settings.turnDurationSec).toBe(15);

    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    const firstId = state.turnPlayerId!;
    const firstPlayer = state.players.find((p) => p.id === firstId)!;

    // AFK timeout auto-plays 1 card
    handleTurnTimeout(state, 21000, fixedRng(0));
    expect(firstPlayer.hand).toHaveLength(4);
    expect(state.lastPlay?.autoPlayed).toBe(true);
    expect(state.turnPlayerId).not.toBe(firstId);

    // Next player disconnects during their turn -> after grace period, eliminated & round voided!
    const dcId = state.turnPlayerId!;
    const prevRound = state.roundNumber;
    markPlayerDisconnected(state, dcId, 22000);
    expect(state.players.find((p) => p.id === dcId)!.disconnectDeadline).toBe(37000);

    eliminateDisconnectedPlayer(state, dcId, 38000, fixedRng(0));
    expect(state.players.find((p) => p.id === dcId)!.alive).toBe(false);
    expect(state.phase).toBe("round_intro");
    expect(state.roundNumber).toBe(prevRound + 1);
    expect(state.tablePileCount).toBe(0);
  });

  it("never leaks opponents' hands or bulletChamber in client snapshots", () => {
    const state = createInitialRoomState("ROOM6");
    joinPlayer(state, "p1", "Alice", 1000);
    joinPlayer(state, "p2", "Bob", 1000);
    startGame(state, "p1", 2000, fixedRng(0.5));
    finishRoundIntro(state, 5000, fixedRng(0.5));

    const snap = serializeRoomForPlayer(state, "p1", 6000);
    expect(snap.myHand).toHaveLength(5);
    const json = JSON.stringify(snap);
    expect(json).not.toContain("bulletChamber");
    expect(snap.players.find((p) => p.id === "p2")?.handCount).toBe(5);
  });

  it("broadcasts active turn player's ready-card count safely and supports live rename", () => {
    const state = createInitialRoomState("ROOM7");
    joinPlayer(state, "p1", "Alice", 1000);
    joinPlayer(state, "p2", "Bob", 1000);

    const renamed = renamePlayer(state, "p1", "아리스", 1200);
    expect(renamed.ok).toBe(true);
    expect(state.players.find((p) => p.id === "p1")?.name).toBe("아리스");

    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    const turnId = state.turnPlayerId!;
    const otherId = state.players.find((p) => p.id !== turnId)!.id;

    // Non-turn player cannot change selectedCount
    expect(setSelectionPreview(state, otherId, 2).changed).toBe(false);
    expect(state.players.find((p) => p.id === otherId)!.selectedCount).toBe(0);

    // Active player readies 2 cards -> visible as count only to opponent
    expect(setSelectionPreview(state, turnId, 2).changed).toBe(true);
    const oppSnap = serializeRoomForPlayer(state, otherId, 6000);
    expect(oppSnap.players.find((p) => p.id === turnId)?.selectedCount).toBe(2);

    // Clamps above 3
    expect(setSelectionPreview(state, turnId, 9).changed).toBe(true);
    expect(state.players.find((p) => p.id === turnId)!.selectedCount).toBe(3);

    // Playing cards resets selectedCount back to 0
    const activePlayer = state.players.find((p) => p.id === turnId)!;
    playCards(state, turnId, [activePlayer.hand[0].id], 7000, fixedRng(0));
    expect(activePlayer.selectedCount).toBe(0);
  });

  it("shuffles human and bot seats in lobby and preserves seat order on game start", () => {
    const state = createInitialRoomState("ROOM8");
    joinPlayer(state, "p1", "Alice", 1000);
    joinPlayer(state, "p2", "Bob", 1000);
    joinPlayer(state, "p3", "Charlie", 1000);

    const before = state.players.map((p) => p.id).join(",");
    const res = shuffleLobbySeats(state, "p1", 1500, fixedRng(0));
    expect(res.ok).toBe(true);
    const after = state.players.map((p) => p.id).join(",");
    expect(after).not.toBe(before);
    expect(state.players.map((p) => p.seatIndex)).toEqual([0, 1, 2]);

    // startGame preserves the arranged lobby seat order
    startGame(state, "p1", 2000, fixedRng(0));
    expect(state.players.map((p) => p.id).join(",")).toBe(after);
  });

  it("Devil mode: queues ALL other alive players sequentially to pull their triggers when Devil card is doubted", () => {
    const state = createInitialRoomState("ROOM9");
    joinPlayer(state, "p1", "P1", 1000);
    joinPlayer(state, "p2", "P2", 1000);
    joinPlayer(state, "p3", "P3", 1000);
    joinPlayer(state, "p4", "P4", 1000);

    expect(updateRoomSettings(state, "p1", { jokerMode: "devil" }, 1500).ok).toBe(true);
    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    const p1 = state.players.find((p) => p.id === "p1")!;
    const p2 = state.players.find((p) => p.id === "p2")!;
    const p3 = state.players.find((p) => p.id === "p3")!;
    const p4 = state.players.find((p) => p.id === "p4")!;

    // Set bullet chambers: P2 dies (0), P3 survives (3), P4 dies (0)
    p1.revolver.bulletChamber = 0;
    p2.revolver.bulletChamber = 0;
    p3.revolver.bulletChamber = 3;
    p4.revolver.bulletChamber = 0;

    // P1 plays Color Joker (Devil) + wrong rank card
    const wrongRank = TARGET_RANKS.find((r) => r !== state.targetRank)!;
    p1.hand[0] = { id: "JOKER_COLOR", kind: "joker_color" };
    p1.hand[1] = { id: `${wrongRank}_S`, kind: "normal", rank: wrongRank, suit: "S" };
    state.turnPlayerId = "p1";

    playCards(state, "p1", ["JOKER_COLOR", `${wrongRank}_S`], 6000, fixedRng(0));
    declareDoubt(state, "p2", 7000);

    expect(state.phase).toBe("resolving");
    expect(state.resolution!.isTruth).toBe(true);
    expect(state.resolution!.devilTriggered).toBe(true);
    expect(state.resolution!.shooterQueue).toEqual(["p2", "p3", "p4"]);

    // Step 1: Reveal -> P2 aims & pulls trigger -> dies
    expect(advanceResolutionStep(state, state.phaseDeadline!, fixedRng(0))).toBe(true);
    expect(state.resolution!.currentShooterId).toBe("p2");
    expect(pullTrigger(state, "p2", 10000).ok).toBe(true);
    expect(p2.alive).toBe(false);

    // Step 2: Shot result finishes -> P3 aims & pulls trigger -> survives
    expect(advanceResolutionStep(state, state.phaseDeadline!, fixedRng(0))).toBe(true);
    expect(state.resolution!.currentShooterId).toBe("p3");
    expect(pullTrigger(state, "p3", 13000).ok).toBe(true);
    expect(p3.alive).toBe(true);

    // Step 3: Shot result finishes -> P4 aims & pulls trigger -> dies
    expect(advanceResolutionStep(state, state.phaseDeadline!, fixedRng(0))).toBe(true);
    expect(state.resolution!.currentShooterId).toBe("p4");
    expect(pullTrigger(state, "p4", 16000).ok).toBe(true);
    expect(p4.alive).toBe(false);

    expect(state.resolution!.shots.map((s) => s.shooterId)).toEqual(["p2", "p3", "p4"]);
    // P1 did NOT shoot
    expect(p1.revolver.chambersFired).toBe(0);
    expect(p1.alive).toBe(true);

    // Final shot result finishes -> automatically advances to next round with P3 (first surviving victim) first!
    expect(advanceResolutionStep(state, state.phaseDeadline!, fixedRng(0))).toBe(true);
    expect(state.phase).toBe("round_intro");
    expect(state.firstPlayerId).toBe("p3");
  });

  it("Bot shooter hesitates between 0.1s and 2.0s before pulling the trigger", () => {
    const state = createInitialRoomState("ROOM10");
    joinPlayer(state, "p1", "Human", 1000);
    expect(addBotPlayer(state, "p1", 1100).ok).toBe(true);
    const bot = state.players.find((p) => p.isBot)!;

    startGame(state, "p1", 2000, fixedRng(0));
    finishRoundIntro(state, 5000, fixedRng(0));

    // Make bot play a Lie so the bot must shoot itself
    const wrongRank = TARGET_RANKS.find((r) => r !== state.targetRank)!;
    bot.hand[0] = { id: `${wrongRank}_S`, kind: "normal", rank: wrongRank, suit: "S" };
    bot.revolver.bulletChamber = 5;
    state.turnPlayerId = bot.id;

    playCards(state, bot.id, [bot.hand[0].id], 6000, fixedRng(0));
    declareDoubt(state, "p1", 7000);

    // Transition from reveal -> awaiting_trigger with rng=0.5 (midway between 100ms and 2000ms)
    const revealDoneAt = state.phaseDeadline!;
    expect(advanceResolutionStep(state, revealDoneAt, fixedRng(0.5))).toBe(true);
    expect(state.resolution!.stage).toBe("awaiting_trigger");
    expect(state.resolution!.currentShooterId).toBe(bot.id);
    expect(state.botActionAt).not.toBeNull();
    const delay = state.botActionAt! - revealDoneAt;
    expect(delay).toBeGreaterThanOrEqual(BOT_TRIGGER_MIN_MS);
    expect(delay).toBeLessThanOrEqual(BOT_TRIGGER_MAX_MS);

    // Before delay expires -> bot hasn't fired yet
    expect(advanceResolutionStep(state, state.botActionAt! - 1, fixedRng(0.5))).toBe(false);
    expect(bot.revolver.chambersFired).toBe(0);

    // At botActionAt -> bot pulls the trigger!
    expect(advanceResolutionStep(state, state.botActionAt!, fixedRng(0.5))).toBe(true);
    expect(state.resolution!.stage).toBe("shot_result");
    expect(bot.revolver.chambersFired).toBe(1);
  });
});
