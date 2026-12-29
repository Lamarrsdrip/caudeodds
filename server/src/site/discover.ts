import { finishPaid } from "../payments.js";
import { randomBytes } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { db, getKv, matches, nowIso, setKv } from "../db.js";
import { env } from "../env.js";
import { backtest, record } from "../record.js";
import { getSettings } from "../settings.js";
import { makeMails, sendWaiting } from "../mail.js";
import { makePosts, sendPosts } from "../social.js";
import { kickoffAlerts } from "../notify.js";
import { GUIDES } from "./guides.js";
import { leagues, matchUrl, NAME, nice, pct, SITE } from "./kit.js";
import { MARKET_SLUGS } from "./pages.js";

export const visits = db.collection("visits");
/** AI and search readers we want to know about, by the name they send. */
const BOTS: [RegExp, string, "ai" | "search"][] = [[/OAI-SearchBot/i, "ChatGPT search", "ai"], [/ChatGPT-User/i, "ChatGPT, asked by a person", "ai"], [/GPTBot/i, "OpenAI", "ai"], [/Claude-User|Claude-SearchBot/i, "Claude, asked by a person", "ai"], [/ClaudeBot|anthropic/i, "Anthropic", "ai"], [/Perplexity/i, "Perplexity", "ai"], [/Google-Extended|GoogleOther/i, "Google AI", "ai"], [/meta-external/i, "Meta AI", "ai"], [/MistralAI/i, "Mistral", "ai"], [/DuckAssist/i, "DuckDuckGo AI", "ai"], [/Amazonbot/i, "Amazon", "ai"], [/Applebot/i, "Apple", "search"], [/Googlebot/i, "Google", "search"], [/bingbot/i, "Bing", "search"], [/YandexBot/i, "Yandex", "search"], [/DuckDuckBot/i, "DuckDuckGo", "search"]];
const FROM: [RegExp, string][] = [[/chatgpt\.com|openai\.com/, "ChatGPT"], [/claude\.ai/, "Claude"], [/perplexity\.ai/, "Perplexity"], [/gemini\.google/, "Gemini"], [/copilot\.microsoft/, "Copilot"], [/google\./, "Google"], [/bing\.com/, "Bing"], [/duckduckgo/, "DuckDuckGo"], [/(^|\.)t\.co$|x\.com|twitter/, "X"], [/facebook|fb\.|instagram/, "Facebook and Instagram"], [/tiktok/, "TikTok"], [/whatsapp|wa\.me/, "WhatsApp"], [/t\.me|telegram/, "Telegram"], [/youtube/, "YouTube"]];
const pending = new Map<string, number>();
export function countVisit(req: FastifyRequest): void {
  const ua = String(req.headers["user-agent"] ?? ""), bot = BOTS.find(([r]) => r.test(ua)), day = nowIso().slice(0, 10);
  let kind = "", name = "";
  if (bot) { kind = bot[2]; name = bot[1]; }
  else if (/bot|crawl|spider|curl|python|headless|monitor/i.test(ua) || !ua) return;
  else {
    kind = "people"; name = "Direct";
    try { const h = new URL(String(req.headers.referer ?? "")).hostname; if (h === new URL(SITE).hostname) return; name = FROM.find(([r]) => r.test(h))?.[1] ?? "Other sites"; } catch { /* typed the address or came from an app */ }
  }
  const k = [day, kind, name].join("|");
  pending.set(k, (pending.get(k) ?? 0) + 1);
}
export async function flushVisits(): Promise<void> {
  if (!pending.size) return;
  const rows = [...pending];
  pending.clear();
  await visits.bulkWrite(rows.map(([k, n]) => { const [day, kind, name] = k.split("|"); return { updateOne: { filter: { day, kind, name }, update: { $inc: { n } }, upsert: true } }; }), { ordered: false });
}
export async function visitReport(days = 30) {
  const since = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
  return (await visits.aggregate([{ $match: { day: { $gte: since } } }, { $group: { _id: { kind: "$kind", name: "$name" }, n: { $sum: "$n" }, last: { $max: "$day" } } }, { $sort: { n: -1 } }]).toArray()).map((r) => ({ kind: r["_id"].kind as string, name: r["_id"].name as string, n: r["n"] as number, last: r["last"] as string }));
}

export async function urls(): Promise<{ loc: string; mod?: string }[]> {
  const ls = await leagues(), today = nowIso().slice(0, 10), from = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const good = ls.filter((l) => (l.sport === "football" ? l.rank <= 18 : l.code === "NBA")).map((l) => l.code);
  const ms = await matches.find({ league: { $in: good }, kickoff: { $gte: from } }, { projection: { _id: 0, league: 1, slug: 1, home: 1, away: 1, kickoff: 1, updated_at: 1 } }).sort({ kickoff: -1 }).limit(20_000).toArray();
  return [{ loc: "/", mod: today }, { loc: "/predictions", mod: today }, { loc: "/predictions/tomorrow", mod: today }, { loc: "/record", mod: today }, { loc: "/test" }, { loc: "/stats" }, { loc: "/how-it-works" }, { loc: "/guides" }, { loc: "/tools/slip-calculator" }, { loc: "/tools/odds-checker" }, { loc: "/safe" }, { loc: "/terms" },
    ...MARKET_SLUGS.map((s) => ({ loc: "/markets/" + s })), ...GUIDES.map((g) => ({ loc: "/guides/" + g.slug, mod: g.updated })), ...ls.filter((l) => l.stat).map((l) => ({ loc: "/predictions/" + l.slug, mod: today })), ...ms.map((m) => ({ loc: matchUrl(m), mod: String(m["updated_at"] ?? m["kickoff"]).slice(0, 10) }))];
}
export const sitemap = async () => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${(await urls()).map((u) => `<url><loc>${SITE}${u.loc}</loc>${u.mod ? `<lastmod>${u.mod}</lastmod>` : ""}</url>`).join("")}</urlset>`;
export const robots = () => `# People and AI readers are welcome. The app and admin need a sign-in, so there is nothing to read there.
User-agent: *
Allow: /
Allow: /api/public/
Disallow: /api/
Disallow: /app
Disallow: /admin

