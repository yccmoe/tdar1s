import { DurableObject } from "cloudflare:workers";
import { InlineKeyboard } from "grammy";

export const COUNTDOWN_START_MINUTES = 5;
export const MAX_TIMER_MINUTES = 72 * 60; // 72 hours
export const MAX_TIMERS_PER_CHAT = 10;
const MINUTE_MS = 60_000;
const STORAGE_KEY = "chat_timers_v1";

export type ParsedTimerCommand =
  | { kind: "list" }
  | {
      kind: "set";
      body: string | null;
      hours: number;
      minutes: number;
      totalMinutes: number;
    }
  | { kind: "invalid"; reason: "format" | "zero" | "range" | "minutes" };

export interface TimerEntry {
  id: string;
  chatId: number;
  messageThreadId?: number;
  body: string | null;
  createdAt: number;
  fireAt: number;
  liveMessageId: number | null;
  lastShownMinute: number | null;
  nextActionAt: number;
}

export interface TimerScheduleRequest {
  chatId: number;
  messageThreadId?: number;
  body: string | null;
  totalMinutes: number;
  liveMessageId?: number | null;
  now?: number;
}

interface TimerEnv {
  BOT_TOKEN: string;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Parse `/타이머` and `/카운트` commands identically:
 * - `/타이머` or `/카운트` -> list active timers
 * - `/카운트@본문 hh:mm` or `/타이머@본문 hh:mm` -> set timer with body
 * - `/카운트 hh:mm` or `/타이머 hh:mm` -> set timer without body ("아무튼 알려드립니다!")
 * Also gracefully strips Telegram's auto-completed `@tdAR1S_BOT` suffix in group chats.
 */
export function parseTimerCommand(rawText: string, botUsername = "tdAR1S_BOT"): ParsedTimerCommand | null {
  const trimmedAll = rawText.trim();
  const cmdMatch = trimmedAll.match(/^\/(?:타이머|카운트)(?=$|\s|@)/);
  if (!cmdMatch) return null;

  let rest = trimmedAll.slice(cmdMatch[0].length);

  // Strip Telegram group-chat bot mention prefix if present (e.g. /카운트@tdAR1S_BOT ...)
  const botMentionRe = new RegExp(`^@${botUsername}(?=$|\\s)`, "i");
  rest = rest.replace(botMentionRe, "");

  const trimmed = rest.trim();
  if (!trimmed) {
    return { kind: "list" };
  }

  // Trailing hh:mm (allows H:MM or HH:MM)
  const timeMatch = trimmed.match(/(?:^|\s)(\d{1,2}):(\d{2})$/);
  if (!timeMatch) {
    return { kind: "invalid", reason: "format" };
  }

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) {
    return { kind: "invalid", reason: "minutes" };
  }

  const totalMinutes = hours * 60 + minutes;
  if (totalMinutes <= 0) {
    return { kind: "invalid", reason: "zero" };
  }
  if (totalMinutes > MAX_TIMER_MINUTES) {
    return { kind: "invalid", reason: "range" };
  }

  const beforeTime = trimmed.slice(0, timeMatch.index).trim();
  let body: string | null = null;
  if (beforeTime.startsWith("@")) {
    const cleaned = beforeTime.slice(1).trim().slice(0, 120);
    body = cleaned.length > 0 ? cleaned : null;
  } else if (beforeTime.length > 0) {
    // Be forgiving if someone wrote `/타이머 라면 00:10` without `@`
    body = beforeTime.slice(0, 120);
  }

  return {
    kind: "set",
    body,
    hours,
    minutes,
    totalMinutes,
  };
}

export function formatDurationKorean(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h > 0 && m > 0) return `${h}시간 ${m}분`;
  if (h > 0) return `${h}시간`;
  return `${m}분`;
}

export function formatCountdownText(body: string | null, minutesLeft: number): string {
  if (body) {
    return `⏳ <b>${escapeHtml(body)}</b> ${minutesLeft}분전..!`;
  }
  return `⏳ ${minutesLeft}분전..!`;
}

export function formatFinalAlertText(body: string | null): string {
  if (body) {
    return `🔔 <b>${escapeHtml(body)}</b> 알려드립니다!`;
  }
  return `🔔 <b>아무튼 알려드립니다!</b>`;
}

export function formatScheduledConfirmText(body: string | null, totalMinutes: number): string {
  const dur = formatDurationKorean(totalMinutes);
  if (body) {
    return [
      `⏱️ <b>타이머가 등록되었습니다!</b>`,
      `• 내용: <b>${escapeHtml(body)}</b>`,
      `• 알림까지: <b>${dur}</b> (5분 전부터 실시간 카운트다운)`,
    ].join("\n");
  }
  return [
    `⏱️ <b>타이머가 등록되었습니다!</b>`,
    `• 내용: <i>아무튼 알려드립니다!</i>`,
    `• 알림까지: <b>${dur}</b> (5분 전부터 실시간 카운트다운)`,
  ].join("\n");
}

