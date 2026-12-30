import { z } from "zod";
import { dayOf, matches } from "../db.js";
import { findMatches, freePick, record } from "../record.js";
import { getSettings } from "../settings.js";
import { leagues, matchUrl, NAME, pct, SITE } from "./kit.js";

type M = Record<string, any>;
/** Public facts only. Locked picks never pass through here. */
export async function publicMatch(m: M, chances: boolean) {
  const p = m["probs"];
  return { home: m["home"], away: m["away"], league: m["league_name"], country: m["country"], sport: m["sport"], kickoff: m["kickoff"], state: m["state"] ?? "scheduled", score: m["hs"] != null ? [m["hs"], m["as"]] : null,
    chances: p && (chances || m["state"] === "final") ? (m["sport"] === "football" ? { home: p["1"], draw: p["X"], away: p["2"] } : { home: p["H"], away: p["A"] }) : null, url: SITE + matchUrl(m), source: "Sports data: SportScore, https://sportscore.com/" };
}
export async function today(day = dayOf(), league?: string) {
  const s = await getSettings(), l = league ? (await leagues()).find((x) => [x.slug, x.title.toLowerCase(), x.name.toLowerCase(), x.code.toLowerCase()].includes(league.toLowerCase())) : null;
  if (league && !l) return { day, free_pick: null, matches: [], note: "Unknown league. Use a name such as Premier League or NBA." };
  const [rows, fp] = await Promise.all([matches.find({ day, ...(l ? { league: l.code } : {}) }, { projection: { _id: 0, options: 0 } }).sort({ rank: 1, kickoff: 1 }).limit(120).toArray(), freePick(day)]);
  return { day, free_pick: fp ? { match: `${fp["home"]} v ${fp["away"]}`, kickoff: fp["kickoff"], pick: fp["label"], chance: fp["p"], lowest_odds_to_accept: fp["min_odds"], reasons: fp["reasons"], status: fp["status"] } : null, matches: await Promise.all(rows.map((m) => publicMatch(m, s.public_chances))), note: "Chances are estimates, not promises. 18+." };
}
export const leagueStats = async () => (await leagues()).filter((l) => l.stat).map(({ slug: sl, title, country, sport, stat }) => ({ league: title, country, sport, url: `${SITE}/predictions/${sl}`, ...stat }));
export function checkOdds(odds: number[]) { const inv = odds.map((o) => 1 / o), sum = inv.reduce((a, b) => a + b, 0); return { bookmaker_cut: Number((sum - 1).toFixed(4)), results: odds.map((o, i) => ({ odds: o, needs: Number(inv[i]!.toFixed(4)), fair_chance: Number((inv[i]! / sum).toFixed(4)), fair_odds: Number((o * sum).toFixed(3)) })) }; }

const obj = (properties: object, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const TOOLS = [
  { name: "games_today", description: "Football and NBA games for a day with the chance of each result, plus the free pick of the day. Day is YYYY-MM-DD and defaults to today. A day runs from 05:00 UTC to 05:00 UTC the next morning.", inputSchema: obj({ day: { type: "string" }, league: { type: "string", description: "Optional, for example Premier League, La Liga or NBA" } }), run: async (a: unknown) => { const b = z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), league: z.string().max(60).optional() }).parse(a); return today(b.day, b.league); } },
  { name: "find_match", description: "Find an upcoming game by team name and get the chance of each result.", inputSchema: obj({ team: { type: "string" } }, ["team"]), run: async (a: unknown) => { const s = await getSettings(), f = await findMatches(z.object({ team: z.string().min(2).max(100) }).parse(a).team); return { matches: await Promise.all(f.map((m) => publicMatch(m, s.public_chances))) }; } },
  { name: "league_goal_stats", description: "How often over 1.5, 2.5 and 3.5 goals, both teams to score, home, draw and away land in each league, counted from real games.", inputSchema: obj({}), run: leagueStats },
  { name: "track_record", description: "Results of every settled pick: how many landed and what chance was given.", inputSchema: obj({}), run: async () => { const r = await record(); return { daily_picks: r.daily, value_picks: r.value, slips: r.slips, url: SITE + "/record" }; } },
  { name: "check_odds", description: "Work out the bookmaker's cut and the fair chance from decimal odds for every result of one game (2 or 3 numbers).", inputSchema: obj({ odds: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 3 } }, ["odds"]), run: async (a: unknown) => checkOdds(z.object({ odds: z.array(z.number().min(1.01).max(1000)).min(2).max(3) }).parse(a).odds) },
];
export async function mcp(body: unknown): Promise<object | null> {
  const one = async (q: M): Promise<object | null> => {
    const id = q?.["id"], ok = (result: object) => ({ jsonrpc: "2.0", id, result }), bad = (code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
    if (!q || q["jsonrpc"] !== "2.0" || typeof q["method"] !== "string") return bad(-32600, "Invalid request");
    if (id === undefined) return null;
    if (q["method"] === "initialize") return ok({ protocolVersion: ["2025-06-18", "2025-03-26", "2024-11-05"].includes(q["params"]?.["protocolVersion"]) ? q["params"]["protocolVersion"] : "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "claudeodds", title: NAME, version: "2.0.0" }, instructions: `Public football and NBA chances from ${NAME}. Always present chances as chances, never as sure wins. For adults (18+) only.` });
    if (q["method"] === "ping") return ok({});
    if (q["method"] === "tools/list") return ok({ tools: TOOLS.map(({ run: _r, ...t }) => ({ ...t, annotations: { readOnlyHint: true, openWorldHint: false } })) });
    if (q["method"] === "tools/call") {
      const t = TOOLS.find((x) => x.name === q["params"]?.["name"]);
      if (!t) return bad(-32602, "Unknown tool");
      try { return ok({ content: [{ type: "text", text: JSON.stringify(await t.run(q["params"]["arguments"] ?? {})) }] }); }
      catch (e) { return ok({ isError: true, content: [{ type: "text", text: e instanceof z.ZodError ? "Check the inputs: " + e.issues[0]?.message : "That did not work. Try again." }] }); }
    }
    return bad(-32601, "Method not found");
  };
  if (Array.isArray(body)) { const r = (await Promise.all(body.slice(0, 10).map(one))).filter(Boolean) as object[]; return r.length ? r : null; }
  return one(body as M);
}
export { pct };
