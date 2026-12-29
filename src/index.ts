import { Bot, InlineKeyboard, webhookCallback } from "grammy";
import { evaluateExpression } from "./celc";
import { translateText } from "./trans";
import {
  buildLocationKeyboard,
  saveUserLocation,
  getUserLocation,
  fetchWeatherReport,
} from "./weather";
import {
  createSignedJoinToken,
  generateRoomCode,
  resolvePlayerIdentity,
  sanitizeRoomCode,
} from "./liar/auth";
import { getSavedNickname, normalizeNickname, saveNickname } from "./liar/profile";
import { LiarGameRoom } from "./liar/room";
import { formatString, STRINGS } from "./liar/strings";
import {
  buildTimerCancelKeyboard,
  buildTimerTutorialMessage,
  ChatTimer,
  COUNTDOWN_START_MINUTES,
  escapeHtml,
  formatCountdownText,
  formatDurationKorean,
  formatScheduledConfirmText,
  parseTimerCommand,
  type TimerEntry,
} from "./timer";

export { ChatTimer, LiarGameRoom };

export interface Env {
  BOT_TOKEN: string;
  DEEPL_API_KEY: string;
  DB: D1Database;
  ASSETS: Fetcher;
  LIAR_ROOM: DurableObjectNamespace<LiarGameRoom>;
  CHAT_TIMER: DurableObjectNamespace<ChatTimer>;
  /** Public game host origin (e.g. https://play.yccmoe.com) */
  PLAY_ORIGIN?: string;
  /** Optional: Telegram Mini App Direct Link base (e.g. https://t.me/YourBot/liecard) */
  TELEGRAM_MINIAPP_URL?: string;
  /** Optional: BotFather /newgame short name (e.g. liarscard) for native Telegram HTML5 Game mode */
  LIAR_GAME_SHORT_NAME?: string;
}

const LOCATION_TUTORIAL = [
  "🧭 <b>용사님의 위치를 설정하세요!</b>",
  "먼저 아래 명령어로 활동 지역을 등록해 주세요.",
  "• 예시: <code>/지역 용산</code> 또는 <code>/지역 청두</code>",
].join("\n");

function getPlayOrigin(env: Env, fallbackOrigin: string): string {
  const configured = env.PLAY_ORIGIN?.trim().replace(/\/+$/, "");
  return configured || fallbackOrigin;
}

function buildLiarInviteMessage(roomId: string, gameUrl: string, isGroup: boolean): string {
  const tg = STRINGS.telegram;
  return [
    tg.inviteTitle,
    tg.inviteDivider,
    formatString(tg.roomCodeLine, { roomId }),
    formatString(tg.inviteUrlLine, { gameUrl }),
    tg.playersLine,
    tg.rulesLine,
    isGroup ? tg.groupFooter : tg.privateFooter,
  ].join("\n");
}