export function buildTimerCancelKeyboard(timerId: string): InlineKeyboard {
  return new InlineKeyboard().text("❌ 타이머 취소", `timer_cancel:${timerId}`);
}

export function buildTimerTutorialMessage(): string {
  return [
    "⏱️ <b>타이머 / 카운트 사용법</b>",
    "• <code>/타이머 00:10</code> → 10분 뒤 <i>아무튼 알려드립니다!</i>",
    "• <code>/카운트@라면 꺼내기 00:05</code> → 5분 전부터 실시간 수정 후 알림",
    "• <code>/타이머@회의 시작 01:30</code> → 1시간 30분 뒤 알림",
    "• <code>/타이머</code> → 현재 진행 중인 타이머 목록 및 취소",
  ].join("\n");
}

/** Compute the next wake-up timestamp (ms) for a timer entry */
export function computeNextActionAt(fireAt: number, lastShownMinute: number | null, now: number): number {
  const remainingMs = fireAt - now;
  if (remainingMs <= 0) return fireAt;

  // If we haven't entered the 5-minute countdown window yet, wake up at exact 5 minutes before fireAt
  const fiveMinBefore = fireAt - COUNTDOWN_START_MINUTES * MINUTE_MS;
  if (lastShownMinute === null && now < fiveMinBefore) {
    return fiveMinBefore;
  }

  // Inside the 5-minute countdown window: step down 1 minute at a time (5 -> 4 -> 3 -> 2 -> 1 -> 0)
  const currentTargetMinute =
    lastShownMinute !== null
      ? Math.max(0, lastShownMinute - 1)
      : Math.min(COUNTDOWN_START_MINUTES, Math.max(0, Math.floor(remainingMs / MINUTE_MS)));

  if (currentTargetMinute <= 0) {
    return fireAt;
  }
  return fireAt - currentTargetMinute * MINUTE_MS;
}

/** Build a new TimerEntry ready for Durable Object storage */
export function createTimerEntry(req: TimerScheduleRequest): TimerEntry {
  const now = req.now ?? Date.now();
  const id = Math.random().toString(36).slice(2, 10);
  const fireAt = now + req.totalMinutes * MINUTE_MS;
  const startsInCountdown = req.totalMinutes <= COUNTDOWN_START_MINUTES;
  const lastShownMinute = startsInCountdown ? req.totalMinutes : null;
  const nextActionAt = computeNextActionAt(fireAt, lastShownMinute, now);

  return {
    id,
    chatId: req.chatId,
    ...(req.messageThreadId !== undefined ? { messageThreadId: req.messageThreadId } : {}),
    body: req.body,
    createdAt: now,
    fireAt,
    liveMessageId: req.liveMessageId ?? null,
    lastShownMinute,
    nextActionAt,
  };
}

interface TelegramApiResult {
  ok: boolean;
  error_code?: number;
  description?: string;
  result?: { message_id?: number };
}

