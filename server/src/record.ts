import { getKv, matches, picks, slipOrder, slips } from "./db.js";

/** Everything here is counted from locked picks. Nothing can be edited or hidden. */
export async function record(days = 3650) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const done = { status: { $in: ["won", "lost"] }, kickoff: { $gte: since } };
  const sum = { n: { $sum: 1 }, won: { $sum: { $cond: [{ $eq: ["$status", "won"] }, 1, 0] } }, claimed: { $avg: "$p" },
    units: { $sum: { $cond: ["$price_known", { $cond: [{ $eq: ["$status", "won"] }, { $subtract: ["$price", 1] }, -1] }, 0] } }, priced: { $sum: { $cond: ["$price_known", 1, 0] } } };
  const [by, bySport, slipRows] = await Promise.all([
    picks.aggregate([{ $match: done }, { $group: { _id: { kind: "$kind", tier: "$tier" }, ...sum } }]).toArray(),
    picks.aggregate([{ $match: { ...done, kind: "daily" } }, { $group: { _id: "$sport", ...sum } }]).toArray(),
    slips.aggregate([{ $match: done }, { $group: { _id: "$key", name: { $first: "$name" }, ...sum, units: { $sum: { $cond: [{ $eq: ["$status", "won"] }, { $subtract: ["$price", 1] }, -1] } } } }]).toArray(),
  ]);
  const fold = (rows: typeof by) => {
    const n = rows.reduce((a, r) => a + r["n"], 0), t = (k: string) => rows.reduce((a, r) => a + r[k], 0);
    return { n, won: t("won"), hit: n ? t("won") / n : null, claimed: n ? rows.reduce((a, r) => a + r["claimed"] * r["n"], 0) / n : null, units: Math.round(t("units") * 100) / 100, priced: t("priced") };
  };
  const daily = by.filter((r) => r["_id"].kind === "daily");
  return {
    daily: fold(daily), banker: fold(daily.filter((r) => r["_id"].tier === "banker")), strong: fold(daily.filter((r) => r["_id"].tier === "strong")),
    value: fold(by.filter((r) => r["_id"].kind === "value")), sports: Object.fromEntries(bySport.map((r) => [r["_id"], fold([r])])),
    slips: Object.fromEntries(slipRows.sort((a, b) => slipOrder({ key: a["_id"] }, { key: b["_id"] })).map((r) => [r["_id"], { name: r["name"], ...fold([r]) }])),
  };
}
export async function backtest() { return ((await getKv<Record<string, unknown>>("engine_status", {}))["backtest"] as object) ?? null; }
/** One real pick a day is free for everyone: the first one published. */
export async function freePick(day: string) {
  return (await picks.find({ day, kind: "daily" }, { projection: { _id: 0, received_at: 0 } }).sort({ published_at: 1, id: 1 }).limit(1).toArray())[0] ?? null;
}
export const publicPick = { _id: 0, received_at: 0 };
export async function findMatches(text: string, max = 4) {
  const clean = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = new Set(clean(text).split(/[^a-z0-9]+/).filter((w) => w.length > 2));
  const skip = new Set(["fc", "the", "city", "united", "real", "club", "san", "new", "los", "state", "saint", "sporting", "athletic", "town", "county"]);
  const rows = await matches.find({ kickoff: { $gte: new Date(Date.now() - 4 * 3600_000).toISOString() } }, { projection: { _id: 0 } }).toArray();
  return rows.map((m) => {
    const toks = clean(m["home"] + " " + m["away"]).split(/[^a-z0-9]+/).filter((t) => t.length > 2);
    return { m, s: toks.reduce((a, t) => a + (words.has(t) ? (skip.has(t) ? 0.4 : 1) : 0), 0) };
  }).filter((x) => x.s >= 1).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.m);
}
