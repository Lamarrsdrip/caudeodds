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