async function callTelegramApi(
  botToken: string,
  method: "sendMessage" | "editMessageText",
  payload: Record<string, unknown>
): Promise<TelegramApiResult> {
  const res = await fetch(`https://api.telegram.org/bot${botToken}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  try {
    return (await res.json()) as TelegramApiResult;
  } catch {
    return { ok: false, error_code: res.status };
  }
}

/**
 * Per-chat SQLite Durable Object that manages non-blocking timers via Cloudflare DO Alarms.
 * - Uses 0 CPU and 0 requests while waiting between checkpoints.
 * - Wakes at 5m, 4m, 3m, 2m, 1m before completion to edit the live countdown message in place.
 * - Auto-purges storage & alarms once no active timers remain.
 */
export class ChatTimer extends DurableObject<TimerEnv> {
  private async loadTimers(): Promise<TimerEntry[]> {
    const stored = await this.ctx.storage.get<TimerEntry[]>(STORAGE_KEY);
    return Array.isArray(stored) ? stored : [];
  }

  private async saveAndSchedule(timers: TimerEntry[]): Promise<void> {
    if (timers.length === 0) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.ctx.storage.put(STORAGE_KEY, timers);
    const earliest = Math.min(...timers.map((t) => t.nextActionAt));
    await this.ctx.storage.setAlarm(earliest);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/list") {
      const now = Date.now();
      const timers = (await this.loadTimers()).filter((t) => t.fireAt > now);
      return Response.json({ timers });
    }

    if (request.method === "POST" && url.pathname === "/schedule") {
      const req = (await request.json()) as TimerScheduleRequest;
      const now = req.now ?? Date.now();
      const timers = (await this.loadTimers()).filter((t) => t.fireAt > now);

      if (timers.length >= MAX_TIMERS_PER_CHAT) {
        return Response.json(
          { ok: false, error: `채팅방당 동시에 최대 ${MAX_TIMERS_PER_CHAT}개의 타이머만 설정할 수 있습니다.` },
          { status: 400 }
        );
      }

      const entry = createTimerEntry({ ...req, now });
      timers.push(entry);
      await this.saveAndSchedule(timers);
      return Response.json({ ok: true, timer: entry });
    }

    if (request.method === "POST" && url.pathname === "/attach-message") {
      const { id, messageId } = (await request.json()) as { id: string; messageId: number };
      const timers = await this.loadTimers();
      const target = timers.find((t) => t.id === id);
      if (target) {
        target.liveMessageId = messageId;
        await this.saveAndSchedule(timers);
      }
      return Response.json({ ok: Boolean(target) });
    }

    if (request.method === "POST" && url.pathname === "/cancel") {
      const { id } = (await request.json()) as { id: string };
      const timers = await this.loadTimers();
      const next = timers.filter((t) => t.id !== id);
      const removed = next.length !== timers.length;
      if (removed) {
        await this.saveAndSchedule(next);
      }
      return Response.json({ ok: removed });
    }

    return new Response("Not Found", { status: 404 });
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const timers = await this.loadTimers();
    if (timers.length === 0) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }

    const remaining: TimerEntry[] = [];
    // Allow 1.5s tolerance so slightly early alarm wakeups still fire the target checkpoint cleanly
    const toleranceMs = 1500;

    for (const entry of timers) {
      if (entry.nextActionAt > now + toleranceMs) {
        remaining.push(entry);
        continue;
      }

      const msLeft = entry.fireAt - now;

      // 1. Timer completed (0 min left) -> edit countdown message into final alert (or send fallback)
      if (msLeft <= toleranceMs) {
        const finalText = formatFinalAlertText(entry.body);
        let delivered = false;

        if (entry.liveMessageId !== null) {
          const edited = await callTelegramApi(this.env.BOT_TOKEN, "editMessageText", {
            chat_id: entry.chatId,
            message_id: entry.liveMessageId,
            text: finalText,
            parse_mode: "HTML",
          });
          if (edited.ok || edited.description?.includes("message is not modified")) {
            delivered = true;
          }
        }

        if (!delivered) {
          await callTelegramApi(this.env.BOT_TOKEN, "sendMessage", {
            chat_id: entry.chatId,
            ...(entry.messageThreadId !== undefined
              ? { message_thread_id: entry.messageThreadId }
              : {}),
            text: finalText,
            parse_mode: "HTML",
          });
        }
        // Completed -> do NOT push into remaining
        continue;
      }

      // 2. Inside 5-minute countdown window -> send at 5m, then edit at 4m, 3m, 2m, 1m
      const minutesLeft = Math.min(
        COUNTDOWN_START_MINUTES,
        Math.max(1, Math.round(msLeft / MINUTE_MS))
      );
      const countdownText = formatCountdownText(entry.body, minutesLeft);
      const replyMarkup = {
        inline_keyboard: [[{ text: "❌ 타이머 취소", callback_data: `timer_cancel:${entry.id}` }]],
      };

      if (entry.liveMessageId === null) {
        const sent = await callTelegramApi(this.env.BOT_TOKEN, "sendMessage", {
          chat_id: entry.chatId,
          ...(entry.messageThreadId !== undefined
            ? { message_thread_id: entry.messageThreadId }
            : {}),
          text: countdownText,
          parse_mode: "HTML",
          reply_markup: replyMarkup,
        });
        // If bot was kicked or chat unavailable (403), drop the timer instead of retrying
        if (sent.error_code === 403) {
          continue;
        }
        if (sent.ok && sent.result?.message_id) {
          entry.liveMessageId = sent.result.message_id;
        }
      } else {
        const edited = await callTelegramApi(this.env.BOT_TOKEN, "editMessageText", {
          chat_id: entry.chatId,
          message_id: entry.liveMessageId,
          text: countdownText,
          parse_mode: "HTML",
          reply_markup: replyMarkup,
        });
        if (edited.error_code === 403) {
          continue;
        }
        // If the original countdown message was deleted by user, send a fresh one
        if (!edited.ok && !edited.description?.includes("message is not modified")) {
          const resent = await callTelegramApi(this.env.BOT_TOKEN, "sendMessage", {
            chat_id: entry.chatId,
            ...(entry.messageThreadId !== undefined
              ? { message_thread_id: entry.messageThreadId }
              : {}),
            text: countdownText,
            parse_mode: "HTML",
            reply_markup: replyMarkup,
          });
          if (resent.ok && resent.result?.message_id) {
            entry.liveMessageId = resent.result.message_id;
          }
        }
      }

      entry.lastShownMinute = minutesLeft;
      entry.nextActionAt =
        minutesLeft <= 1 ? entry.fireAt : entry.fireAt - (minutesLeft - 1) * MINUTE_MS;
      remaining.push(entry);
    }

    await this.saveAndSchedule(remaining);
  }
}
