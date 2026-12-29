import { createHmac } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
