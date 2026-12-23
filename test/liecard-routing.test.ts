import { describe, it, expect } from "vitest";
import { env, runDurableObjectAlarm, runInDurableObject, SELF } from "cloudflare:test";

describe("play.yccmoe.com/liecard/<room> routing", () => {
  it("serves game HTML directly at /liecard/<roomId> with status 200 (no redirect)", async () => {
    const res = await SELF.fetch("https://play.yccmoe.com/liecard/A7K9P2", {
      redirect: "manual",
    });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('href="/liecard/styles.css"');
    expect(html).toContain('src="/liecard/app.js"');
  });

  it("serves static CSS/JS assets and editable strings.json under /liecard/", async () => {
    const css = await SELF.fetch("https://play.yccmoe.com/liecard/styles.css");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");

    const js = await SELF.fetch("https://play.yccmoe.com/liecard/app.js");
    expect(js.status).toBe(200);

    const stringsRes = await SELF.fetch("https://play.yccmoe.com/liecard/strings.json");
    expect(stringsRes.status).toBe(200);
    const catalog = (await stringsRes.json()) as Record<string, unknown>;
    expect(catalog).toHaveProperty("meta");
    expect(catalog).toHaveProperty("lobby");
    expect(catalog).toHaveProperty("resolution");
    expect(catalog).toHaveProperty("errors");
    expect(catalog).toHaveProperty("rulesModal");
  });

  it("redirects play.yccmoe.com/ to /liecard/ while keeping bot.yccmoe.com/ health check", async () => {
    const playRoot = await SELF.fetch("https://play.yccmoe.com/", { redirect: "manual" });
    expect(playRoot.status).toBe(302);
    expect(playRoot.headers.get("location")).toBe("https://play.yccmoe.com/liecard/");

    const botRoot = await SELF.fetch("https://bot.yccmoe.com/");
    expect(botRoot.status).toBe(200);
    expect(await botRoot.text()).toBe("AR-1S is running.");
  });

  it("redirects legacy /liar?room=A7K9P2 to /liecard/A7K9P2", async () => {
    const legacy = await SELF.fetch("https://play.yccmoe.com/liar?room=A7K9P2", {
      redirect: "manual",
    });
    expect(legacy.status).toBe(302);
    expect(legacy.headers.get("location")).toBe("https://play.yccmoe.com/liecard/A7K9P2");
  });

  it("saves and reloads player nicknames via /api/liar/profile in D1", async () => {
    const postRes = await SELF.fetch("https://play.yccmoe.com/api/liar/profile", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pid: "tester01", nickname: "전설의용사" }),
    });
    expect(postRes.status).toBe(200);
    const saved = (await postRes.json()) as { playerId: string; nickname: string };
    expect(saved.playerId).toBe("g_tester01");
    expect(saved.nickname).toBe("전설의용사");

    const getRes = await SELF.fetch("https://play.yccmoe.com/api/liar/profile?pid=tester01");
    expect(getRes.status).toBe(200);
    const loaded = (await getRes.json()) as { savedNickname: string; effectiveNickname: string };
    expect(loaded.savedNickname).toBe("전설의용사");
    expect(loaded.effectiveNickname).toBe("전설의용사");
  });

  it("does not allocate DO storage for non-existent rooms and purges empty/bot-only rooms on alarm", async () => {
    const roomId = "PURGE1";

    // 1. Inspecting an unused room does not activate or store it
    const beforeRes = await SELF.fetch(`https://play.yccmoe.com/api/liar/rooms/${roomId}`);
    expect(beforeRes.status).toBe(200);
    const beforeData = (await beforeRes.json()) as { active: boolean; playerCount: number };
    expect(beforeData.active).toBe(false);
    expect(beforeData.playerCount).toBe(0);

    // 2. Seed a bot-only playing room whose emptyRoomDeadline has expired, with 0 connected humans
    const stub = env.LIAR_ROOM.get(env.LIAR_ROOM.idFromName(roomId));
    await runInDurableObject(stub, async (_instance, state) => {
      const now = Date.now();
      await state.storage.put("liar_room_state_v1", {
        roomId,
        hostId: null,
        phase: "playing",
        settings: { jokerMode: "differential", turnDurationSec: 20, disconnectGraceSec: 15 },
        roundNumber: 1,
        players: [
          {
            id: "bot_1",
            name: "🤖 아리스",
            seatIndex: 0,
            isBot: true,
            alive: true,
            roundStatus: "active",
            hand: [{ id: "K_S", kind: "normal", rank: "K", suit: "S" }],
            selectedCount: 0,
            revolver: { bulletChamber: 2, chambersFired: 0 },
            connected: true,
            disconnectedAt: null,
            disconnectDeadline: null,
          },
          {
            id: "bot_2",
            name: "🤖 모모이",
            seatIndex: 1,
            isBot: true,
            alive: true,
            roundStatus: "active",
            hand: [{ id: "Q_H", kind: "normal", rank: "Q", suit: "H" }],
            selectedCount: 0,
            revolver: { bulletChamber: 4, chambersFired: 0 },
            connected: true,
            disconnectedAt: null,
            disconnectDeadline: null,
          },
        ],
        targetRank: "K",
        tablePileCount: 0,
        lastPlay: null,
        turnPlayerId: "bot_1",
        firstPlayerId: "bot_1",
        turnDeadline: now + 20_000,
        phaseDeadline: null,
        botActionAt: now - 500,
        pendingBotCardIds: null,
        emptyRoomDeadline: now - 1000,
        resolution: null,
        winnerId: null,
        noticeSeq: 1,
        lastNotice: null,
      });
      await state.storage.setAlarm(now + 60_000);
    });

    const activeRes = await SELF.fetch(`https://play.yccmoe.com/api/liar/rooms/${roomId}`);
    const activeData = (await activeRes.json()) as { active: boolean; playerCount: number };
    expect(activeData.active).toBe(true);
    expect(activeData.playerCount).toBe(2);

    // 3. Running the DO alarm with 0 connected humans must pause bots and purge all room storage
    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);

    const afterRes = await SELF.fetch(`https://play.yccmoe.com/api/liar/rooms/${roomId}`);
    const afterData = (await afterRes.json()) as { active: boolean; playerCount: number };
    expect(afterData.active).toBe(false);
    expect(afterData.playerCount).toBe(0);

    // Confirm alarm is also cleared (no infinite bot-vs-bot loop!)
    const alarmAfter = await runInDurableObject(stub, async (_instance, state) => {
      return await state.storage.getAlarm();
    });
    expect(alarmAfter).toBeNull();
  });
});
