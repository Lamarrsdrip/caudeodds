import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const outbox: { to: string; subject: string; text: string; headers?: Record<string, string> }[] = [];
let mailDown = false;
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (m: never) => { if (mailDown) throw new Error("mail server is down"); outbox.push(m); } }) } }));

process.env["ENVIRONMENT"] = "test";
process.env["DB_NAME"] = "claudeodds_test_" + process.pid;
process.env["ADMIN_EMAIL"] = "boss@example.com";
process.env["ADMIN_PASSWORD"] = "admin-pass-123";
const { build, seedAdmin } = await import("./index.js");
const D = await import("./db.js");
const pay = await import("./payments.js");
let app: FastifyInstance, admin = "", worker = "", user = "";
const future = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();
const jar = (r: { cookies: { name: string; value: string }[] }) => r.cookies.map((c) => `${c.name}=${c.value}`).join("; ");
let hop = 0;
const page = async (url: string, headers: Record<string, string> = {}) => { const r = await app.inject({ method: "GET", url, headers }); return { code: r.statusCode, text: r.body, type: String(r.headers["content-type"]), to: r.headers.location }; };
const go = async (method: "GET" | "POST" | "PUT" | "DELETE" | "PATCH", url: string, body?: object, headers: Record<string, string> = {}) => {
  const r = await app.inject({ method, url, ...(body ? { payload: body } : {}), headers: { "x-forwarded-for": "10.0.0." + (hop++ % 250), ...headers } });
  return { code: r.statusCode, body: r.json() as any, cookie: jar(r as any) };
};
const mk = (id: string, h: number, extra: object = {}) => ({ id: id + ":daily", match_id: id, kind: "daily", sport: "football", league: "E0", league_name: "Premier League", country: "England", kickoff: future(h), day: D.lagosDay(Date.parse(future(h))),
  home: "Arsenal", away: "Leeds", market: "1", label: "Arsenal to win", p: 0.74, fair: 1.35, min_odds: 1.38, price: 1.4, price_known: true, tier: "strong", status: "open", published_at: new Date().toISOString(), reasons: ["x"], ...extra });
const sync = (b: object) => go("POST", "/api/engine/sync", { picks: [], slips: [], scores: [], status: { version: "t" }, ...b }, { authorization: "Bearer " + worker });

beforeAll(async () => { await D.connect(); await seedAdmin(); app = await build(); });
afterAll(async () => { await D.db.dropDatabase(); await app.close(); await D.close(); });

describe("accounts and trial", () => {
  it("gives 3 free days once per person", async () => {
    const r = await go("POST", "/api/auth/register", { email: "a.b@gmail.com", password: "password1", name: "Ada", adult: true, device: "phone-1" });
    expect(r.code).toBe(200); expect(r.body.trial).toBe(3); expect(r.body.user.active).toBe(true); user = r.cookie;
    const again = await go("POST", "/api/auth/register", { email: "ab+2@gmail.com", password: "password1", name: "Ada", adult: true });
    expect(again.body.trial).toBe(0); expect(again.body.user.active).toBe(false);
    const phone = await go("POST", "/api/auth/register", { email: "other@x.com", password: "password1", name: "Bo", adult: true, device: "phone-1" });
    expect(phone.body.trial).toBe(0);
    expect((await go("POST", "/api/auth/register", { email: "kid@x.com", password: "password1", name: "K", adult: false })).code).toBe(400);
  });
  it("rejects a wrong password and keeps admin separate", async () => {
    expect((await go("POST", "/api/auth/login", { email: "a.b@gmail.com", password: "nope" })).code).toBe(401);
    expect((await go("GET", "/api/admin/overview", undefined, { cookie: user })).code).toBe(401);
    const r = await go("POST", "/api/admin/login", { email: "boss@example.com", password: "admin-pass-123" });
    expect(r.code).toBe(200); admin = r.cookie;
    expect((await go("GET", "/api/admin/overview", undefined, { cookie: admin })).body.users.total).toBe(3);
  });
});

