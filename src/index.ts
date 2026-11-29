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

    // 1. 인라인 버튼 클릭 처리 (/지역 후보 선택)
    bot.callbackQuery(/^loc:(-?\d+\.\d+):(-?\d+\.\d+)$/, async (ctx) => {
      const lat = Number(ctx.match[1]);
      const lon = Number(ctx.match[2]);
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

      await saveUserLocation(env.DB, telegramId, selectedName, lat, lon);
      await ctx.answerCallbackQuery({ text: "지역 저장 완료!" });
      await ctx.editMessageText(
        `✅ 용사님의 기본 지역이 <b>${selectedName}</b>(으)로 등록되었습니다.\n이제 <code>/날씨</code>로 기상 정보를 확인할 수 있습니다!`,
        { parse_mode: "HTML" }
      );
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

      // 지역 등록 (/지역 도시명)
      if (userMessage === "/지역" || userMessage.startsWith("/지역 ")) {
        const query = userMessage.slice(3).trim();
        if (!query) {
          await ctx.reply(LOCATION_TUTORIAL, { parse_mode: "HTML" });
          return;
        }

        try {
          const keyboard = await buildLocationKeyboard(query);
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

      // 날씨 조회 (/날씨)
      if (userMessage === "/날씨") {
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