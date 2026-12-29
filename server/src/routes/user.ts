import { randomBytes, randomInt, randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Document } from "mongodb";
import { z } from "zod";
import { answer, type Turn } from "../ai.js";
import { check, emailKey, endSession, hasAccess, hash, HttpError, ip, limit, mustUser, optionalUser, sha, startSession } from "../auth.js";
import { bets, chats, devices, dayOf, matches, nowIso, payments, picks, pushSubs, slips, users, type User } from "../db.js";
import { env } from "../env.js";
import { queueQuietly, stopMail } from "../mail.js";
import { emailReady, sendEmail, vapid } from "../notify.js";
import { confirmPayment, manualPayment, startPayment } from "../payments.js";
import { hookOk, hookSecret, payReady } from "../xcpay.js";
import { backtest, freePick, publicPick, record } from "../record.js";
import { bookmakers, countryOf, payCurrency, type PayCurrency, price, sign, zoneOf } from "../region.js";
import { getSecret, getSettings } from "../settings.js";

const email = z.string().trim().toLowerCase().email("Enter a valid email").max(200);
const password = z.string().min(8, "Use at least 8 characters for the password").max(128);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const me = (u: User) => ({ id: u.id, email: u.email, name: u.name, plan: u.plan, access_until: u.access_until, active: hasAccess(u), ref_code: u.ref_code, notify: { mail_picks: true, mail_week: true, ...u.notify }, bookmaker: u.bookmaker ?? null, sign: sign(u.country ?? ""), stake_limit: u.stake_limit ?? null });
/** What people without access see: that a pick exists, never what it is. */
const locked = (p: Document) => ({ id: p["id"], locked: true, sport: p["sport"], league_name: p["league_name"], country: p["country"], kickoff: p["kickoff"], day: p["day"], kind: p["kind"], tier: p["tier"], status: "open" });
/** Only the phone app is handed its session as text. A web page never sees it. */
const forApp = (req: FastifyRequest, token: string) => (req.headers["x-client"] === "app" && !req.headers.origin ? { token } : {});
const shown = (p: { id: string; name: string; days: number; ngn: number; usd: number }, c: PayCurrency) => ({ id: p.id, name: p.name, days: p.days, price: price(c === "NGN" ? p.ngn : p.usd, c) });
const isOpen = (p: Document) => p["status"] === "open";
/** Compared against when the email is unknown, so both cases take the same time. */
const DUMMY = hash("no such account");