describe("engine record cannot be faked", () => {
  it("needs the worker token", async () => {
    expect((await go("GET", "/api/engine/commands")).code).toBe(401);
    worker = (await go("POST", "/api/admin/engine/token", {}, { cookie: admin })).body.token;
    expect((await go("GET", "/api/engine/commands", undefined, { authorization: "Bearer " + worker })).code).toBe(200);
  });
  it("locks a published pick and refuses late ones", async () => {
    expect((await sync({ picks: [mk("m1", 3), mk("m2", 4), mk("late", -1)] })).body.new_picks).toBe(2);
    await sync({ picks: [mk("m1", 3, { p: 0.95, label: "Changed" })] });
    expect((await D.picks.findOne({ id: "m1:daily" }))!["p"]).toBe(0.74);
    expect(await D.picks.countDocuments({ id: "late:daily" })).toBe(0);
    await sync({ picks: [mk("m1", 3, { status: "won" })] });
    expect((await D.picks.findOne({ id: "m1:daily" }))!["status"]).toBe("open");
  });
  it("settles after kick-off, once", async () => {
    await D.picks.updateOne({ id: "m1:daily" }, { $set: { kickoff: future(-2) } });
    expect((await sync({ picks: [mk("m1", -2, { status: "won", score: [2, 0] })] })).body.settled).toBe(1);
    expect((await sync({ picks: [mk("m1", -2, { status: "lost", score: [0, 2] })] })).body.settled).toBe(0);
    const r = await go("GET", "/api/record");
    expect(r.body.all.daily).toMatchObject({ n: 1, won: 1, units: 0.4 });
  });
});

describe("paywall", () => {
  it("never leaks a locked pick", async () => {
    await sync({ picks: [mk("m3", 5), mk("m4", 5)] });
    const day = D.lagosDay(Date.parse(future(5)));
    const out = (await go("GET", "/api/today?day=" + day)).body.daily.filter((p: any) => p.locked);
    expect(out.length).toBeGreaterThan(0);
    for (const p of out) for (const k of ["label", "market", "home", "away", "p", "reasons"]) expect(p[k]).toBeUndefined();
    expect((await go("GET", "/api/today?day=" + day, undefined, { cookie: user })).body.daily.every((p: any) => !p.locked)).toBe(true);
    expect((await go("GET", "/api/match/x")).code).toBe(401);
  });
  it("answers chat from the engine when no AI key is set", async () => {
    const r = await go("POST", "/api/chat", { text: "best picks today?" }, { cookie: user });
    expect(r.code).toBe(200); expect(r.body.reply).toContain("Arsenal"); expect(r.body.left).toBe(14);
    expect((await go("POST", "/api/chat", { text: "I want to borrow money and win it back" }, { cookie: user })).body.reply).toContain("pause");
  });
});

describe("payments", () => {
  it("bank transfer: admin approves, days are added once", async () => {
    await go("PUT", "/api/admin/settings", { bank: { enabled: true, bank_name: "Test Bank", account_number: "0000000000", account_name: "Test" } }, { cookie: admin });
    const r = await go("POST", "/api/pay/manual", { plan_id: "monthly", method: "bank", sender: "Ada", reference: "REF-1" }, { cookie: user });
    expect(r.body.status).toBe("review");
    expect((await go("POST", "/api/pay/manual", { plan_id: "monthly", method: "bank", sender: "Ada", reference: "REF-2" }, { cookie: user })).code).toBe(409);
    const before = Date.parse((await D.users.findOne({ email: "a.b@gmail.com" }))!.access_until!);
    const both = await Promise.all([1, 2].map(() => go("POST", `/api/admin/payments/${r.body.id}/approve`, {}, { cookie: admin })));
    expect(both.filter((x) => x.body.credited).length).toBe(1);
    const u = (await D.users.findOne({ email: "a.b@gmail.com" }))!;
    expect(Math.round((Date.parse(u.access_until!) - before) / 86_400_000)).toBe(30); expect(u.plan).toBe("paid");
  });
  it("checks Bachs signatures", () => {
    const raw = Buffer.from("{}"), t = String(Math.floor(Date.now() / 1000)), sig = createHmac("sha256", "s").update(t + ".").update(raw).digest("hex");
    expect(pay.webhookOk(raw, { "x-bachs-signature-v2": `t=${t},v1=${sig}` }, "s")).toBe(true);
    expect(pay.webhookOk(raw, { "x-bachs-signature-v2": `t=${t},v1=${sig}` }, "other")).toBe(false);
    expect(pay.webhookOk(raw, { "x-bachs-timestamp": "1", "x-bachs-signature": sig }, "s")).toBe(false);
    expect(pay.cents("4.00")).toBe(400); expect(pay.cents("4.001")).toBe(-1);
  });
  it("stores API keys encrypted", async () => {
    await go("PUT", "/api/admin/secrets/openai", { value: "sk-secret-value" }, { cookie: admin });
    expect(JSON.stringify(await D.kv.find().toArray())).not.toContain("sk-secret-value");
    const s = await go("GET", "/api/admin/settings", undefined, { cookie: admin });
    expect(s.body.secrets.openai).toBe(true); expect(JSON.stringify(s.body)).not.toContain("sk-secret-value");
  });
});

