import { describe, it, expect } from "vitest";
import { SELF } from "cloudflare:test";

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

  it("serves static CSS/JS assets under /liecard/", async () => {
    const css = await SELF.fetch("https://play.yccmoe.com/liecard/styles.css");
    expect(css.status).toBe(200);
    expect(css.headers.get("content-type")).toContain("text/css");

    const js = await SELF.fetch("https://play.yccmoe.com/liecard/app.js");
    expect(js.status).toBe(200);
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
});
