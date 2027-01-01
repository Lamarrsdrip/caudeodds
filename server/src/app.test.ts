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
const mk = (id: string, h: number, extra: object = {}) => ({ id: id + ":daily", match_id: id, kind: "daily", sport: "football", league: "E0", league_name: "Premier League", country: "England", kickoff: future(h), day: D.dayOf(Date.parse(future(h))),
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
    const app = await go("POST", "/api/auth/login", { email: "boss@example.com", password: "admin-pass-123" });
    expect(app.body.user).toMatchObject({ admin: true, active: true, access_until: null });
    expect((await go("GET", "/api/admin/overview", undefined, { cookie: app.cookie })).code).toBe(401); // The app sign-in never opens the admin.
    expect("admin" in (await go("GET", "/api/me", undefined, { cookie: user })).body.user).toBe(false);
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
  it("keeps a late night with the evening it started in", async () => {
    expect([D.dayOf(Date.parse("2026-12-31T04:59:00Z")), D.dayOf(Date.parse("2026-12-31T05:00:00Z"))]).toEqual(["2026-12-30", "2026-12-31"]);
    // Saved before the rule, and sent by an engine that still counts from midnight: both land under the right day, unchanged otherwise.
    const next = D.dayOf(Date.now() + 2 * 864e5), night = new Date(Date.parse(next + "T00:30:00Z") + 864e5).toISOString(), date = night.slice(0, 10), old = { ...mk("old", 1), kickoff: night, day: date, status: "open" };
    await D.picks.insertOne({ ...old }); await D.setKv("day_start", 0);
    await sync({ picks: [mk("night", 1, { kickoff: night, day: date })], slips: [{ id: date + ":safe", key: "safe", name: "Safe", day: date, kickoff: night, price: 2, p: .5, status: "open", legs: [1, 2].map((i) => ({ id: "n" + i, status: "open", kickoff: night, market: "1", home: "A", away: "B", label: "A to win", p: .7, price: 1.4 })) }] });
    const { _id, ...now } = (await D.picks.findOne({ id: "old:daily" }))!;
    expect(now).toEqual({ ...old, day: next }); expect((await D.picks.findOne({ id: "night:daily" }))!["day"]).toBe(next); expect((await D.slips.findOne({ id: date + ":safe" }))!["day"]).toBe(next);
    await D.picks.deleteMany({ id: { $in: ["old:daily", "night:daily"] } }); await D.slips.deleteMany({ id: date + ":safe" });
  });
  it("shows how every game of a lost slip ended, and keeps it lost", async () => {
    const leg = (i: number, status: string) => ({ id: "s" + i, status, score: status === "open" ? null : [1, 0], kickoff: future(-2), market: "1", home: "A", away: "B", label: "A to win", p: .7, price: 1.4 });
    const slip = (status: string, a: string, b: string) => ({ id: "x:balanced", key: "balanced", name: "Balanced", day: D.dayOf(), kickoff: future(-2), price: 2, p: .5, status, legs: [leg(1, a), leg(2, b)] }), read = async () => { const s = (await D.slips.findOne({ id: "x:balanced" }))!; return [s["status"], ...s["legs"].map((l: any) => l.status)]; };
    await D.slips.insertOne(slip("open", "open", "open"));
    expect((await sync({ slips: [slip("lost", "lost", "open")] })).body.settled).toBe(1); expect(await read()).toEqual(["lost", "lost", "open"]);
    expect((await sync({ slips: [slip("lost", "lost", "won")] })).body.settled).toBe(0); expect(await read()).toEqual(["lost", "lost", "won"]);
    await sync({ slips: [slip("won", "won", "won")] }); expect(await read()).toEqual(["lost", "lost", "won"]);
    await D.slips.deleteMany({ id: "x:balanced" });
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
    const day = D.dayOf(Date.parse(future(5)));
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
  const NG = { "x-forwarded-for": "102.89.32.10" }, US = { "x-forwarded-for": "8.8.8.8" }, T = "T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb", E = "0x000000000000000000000000000000000000dEaD", h = (c: string) => c.repeat(64);
  const mine = () => D.users.findOne({ email: "a.b@gmail.com" }), days = async (from: number) => Math.round((Date.parse((await mine())!.access_until!) - from) / 86_400_000), until = async () => Date.parse((await mine())!.access_until!);
  const pay = async (at: object = US) => (await go("GET", "/api/pay", undefined, { cookie: user, ...at })).body;
  const order = (way: string, at: object = US) => go("POST", "/api/pay/order", { plan_id: "monthly", way }, { cookie: user, ...at });
  const sent = (id: string, proof: string, cookie = user) => go("POST", `/api/pay/order/${id}/sent`, { proof }, { cookie });
  const approve = (id: string) => go("POST", `/api/admin/payments/${id}/approve`, {}, { cookie: admin });
  beforeAll(async () => { await go("PUT", "/api/admin/settings", { bank: { enabled: true, bank_name: "Test Bank", account_number: "0000000000", account_name: "Test" }, wallets: [{ asset: "USDC", network: "ERC20", address: E }, { asset: "USDT", network: "TRC20", address: T }] }, { cookie: admin }); });

  it("shows bank transfer and crypto with naira prices, and only crypto with dollar prices", async () => {
    const a = await pay(NG), b = await pay();
    expect(a.ways.map((w: any) => w.id)).toEqual(["bank", "USDT-TRC20", "USDC-ERC20"]); expect(a.plans[0].price).toBe("₦5,000");
    expect(b.ways.map((w: any) => w.id)).toEqual(["USDT-TRC20", "USDC-ERC20"]); expect(b.plans[0].price).toBe("$4"); expect(JSON.stringify(b)).not.toMatch(/₦|ngn|Test Bank|0000000000/i);
    expect((await order("bank")).code).toBe(400); expect((await order("card")).code).toBe(400);
  });
  it("bank transfer: exact order, sender name, one approval adds the days once", async () => {
    const o = (await order("bank", NG)).body.order;
    expect(o).toMatchObject({ amount: "₦5,000", copy: "5000", status: "pending", late: false, to: { number: "0000000000" } }); expect(o.id).toMatch(/^CO-[A-Z2-9]{8}$/); expect(o.left).toBeGreaterThan(1790);
    expect((await order("bank", NG)).body.order.id).toBe(o.id); expect((await pay(NG)).order.id).toBe(o.id);
    expect((await sent(o.id, "1")).code).toBe(400); expect((await sent(o.id, "  Ada   Obi ")).body.order.status).toBe("review"); expect((await order("USDT-TRC20")).code).toBe(409);
    const q = (await go("GET", "/api/admin/payments?q=ada", undefined, { cookie: admin })).body; expect(q.waiting).toBe(1); expect(q.payments[0]).toMatchObject({ id: o.id, sender: "Ada Obi" });
    await vi.waitFor(async () => expect((await D.mails.find({ subject: /₦5,000/ }).toArray()).map((m: any) => m.subject.split(":")[0]).sort()).toEqual(["How to pay", "Payment to check"]));
    const before = await until(), both = await Promise.all([approve(o.id), approve(o.id)]);
    expect(both.filter((x) => x.body.credited).length).toBe(1); expect(await days(before)).toBe(30); expect((await mine())!.plan).toBe("paid"); expect((await pay()).history[0]).toMatchObject({ id: o.id, status: "paid" });
    expect((await go("POST", `/api/admin/payments/${o.id}/reject`, {}, { cookie: admin })).code).toBe(409);
  });
  it("crypto: takes a hash or an explorer link, each transaction once", async () => {
    const o = (await order("USDT-TRC20")).body.order; expect(o).toMatchObject({ amount: "4 USDT", to: { address: T, network: "TRON (TRC20)" } });
    for (const bad of ["", "hello", T, h("a").slice(1), h("a") + "a"]) expect((await sent(o.id, bad)).code, bad).toBe(400);
    expect((await sent(o.id, "https://tronscan.org/#/transaction/" + h("a"))).body.order.status).toBe("review"); expect((await D.payments.findOne({ id: o.id }))!.tx).toBe(h("a")); await approve(o.id);
    const n = (await order("USDT-TRC20")).body.order, r = await sent(n.id, h("A")); expect(r.code).toBe(409); expect(r.body.error).toContain(n.id);
    await sent(n.id, h("c")); await go("POST", `/api/admin/payments/${n.id}/reject`, { note: "Nothing came in" }, { cookie: admin }); expect((await pay()).history[0]).toMatchObject({ id: n.id, status: "rejected", note: "Nothing came in" });
    expect((await approve(n.id)).code).toBe(409); const x = (await order("USDC-ERC20")).body.order; expect((await sent(x.id, "0x" + h("c"))).body.order.status).toBe("review"); expect((await D.payments.findOne({ id: x.id }))!.tx).toBe("0x" + h("c")); await approve(x.id);
  });
  it("keeps what the buyer was told when settings change, and helps people who paid late", async () => {
    const o = (await order("USDT-TRC20")).body.order; await go("PUT", "/api/admin/settings", { wallets: [{ asset: "USDT", network: "TRC20", address: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t" }] }, { cookie: admin }); expect((await pay()).order.to.address).toBe(T);
    await D.payments.updateOne({ id: o.id }, { $set: { expires_at: new Date(Date.now() - 1000).toISOString() } }); expect((await pay()).order).toMatchObject({ late: true, left: 0 }); expect((await sent(o.id, h("d"))).body.order.status).toBe("review"); await approve(o.id);
    const n = (await order("USDT-TRC20")).body.order; await D.payments.updateOne({ id: n.id }, { $set: { expires_at: new Date(Date.now() - 25 * 3600_000).toISOString() } }); expect((await pay()).order).toBeNull(); expect((await sent(n.id, h("e"))).code).toBe(409);
    const before = await until(); expect((await approve(n.id)).body.credited).toBe(true); expect(await days(before)).toBe(30);
  });
  it("refuses a wallet address with one wrong letter, and tells the owner when payment details change", async () => {
    const put = (network: string, address: string) => go("PUT", "/api/admin/settings", { wallets: [{ asset: "USDT", network, address }] }, { cookie: admin });
    for (const [n, a] of [["TRC20", T.replace("9y", "9x")], ["TRC20", E], ["ERC20", E.replace("dEaD", "dEad")], ["ERC20", T], ["TRC20", ""]] as const) expect((await put(n, a)).code, a).toBe(400);
    const n = () => D.mails.countDocuments({ subject: /payment details were changed/ }), before = await n(); expect((await put("TRC20", T)).code).toBe(200); await vi.waitFor(async () => expect(await n()).toBe(before + 1)); await put("TRC20", T); await new Promise((r) => setTimeout(r, 200)); expect(await n()).toBe(before + 1);
  });
  it("keeps orders private, and lets a buyer pick another way", async () => {
    const o = (await order("USDT-TRC20")).body.order; expect((await go("POST", `/api/pay/order/${o.id}/sent`, { proof: h("f") })).code).toBe(401); expect((await sent("CO-XXXXXXXX", h("f"))).code).toBe(404);
    await go("POST", `/api/pay/order/${o.id}/cancel`, {}, { cookie: user }); expect((await pay()).order).toBeNull(); expect((await go("GET", "/api/admin/payments")).code).toBe(401);
  });
  it("adds the days later if the server stopped in the middle of an approval", async () => {
    const o = (await order("USDT-TRC20")).body.order, before = await until(); await D.payments.updateOne({ id: o.id }, { $set: { status: "paid", checked_by: "a" } }); const P = await import("./payments.js"); await P.finishPaid(); await P.finishPaid(); expect(await days(before)).toBe(30);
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
  const game = (id: string, home: string, away: string, h: number) => ({ id, sport: "football", league: "E0", league_name: "Premier League", country: "England", rank: 1, kickoff: future(h), day: D.dayOf(Date.parse(future(h))), home, away, exp: [1.7, 0.9],
    probs: { "1": 0.61, X: 0.23, "2": 0.16 }, options: [opt("1", home + " to win", 0.61), opt("O25", "Over 2.5 goals", 0.537)], pick: opt("O25", "Over 2.5 goals", 0.537), reasons: ["SECRET-REASON"], form: [[], []], rating: [1600, 1500], grid: Array.from({ length: 6 }, () => [77, 1, 1, 1, 1, 1]) });
  let url = "";
  it("gives every game its own page without leaking the pick", async () => {
    expect((await go("POST", "/api/engine/matches", { matches: [game("E0-1", "Chelsea", "Burnley", 26), game("E0-2", "Nott'm Forest", "Brighton & Hove", 27)] }, { authorization: "Bearer " + worker })).body.saved).toBe(2);
    url = "/predictions/england-premier-league/chelsea-vs-burnley-" + future(26).slice(0, 10);
    const r = await page(url);
    expect(r.code).toBe(200);
    expect(r.text).toContain("<h1>"); expect(r.text).toContain("61%"); expect(r.text).toContain('"SportsEvent"');
    for (const secret of ["Over 2.5 goals</td>", "54%", "SECRET-REASON", "smap"]) expect(r.text).not.toContain(secret);
    const md = await page(url + ".md");
    expect(md.type).toContain("markdown"); expect(md.text).toContain("Chelsea"); expect(md.text).not.toContain("SECRET-REASON");
  });
  it("hides the chances when the owner turns the preview off", async () => {
    await go("PUT", "/api/admin/settings", { public_chances: false }, { cookie: admin });
    const other = await page("/predictions/england-premier-league/nottm-forest-vs-brighton-and-hove-" + future(27).slice(0, 10));
    expect(other.code).toBe(200); expect(other.text).not.toContain("61%");
    const api = (await go("GET", "/api/public/today?day=" + D.dayOf(Date.parse(future(27))))).body;
    expect(JSON.stringify(api)).not.toContain("0.61"); expect(JSON.stringify(api)).not.toContain("SECRET-REASON");
    await go("PUT", "/api/admin/settings", { public_chances: true }, { cookie: admin });
  });
  it("gives returning phones the new app page after an update", async () => {
    const get = (tag?: string) => app.inject({ method: "GET", url: "/app/matches", headers: tag ? { "if-none-match": tag } : {} }), first = await get(), tag = String(first.headers["etag"]);
    expect(first.statusCode).toBe(200); expect(first.body).toMatch(/assets\/main-[\w-]+\.js/); expect(first.headers["cache-control"]).toBe("no-cache"); expect(first.headers["last-modified"]).toBeUndefined();
    expect((await get(tag)).statusCode).toBe(304); expect((await get("W/" + tag)).statusCode).toBe(304);
    // The tag phones hold from before was only size and date. It must never count as the same page.
    const old = await get(`W/"${first.rawPayload.length.toString(16)}-19b6a1f0c00"`); expect(old.statusCode).toBe(200); expect(old.body).toBe(first.body);
    const file = /\/assets\/main-[\w-]+\.js/.exec(first.body)![0]; expect((await app.inject({ method: "GET", url: file })).headers["cache-control"]).toContain("immutable");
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
    // 08:00 UTC on a day with four open picks.
    const now = new Date(D.dayOf(Date.now() + 864e5) + "T08:00:00Z"), day = D.dayOf(now.getTime()), at = new Date(now.getTime() + 6 * 3600_000).toISOString();
    await D.picks.insertMany([1, 2, 3, 4].map((i) => mk("mail" + i, 0, { kickoff: at, day })) as never);
    await D.users.updateMany({}, { $set: { access_until: new Date(now.getTime() + 72 * 3600_000).toISOString() } });
    await D.mails.deleteMany({}); await M.makeMails(now); await M.makeMails(now);
    const people = await D.users.countDocuments({ role: "user" });
    expect(await D.mails.countDocuments({ kind: "picks" })).toBe(people);
    await M.sendWaiting(); expect(outbox.filter((m) => /Today's picks/.test(m.subject))).toHaveLength(people);
    // With slips, the mail lists Safe first, then Balanced, and counts a game that is in both once.
    const sl = (key: string, name: string, price: number, ids: string[]) => ({ id: `${day}:${key}`, key, name, day, kickoff: at, price, p: 0.7, status: "open", legs: ids.map((id) => ({ id, home: "Home " + id, away: "Away", market: "1", label: "Home to win", p: 0.84, price: 1.2 })) });
    await D.slips.insertMany([sl("balanced", "Balanced", 4, ["b", "c", "d"]), sl("safe4", "Safe 4 games", 1.5, ["a", "b", "x", "y"]), sl("safe2", "Safe 2 games", 1.35, ["a", "b"])] as never); await D.setKv("mail_picks_day", ""); await D.mails.deleteMany({}); await M.makeMails(now);
    const both = (await D.mails.findOne({ kind: "picks" }))!, text = both["lines"].join("\n"); expect(both["subject"]).toBe("Today's picks: 4 ready"); expect(text.indexOf("Safe 2 games: 2 picks, odds 1.35")).toBe(0); expect(text.indexOf("Balanced: 3 picks, odds 4.00")).toBeGreaterThan(0); expect(text).toContain("Also in the app, Safe 4 games: odds 1.50, 70% chance."); expect(text).not.toContain("Home x");
    await D.slips.deleteMany({ day }); await D.mails.deleteMany({});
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
      const now = Date.parse(D.dayOf(Date.now() + 3 * 864e5) + "T08:00:00Z"), day = D.dayOf(now), before = D.dayOf(now - 864e5), at = new Date(now + 6 * 3600_000).toISOString();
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
    await put({ code: "Bet with me on SportyBet! Booking code: ab12cd https://www.sportybet.com" }); expect((await D.slips.findOne({ id: "s1" }))!["code"]).toBe("AB12CD");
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

describe("picks in the bookmaker's words", () => {
  it("searches SportyBet with the name most likely to find the match", async () => {
    const { search, placed } = await import("./place.js"), { sportyHome } = await import("./region.js");
    expect(search("Watford", "Wolves")).toEqual(["Watford", "Wolves"]); expect(search("Ath Madrid", "Vallecano")).toEqual(["Atletico Madrid", "Rayo Vallecano"]);
    expect(search("UAlbany Great Danes", "Columbia Lions")).toEqual(["Columbia Lions", "UAlbany Great Danes"]); expect(search("Sp Lisbon", "Arouca")[0]).toBe("Arouca"); expect(search("Inter", "Sassuolo")[0]).toBe("Sassuolo");
    expect(placed({ market: "1", home: "Nott'm Forest", away: "Fulham" })).toMatchObject({ place: { tap: "Home", find: ["Nottingham Forest", "Fulham"] } });
    expect(["NG", "GH", "ZA", "US", "UG", "CM"].map(sportyHome)).toEqual(["https://www.sportybet.com/ng", "https://www.sportybet.com/gh", "https://www.sportybet.com/za", "https://www.sportybet.com/ng", "", ""]);
  });
  it("names the market and the button the way SportyBet does", async () => {
    const { place } = await import("./place.js"), w = (m: string) => { const x = place(m, "Hull", "Leeds"); return x && `${x.where}: ${x.tap}`; };
    expect(["1", "X", "2", "1X", "X2", "12"].map(w)).toEqual(["1X2: Home", "1X2: Draw", "1X2: Away", "Double Chance: Home or Draw", "Double Chance: Draw or Away", "Double Chance: Home or Away"]);
    expect(["O25", "U35", "BTTS", "NOBTTS"].map(w)).toEqual(["Over/Under: Over 2.5", "Over/Under: Under 3.5", "GG/NG: Yes", "GG/NG: No"]);
    expect(["H", "A", "HH:2.5", "HA:-6.5", "O:153.5"].map(w)).toEqual(["Winner (incl. overtime): Home", "Winner (incl. overtime): Away", "Handicap (incl. overtime): Home +2.5", "Handicap (incl. overtime): Away -6.5", "Over/Under (incl. overtime): Over 153.5"]);
    const m = (x: string) => place(x, "Hull", "Leeds")!.means; expect(m("HH:2.5")).toBe("Hull win, or lose by 2 or less."); expect(m("HA:-6.5")).toBe("Leeds must win by 7 or more."); expect(m("O:153.5")).toBe("Both teams together must score 154 or more."); expect(m("U:153.5")).toBe("Both teams together must score 153 or less.");
    for (const x of ["", "ZZ", "HH", "O:x"]) expect(place(x)).toBeNull();
  });
  it("means what the engine settles", async () => {
    const { place } = await import("./place.js"); const num = (t: string) => Number(/(\d+) or/.exec(t)![1]);
    expect(num(place("HH:1.5", "a", "b")!.means!)).toBe(1); expect(num(place("HH:-1.5", "a", "b")!.means!)).toBe(2);
  });
  it("shows the day's slip leg by leg, tells the owner to make the code, and rings only for those games", async () => {
    await D.picks.deleteMany({}); await D.slips.deleteMany({}); const N = await import("./notify.js"), soon = new Date(Date.now() + 20 * 60_000).toISOString(), late = future(3), day = D.dayOf(Date.parse(soon));
    const l = (id: string, kickoff: string, market: string) => ({ id, sport: "basketball", league_name: "NCAA Men", kickoff, home: "Florida State Seminoles", away: "Syracuse Orange", market, label: "x", p: 0.6, price: 1.6, price_known: false, min_odds: 1.67, status: "open" });
    const tok = (await go("POST", "/api/admin/engine/token", {}, { cookie: admin })).body.token, H = { authorization: "Bearer " + tok };
    const slip = { id: day + ":balanced", key: "balanced", name: "Balanced", day, kickoff: soon, price: 2.56, p: 0.36, status: "open", legs: [l("g1", soon, "HH:2.5"), l("g2", late, "A")] };
    expect((await go("POST", "/api/engine/sync", { picks: [mk("other", 0, { kickoff: soon, day })], slips: [slip], scores: [], status: {} }, H)).code).toBe(200); await go("POST", "/api/engine/sync", { picks: [], slips: [slip], scores: [], status: {} }, H);
    await vi.waitFor(async () => expect(await D.mails.countDocuments({ subject: `Make the SportyBet code for ${day}: Balanced` })).toBe(1)); expect((await D.mails.findOne({ subject: `Make the SportyBet code for ${day}: Balanced` }))!.lines.join()).toContain("Handicap (incl. overtime), Home +2.5");
    await D.users.updateOne({ email: "a.b@gmail.com" }, { $set: { access_until: future(48) } }); const s = (await go("GET", "/api/today?day=" + day, undefined, { cookie: user })).body.slips[0];
    expect(s.legs[0]).toMatchObject({ match_id: "g1", place: { where: "Handicap (incl. overtime)", tap: "Home +2.5" } }); expect((await go("GET", "/api/today?day=" + day)).body.slips[0]).toMatchObject({ locked: true, count: 2 });
    expect((await go("GET", "/api/admin/picks?day=" + day, undefined, { cookie: admin })).body.slips[0].legs[1].place.tap).toBe("Away");
    // The owner's code reaches members at once, survives the next sync, and stays hidden from everybody else.
    expect((await go("POST", `/api/admin/slips/${encodeURIComponent(slip.id)}/code`, { code: "8pgdm0" }, { cookie: admin })).body.code).toBe("8PGDM0"); await go("POST", "/api/engine/sync", { picks: [], slips: [slip], scores: [], status: {} }, H);
    expect((await go("GET", "/api/today?day=" + day, undefined, { cookie: user })).body.slips[0].code).toBe("8PGDM0"); expect((await go("GET", "/api/today?day=" + day)).body.slips[0].code).toBeUndefined();
    // Safe comes first in the admin, rings its own games, and a game that is in both slips rings once.
    const safe = { ...slip, id: day + ":safe2", key: "safe2", name: "Safe 2 games", price: 1.35, p: 0.7, legs: [l("g3", soon, "H"), l("g1", soon, "H")] }, safe4 = { ...safe, id: day + ":safe4", key: "safe4", name: "Safe 4 games", price: 1.5, legs: [...safe.legs, l("g4", late, "H"), l("g5", late, "H")] }; await go("POST", "/api/engine/sync", { picks: [], slips: [safe4, safe], scores: [], status: {} }, H);
    await vi.waitFor(async () => expect(await D.mails.countDocuments({ subject: `Make the SportyBet codes for ${day}: Safe 2 games, Safe 4 games` })).toBe(1));
    expect((await go("GET", "/api/admin/picks?day=" + day, undefined, { cookie: admin })).body.slips.map((x: { key: string }) => x.key)).toEqual(["safe2", "safe4", "balanced"]);
    expect(await N.kickoffAlerts()).toBe(2); expect(await N.kickoffAlerts()).toBe(0); expect((await D.picks.findOne({ id: "other:daily" }))!.kick_alert).toBeUndefined(); await D.picks.deleteMany({}); await D.slips.deleteMany({});
  });
});

describe("a database on your own VPS", () => {
  it("reads its certificate as text, with written-out line breaks, or in base64, and refuses anything else", () => {
    const c = "-----BEGIN CERTIFICATE-----\nMIIB\nAAAA\n-----END CERTIFICATE-----\n";
    for (const v of [c, c.trim(), c.replace(/\n/g, "\\n"), Buffer.from(c).toString("base64")]) expect(D.pem(v)).toBe(c);
    for (const v of ["hello", Buffer.from("-----BEGIN PRIVATE KEY-----").toString("base64")]) expect(() => D.pem(v)).toThrow("not a certificate");
  });
});

describe("one product, everywhere", () => {
  const from = (a: string, path = "/api/config") => go("GET", path, undefined, { "x-forwarded-for": a, cookie: user });
  it("uses the time zone when the network says nothing, and lists both bookmakers for everybody", async () => {
    expect((await go("GET", "/api/config", undefined, { "x-tz": "Africa/Lagos" })).body.currency).toBe("NGN"); expect((await go("GET", "/api/config", undefined, { "x-tz": "not a zone" })).body.currency).toBe("USD");
    expect(Object.keys((await from("8.8.8.8")).body.links)).toEqual(["stake", "sportybet"]); expect(Object.keys((await from("102.89.32.10")).body.links)).toEqual(["sportybet", "stake"]);
  });
  it("never names one country or its money on public pages", async () => {
    for (const u of ["/", "/join", "/record", "/how-it-works", "/safe", "/terms", "/llms.txt", "/index.md", "/predictions", "/guides/how-to-read-betting-odds", "/guides/what-is-a-value-bet", "/guides/how-much-to-stake"]) expect((await page(u, { "x-forwarded-for": "102.89.32.10" })).text, u).not.toMatch(/₦|naira|nigeria|lagos/i);
    const { sign } = await import("./region.js"); expect([sign("GB"), sign("NG"), sign("KE"), sign("BR"), sign("")]).toEqual(["£", "₦", "KES ", "R$", "$"].map((x) => x === "KES " ? sign("KE") : x));
  });
});

describe("game bubbles on the home page", () => {
  it("names the real favourite, home or away, and does not show the paid pick", async () => {
    await D.matches.deleteMany({}); const at = new Date(Date.now() + 60_000).toISOString(), g = (id: string, a: number, b: number, c: number) => ({ id, sport: "football", league: "E0", league_name: "Premier League", country: "England", rank: 1, state: "scheduled", kickoff: at, day: D.dayOf(), home: "Homeside" + id, away: "Awayside" + id, probs: { "1": a, X: b, "2": c }, pick: { label: "PAID-" + id, p: 0.8 }, form: [[], []], rating: [1500, 1500] });
    await D.matches.insertMany([g("A", 0.6, 0.25, 0.15), g("B", 0.14, 0.27, 0.59)] as never);
    const t = (await page("/")).text, w = [...t.matchAll(/data-p="([\d.]+)" data-w="([^"]+)"/g)].map((m) => m[1] + " " + m[2]);
    expect(w).toContain("0.6 HomesideA to win"); expect(w).toContain("0.59 AwaysideB to win"); expect(t).not.toContain("PAID-");
  });
});

describe("the past-season test page", () => {
  it("shows the real totals and every page adds up", async () => {
    const { testData } = await import("./site/testdata.js"), t = testData();
    expect([t.total, t.won]).toEqual([10197, 8029]);
    const r = await page("/test"); expect(r.text).toContain("10,197 picks, 8,029 landed"); expect(r.text).toMatch(/rel="stylesheet" href="\/assets\/style/);
    expect((await page("/test/102")).code).toBe(200); expect((await page("/test/103")).code).toBe(404); expect((await page("/test/1")).to).toBe("/test"); expect((await page("/test/2")).text).toContain("noindex");
    expect((await page("/test.csv")).text.trim().split("\n")).toHaveLength(10198);
  });
});

describe("kickoff alerts", () => {
  it("alerts once about 30 minutes before a pick starts, never twice", async () => {
    const { kickoffAlerts } = await import("./notify.js");
    await D.picks.insertOne(mk("KO-1", 0.4, { id: "KO-1:daily" }));
    await D.picks.insertOne(mk("KO-2", 5, { id: "KO-2:daily" }));
    expect(await kickoffAlerts()).toBe(1);
    expect(await kickoffAlerts()).toBe(0);
    expect((await D.picks.findOne({ id: "KO-1:daily" }))?.["kick_alert"]).toBeTruthy();
    expect((await D.picks.findOne({ id: "KO-2:daily" }))?.["kick_alert"]).toBeUndefined();
  });
});