describe("my bets", () => {
  it("follows the pick result", async () => {
    await sync({ picks: [mk("m9", 2)] });
    expect((await go("POST", "/api/bets", { ref: "m9:daily", odds: 1.5, stake: 1000 }, { cookie: user })).code).toBe(200);
    await D.picks.updateOne({ id: "m9:daily" }, { $set: { kickoff: future(-2) } });
    await sync({ picks: [mk("m9", -2, { status: "won", score: [1, 0] })] });
    expect((await go("GET", "/api/bets", undefined, { cookie: user })).body.stats.profit).toBe(500);
  });
});

describe("public pages for search and AI", () => {
  const opt = (market: string, label: string, p: number) => ({ market, label, p, fair: 1 / p, min_odds: 1.5, price: 1.5, price_known: false, score: p });
  const game = (id: string, home: string, away: string, h: number) => ({ id, sport: "football", league: "E0", league_name: "Premier League", country: "England", rank: 1, kickoff: future(h), day: D.lagosDay(Date.parse(future(h))), home, away, exp: [1.7, 0.9],
    probs: { "1": 0.61, X: 0.23, "2": 0.16 }, options: [opt("1", home + " to win", 0.61), opt("O25", "Over 2.5 goals", 0.537)], pick: opt("O25", "Over 2.5 goals", 0.537), reasons: ["SECRET-REASON"], form: [[], []], rating: [1600, 1500], grid: Array.from({ length: 6 }, () => [77, 1, 1, 1, 1, 1]) });
  let url = "";
  it("gives every game its own page without leaking the pick", async () => {
    expect((await go("POST", "/api/engine/matches", { matches: [game("E0-1", "Chelsea", "Burnley", 26), game("E0-2", "Nott'm Forest", "Brighton & Hove", 27)] }, { authorization: "Bearer " + worker })).body.saved).toBe(2);
    url = "/predictions/england-premier-league/chelsea-vs-burnley-" + D.lagosDay(Date.parse(future(26)));
    const r = await page(url);
    expect(r.code).toBe(200);
    expect(r.text).toContain("<h1>"); expect(r.text).toContain("61%"); expect(r.text).toContain('"SportsEvent"');
    for (const secret of ["Over 2.5 goals</td>", "54%", "SECRET-REASON", "smap"]) expect(r.text).not.toContain(secret);
    const md = await page(url + ".md");
    expect(md.type).toContain("markdown"); expect(md.text).toContain("Chelsea"); expect(md.text).not.toContain("SECRET-REASON");
  });
  it("hides the chances when the owner turns the preview off", async () => {
    await go("PUT", "/api/admin/settings", { public_chances: false }, { cookie: admin });
    const other = await page("/predictions/england-premier-league/nottm-forest-vs-brighton-and-hove-" + D.lagosDay(Date.parse(future(27))));
    expect(other.code).toBe(200); expect(other.text).not.toContain("61%");
    const api = (await go("GET", "/api/public/today?day=" + D.lagosDay(Date.parse(future(27))))).body;
    expect(JSON.stringify(api)).not.toContain("0.61"); expect(JSON.stringify(api)).not.toContain("SECRET-REASON");
    await go("PUT", "/api/admin/settings", { public_chances: true }, { cookie: admin });
  });
  it("answers real 404s, one address per page, and lists pages in the sitemap", async () => {
    expect((await page("/nothing-here")).code).toBe(404); expect((await page("/predictions/moon-league")).code).toBe(404); expect((await page("/%E0%A4%A")).code).toBeGreaterThanOrEqual(400);
    expect((await page("/stats/")).to).toBe("/stats"); expect((await page("//evil.example/")).to ?? "/").toMatch(/^\/(?!\/)/); expect((await page("/predictions/today")).to).toBe("/predictions");
    const map = (await page("/sitemap.xml")).text;
    expect(map).toContain(url); expect(map).toContain("/guides/what-is-a-value-bet"); expect(map).not.toContain("/app");
    expect((await page("/robots.txt")).text).toContain("Sitemap:"); expect((await page("/llms.txt")).text).toContain("## Key facts");
    for (const u of ["/", "/predictions", "/stats", "/record", "/markets/over-2-5-goals", "/guides/why-accumulators-lose", "/predictions/nba"]) { const r = await page(u); expect(r.code).toBe(200); expect(r.text.match(/<h1/g)?.length).toBe(1); JSON.parse(/ld\+json">(.*?)<\/script>/.exec(r.text)![1]!); }
    expect((await page("/og/default.png")).type).toBe("image/png");
  });
  it("works as a read-only AI connector", async () => {
    const rpc = (method: string, params?: object) => go("POST", "/mcp", { jsonrpc: "2.0", id: 1, method, params });
    expect((await rpc("initialize", { protocolVersion: "2025-06-18" })).body.result.serverInfo.name).toBe("claudeodds");
    expect((await rpc("tools/list")).body.result.tools.length).toBe(5);
    const f = (await rpc("tools/call", { name: "find_match", arguments: { team: "Chelsea" } })).body.result.content[0].text;
    expect(f).toContain("0.61"); expect(f).not.toContain("SECRET-REASON"); expect(f).not.toContain("0.537");
    expect(JSON.parse((await rpc("tools/call", { name: "check_odds", arguments: { odds: [2.1, 3.4, 3.6] } })).body.result.content[0].text).bookmaker_cut).toBeCloseTo(0.0481, 3);
    expect((await rpc("tools/call", { name: "check_odds", arguments: { odds: [0] } })).body.result.isError).toBe(true);
    expect((await rpc("nope")).body.error.code).toBe(-32601);
  });
  it("accepts a pasted Google tag and refuses anything else", async () => {
    expect((await go("PUT", "/api/admin/seo", { google: '<meta name="google-site-verification" content="abc_123-X" />', bing: "" }, { cookie: admin })).code).toBe(200);
    expect((await page("/safe")).text).toContain('content="abc_123-X"');
    expect((await go("PUT", "/api/admin/seo", { google: '"><script>', bing: "" }, { cookie: admin })).code).toBe(400);
  });
});

describe("emails", () => {
  it("sends newsletters once, only to people who want them, with a working stop link", async () => {
    const M = await import("./mail.js");
    await go("PUT", "/api/admin/settings", { smtp_email: "hi@example.com" }, { cookie: admin }); await go("PUT", "/api/admin/secrets/smtp_password", { value: "x" }, { cookie: admin });
    // 09:00 in Lagos on a day with four open picks.
    const now = new Date(D.lagosDay(Date.now() + 864e5) + "T08:00:00Z"), day = D.lagosDay(now.getTime()), at = new Date(now.getTime() + 6 * 3600_000).toISOString();
    await D.picks.insertMany([1, 2, 3, 4].map((i) => mk("mail" + i, 0, { kickoff: at, day })) as never);
    await D.users.updateMany({}, { $set: { access_until: new Date(now.getTime() + 72 * 3600_000).toISOString() } });
    await D.mails.deleteMany({}); await M.makeMails(now); await M.makeMails(now);
    const people = await D.users.countDocuments({ role: "user" });
    expect(await D.mails.countDocuments({ kind: "picks" })).toBe(people);
    await M.sendWaiting(); expect(outbox.filter((m) => /Today's picks/.test(m.subject))).toHaveLength(people);
    const u = (await D.users.findOne({ email: "a.b@gmail.com" }))!, link = new URL(M.stopLink(u.id));
    expect(outbox.find((m) => m.to === u.email)!.headers!["List-Unsubscribe"]).toContain(link.search);
    await page(link.pathname + link.search); expect((await D.users.findOne({ id: u.id }))!.notify?.mail_picks).not.toBe(false); // opening the page alone changes nothing
    const press = (q: string) => app.inject({ method: "POST", url: "/unsubscribe" + q, payload: "List-Unsubscribe=One-Click", headers: { "content-type": "application/x-www-form-urlencoded" } });
    expect((await press("?u=" + u.id + "&t=wrong")).statusCode).toBe(400); expect((await press(link.search)).statusCode).toBe(200);
    expect((await D.users.findOne({ id: u.id }))!.notify).toMatchObject({ mail_picks: false, mail_week: false });
  });
  it("tries again when the mail server is down, then sends one copy", async () => {
    const M = await import("./mail.js"); mailDown = true; outbox.length = 0;
    await M.queueMail("t1", { kind: "account", to: "a@x.com", subject: "One", lines: ["x"] }); await M.sendWaiting(); expect(outbox).toHaveLength(0);
    mailDown = false; await D.mails.updateOne({ key: "t1" }, { $unset: { next: "" } }); await M.queueMail("t1", { kind: "account", to: "a@x.com", subject: "One", lines: ["x"] }); await M.sendWaiting(); await M.sendWaiting();
    expect(outbox.filter((m) => m.subject === "One")).toHaveLength(1);
  });
  it("keeps the last 40 of the day for account mail", async () => {
    const M = await import("./mail.js"); outbox.length = 0;
    await D.setKv("mail_used", { day: new Date().toISOString().slice(0, 10), n: 365 });
    await M.queueMail("n1", { kind: "picks", to: "a@x.com", subject: "News", lines: ["x"] }); await M.queueMail("n2", { kind: "account", to: "a@x.com", subject: "Code", lines: ["x"] }); await M.sendWaiting();
    expect(outbox.map((m) => m.subject)).toEqual(["Code"]);
  });
});

describe("X and Telegram", () => {
  it("posts the free pick and the results once, and never a paid pick", async () => {
    const S = await import("./social.js"), sent: { url: string; text: string }[] = [], real = globalThis.fetch; let reply = { ok: true, result: { message_id: 7 } } as object, broken = false;
    globalThis.fetch = (async (url: string, o: { body: FormData }) => { if (broken) throw new Error("timeout at " + url); sent.push({ url, text: String(o.body.get("caption") ?? o.body.get("text")) }); return new Response(JSON.stringify(reply)); }) as never;
    try {
      await go("PUT", "/api/admin/secrets/telegram_token", { value: "123456789:" + "A".repeat(35) }, { cookie: admin }); await go("PUT", "/api/admin/settings", { telegram_chat: "@mychannel" }, { cookie: admin });
      const now = Date.parse(D.lagosDay(Date.now() + 3 * 864e5) + "T08:00:00Z"), day = D.lagosDay(now), before = D.lagosDay(now - 864e5), at = new Date(now + 6 * 3600_000).toISOString();
      await D.picks.insertMany([mk("free", 0, { id: "free:daily", kickoff: at, day, p: 0.9, home: "Freeside", label: "Freeside to win", price: 1.3 }), ...[1, 2, 3].map((i) => mk("paid" + i, 0, { kickoff: at, day, p: 0.76, home: "Paidside", label: "Paidside to win" })), ...[1, 2, 3, 4].map((i) => mk("old" + i, 0, { day: before, status: i < 4 ? "won" : "lost" }))] as never);
      await S.makePosts(now); await S.sendPosts(); await S.makePosts(now); await S.sendPosts();
      expect(sent).toHaveLength(2); const all = sent.map((x) => x.text).join("\n");
      expect(all).toContain("Yesterday 3 of 4 picks landed"); expect(all.match(/Free pick today/g)).toHaveLength(1);
      const shown = ["Freeside", "Paidside"].filter((n) => all.includes(n)); expect(shown).toHaveLength(1); // only the one pick everybody can already see
      broken = true; await D.posts.insertOne({ key: "cut", channel: "telegram", kind: "free", day, text: "x", ref: "none", status: "waiting", tries: 0, at: new Date().toISOString() } as never); await S.sendPosts();
      const p = (await D.posts.findOne({ key: "cut" }))!; expect(p["status"]).toBe("unsure"); expect(JSON.stringify(p)).not.toContain("123456789");
    } finally { globalThis.fetch = real; }
  });
  it("refuses an X answer it did not ask for", async () => { expect((await page("/api/x/callback?state=made-up&code=abc")).to).toMatch(/error=/); });
});

describe("betting links and the phone app", () => {
  it("knows only SportyBet and Stake", async () => {
    const c = (await go("GET", "/api/config")).body; expect(Object.keys(c.links).sort()).toEqual(["sportybet", "stake"]);
    expect((await go("PATCH", "/api/me", { bookmaker: "bet9ja" }, { cookie: user })).code).toBe(400);
    expect((await go("PATCH", "/api/me", { bookmaker: "sportybet" }, { cookie: user })).body.user.bookmaker).toBe("sportybet");
  });
  it("takes a code or a whole share link, and only a real Stake address", async () => {
    await D.slips.insertOne({ id: "s1", status: "open", day: "2026-01-01", kickoff: future(3), legs: [] } as never);
    const put = (b: object) => go("POST", "/api/admin/slips/s1/code", b, { cookie: admin });
    await put({ code: "https://sportybet.com/?shareCode=8pgdm0" }); expect((await D.slips.findOne({ id: "s1" }))!["code"]).toBe("8PGDM0");
    expect((await put({ code: "", stake: "https://stake.com/sports/home?iid=1" })).code).toBe(200);
    for (const bad of ["https://stake.evil.com/x", "https://notstake.com/", "javascript:alert(1)"]) expect((await put({ code: "", stake: bad })).code).toBe(400);
  });
  it("gives the phone app a token, and never gives one to a web page", async () => {
    const b = { email: "a.b@gmail.com", password: "password1" };
    expect((await go("POST", "/api/auth/login", b)).body.token).toBeUndefined();
    expect((await go("POST", "/api/auth/login", b, { "x-client": "app", origin: "http://localhost:8000" })).body.token).toBeUndefined();
    const t = (await go("POST", "/api/auth/login", b, { "x-client": "app" })).body.token, h = { authorization: "Bearer " + t };
    expect((await go("GET", "/api/me", undefined, h)).body.user.email).toBe(b.email); expect((await go("GET", "/api/admin/overview", undefined, h)).code).toBe(401);
    expect((await go("POST", "/api/device", { token: "ExponentPushToken[abcdefghijklmnop]", platform: "ios" }, h)).code).toBe(200);
  });
});

describe("the 10,475-pick test page", () => {
  it("shows the real totals and every page adds up", async () => {
    const { testData } = await import("./site/testdata.js"), t = testData();
    expect([t.total, t.won]).toEqual([10475, 8267]);
    const r = await page("/test"); expect(r.text).toContain("10,475 picks, 8,267 landed"); expect(r.text).toMatch(/rel="stylesheet" href="\/assets\/style/);
    expect((await page("/test/105")).code).toBe(200); expect((await page("/test/106")).code).toBe(404); expect((await page("/test/1")).to).toBe("/test"); expect((await page("/test/2")).text).toContain("noindex");
    expect((await page("/test.csv")).text.trim().split("\n")).toHaveLength(10476);
  });
});
