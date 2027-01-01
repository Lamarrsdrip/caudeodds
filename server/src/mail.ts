import { place } from "./place.js";
import { createHmac, timingSafeEqual } from "node:crypto";
import { bets, getKv, dayOf, mails, nowIso, picks, setKv, slipOrder, slips, users, type User } from "./db.js";
import { env } from "./env.js";
import { emailReady, sendEmail } from "./notify.js";
import { record } from "./record.js";
import { sign } from "./region.js";
import { getSettings } from "./settings.js";

// Every email goes through one queue, so a busy day never loses a password code
// behind 300 newsletters, and the mail provider's daily limit is respected.
type Kind = "account" | "picks" | "week";
interface Mail { to: string; subject: string; lines: string[]; button?: { text: string; url: string }; kind: Kind; user?: string }
const RANK: Record<Kind, number> = { account: 0, picks: 1, week: 2 };
export async function queueMail(key: string, m: Mail): Promise<void> {
  await mails.updateOne({ key }, { $setOnInsert: { key, ...m, rank: RANK[m.kind], status: "waiting", tries: 0, at: nowIso() } }, { upsert: true });
}
export const queueQuietly = (key: string, m: Mail) => { queueMail(key, m).catch((e) => console.warn("mail queue:", (e as Error).message)); };

const seal = (id: string) => createHmac("sha256", env.JWT_SECRET).update("unsubscribe:" + id).digest("base64url").slice(0, 32);
export const stopLink = (id: string) => `${env.SITE_URL}/unsubscribe?u=${id}&t=${seal(id)}`;
export async function stopMail(id: string, t: string): Promise<boolean> {
  const a = Buffer.from(seal(id)), b = Buffer.from(t);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return false;
  await users.updateOne({ id }, { $set: { "notify.mail_picks": false, "notify.mail_week": false } });
  return true;
}

let sending = false;
export async function sendWaiting(max = 25): Promise<number> {
  if (sending || !(await emailReady())) return 0;
  sending = true;
  let done = 0;
  try {
    const s = await getSettings(), day = nowIso().slice(0, 10), used = await getKv<{ day: string; n: number }>("mail_used", { day, n: 0 });
    let n = used.day === day ? used.n : 0;
    // Anything still "sending" after ten minutes was cut off by a restart.
    await mails.updateMany({ status: "sending", started: { $lt: new Date(Date.now() - 600_000).toISOString() } }, { $set: { status: "waiting" } });
    // Newsletters a day late are noise, so they are dropped instead of sent.
    await mails.deleteMany({ status: "waiting", kind: { $ne: "account" }, at: { $lt: new Date(Date.now() - 10 * 3600_000).toISOString() } });
    for (; done < max; done++) {
      // The last 40 of the day are kept for account mail such as reset codes.
      const m = await mails.findOneAndUpdate({ status: "waiting", ...(n >= s.mail_daily_max - 40 ? { kind: "account" } : {}), next: { $not: { $gt: nowIso() } } }, { $set: { status: "sending", started: nowIso() }, $inc: { tries: 1 } }, { sort: { rank: 1, at: 1 }, returnDocument: "after" });
      if (!m || n >= s.mail_daily_max) { if (m) await mails.updateOne({ _id: m._id }, { $set: { status: "waiting" } }); break; }
      try {
        await sendEmail(m["to"], m["subject"], m["lines"], m["button"], m["kind"] === "account" || !m["user"] ? undefined : stopLink(m["user"]));
        n++;
        await mails.updateOne({ _id: m._id }, { $set: { status: "sent", sent_at: nowIso() }, $unset: { lines: "", button: "" } });
      } catch (e) {
        const again = m["tries"] < 3;
        await mails.updateOne({ _id: m._id }, { $set: { status: again ? "waiting" : "failed", error: (e as Error).message.slice(0, 200), next: new Date(Date.now() + 600_000 * m["tries"]).toISOString() } });
      }
    }
    await setKv("mail_used", { day, n });
  } finally { sending = false; }
  return done;
}

const pct = (p: number) => Math.round(p * 100) + "%", APP = env.SITE_URL + "/app";
async function each(filter: object, fn: (u: User) => Promise<void>) { for await (const u of users.find({ role: "user", disabled: { $ne: true }, ...filter } as never)) await fn(u as User); }