export async function userRoutes(app: FastifyInstance) {
  app.get("/api/config", async (req) => {
    const s = await getSettings(), at = countryOf(req), currency = payCurrency(at);
    return { trial_days: s.trial_days, referral_days: s.referral_days, currency, plans: s.plans.map((p) => shown(p, currency)), support: s.support, links: bookmakers(at, s.links), push_key: (await vapid()).publicKey };
  });
  app.get("/api/record", async () => {
    const [all, month, recent, recentSlips, bt] = await Promise.all([record(), record(30),
      picks.find({ status: { $in: ["won", "lost", "void"] } }, { projection: { ...publicPick, reasons: 0 } }).sort({ kickoff: -1 }).limit(80).toArray(),
      slips.find({ status: { $in: ["won", "lost"] } }, { projection: { _id: 0 } }).sort({ day: -1 }).limit(20).toArray(), backtest()]);
    return { all, month, recent, slips: recentSlips, backtest: bt };
  });

  // ------------------------------------------------------------------ account
  app.post("/api/auth/register", async (req, reply) => {
    limit("reg:" + ip(req), 6, 3600);
    const b = z.object({ email, password, name: z.string().trim().min(1, "Enter your name").max(60), adult: z.literal(true, { message: "You must be 18 or older" }), device: z.string().max(80).optional(), ref: z.string().trim().toUpperCase().max(20).optional() }).parse(req.body);
    if (await users.findOne({ email: b.email })) throw new HttpError(409, "That email already has an account. Sign in instead.");
    const s = await getSettings(), key = emailKey(b.email);
    // One free trial per person: same inbox or same phone does not get a second one.
    const used = await users.findOne({ $or: [{ email_key: key }, ...(b.device ? [{ device: b.device }] : [])] });
    const friend = b.ref ? await users.findOne({ ref_code: b.ref }) : null;
    const days = used ? 0 : s.trial_days + (friend ? s.referral_days : 0);
    const u: User = { id: randomUUID(), email: b.email, email_key: key, name: b.name, password_hash: await hash(b.password), role: "user", created_at: nowIso(), plan: days ? "trial" : "none",
      access_until: days ? new Date(Date.now() + days * 86_400_000).toISOString() : null, session: 0, device: b.device || undefined, country: countryOf(req), ref_code: randomBytes(4).toString("hex").toUpperCase(),
      referred_by: friend && !used ? friend.id : null, credited: [], notify: { picks: true, results: true } };
    try { await users.insertOne({ ...u }); } catch (e) { if ((e as { code?: number }).code === 11000) throw new HttpError(409, "That email already has an account. Sign in instead."); throw e; }
    const session = startSession(reply, u, "user");
    queueQuietly("welcome:" + u.id, { kind: "account", to: u.email, subject: "Welcome to ClaudeOdds", lines: [`Hi ${u.name}, your account is ready.`, days ? `You have ${days} days of full access, free.` : "Choose a plan to open the picks.", "Start with one rule: only take a pick at the odds we show, or higher."], button: { text: "Open the app", url: env.SITE_URL + "/app" } });
    return { user: me(u), trial: days, trial_used: !!used, ...forApp(req, session) };
  });
  app.post("/api/auth/login", async (req, reply) => {
    const b = z.object({ email, password: z.string().max(200) }).parse(req.body);
    limit("login:" + ip(req), 20, 900); limit("login:" + b.email, 8, 900);
    const u = await users.findOne({ email: b.email });
    if (!(await check(b.password, u?.password_hash ?? (await DUMMY))) || !u) throw new HttpError(401, "Email or password is not right");
    if (u.disabled) throw new HttpError(403, "This account is switched off. Contact support.");
    // A sign-in from a phone or browser we have not seen before gets an email.
    const where = sha(String(req.headers["user-agent"] ?? "").replace(/[\d._]+/g, "")).slice(0, 16), known = u.seen_on ?? [];
    if (!known.includes(where)) {
      await users.updateOne({ id: u.id }, { $set: { seen_on: [...known, where].slice(-12) } });
      if (known.length) queueQuietly(`signin:${u.id}:${where}`, { kind: "account", to: u.email, subject: "New sign-in to your account", lines: ["Your account was just opened on a phone or browser we have not seen before.", "If that was you, there is nothing to do. If not, change your password now. That signs everyone else out."], button: { text: "Open my account", url: env.SITE_URL + "/app/me" } });
    }
    return { user: me(u), ...forApp(req, startSession(reply, u, "user")) };
  });
  app.post("/api/auth/logout", async (_r, reply) => { endSession(reply, "user"); return { ok: true }; });
  app.post("/api/auth/forgot", async (req) => {
    const b = z.object({ email }).parse(req.body);
    limit("forgot:" + ip(req), 6, 3600); limit("forgot:" + b.email, 3, 3600);
    if (!(await emailReady())) throw new HttpError(503, "Password reset by email is not set up yet. Contact support.");
    const u = await users.findOne({ email: b.email });
    if (u) {
      const code = String(randomInt(100000, 1000000));
      await users.updateOne({ id: u.id }, { $set: { reset: { hash: sha(u.id + code), until: new Date(Date.now() + 900_000).toISOString(), tries: 0 } } });
      await sendEmail(u.email, "Your ClaudeOdds reset code", [`Your code is ${code}. It works for 15 minutes.`, "If you did not ask for this, ignore this email."]);
    }
    return { ok: true };
  });
  app.post("/api/auth/reset", async (req, reply) => {
    const b = z.object({ email, code: z.string().trim().max(10), password }).parse(req.body);
    limit("reset:" + ip(req), 15, 900);
    const u = await users.findOneAndUpdate({ email: b.email, "reset.until": { $gt: nowIso() }, "reset.tries": { $lt: 5 } }, { $inc: { "reset.tries": 1 } }, { returnDocument: "after" });
    if (!u?.reset || u.reset.hash !== sha(u.id + b.code)) throw new HttpError(400, "That code is wrong or has expired");
    const session = u.session + 1;
    await users.updateOne({ id: u.id }, { $set: { password_hash: await hash(b.password), session, reset: null } });
    return { user: me(u), ...forApp(req, startSession(reply, { ...u, session }, "user")) };
  });
  app.get("/api/me", async (req) => { const u = await optionalUser(req); return { user: u ? me(u) : null }; });
  app.patch("/api/me", async (req) => {
    const u = await mustUser(req);
    const b = z.object({ name: z.string().trim().min(1).max(60), notify: z.object({ picks: z.boolean(), results: z.boolean(), mail_picks: z.boolean().default(true), mail_week: z.boolean().default(true) }), bookmaker: z.enum(["sportybet", "stake"]).nullable(), stake_limit: z.number().min(0).max(1e9).nullable() }).partial().parse(req.body);
    await users.updateOne({ id: u.id }, { $set: b });
    return { user: me({ ...u, ...b } as User) };
  });
  app.post("/api/me/password", async (req, reply) => {
    const u = await mustUser(req), b = z.object({ current: z.string().max(200), next: password }).parse(req.body);
    limit("pw:" + u.id, 6, 900);
    if (!(await check(b.current, u.password_hash))) throw new HttpError(400, "Your current password is not right");
    const session = u.session + 1;
    await users.updateOne({ id: u.id }, { $set: { password_hash: await hash(b.next), session } });
    const t = startSession(reply, { ...u, session }, "user");
    queueQuietly(`password:${u.id}:${session}`, { kind: "account", to: u.email, subject: "Your password was changed", lines: ["Your password was just changed and every other device was signed out.", "If this was not you, reset your password now."], button: { text: "Reset password", url: env.SITE_URL + "/login" } });
    return { ok: true, ...forApp(req, t) };
  });
  app.delete("/api/me", async (req, reply) => {
    const u = await mustUser(req), b = z.object({ password: z.string().max(200) }).parse(req.body);
    limit("del:" + u.id, 6, 900);
    if (u.role === "admin") throw new HttpError(400, "The admin account cannot be deleted here");
    if (!(await check(b.password, u.password_hash))) throw new HttpError(400, "That password is not right");
    await Promise.all([users.deleteOne({ id: u.id }), bets.deleteMany({ user_id: u.id }), chats.deleteMany({ user_id: u.id }), pushSubs.deleteMany({ user_id: u.id }), devices.deleteMany({ user_id: u.id })]);
    endSession(reply, "user");
    return { ok: true };
  });

  // -------------------------------------------------------------------- picks
  app.get("/api/today", async (req) => {
    const u = await optionalUser(req), open = hasAccess(u);
    const d = day.catch(dayOf()).parse((req.query as { day?: string }).day);
    const [p, s] = await Promise.all([picks.find({ day: d }, { projection: publicPick }).sort({ p: -1 }).toArray(), slips.find({ day: d }, { projection: { _id: 0 } }).sort({ price: 1 }).toArray()]);
    const daily = p.filter((x) => x["kind"] === "daily");
    const free = (await freePick(d))?.["id"];
    const ids = p.map((x) => x["match_id"]);
    const live = Object.fromEntries((await matches.find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, state: 1, hs: 1, as: 1, clock: 1, grid: 1 } }).toArray()).map((m) => [m["id"], m]));
    const show = (x: Document) => (open || x["id"] === free || !isOpen(x) ? { ...x, free: x["id"] === free, live: live[x["match_id"]] ?? null } : locked(x));
    return { day: d, open, daily: daily.map(show), value: p.filter((x) => x["kind"] === "value").map(show),
      slips: s.map((x) => (open || !isOpen(x) ? x : { id: x["id"], key: x["key"], name: x["name"], locked: true, price: x["price"], p: x["p"], count: x["legs"].length, status: x["status"] })) };
  });
  app.get("/api/matches", async (req) => {
    const u = await optionalUser(req), open = hasAccess(u);
    const q = z.object({ day: day.catch(dayOf()), sport: z.enum(["football", "basketball"]).optional().catch(undefined) }).parse(req.query);
    const rows = await matches.find({ day: q.day, ...(q.sport ? { sport: q.sport } : {}) }, { projection: { _id: 0, options: 0, form: 0, reasons: 0, scores: 0, grid: 0 } }).sort({ rank: 1, kickoff: 1 }).limit(700).toArray();
    return { day: q.day, open, matches: rows.map((m) => (open ? m : { ...m, probs: null, pick: null, value: null, exp: null, corners: null, locked: true })) };
  });
  app.get("/api/match/:id", async (req) => {
    const u = await mustUser(req);
    if (!hasAccess(u)) throw new HttpError(402, "Choose a plan to open this match");
    const m = await matches.findOne({ id: String((req.params as { id: string }).id) }, { projection: { _id: 0 } });
    if (!m) throw new HttpError(404, "That match is no longer listed");
    return { match: m };
  });

  // --------------------------------------------------------------------- chat
  const chatDay = (u: User) => ({ user_id: u.id, role: "user", at: { $gte: new Date(Date.now() - 86_400_000).toISOString() } });
  app.get("/api/chat", async (req) => {
    const u = await mustUser(req), s = await getSettings(), max = u.plan === "paid" || u.role === "admin" ? s.chat_limit_paid : s.chat_limit_trial;
    const rows = await chats.find({ user_id: u.id, cleared: { $ne: true } }, { projection: { _id: 0, role: 1, content: 1, at: 1 } }).sort({ at: -1 }).limit(60).toArray();
    return { messages: rows.reverse(), left: Math.max(0, max - (await chats.countDocuments(chatDay(u)))) };
  });
  const busy = new Set<string>();
  app.post("/api/chat", async (req) => {
    const u = await mustUser(req), b = z.object({ text: z.string().trim().min(1).max(1500) }).parse(req.body);
    if (!hasAccess(u)) throw new HttpError(402, "Choose a plan to keep chatting");
    if (busy.has(u.id)) throw new HttpError(409, "Still answering your last question");
    const s = await getSettings(), max = u.plan === "paid" || u.role === "admin" ? s.chat_limit_paid : s.chat_limit_trial;
    if ((await chats.countDocuments(chatDay(u))) >= max) throw new HttpError(429, "You have used today's questions. More tomorrow.");
    busy.add(u.id);
    try {
      const old = (await chats.find({ user_id: u.id, cleared: { $ne: true } }).sort({ at: -1 }).limit(10).toArray()).reverse().map((m) => ({ role: m["role"], content: m["content"] }) as Turn);
      while (old[0]?.role === "assistant") old.shift();
      const asked = nowIso(), r = await answer([...old, { role: "user", content: b.text }], zoneOf(req));
      await chats.insertMany([{ user_id: u.id, role: "user", content: b.text, at: asked }, { user_id: u.id, role: "assistant", content: r.text, at: nowIso(), source: r.source }]);
      return { reply: r.text, left: Math.max(0, max - (await chats.countDocuments(chatDay(u)))) };
    } finally { busy.delete(u.id); }
  });
  app.delete("/api/chat", async (req) => { const u = await mustUser(req); await chats.updateMany({ user_id: u.id }, { $set: { cleared: true } }); return { ok: true }; });

  // ------------------------------------------------------------------ my bets
  app.get("/api/bets", async (req) => {
    const u = await mustUser(req), rows = await bets.find({ user_id: u.id }, { projection: { _id: 0, user_id: 0 } }).sort({ created_at: -1 }).limit(300).toArray();
    const done = rows.filter((b) => b["status"] === "won" || b["status"] === "lost"), month = dayOf().slice(0, 7);
    return { bets: rows, stats: { staked: done.reduce((a, b) => a + b["stake"], 0), profit: done.reduce((a, b) => a + (b["status"] === "won" ? b["stake"] * (b["odds"] - 1) : -b["stake"]), 0), won: done.filter((b) => b["status"] === "won").length, settled: done.length,
      month: rows.filter((b) => dayOf(Date.parse(b["created_at"])).startsWith(month)).reduce((a, b) => a + b["stake"], 0), limit: u.stake_limit ?? null } };
  });
  app.post("/api/bets", async (req) => {
    const u = await mustUser(req), b = z.object({ ref: z.string().max(200), odds: z.number().min(1.01).max(1000), stake: z.number().positive().max(1e8) }).parse(req.body);
    if (!hasAccess(u)) throw new HttpError(402, "Choose a plan to track picks");
    const p = await picks.findOne({ id: b.ref }), s = p ? null : await slips.findOne({ id: b.ref }), src = p ?? s;
    if (!src) throw new HttpError(404, "That pick was not found");
    if (src["status"] !== "open" || src["kickoff"] <= nowIso()) throw new HttpError(400, "That one has already started");
    if (await bets.findOne({ user_id: u.id, pick_id: b.ref })) throw new HttpError(409, "You already added this one");
    await bets.insertOne({ id: randomUUID(), user_id: u.id, pick_id: b.ref, title: p ? `${p["home"]} v ${p["away"]}` : `${s!["name"]} slip`, label: p ? p["label"] : `${s!["legs"].length} legs`, odds: b.odds, stake: b.stake, status: "open", created_at: nowIso(), kickoff: src["kickoff"] });
    return { ok: true };
  });
  app.delete("/api/bets/:id", async (req) => { const u = await mustUser(req); await bets.deleteOne({ user_id: u.id, id: String((req.params as { id: string }).id) }); return { ok: true }; });

  // ----------------------------------------------------------------- payments
  app.get("/api/pay", async (req) => {
    const u = await mustUser(req), s = await getSettings(), pay = await payReady(), currency = payCurrency(countryOf(req) || u.country || "");
    return { currency, plans: s.plans.map((p) => ({ ...shown(p, currency), coin: p.usd })), pay, ways: currency === "NGN" ? "Bank transfer or crypto" : "Card or crypto", bank: !pay && currency === "NGN" && s.bank.enabled ? s.bank : null, wallets: pay ? [] : s.wallets, history: await payments.find({ user_id: u.id }, { projection: { _id: 0, proof: 0, user_id: 0, checkout_url: 0 } }).sort({ created_at: -1 }).limit(20).toArray() };
  });
  app.post("/api/pay/manual", async (req) => {
    const u = await mustUser(req);
    limit("pay:" + u.id, 8, 3600);
    const b = z.object({ plan_id: z.string().max(30), method: z.enum(["bank", "crypto"]), sender: z.string().trim().max(120).default(""), reference: z.string().trim().min(3, "Add the payment reference").max(160), network: z.string().max(20).optional(),
      proof: z.string().max(4_000_000, "That picture is too large").regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/, "Upload a PNG, JPG or WEBP picture").optional() }).parse(req.body);
    const p = await manualPayment(u, b, countryOf(req) || u.country);
    return { id: p.id, status: p.status };
  });
  app.post("/api/pay/start", async (req) => { const u = await mustUser(req); limit("pay:" + u.id, 8, 3600); return startPayment(u, z.object({ plan_id: z.string().max(30) }).parse(req.body).plan_id, countryOf(req) || u.country); });
  app.get("/api/pay/:id", async (req) => {
    const u = await mustUser(req), p = await payments.findOne({ id: String((req.params as { id: string }).id), user_id: u.id });
    if (!p) throw new HttpError(404, "Payment not found");
    limit("paycheck:" + u.id, 60, 600);
    const paid = await confirmPayment(p);
    return { status: paid ? "paid" : p.status };
  });
  // XauCloud tells us about a payment here. The message only says which one to look at: XauCloud is asked again before any days are given.
  app.post("/api/payments/xaucloud/webhook", async (req, reply) => {
    if (!hookOk((req as FastifyRequest & { rawBody?: Buffer }).rawBody, req.headers["x-xaucloud-pay-signature"], await hookSecret())) return reply.code(401).send({ error: "Bad signature" });
    const p = await payments.findOne({ id: z.object({ reference: z.string().max(64) }).parse(req.body).reference, method: "xaucloud" });
    if (p && !(await confirmPayment(p))) return reply.code(503).send({ error: "Not confirmed yet" });
    return { received: true };
  });

  // --------------------------------------------------------------------- push
  app.post("/api/push", async (req) => {
    const u = await mustUser(req), sub = z.object({ endpoint: z.string().url().startsWith("https://").max(1000), keys: z.object({ p256dh: z.string().max(300), auth: z.string().max(100) }) }).parse(req.body);
    await pushSubs.updateOne({ endpoint: sub.endpoint }, { $set: { user_id: u.id, sub, at: nowIso() } }, { upsert: true });
    return { ok: true };
  });
  // The phone app's alert address.
  app.post("/api/device", async (req) => { const u = await mustUser(req), b = z.object({ token: z.string().regex(/^Expo(nent)?PushToken\[[\w-]{10,60}\]$/), platform: z.enum(["ios", "android"]) }).parse(req.body); await devices.updateOne({ token: b.token }, { $set: { ...b, user_id: u.id, at: nowIso() } }, { upsert: true }); return { ok: true }; });
  app.post("/api/device/off", async (req) => { const u = await mustUser(req); await devices.deleteOne({ user_id: u.id, token: z.object({ token: z.string().max(100) }).parse(req.body).token }); return { ok: true }; });
  app.post("/api/unsubscribe", async (req) => { limit("unsub:" + ip(req), 30, 600); const q = z.object({ u: z.string().max(60), t: z.string().max(60) }).parse(req.query); if (!(await stopMail(q.u, q.t))) throw new HttpError(400, "That link is not valid"); return { ok: true }; });
  app.post("/api/push/off", async (req) => { const u = await mustUser(req); await pushSubs.deleteOne({ user_id: u.id, endpoint: z.object({ endpoint: z.string().max(1000) }).parse(req.body).endpoint }); return { ok: true }; });
}
