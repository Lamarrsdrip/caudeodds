import type { FastifyInstance } from "fastify";
import { placed } from "../place.js";
import { z } from "zod";
import { AI_MODELS, call } from "../ai.js";
import { check, endSession, hash, HttpError, ip, limit, mustAdmin, sha, startSession, token } from "../auth.js";
import { audit, bets, chats, getKv, dayOf, log, mails, matches, nowIso, payments, picks, posts, pushSubs, setKv, slipOrder, slips, users } from "../db.js";
import { sendIndexNow, urls, visitReport } from "../site/discover.js";
import { env } from "../env.js";
import { queueQuietly } from "../mail.js";
import { connected, disconnectX, startX, testPost, X_BACK } from "../social.js";
import { push, sendEmail } from "../notify.js";
import { fulfil, reject } from "../payments.js";
import { record } from "../record.js";
import { SITE } from "../site/kit.js";
import { getSecret, getSettings, saveSettings, SECRETS, secretState, setSecret, settingsSchema } from "../settings.js";

const id = (r: { params: unknown }) => String((r.params as { id: string }).id);
export async function adminRoutes(app: FastifyInstance) {
  app.post("/api/admin/login", async (req, reply) => {
    const b = z.object({ email: z.string().trim().toLowerCase().max(200), password: z.string().max(200) }).parse(req.body);
    limit("adm:" + ip(req), 8, 900); limit("adm:" + b.email, 8, 900);
    const u = await users.findOne({ email: b.email, role: "admin" });
    if (!u || !(await check(b.password, u.password_hash))) throw new HttpError(401, "Email or password is not right");
    startSession(reply, u, "admin");
    await log(u.email, "admin.login", { ip: ip(req) });
    return { admin: { email: u.email } };
  });
  app.post("/api/admin/logout", async (_r, reply) => { endSession(reply, "admin"); return { ok: true }; });

  await app.register(async (a) => {
    a.addHook("onRequest", async (req) => { (req as unknown as { who: string }).who = (await mustAdmin(req)).email; });
    const who = (r: unknown) => (r as { who: string }).who;
    a.get("/api/admin/me", async (r) => ({ admin: { email: who(r) } }));

    a.get("/api/admin/overview", async () => {
      const now = nowIso(), day = dayOf(), month = new Date(Date.now() - 30 * 86_400_000).toISOString(), week = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const [total, newWeek, trial, paid, review, income, rec, today, seen, status, subs, asked] = await Promise.all([
        users.countDocuments({ role: "user" }), users.countDocuments({ role: "user", created_at: { $gte: week } }), users.countDocuments({ plan: "trial", access_until: { $gt: now } }), users.countDocuments({ plan: "paid", access_until: { $gt: now } }),
        payments.countDocuments({ status: "review" }), payments.aggregate([{ $match: { status: "paid", updated_at: { $gte: month } } }, { $group: { _id: "$currency", sum: { $sum: "$amount" }, n: { $sum: 1 } } }]).toArray(),
        record(30), picks.countDocuments({ day, kind: "daily" }), getKv<string | null>("engine_seen", null), getKv<Record<string, unknown>>("engine_status", {}), pushSubs.countDocuments(), chats.countDocuments({ role: "user", at: { $gte: week } }),
      ]);
      return { users: { total, new_week: newWeek, trial, paid }, review, income: Object.fromEntries(income.map((i) => [i["_id"], { sum: i["sum"], n: i["n"] }])), record: rec, today, engine: { seen, online: !!seen && Date.now() - Date.parse(seen) < 300_000, last_error: status["last_error"] ?? null }, subs, asked };
    });
    a.get("/api/admin/users", async (r) => {
      const q = z.object({ q: z.string().max(100).default(""), filter: z.enum(["all", "trial", "paid", "expired"]).default("all"), page: z.coerce.number().int().min(0).default(0) }).parse(r.query), now = nowIso();
      const safe = q.q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const f = { role: "user" as const, ...(safe ? { $or: [{ email: { $regex: safe, $options: "i" } }, { name: { $regex: safe, $options: "i" } }] } : {}),
        ...(q.filter === "expired" ? { access_until: { $not: { $gt: now } } } : q.filter === "all" ? {} : { plan: q.filter, access_until: { $gt: now } }) };
      return { total: await users.countDocuments(f), users: await users.find(f, { projection: { _id: 0, password_hash: 0, reset: 0, credited: 0, email_key: 0, device: 0, session: 0 } }).sort({ created_at: -1 }).skip(q.page * 40).limit(40).toArray() };
    });
    a.post("/api/admin/users/:id/days", async (r) => {
      const { days } = z.object({ days: z.number().int().min(-3660).max(3660) }).parse(r.body), u = await users.findOne({ id: id(r), role: "user" });
      if (!u) throw new HttpError(404, "User not found");
      const from = Math.max(Date.now(), Date.parse(u.access_until ?? "") || 0), until = new Date(from + days * 86_400_000).toISOString();
      await users.updateOne({ id: u.id }, { $set: { access_until: until, ...(u.plan === "none" ? { plan: "trial" as const } : {}) } });
      await log(who(r), "user.days", { email: u.email, days, until });
      return { access_until: until };
    });
    a.post("/api/admin/users/:id/disable", async (r) => {
      const { disabled } = z.object({ disabled: z.boolean() }).parse(r.body);
      const u = await users.findOneAndUpdate({ id: id(r), role: "user" }, { $set: { disabled } });
      if (!u) throw new HttpError(404, "User not found");
      await log(who(r), disabled ? "user.disable" : "user.enable", { email: u.email });
      return { ok: true };
    });

    // Anything not closed by you can be approved, even when the buyer paid and forgot to tell us.
    const GROUP = { review: ["review"], open: ["pending", "expired", "cancelled"], paid: ["paid"], rejected: ["rejected"] };
    a.get("/api/admin/payments", async (r) => {
      const { status, q } = z.object({ status: z.enum(["review", "open", "paid", "rejected"]).default("review"), q: z.string().trim().max(120).default("") }).parse(r.query), safe = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const f = { status: { $in: GROUP[status] as never[] }, ...(safe ? { $or: ["id", "email", "sender", "tx"].map((k) => ({ [k]: { $regex: safe, $options: "i" } })) } : {}) };
      return { payments: await payments.find(f, { projection: { _id: 0 } }).sort(status === "review" ? { submitted_at: 1 } : { created_at: -1 }).limit(200).toArray(), waiting: await payments.countDocuments({ status: "review" }) };
    });
    a.post("/api/admin/payments/:id/approve", async (r) => ({ credited: await fulfil(id(r), who(r)) }));
    a.post("/api/admin/payments/:id/reject", async (r) => { await reject(id(r), z.object({ note: z.string().trim().max(300).default("") }).parse(r.body ?? {}).note, who(r)); return { ok: true }; });

    a.get("/api/admin/picks", async (r) => {
      const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).catch(dayOf()).parse((r.query as { day?: string }).day);
      return { day: d, picks: await picks.find({ day: d }, { projection: { _id: 0 } }).sort({ kind: 1, p: -1 }).toArray(), slips: (await slips.find({ day: d }, { projection: { _id: 0 } }).toArray()).sort(slipOrder).map((s) => ({ ...s, legs: s["legs"].map((l: Record<string, unknown>) => placed(l)) })), matches: await matches.countDocuments({ day: d }) };
    });
    a.post("/api/admin/slips/:id/code", async (r) => {
      // Accept what people really copy: the code, or the whole share link.
      const b = z.object({ code: z.string().trim().max(300).transform((s) => (/shareCode=([A-Za-z0-9]+)/.exec(s)?.[1] ?? /[Cc][Oo][Dd][Ee]\W{1,4}((?=[A-Za-z]*\d)[A-Za-z0-9]{5,10}|[A-Z0-9]{5,10})\b/.exec(s)?.[1] ?? s).toUpperCase()).pipe(z.string().regex(/^[A-Z0-9]{0,16}$/, "A SportyBet code has letters and numbers only")),
        stake: z.string().trim().max(400).refine((s) => !s || /^https:\/\/(www\.)?stake\.(com|bet|games|pet|bz|mx|us|ca|com\.br|com\.co)\//.test(s), "Paste the share link from Stake").default("") }).parse(r.body);
      const s = await slips.updateOne({ id: id(r), status: "open" }, { $set: { code: b.code || null, stake: b.stake || null } });
      if (!s.matchedCount) throw new HttpError(409, "That slip is already settled");
      await log(who(r), "slip.code", { id: id(r), code: b.code });
      return { ok: true, code: b.code };
    });

    a.get("/api/admin/engine", async () => {
      const seen = await getKv<string | null>("engine_seen", null);
      return { seen, online: !!seen && Date.now() - Date.parse(seen) < 300_000, status: await getKv("engine_status", null), has_token: !!(await getKv("worker_token", "")), queued: await getKv<string[]>("commands", []) };
    });
    a.post("/api/admin/engine/command", async (r) => {
      const { command } = z.object({ command: z.enum(["refresh", "history", "retrain"]) }).parse(r.body);
      await setKv("commands", [...new Set([...(await getKv<string[]>("commands", [])), command])]);
      return { ok: true };
    });
    a.post("/api/admin/engine/token", async (r) => {
      const t = "cow_" + token(32);
      await setKv("worker_token", sha(t));
      await log(who(r), "engine.token");
      return { token: t };
    });

    a.get("/api/admin/settings", async () => ({ settings: await getSettings(), secrets: await secretState(), models: AI_MODELS }));
    a.put("/api/admin/settings", async (r) => {
      const patch = z.object(Object.fromEntries(Object.keys(settingsSchema.shape).map((k) => [k, z.unknown().optional()]))).strict().parse(r.body);
      const was = await getSettings(), s = await saveSettings(Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)));
      // Whoever can change where the money goes should not be able to do it quietly.
      if (env.ADMIN_EMAIL && JSON.stringify([was.bank, was.wallets]) !== JSON.stringify([s.bank, s.wallets])) queueQuietly("paydetails:" + Date.now(), { kind: "account", to: env.ADMIN_EMAIL, subject: "Your payment details were changed", lines: [`${who(r)} changed where buyers send money.`, s.bank.enabled ? `Bank: ${s.bank.bank_name}, ${s.bank.account_number}, ${s.bank.account_name}` : "Bank transfer is off.", ...s.wallets.map((w) => `${w.asset} ${w.network}: ${w.address}`), "If this was not you, sign in and change it back, then change your admin password."], button: { text: "Open settings", url: SITE + "/admin/settings" } });
      await log(who(r), "settings", Object.keys(patch).filter((k) => patch[k] !== undefined));
      return { settings: s };
    });
    a.put("/api/admin/secrets/:id", async (r) => {
      const name = z.enum(SECRETS).parse(id(r)), { value } = z.object({ value: z.string().trim().max(500) }).parse(r.body);
      await setSecret(name, value);
      await log(who(r), "secret", { name, set: !!value });
      return { secrets: await secretState() };
    });
    a.post("/api/admin/test/:id", async (r) => {
      limit("test", 20, 600);
      const what = z.enum(["ai", "email"]).parse(id(r)), s = await getSettings();
      if (what === "ai") {
        const m = AI_MODELS.find((x) => x.id === s.ai_model) ?? AI_MODELS[1], key = await getSecret(m.provider);
        if (!key) throw new HttpError(400, `Add the ${m.provider === "openai" ? "OpenAI" : "Anthropic"} key first`);
        return { message: `${m.name} answered: ` + (await call(m.provider, m.id, key, "Reply in five words or fewer.", [{ role: "user", content: "Say hello." }])).slice(0, 120) };
      }
      try { if (!(await sendEmail(who(r), "ClaudeOdds test email", ["Email is working."]))) throw new HttpError(400, "Add the email address and app password first"); }
        catch (e) { if (e instanceof HttpError) throw e; throw new HttpError(400, "Email failed: " + (e as Error).message.slice(0, 160)); }
      return { message: "Test email sent to " + who(r) };
    });
    a.get("/api/admin/social", async () => ({ connected: await connected(), callback: X_BACK, posts: await posts.find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(20).toArray(),
      mail: { waiting: await mails.countDocuments({ status: "waiting" }), failed: await mails.countDocuments({ status: "failed", at: { $gte: new Date(Date.now() - 7 * 86_400_000).toISOString() } }), today: await getKv("mail_used", null) } }));
    a.post("/api/admin/x/connect", async () => ({ url: await startX() }));
    a.post("/api/admin/x/off", async (r) => { await disconnectX(); await log(who(r), "x.off"); return { ok: true }; });
    a.post("/api/admin/social/test/:id", async (r) => { limit("socialtest", 6, 3600); const c = z.enum(["x", "telegram"]).parse(id(r)); await testPost(c); await log(who(r), "social.test", { name: c }); return { message: "Posted. Look at your " + (c === "x" ? "X account" : "channel") + "." }; });
    a.post("/api/admin/push", async (r) => {
      limit("push", 10, 3600);
      const b = z.object({ title: z.string().trim().min(1).max(60), body: z.string().trim().min(1).max(180) }).parse(r.body), sent = await push("all", { ...b, url: "/app" });
      await log(who(r), "push", { ...b, sent });
      return { sent };
    });
    a.post("/api/admin/password", async (r, reply) => {
      const b = z.object({ current: z.string().max(200), next: z.string().min(10, "Use at least 10 characters").max(128) }).parse(r.body), u = (await users.findOne({ email: who(r) }))!;
      if (!(await check(b.current, u.password_hash))) throw new HttpError(400, "Your current password is not right");
      await users.updateOne({ id: u.id }, { $set: { password_hash: await hash(b.next), session: u.session + 1 } });
      startSession(reply, { ...u, session: u.session + 1 }, "admin");
      await log(who(r), "admin.password");
      return { ok: true };
    });
    a.get("/api/admin/seo", async () => ({ visits: await visitReport(), pages: (await urls()).length, verify: await getKv("seo_verify", {}), indexnow: await getKv("indexnow_last", null) }));
    a.put("/api/admin/seo", async (r) => {
      // People paste the whole tag from Google or Bing, so take the code out of it.
      const code = z.string().trim().max(400).transform((s) => /content="([^"]+)"/.exec(s)?.[1] ?? s).pipe(z.string().regex(/^[\w-]{0,120}$/, "That does not look like a verification code"));
      await setKv("seo_verify", z.object({ google: code, bing: code }).parse(r.body));
      await log(who(r), "seo");
      return { ok: true };
    });
    a.post("/api/admin/seo/announce", async () => { limit("indexnow", 4, 3600); return sendIndexNow(true); });
    a.get("/api/admin/activity", async () => ({ activity: await audit.find({}, { projection: { _id: 0 } }).sort({ at: -1 }).limit(80).toArray(), bets: await bets.countDocuments() }));
  });
}