/** Looks for anything worth an email. Safe to run as often as you like: every mail has its own key. */
export async function makeMails(now = new Date()): Promise<void> {
  if (!(await emailReady())) return;
  const s = await getSettings(), iso = now.toISOString(), plus = (h: number) => new Date(now.getTime() + h * 3600_000).toISOString(), day = dayOf(now.getTime()), hour = now.getUTCHours();
  if (s.mail.ending) {
    await each({ access_until: { $gt: iso, $lte: plus(24) } }, (u) => queueMail(`ending:${u.id}:${u.access_until!.slice(0, 10)}`, { kind: "account", to: u.email, subject: u.plan === "trial" ? "Your free days end tomorrow" : "Your plan ends tomorrow", lines: [`Hi ${u.name}, your access ends on ${u.access_until!.slice(0, 10)}.`, "Add days now and they start after the ones you have left. Nothing renews by itself."], button: { text: "Add days", url: APP + "/plan" } }));
    await each({ access_until: { $gt: plus(-24), $lte: iso } }, (u) => queueMail(`ended:${u.id}:${u.access_until!.slice(0, 10)}`, { kind: "account", to: u.email, subject: "Your access has ended", lines: [`Hi ${u.name}, your days are used up. You still get one free pick every day, and your bets and record stay saved.`], button: { text: "See plans", url: APP + "/plan" } }));
  }
  if (s.mail.picks && hour >= 8 && hour < 18 && (await getKv("mail_picks_day", "")) !== day) {
    const [p, sl] = await Promise.all([picks.find({ day, kind: "daily", kickoff: { $gt: iso } }).sort({ p: -1 }).toArray(), slips.find({ day, status: "open", kickoff: { $gt: iso } }).sort({ price: 1 }).toArray()]);
    // The first Safe and the Balanced in full, the bigger Safe sizes in one line each.
    const sorted = [...sl].sort(slipOrder), show = [sorted.find((x) => x["key"].startsWith("safe")), sorted.find((x) => x["key"] === "balanced")].filter((x) => !!x), more = sorted.filter((x) => x["key"].startsWith("safe") && !show.includes(x));
    if (show.length || p.length >= 3) {
      await setKv("mail_picks_day", day);
      const legsOf = (x: Record<string, any>) => x["legs"] as Record<string, any>[], games = new Set(show.flatMap((x) => legsOf(x).map((l) => l["id"]))).size;
      const lines = show.length ? [...show.flatMap((x) => [`${x["name"]}: ${legsOf(x).length} picks, odds ${x["price"].toFixed(2)} together. We give all ${legsOf(x).length} a ${pct(x["p"])} chance to land.`, ...legsOf(x).map((l) => { const w = place(l["market"], l["home"], l["away"]); return `${l["home"]} v ${l["away"]}: ${w ? `${w.where}, ${w.tap}` : l["label"]}. Chance ${pct(l["p"])}.`; })]), ...more.map((x) => `Also in the app, ${x["name"]}: odds ${x["price"].toFixed(2)}, ${pct(x["p"])} chance.`), "No pick is certain. Only bet what you can afford to lose."] : [`${p.length} picks are ready. The strongest:`, ...p.slice(0, 5).map((x) => `${x["home"]} v ${x["away"]}: ${x["label"]}. Chance ${pct(x["p"])}, take it at ${x["min_odds"].toFixed(2)} or higher.`), "No pick is certain. Only bet what you can afford to lose."];
      await each({ access_until: { $gt: iso }, "notify.mail_picks": { $ne: false } }, (u) => queueMail(`picks:${day}:${u.id}`, { kind: "picks", user: u.id, to: u.email, subject: `Today's picks: ${show.length ? games : p.length} ready`, lines, button: { text: "Open the picks", url: APP } }));
    }
  }
  if (s.mail.week && now.getUTCDay() === 1 && hour >= 9 && (await getKv("mail_week_day", "")) !== day) {
    await setKv("mail_week_day", day);
    const r = await record(7);
    if (r.daily.n >= 5) await each({ "notify.mail_week": { $ne: false }, last_seen: { $gt: plus(-24 * 30) } }, async (u) => {
      const mine = await bets.find({ user_id: u.id, status: { $in: ["won", "lost"] }, kickoff: { $gt: plus(-24 * 7) } }).toArray(), profit = mine.reduce((a, b) => a + (b["status"] === "won" ? b["stake"] * (b["odds"] - 1) : -b["stake"]), 0);
      await queueMail(`week:${day}:${u.id}`, { kind: "week", user: u.id, to: u.email, subject: `Last week: ${r.daily.won} of ${r.daily.n} picks landed`, lines: [`${r.daily.won} of ${r.daily.n} daily picks landed, ${pct(r.daily.hit!)}. We expected ${pct(r.daily.claimed!)}.`, ...(mine.length ? [`Your own bets: ${mine.length} settled, ${profit < 0 ? "down" : "up"} ${sign(u.country ?? "")}${Math.abs(Math.round(profit)).toLocaleString("en-US")}.`] : [])], button: { text: "See every result", url: env.SITE_URL + "/record" } });
    });
  }
}
