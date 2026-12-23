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
});
