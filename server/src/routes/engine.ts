import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../env.js";
import { queueQuietly } from "../mail.js";
import { place } from "../place.js";
import { mustWorker } from "../auth.js";
import { bets, DAY_START, getKv, dayOf, matches, nowIso, picks, regroup, setKv, slips } from "../db.js";
import { push } from "../notify.js";
import { announce } from "../site/discover.js";
import { matchSlug, matchUrl } from "../site/kit.js";

const chance = z.number().gt(0).lt(1), iso = z.string().refine((s) => !Number.isNaN(Date.parse(s))).transform((s) => new Date(s).toISOString());
const logo = z.string().url().regex(/^https:\/\/(a\.espncdn|img\.thesports)\.com\//).nullish().catch(null);
const core = { id: z.string().min(3).max(200), sport: z.enum(["football", "basketball"]), league_name: z.string().max(80), kickoff: iso, home: z.string().max(80), away: z.string().max(80), logo_h: logo, logo_a: logo };
const match = z.looseObject({ ...core, day: z.string().length(10), options: z.array(z.looseObject({ market: z.string(), p: z.number() })).max(60) });
const pick = z.looseObject({ ...core, match_id: z.string().max(200), kind: z.enum(["daily", "value"]), day: z.string().length(10), market: z.string().max(20), label: z.string().max(120), p: chance, price: z.number().min(1), status: z.enum(["open", "won", "lost", "void"]), score: z.array(z.number()).length(2).nullish(), settled_at: z.string().nullish() });
const slip = z.looseObject({ id: z.string().max(60), key: z.string().max(20), name: z.string().max(40), day: z.string().length(10), kickoff: iso, price: z.number().min(1), p: chance, status: z.enum(["open", "won", "lost", "void"]), legs: z.array(z.looseObject({ status: z.string(), kickoff: iso })).min(2).max(12) });

/** Settles the bets people tracked, and tells each of them how theirs went. */
async function settleBets(id: string, status: string) {
  const open = await bets.find({ pick_id: id, status: "open" }).toArray();
  await bets.updateMany({ pick_id: id, status: "open" }, { $set: { status } });
  if (status !== "void") for (const b of open) void push("results", { title: status === "won" ? "Your bet won" : "Your bet lost", body: `${b["title"]}: ${b["label"]}`, url: "/app/bets" }, b["user_id"]).catch(() => undefined);
}

export async function engineRoutes(app: FastifyInstance) {
  app.get("/api/engine/commands", async (req) => {
    await mustWorker(req);
    const c = await getKv<string[]>("commands", []);
    if (c.length) await setKv("commands", []);
    await setKv("engine_seen", nowIso());
    return { commands: c };
  });
  app.post("/api/engine/matches", { bodyLimit: 12_000_000 }, async (req) => {
    await mustWorker(req);
    const now = nowIso(), rows = z.object({ matches: z.array(match).max(100) }).parse(req.body).matches.filter((m) => m.kickoff > now);
    const r = rows.length ? await matches.bulkWrite(rows.map((m) => ({ updateOne: { filter: { id: m.id }, update: { $set: { ...m, day: dayOf(Date.parse(m.kickoff)), updated_at: now }, $setOnInsert: { state: "scheduled", slug: matchSlug(m) } }, upsert: true } })), { ordered: false }) : null;
    // Search engines only hear about games they have not seen yet.
    announce(Object.keys(r?.upsertedIds ?? {}).map((i) => rows[Number(i)]!).filter((m) => Number(m["rank"] ?? 99) <= 18).map((m) => matchUrl(m)));
    return { saved: rows.length };
  });
  app.post("/api/engine/sync", { bodyLimit: 12_000_000 }, async (req) => {
    await mustWorker(req);
    const now = nowIso();
    const b = z.object({ picks: z.array(pick).max(5000), slips: z.array(slip).max(200), scores: z.array(z.object({ id: z.string(), state: z.enum(["live", "final", "off"]), hs: z.number().nullable(), as: z.number().nullable(), clock: z.string().max(60) })).max(5000), status: z.looseObject({}) }).parse(req.body);
    // Runs once, here and not at start-up: the test copy of an update shares this database but the engine never writes to it.
    if ((await getKv("day_start", 0)) !== DAY_START) { await regroup(); await setKv("day_start", DAY_START); }
    let fresh = 0;
    const settled: string[] = [];
    // The record is honest because the server refuses to: add a pick after kick-off,
    // change one that is published, or re-open one that is settled.
    for (const p of b.picks) {
      if (p.kickoff > now) {
        const r = await picks.updateOne({ id: p.id }, { $setOnInsert: { ...p, day: dayOf(Date.parse(p.kickoff)), status: "open", received_at: now } }, { upsert: true });
        fresh += r.upsertedCount;
      } else if (p.status !== "open") {
        const r = await picks.updateOne({ id: p.id, status: "open", kickoff: { $lte: now } }, { $set: { status: p.status, score: p.score ?? null, settled_at: p.settled_at ?? now } });
        if (r.modifiedCount) { settled.push(p.id); await settleBets(p.id, p.status); }
      }
    }
    let wonSlip = "";
    const made: ((typeof b.slips)[number] & { day: string })[] = [];
    for (const s of b.slips) {
      if (s.kickoff > now) {
        const day = dayOf(Date.parse(s.kickoff)), r = await slips.updateOne({ id: s.id }, { $setOnInsert: { ...s, day, status: "open", received_at: now } }, { upsert: true });
        if (r.upsertedCount) made.push({ ...s, day });
      }
      else {
        // A lost slip stays lost, but its other games still get their result.
        const old = await slips.findOne({ id: s.id }), was = (old?.["legs"] ?? []) as Record<string, unknown>[], open = old?.["status"] === "open";
        if (!old || was.length !== s.legs.length || (!open && !was.some((l) => l["status"] === "open"))) continue;
        const legs = was.map((l, i) => (l["status"] === "open" ? { ...l, status: s.legs[i]!.status, score: s.legs[i]!["score"] ?? null } : l));
        await slips.updateOne({ id: s.id }, { $set: { legs, ...(open ? { status: s.status } : {}) } });
        if (open && s.status !== "open") { settled.push(s.id); if (s.status === "won") wonSlip = s.name; await settleBets(s.id, s.status); }
      }
    }
    // The owner makes the booking codes by hand, so tell them the moment there is something to book: Safe first, each slip with its own code.
    for (const day of new Set(made.map((m) => m.day))) if (env.ADMIN_EMAIL) {
      const list = made.filter((m) => m.day === day).sort((x, y) => Number(y.key === "safe") - Number(x.key === "safe")), names = list.map((m) => m.name).join(" and ");
      queueQuietly("code:" + list.map((m) => m.id).join("+"), { kind: "account", to: env.ADMIN_EMAIL, subject: `Make the SportyBet code${list.length > 1 ? "s" : ""} for ${day}: ${names}`, lines: ["The new picks are ready. Tap these on SportyBet, press Book Bet, then paste the code in the admin. Each slip has its own code.", ...list.flatMap((m) => [`${m.name}, ${m.legs.length} picks:`, ...m.legs.map((l) => { const w = place(String(l["market"]), String(l["home"]), String(l["away"])); return `${l["home"]} v ${l["away"]}: ${w ? `${w.where}, ${w.tap}` : l["label"]}`; })]), "With the code saved, every customer opens the whole slip in one tap."], button: { text: "Paste the code", url: env.SITE_URL + "/admin/picks" } });
    }
    if (b.scores.length) await matches.bulkWrite(b.scores.map(({ id, ...s }) => ({ updateOne: { filter: { id }, update: { $set: s } } })), { ordered: false });
    await Promise.all([setKv("engine_status", b.status), setKv("engine_seen", now), matches.deleteMany({ kickoff: { $lt: new Date(Date.now() - 400 * 86_400_000).toISOString() } }), matches.deleteMany({ kickoff: { $lt: new Date(Date.now() - 3 * 86_400_000).toISOString() }, state: { $ne: "final" } })]);
    const today = dayOf();
    // One "picks are in" alert per day: today's once it is morning, tomorrow's as soon as the engine locks them.
    const tomorrow = dayOf(Date.now() + 86_400_000);
    for (const [day, key, when] of [[today, "picks_push", "Today's"], [tomorrow, "picks_push_next", "Tomorrow's"]] as const) {
      if (!fresh || (day === today && new Date().getUTCHours() < 6) || (await getKv(key, "")) === day) continue;
      const n = await picks.countDocuments({ day, kind: "daily", kickoff: { $gt: now } });
      if (n >= 1) { await setKv(key, day); void push("picks", { title: `${when} picks are in`, body: "Open the app to see them, with the real chance of each one.", url: "/app" }).catch(() => undefined); }
    }
    if (wonSlip) void push("results", { title: `${wonSlip} slip landed`, body: "Every leg came in. See it on the record.", url: "/app/record" }).catch(() => undefined);
    return { new_picks: fresh, settled: settled.length };
  });
}
