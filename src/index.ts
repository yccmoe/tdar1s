import { Bot, webhookCallback } from "grammy";
import { evaluateExpression } from "./celc";
import { translateText } from "./trans";

export interface Env {
  BOT_TOKEN: string;
  DEEPL_API_KEY: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    // 텔레그램 웹훅(POST)이 아닌 일반 브라우저 접속이나 봇 스캔(GET 등) 차단
    if (request.method !== "POST") {
      return new Response("AR-1S is running.", { status: 200 });
    }

    const bot = new Bot(env.BOT_TOKEN);

    bot.on("message:text", async (ctx) => {
      const userMessage = ctx.message.text;

      if (userMessage === "/ㅎㅇ") {
        await ctx.reply("안녕하세요!");
        return;
      }

      // 1. 계산기 모듈 (=)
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

      // 2. 번역기 모듈 (>)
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
    });

    return webhookCallback(bot, "cloudflare-mod")(request);
  },
};