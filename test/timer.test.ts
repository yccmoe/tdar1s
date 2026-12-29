import { afterEach, describe, expect, it, vi } from "vitest";
import { env, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import {
  computeNextActionAt,
  formatCountdownText,
  formatFinalAlertText,
  parseTimerCommand,
  type TimerEntry,
} from "../src/timer";

describe("/타이머 & /카운트 command parser", () => {
  it("parses /카운트@<본문> hh:mm and /타이머@<본문> hh:mm identically", () => {
    expect(parseTimerCommand("/카운트@라면 꺼내기 00:10")).toEqual({
      kind: "set",
      body: "라면 꺼내기",
      hours: 0,
      minutes: 10,
      totalMinutes: 10,
    });

    expect(parseTimerCommand("/타이머@회의 시작 01:30")).toEqual({
      kind: "set",
      body: "회의 시작",
      hours: 1,
      minutes: 30,
      totalMinutes: 90,
    });

    expect(parseTimerCommand("/카운트 @세탁기 2:05")).toEqual({
      kind: "set",
      body: "세탁기",
      hours: 2,
      minutes: 5,
      totalMinutes: 125,
    });
  });

  it("handles omitted @ body -> null ('아무튼 알려드립니다!') and group @tdAR1S_BOT suffix", () => {
    expect(parseTimerCommand("/타이머 00:05")).toEqual({
      kind: "set",
      body: null,
      hours: 0,
      minutes: 5,
      totalMinutes: 5,
    });

    expect(parseTimerCommand("/카운트@tdAR1S_BOT 00:15")).toEqual({
      kind: "set",
      body: null,
      hours: 0,
      minutes: 15,
      totalMinutes: 15,
    });

    expect(parseTimerCommand("/카운트@tdAR1S_BOT @치킨 주문 00:20")).toEqual({
      kind: "set",
      body: "치킨 주문",
      hours: 0,
      minutes: 20,
      totalMinutes: 20,
    });

    expect(formatFinalAlertText(null)).toBe("🔔 <b>아무튼 알려드립니다!</b>");
    expect(formatFinalAlertText("라면 꺼내기")).toBe("🔔 <b>라면 꺼내기</b> 알려드립니다!");
    expect(formatCountdownText("라면 꺼내기", 5)).toBe("⏳ <b>라면 꺼내기</b> 5분전..!");
    expect(formatCountdownText(null, 5)).toBe("⏳ 5분전..!");
  });

  it("returns list mode on bare command and rejects invalid times", () => {
    expect(parseTimerCommand("/타이머")).toEqual({ kind: "list" });
    expect(parseTimerCommand("/카운트")).toEqual({ kind: "list" });
    expect(parseTimerCommand("/타이머@tdAR1S_BOT")).toEqual({ kind: "list" });
    expect(parseTimerCommand("/카운트 00:00")).toEqual({ kind: "invalid", reason: "zero" });
    expect(parseTimerCommand("/타이머 00:65")).toEqual({ kind: "invalid", reason: "minutes" });
    expect(parseTimerCommand("/타이머 99:00")).toEqual({ kind: "invalid", reason: "range" });
    expect(parseTimerCommand("/타이머 라면")).toEqual({ kind: "invalid", reason: "format" });
    expect(parseTimerCommand("/날씨")).toBeNull();
  });

  it("computes exact 5-minute countdown schedule checkpoints", () => {
    const base = 1_700_000_000_000;
    const fireAt = base + 10 * 60_000;
    // >5m left -> wakes at exact 5m before fireAt
    expect(computeNextActionAt(fireAt, null, base)).toBe(fireAt - 5 * 60_000);
    // After 5m shown -> wakes at 4m before fireAt
    expect(computeNextActionAt(fireAt, 5, fireAt - 5 * 60_000)).toBe(fireAt - 4 * 60_000);
    // After 1m shown -> wakes at exact fireAt
    expect(computeNextActionAt(fireAt, 1, fireAt - 1 * 60_000)).toBe(fireAt);
  });
});

describe("ChatTimer Durable Object (Alarms & Message Editing)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("sends 5-min warning via sendMessage, edits in place down to final alert, then auto-purges", async () => {
    const chatId = 987654321;
    const stub = env.CHAT_TIMER.get(env.CHAT_TIMER.idFromName(`chat_${chatId}`));

    const calls: Array<{ method: string; body: Record<string, unknown> }> = [];
    const origFetch = globalThis.fetch.bind(globalThis);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (urlStr.startsWith("https://api.telegram.org/")) {
        const method = urlStr.endsWith("/sendMessage") ? "sendMessage" : "editMessageText";
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        calls.push({ method, body });
        return Response.json({ ok: true, result: { message_id: 777 } });
      }
      return origFetch(input, init);
    });

    // 1. Schedule a 10-minute timer
    const scheduleRes = await stub.fetch("https://timer.internal/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chatId,
        body: "라면 꺼내기",
        totalMinutes: 10,
      }),
    });
    const scheduled = (await scheduleRes.json()) as { ok: boolean; timer: TimerEntry };
    expect(scheduled.ok).toBe(true);
    expect(scheduled.timer.liveMessageId).toBeNull();

    // 2. Simulate arriving at 5 minutes before completion
    await runInDurableObject(stub, async (_instance, state) => {
      const now = Date.now();
      const timers = (await state.storage.get<TimerEntry[]>("chat_timers_v1"))!;
      timers[0].fireAt = now + 5 * 60_000;
      timers[0].nextActionAt = now;
      await state.storage.put("chat_timers_v1", timers);
      await state.storage.setAlarm(now + 60_000);
    });
    await runDurableObjectAlarm(stub);

    expect(calls).toHaveLength(1);
    expect(calls[0].method).toBe("sendMessage");
    expect(calls[0].body.text).toBe("⏳ <b>라면 꺼내기</b> 5분전..!");

    // 3. Simulate arriving at 1 minute before completion -> edits same message_id 777
    await runInDurableObject(stub, async (_instance, state) => {
      const now = Date.now();
      const timers = (await state.storage.get<TimerEntry[]>("chat_timers_v1"))!;
      expect(timers[0].liveMessageId).toBe(777);
      timers[0].fireAt = now + 1 * 60_000;
      timers[0].nextActionAt = now;
      await state.storage.put("chat_timers_v1", timers);
      await state.storage.setAlarm(now + 60_000);
    });
    await runDurableObjectAlarm(stub);

    expect(calls).toHaveLength(2);
    expect(calls[1].method).toBe("editMessageText");
    expect(calls[1].body.message_id).toBe(777);
    expect(calls[1].body.text).toBe("⏳ <b>라면 꺼내기</b> 1분전..!");

    // 4. Simulate arriving at exact completion (0m left) -> edits message_id 777 to final alert & purges!
    await runInDurableObject(stub, async (_instance, state) => {
      const now = Date.now();
      const timers = (await state.storage.get<TimerEntry[]>("chat_timers_v1"))!;
      timers[0].fireAt = now;
      timers[0].nextActionAt = now;
      await state.storage.put("chat_timers_v1", timers);
      await state.storage.setAlarm(now + 60_000);
    });
    await runDurableObjectAlarm(stub);

    expect(calls).toHaveLength(3);
    expect(calls[2].method).toBe("editMessageText");
    expect(calls[2].body.message_id).toBe(777);
    expect(calls[2].body.text).toBe("🔔 <b>라면 꺼내기</b> 알려드립니다!");

    // Confirm DO storage & alarm were completely cleaned up
    const alarmAfter = await runInDurableObject(stub, async (_instance, state) => {
      return await state.storage.getAlarm();
    });
    expect(alarmAfter).toBeNull();
  });

  it("supports cancellation and cleans up storage & alarm", async () => {
    const chatId = 11223344;
    const stub = env.CHAT_TIMER.get(env.CHAT_TIMER.idFromName(`chat_${chatId}`));

    const scheduleRes = await stub.fetch("https://timer.internal/schedule", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chatId,
        body: null,
        totalMinutes: 3,
      }),
    });
    const { timer } = (await scheduleRes.json()) as { ok: boolean; timer: TimerEntry };

    const listBefore = (await (await stub.fetch("https://timer.internal/list")).json()) as {
      timers: TimerEntry[];
    };
    expect(listBefore.timers).toHaveLength(1);

    const cancelRes = await stub.fetch("https://timer.internal/cancel", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: timer.id }),
    });
    expect(((await cancelRes.json()) as { ok: boolean }).ok).toBe(true);

    const listAfter = (await (await stub.fetch("https://timer.internal/list")).json()) as {
      timers: TimerEntry[];
    };
    expect(listAfter.timers).toHaveLength(0);

    const alarmAfter = await runInDurableObject(stub, async (_instance, state) => {
      return await state.storage.getAlarm();
    });
    expect(alarmAfter).toBeNull();
  });
});
