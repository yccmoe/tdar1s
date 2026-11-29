import { Bot, webhookCallback } from "grammy";
import { evaluateExpression } from "./celc";

export interface Env {
  BOT_TOKEN: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const bot = new Bot(env.BOT_TOKEN);

    bot.on("message:text", async (ctx) => {
      const userMessage = ctx.message.text;

      if (userMessage === "/ㅎㅇ") {
        await ctx.reply("안녕하세요!");
        return;
      }

      if (userMessage.startsWith("=")) {
        const expression = userMessage.slice(1);
        try {
          const result = evaluateExpression(expression);
          await ctx.reply(`<code>${result}</code>`, { parse_mode: "HTML" });
        } catch {
          await ctx.reply("잘못된 수식입니다.");
        }
      }
    });

    return webhookCallback(bot, "cloudflare-mod")(request);
  },
};