function buildLiarKeyboard(
  env: Env,
  playOrigin: string,
  roomId: string,
  chatType: string
): InlineKeyboard {
  const directWebUrl = `${playOrigin}/liecard/${encodeURIComponent(roomId)}`;
  const kb = new InlineKeyboard();

  if (env.TELEGRAM_MINIAPP_URL) {
    const miniAppBase = env.TELEGRAM_MINIAPP_URL.replace(/\/+$/, "");
    const miniAppUrl = `${miniAppBase}?startapp=${encodeURIComponent(roomId)}`;
    kb.url(STRINGS.telegram.btnMiniApp, miniAppUrl)
      .row()
      .url(STRINGS.telegram.btnEnter, directWebUrl);
    return kb;
  }

  if (chatType === "private") {
    kb.webApp(STRINGS.telegram.btnEnter, directWebUrl);
  } else {
    kb.url(STRINGS.telegram.btnEnter, directWebUrl);
  }
  return kb;
}

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // 1. Liar's Card WebSocket endpoint -> Durable Object
    const wsMatch = pathname.match(/^\/ws\/liar\/([^/]+)$/);
    if (wsMatch) {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected Upgrade: websocket", { status: 426 });
      }
      const roomId = sanitizeRoomCode(decodeURIComponent(wsMatch[1]));
      if (!roomId) {
        return new Response("Invalid room code", { status: 400 });
      }

      const player = await resolvePlayerIdentity(url, roomId, env.BOT_TOKEN);
      const savedNickname = await getSavedNickname(env.DB, player.id);
      const explicitName = normalizeNickname(url.searchParams.get("name"));
      const resolvedName =
        player.source === "guest"
          ? explicitName || savedNickname || player.name
          : savedNickname || explicitName || player.name;

      const stub = env.LIAR_ROOM.getByName(roomId);

      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set("room", roomId);
      forwardUrl.searchParams.set("playerId", player.id);
      forwardUrl.searchParams.set("playerName", resolvedName);

      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    // 2. Liar's Card REST API
    if (pathname === "/api/liar/profile" && request.method === "GET") {
      const player = await resolvePlayerIdentity(url, null, env.BOT_TOKEN);
      const savedNickname = await getSavedNickname(env.DB, player.id);
      return Response.json({
        playerId: player.id,
        source: player.source,
        savedNickname,
        defaultNickname: player.name,
        effectiveNickname: savedNickname ?? player.name,
      });
    }

    if (pathname === "/api/liar/profile" && request.method === "POST") {
      try {
        const body = (await request.json()) as {
          nickname?: string;
          initData?: string;
          token?: string;
          pid?: string;
        };
        const authUrl = new URL(request.url);
        if (body.initData) authUrl.searchParams.set("initData", body.initData);
        if (body.token) authUrl.searchParams.set("token", body.token);
        if (body.pid) authUrl.searchParams.set("pid", body.pid);

        const player = await resolvePlayerIdentity(authUrl, null, env.BOT_TOKEN);
        const saved = await saveNickname(env.DB, player.id, body.nickname ?? "");
        return Response.json({
          playerId: player.id,
          source: player.source,
          nickname: saved,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "닉네임을 저장하지 못했습니다.";
        return Response.json({ error: message }, { status: 400 });
      }
    }

    if (pathname === "/api/liar/rooms" && request.method === "POST") {
      const roomId = generateRoomCode();
      return Response.json({ roomId });
    }

    const roomInfoMatch = pathname.match(/^\/api\/liar\/rooms\/([^/]+)$/);
    if (roomInfoMatch && request.method === "GET") {
      const roomId = sanitizeRoomCode(decodeURIComponent(roomInfoMatch[1]));
      if (!roomId) {
        return Response.json({ error: "Invalid room code" }, { status: 400 });
      }
      const stub = env.LIAR_ROOM.getByName(roomId);
      return stub.fetch(new Request(`https://liar.internal/info?room=${roomId}`));
    }

    // 3. Game page routing: /liecard/<roomId> -> serve /liecard/index.html cleanly
    if (request.method === "GET" || request.method === "HEAD") {
      // Legacy /liar redirect -> /liecard
      if (pathname === "/liar" || pathname === "/liar/") {
        const legacyRoom = sanitizeRoomCode(url.searchParams.get("room"));
        const target = legacyRoom ? `/liecard/${encodeURIComponent(legacyRoom)}` : "/liecard/";
        return Response.redirect(new URL(target, url.origin).toString(), 302);
      }

      // Dynamic room URL: /liecard/<ROOM_CODE>
      const roomRouteMatch = pathname.match(/^\/liecard\/([A-Za-z0-9_-]{3,24})\/?$/);
      if (roomRouteMatch && env.ASSETS) {
        const indexUrl = new URL("/liecard/", url.origin);
        return env.ASSETS.fetch(new Request(indexUrl.toString(), request));
      }

      if ((pathname === "/liecard" || pathname.startsWith("/liecard/")) && env.ASSETS) {
        return env.ASSETS.fetch(request);
      }

      // On play.* subdomain root, redirect directly to /liecard/
      if (pathname === "/" && url.hostname.startsWith("play.")) {
        return Response.redirect(new URL("/liecard/", url.origin).toString(), 302);
      }
    }

    // 4. Health check on GET /
    if (request.method !== "POST") {
      return new Response("AR-1S is running.", { status: 200 });
    }

    // 5. Telegram Webhook (POST /)
    const bot = new Bot(env.BOT_TOKEN);
    const playOrigin = getPlayOrigin(env, url.origin);

    // 전역 에러 핸들러
    bot.catch(async (err) => {
      console.error("Bot Error:", err.error);
      try {
        await err.ctx.reply("⚠️ 처리 중 일시적인 오류가 발생했습니다.");
      } catch {
        // 무시
      }
    });

    // Optional: Telegram HTML5 Game ('Play' button via BotFather /newgame)
    bot.on("callback_query:game_short_name", async (ctx) => {
      const chatInstance = ctx.callbackQuery.chat_instance ?? "";
      const msgId = ctx.callbackQuery.message?.message_id ?? 0;
      const rawRoom = `G${chatInstance.slice(-6)}${msgId ? `_${msgId}` : ""}`;
      const roomId = sanitizeRoomCode(rawRoom) ?? generateRoomCode();
      const fullName = [ctx.from.first_name, ctx.from.last_name]
        .filter(Boolean)
        .join(" ")
        .trim();
      const token = await createSignedJoinToken(
        {
          uid: `tg_${ctx.from.id}`,
          name: fullName || ctx.from.username || `용사_${ctx.from.id}`,
          room: roomId,
        },
        env.BOT_TOKEN
      );
      const gameUrl = `${playOrigin}/liecard/${encodeURIComponent(roomId)}?token=${encodeURIComponent(token)}`;
      await ctx.answerCallbackQuery({ url: gameUrl });
    });

    // 1. 인라인 버튼 클릭 처리 ('loc:' -> D1 영구 저장 / 'tmp:' -> 1회성 날씨 조회)
    bot.callbackQuery(/^(loc|tmp):(-?\d+\.\d+):(-?\d+\.\d+)$/, async (ctx) => {
      const mode = ctx.match[1];
      const lat = Number(ctx.match[2]);
      const lon = Number(ctx.match[3]);
      const telegramId = ctx.from.id;

      const clickedData = ctx.callbackQuery.data;
      const rows = ctx.callbackQuery.message?.reply_markup?.inline_keyboard ?? [];
      let selectedName = "선택한 지역";
      for (const row of rows) {
        const btn = row.find((b) => "callback_data" in b && b.callback_data === clickedData);
        if (btn) {
          selectedName = btn.text;
          break;
        }
      }

      if (mode === "tmp") {
        await ctx.answerCallbackQuery({ text: "현지 날씨 조회 중..." });
        const report = await fetchWeatherReport(selectedName, lat, lon);
        await ctx.editMessageText(report, { parse_mode: "HTML" });
      } else {
        await saveUserLocation(env.DB, telegramId, selectedName, lat, lon);
        await ctx.answerCallbackQuery({ text: "지역 저장 완료!" });
        await ctx.editMessageText(
          `✅ 용사님의 기본 지역이 <b>${selectedName}</b>(으)로 등록되었습니다.\n이제 <code>/날씨</code>로 기상 정보를 확인할 수 있습니다!`,
          { parse_mode: "HTML" }
        );
      }
    });

    // 1-B. 타이머 취소 인라인 버튼 처리
    bot.callbackQuery(/^timer_cancel:([a-z0-9]+)$/i, async (ctx) => {
      const timerId = ctx.match[1];
      const chatId = ctx.chat?.id;
      if (!chatId) {
        await ctx.answerCallbackQuery({ text: "채팅방 정보를 찾을 수 없습니다." });
        return;
      }

      const stub = env.CHAT_TIMER.getByName(`chat_${chatId}`);
      const res = await stub.fetch("https://timer.internal/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: timerId }),
      });
      const data = (await res.json()) as { ok: boolean };

      if (data.ok) {
        await ctx.answerCallbackQuery({ text: "타이머를 취소했습니다." });
        try {
          await ctx.editMessageText("❌ 타이머가 취소되었습니다.", { parse_mode: "HTML" });
        } catch {
          // 이미 삭제되었거나 수정 불가한 경우 무시
        }
      } else {
        await ctx.answerCallbackQuery({ text: "이미 종료되었거나 취소된 타이머입니다." });
      }
    });

    // 2. 텍스트 메시지 처리
    bot.on("message:text", async (ctx) => {
      const userMessage = ctx.message.text.trim();

      if (userMessage === "/ㅎㅇ") {
        await ctx.reply("안녕하세요!");
        return;
      }

      // 타이머 / 카운트다운 (/타이머, /카운트)
      const parsedTimer = parseTimerCommand(userMessage);
      if (parsedTimer) {
        const chatId = ctx.chat.id;
        const messageThreadId = ctx.message.message_thread_id;
        const stub = env.CHAT_TIMER.getByName(`chat_${chatId}`);

        if (parsedTimer.kind === "invalid") {
          const reasonMsg =
            parsedTimer.reason === "zero"
              ? "⚠️ 최소 <code>00:01</code>(1분) 이상으로 입력해 주세요."
              : parsedTimer.reason === "range"
                ? "⚠️ 타이머는 최대 72시간(<code>72:00</code>)까지 설정할 수 있습니다."
                : parsedTimer.reason === "minutes"
                  ? "⚠️ 분(mm)은 <code>00</code>~<code>59</code> 사이로 입력해 주세요."
                  : "⚠️ 시간 형식을 <code>hh:mm</code>으로 입력해 주세요.";
          await ctx.reply(`${reasonMsg}\n\n${buildTimerTutorialMessage()}`, { parse_mode: "HTML" });
          return;
        }

        if (parsedTimer.kind === "list") {
          const listRes = await stub.fetch("https://timer.internal/list");
          const { timers } = (await listRes.json()) as { timers: TimerEntry[] };
          if (!timers || timers.length === 0) {
            await ctx.reply(`현재 진행 중인 타이머가 없습니다.\n\n${buildTimerTutorialMessage()}`, {
              parse_mode: "HTML",
            });
            return;
          }

          const now = Date.now();
          const lines = ["⏱️ <b>현재 진행 중인 타이머</b>"];
          const kb = new InlineKeyboard();
          timers
            .sort((a, b) => a.fireAt - b.fireAt)
            .forEach((t, idx) => {
              const remMin = Math.max(1, Math.ceil((t.fireAt - now) / 60_000));
              const label = t.body ? escapeHtml(t.body) : "<i>아무튼 알려드립니다!</i>";
              lines.push(`${idx + 1}. ${label} — 약 <b>${formatDurationKorean(remMin)}</b> 남음`);
              const btnLabel = t.body
                ? `❌ #${idx + 1} ${t.body.slice(0, 12)} 취소`
                : `❌ #${idx + 1} 취소`;
              kb.text(btnLabel, `timer_cancel:${t.id}`).row();
            });

          await ctx.reply(lines.join("\n"), { parse_mode: "HTML", reply_markup: kb });
          return;
        }

        // parsedTimer.kind === "set"
        const scheduleRes = await stub.fetch("https://timer.internal/schedule", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId,
            messageThreadId,
            body: parsedTimer.body,
            totalMinutes: parsedTimer.totalMinutes,
          }),
        });
        const scheduleData = (await scheduleRes.json()) as {
          ok: boolean;
          timer?: TimerEntry;
          error?: string;
        };

        if (!scheduleData.ok || !scheduleData.timer) {
          await ctx.reply(`⚠️ ${scheduleData.error ?? "타이머를 등록하지 못했습니다."}`);
          return;
        }

        const timer = scheduleData.timer;
        const cancelKb = buildTimerCancelKeyboard(timer.id);

        if (parsedTimer.totalMinutes <= COUNTDOWN_START_MINUTES) {
          // 5분 이하 타이머: 지금 바로 카운트다운 메시지를 띄우고, 이 메시지를 매 분 edit → 최종 알림!
          const sent = await ctx.reply(formatCountdownText(timer.body, parsedTimer.totalMinutes), {
            parse_mode: "HTML",
            reply_markup: cancelKb,
          });
          await stub.fetch("https://timer.internal/attach-message", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: timer.id, messageId: sent.message_id }),
          });
        } else {
          // 5분 초과 타이머: 등록 확인만 보내고, 5분 전 시점에 새 카운트다운 메시지를 보낸 뒤 edit → 최종 알림!
          await ctx.reply(formatScheduledConfirmText(timer.body, parsedTimer.totalMinutes), {
            parse_mode: "HTML",
            reply_markup: cancelKb,
          });
        }
        return;
      }

      // 거짓말 카드 HTML5 게임 (/거짓말, /liar, /거짓말 방코드)
      const liarMatch = userMessage.match(/^\/(?:거짓말|liar)(?:@\w+)?(?:\s+([A-Za-z0-9_-]{3,24}))?$/i);
      if (liarMatch) {
        const customCode = liarMatch[1] ? sanitizeRoomCode(liarMatch[1]) : null;

        // BotFather /newgame이 설정되어 있고 방 코드 미지정 시 네이티브 HTML5 게임 카드 전송
        if (env.LIAR_GAME_SHORT_NAME && !customCode) {
          await ctx.replyWithGame(env.LIAR_GAME_SHORT_NAME);
          return;
        }

        const roomId = customCode ?? generateRoomCode();
        const isGroup = ctx.chat.type !== "private";
        const gameUrl = `${playOrigin}/liecard/${encodeURIComponent(roomId)}`;
        const keyboard = buildLiarKeyboard(env, playOrigin, roomId, ctx.chat.type);

        await ctx.reply(buildLiarInviteMessage(roomId, gameUrl, isGroup), {
          parse_mode: "HTML",
          reply_markup: keyboard,
        });
        return;
      }

      // 계산기 모듈 (=)
      if (userMessage.startsWith("=")) {
        const expression = userMessage.slice(1);
        try {
          const result = evaluateExpression(expression);
          await ctx.reply(`<code>${result}</code>`, { parse_mode: "HTML" });
        } catch {
          await ctx.reply("잘못된 수식입니다.");
        }
        return;
      }

      // 번역기 모듈 (>)
      if (userMessage.startsWith(">")) {
        const rawInput = userMessage.slice(1);
        try {
          const translated = await translateText(rawInput, env.DEEPL_API_KEY);
          await ctx.reply(`<code>${translated}</code>`, { parse_mode: "HTML" });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "번역 중 오류가 발생했습니다.";
          await ctx.reply(msg, { parse_mode: "HTML" });
        }
        return;
      }

      // 지역 등록 및 현재 위치 확인 (/지역 또는 /지역 도시명)
      if (userMessage === "/지역" || userMessage.startsWith("/지역 ")) {
        const query = userMessage.slice(3).trim();
        if (!query) {
          const telegramId = ctx.from?.id;
          if (telegramId && env.DB) {
            const saved = await getUserLocation(env.DB, telegramId);
            if (saved) {
              await ctx.reply(
                [
                  `📍 현재 용사님의 위치는 <b>${saved.city_name}</b>입니다.`,
                  `새로운 위치를 설정하려면 아래처럼 입력해 주세요!`,
                  `• 예시: <code>/지역 seoul</code> 또는 <code>/지역 한강로2가</code>`,
                ].join("\n"),
                { parse_mode: "HTML" }
              );
              return;
            }
          }

          await ctx.reply(LOCATION_TUTORIAL, { parse_mode: "HTML" });
          return;
        }

        try {
          const keyboard = await buildLocationKeyboard(query, "save");
          await ctx.reply(`🔍 <b>'${query}'</b> 검색 결과입니다. 등록할 지역을 선택해 주세요:`, {
            parse_mode: "HTML",
            reply_markup: keyboard,
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "지역 검색 중 오류가 발생했습니다.";
          await ctx.reply(msg, { parse_mode: "HTML" });
        }
        return;
      }

      // 날씨 조회 (/날씨 -> 등록된 위치 / /날씨 도시명 -> 1회성 조회)
      if (userMessage === "/날씨" || userMessage.startsWith("/날씨 ")) {
        const query = userMessage.slice(3).trim();

        // 검색어가 붙은 경우 -> 1회성 주소 검색 UI 호출 ("temp" 모드)
        if (query) {
          try {
            const keyboard = await buildLocationKeyboard(query, "temp");
            await ctx.reply(`🔍 <b>'${query}'</b> 날씨 조회용 지역을 선택해 주세요:`, {
              parse_mode: "HTML",
              reply_markup: keyboard,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : "지역 검색 중 오류가 발생했습니다.";
            await ctx.reply(msg, { parse_mode: "HTML" });
          }
          return;
        }

        // 검색어가 없는 경우 -> D1에 등록된 내 기본 위치 조회
        const telegramId = ctx.from?.id;
        if (!telegramId) return;

        const saved = await getUserLocation(env.DB, telegramId);
        if (!saved) {
          await ctx.reply(LOCATION_TUTORIAL, { parse_mode: "HTML" });
          return;
        }

        try {
          const report = await fetchWeatherReport(saved.city_name, saved.lat, saved.lon);
          await ctx.reply(report, { parse_mode: "HTML" });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "날씨 조회 중 오류가 발생했습니다.";
          await ctx.reply(msg);
        }
        return;
      }
    });

    return webhookCallback(bot, "cloudflare-mod")(request);
  },
};