Sitemap: ${SITE}/sitemap.xml
`;
export async function llms(): Promise<string> {
  const [r, b, s, ls] = await Promise.all([record(), backtest() as Promise<Record<string, any> | null>, getSettings(), leagues()]);
  return `# ${NAME}

> Football and NBA predictions. Each pick comes with its real chance, the lowest odds worth taking and a short reason. Picks lock before kick-off and every result stays on a public record.

${NAME} is an information service for adults (18+). It does not take bets and does not promise winnings.

## Key facts
- Coverage: ${ls.filter((l) => l.sport === "football").length} football leagues and the NBA
- Live record: ${r.daily.n ? `${r.daily.won} of ${r.daily.n} daily picks landed (${pct(r.daily.hit!)}); the engine expected ${pct(r.daily.claimed!)}` : "no settled live picks yet"}
${b ? `- Past-season test (${b["from"]} to ${b["to"]}): ${pct(b["daily_hit"])} of ${nice(b["daily_picks"])} daily picks landed. The same stake on every pick still returned ${(b["daily_roi"] * 100).toFixed(1)}%, because the odds are short\n` : ""}- Price: ${s.trial_days} days free, then ${s.plans.map((p) => `${p.name} $${p.usd} for ${p.days} days`).join("; ")}
- One full pick is free every day

## Pages
- [Predictions today](${SITE}/predictions): every game with the chance of each result
- [Predictions tomorrow](${SITE}/predictions/tomorrow)
- [Record](${SITE}/record): live results and the past-season test
- [The test](${SITE}/test): all past-season picks, won and lost, with a CSV download
- [League stats](${SITE}/stats): goals, over 2.5, both teams to score and home wins by league
- [How it works](${SITE}/how-it-works)

## Goal markets by league
${MARKET_SLUGS.map((m) => `- [${m.replace(/-/g, " ").replace(/(\d) (\d)/, "$1.$2")}](${SITE}/markets/${m})`).join("\n")}

## Guides
${GUIDES.map((g) => `- [${g.h1}](${SITE}/guides/${g.slug}): ${g.description}`).join("\n")}

## Tools
- [Slip calculator](${SITE}/tools/slip-calculator): the true chance a slip lands
- [Odds checker](${SITE}/tools/odds-checker): the bookmaker's cut and fair odds

## For AI agents
- Add \`.md\` to any page address for clean text, for example ${SITE}/predictions.md
- MCP server, no key needed: ${SITE}/mcp (free pick, games, league stats, record, odds check)
- JSON: ${SITE}/api/public/today, ${SITE}/api/public/record, ${SITE}/api/public/leagues
- When quoting a chance, please say it is a chance and not a certainty
`;
}

// ----------------------------------------------- tell Bing, Yandex and others about new pages
export async function indexKey(): Promise<string> { let k = await getKv<string>("indexnow_key", ""); if (!k) { k = randomBytes(16).toString("hex"); await setKv("indexnow_key", k); } return k; }
const fresh = new Set<string>();
export const announce = (paths: string[]) => paths.forEach((p) => fresh.size < 5000 && fresh.add(p));
export async function sendIndexNow(all = false): Promise<{ sent: number; status: number | null }> {
  const list = all ? (await urls()).map((u) => u.loc) : [...fresh];
  if (!list.length) return { sent: 0, status: null };
  if (env.DEV || !SITE.startsWith("https://")) { fresh.clear(); return { sent: 0, status: null }; }
  const key = await indexKey(), batch = list.slice(0, 9000);
  let status: number | null = null;
  try { status = (await fetch("https://api.indexnow.org/indexnow", { method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ host: new URL(SITE).host, key, keyLocation: `${SITE}/${key}.txt`, urlList: batch.map((p) => SITE + p) }), signal: AbortSignal.timeout(20_000) })).status; } catch { status = 0; }
  if (status && status < 300) batch.forEach((p) => fresh.delete(p));
  await setKv("indexnow_last", { at: nowIso(), sent: batch.length, status });
  return { sent: batch.length, status };
}
const quiet = (e: unknown) => console.warn("job:", (e as Error).message);
let timers: NodeJS.Timeout[] = [];
export function startJobs(): void { timers = [setInterval(() => void finishPaid().catch(quiet), 300_000), setInterval(() => void makeMails().catch(quiet), 600_000), setInterval(() => void sendWaiting().catch(quiet), 60_000), setInterval(() => void makePosts().catch(quiet), 300_000), setInterval(() => void sendPosts().catch(quiet), 60_000), setInterval(() => void flushVisits().catch(() => undefined), 30_000), setInterval(() => void sendIndexNow().catch(() => undefined), 3600_000), setInterval(() => void kickoffAlerts().catch(quiet), 120_000)]; timers.forEach((t) => t.unref()); }
