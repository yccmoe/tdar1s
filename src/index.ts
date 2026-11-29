import { Bot, webhookCallback } from "grammy";
import { evaluateExpression } from "./celc";
import { translateText } from "./trans";
import {
  buildLocationKeyboard,
  saveUserLocation,
  getUserLocation,
  fetchWeatherReport,
} from "./weather";

export interface Env {
  BOT_TOKEN: string;
  DEEPL_API_KEY: string;
  DB: D1Database;
}

const LOCATION_TUTORIAL = [
  "🧭 <b>용사님의 위치를 설정하세요!</b>",
  "먼저 아래 명령어로 활동 지역을 등록해 주세요.",
  "• 예시: <code>/지역 용산</code> 또는 <code>/지역 청두</code>",
].join("\n");

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    if (request.method !== "POST") {
      return new Response("AR-1S is running.", { status: 200 });
    }

    const bot = new Bot(env.BOT_TOKEN);

    // 전역 에러 핸들러
    bot.catch(async (err) => {
      console.error("Bot Error:", err.error);
      try {
        await err.ctx.reply("⚠️ 처리 중 일시적인 오류가 발생했습니다.");
      } catch {
        // 무시
      }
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

    // 2. 텍스트 메시지 처리
    bot.on("message:text", async (ctx) => {
      const userMessage = ctx.message.text.trim();

      if (userMessage === "/ㅎㅇ") {
        await ctx.reply("안녕하세요!");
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