import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ip, limit } from "../auth.js";
import { matches } from "../db.js";
import { env } from "../env.js";
import { stopMail } from "../mail.js";
import { record } from "../record.js";
import { getSettings } from "../settings.js";
import { finishX } from "../social.js";
import { countVisit, indexKey, llms, robots, sitemap } from "../site/discover.js";
import { leagues, markdown, matchUrl, type Page, render, SITE } from "../site/kit.js";
import { leagueStats, mcp, today } from "../site/mcp.js";
import { homeCard, matchCard } from "../site/og.js";
import * as P from "../site/pages.js";
import { testCsv } from "../site/testdata.js";

const memo = new Map<string, { at: number; page: Page }>();
/** Pages are the same for every visitor, so one copy is kept for a minute. */
async function cached(path: string, make: () => Promise<Page | null>): Promise<Page | null> {
  const hit = memo.get(path);
  if (hit && Date.now() - hit.at < (env.DEV ? 0 : 60_000)) return hit.page;
  const page = await make();
  if (page && page.status !== 404) { if (memo.size > 800) memo.delete(memo.keys().next().value!); memo.set(path, { at: Date.now(), page }); }
  return page;
}
async function resolve(path: string): Promise<Page | { to: string } | null> {
  const fixed: Record<string, () => Promise<Page>> = { "/": P.home, "/predictions": () => P.day("today"), "/predictions/tomorrow": () => P.day("tomorrow"), "/stats": P.stats, "/guides": P.guides, "/tools/slip-calculator": P.slipTool, "/tools/odds-checker": P.oddsTool, "/record": P.recordPage, "/how-it-works": P.how, "/safe": async () => P.safePage(), "/terms": async () => P.terms() };
  if (Object.hasOwn(fixed, path)) return fixed[path]!();
  const [, a, b, c, d] = path.split("/");
  if (a === "predictions" && b === "today") return { to: "/predictions" };
  if (a === "test" && !d) {
    const page = (x?: string) => (x && /^[1-9]\d{0,3}$/.test(x) ? Number(x) : null);
    if (page(b) === 1 || page(c) === 1) return { to: page(b) === 1 ? "/test" : `/test/${b}` };
    if (!b || (page(b) && !c)) return P.testPage(null, page(b) ?? 1);
    return c && !page(c) ? null : P.testPage(b, page(c) ?? 1);
  }
  if (a === "guides" && b && !c) return P.guide(b);
  if (a === "markets" && b && !c) return P.market(b);
  if (a === "predictions" && b && !d) {
    const l = (await leagues()).find((x) => x.slug === b);
    if (!l) return null;
    if (!c) return P.league(l);
    const m = await matches.findOne({ league: l.code, slug: c }, { projection: { _id: 0 } });
    return m ? P.match(l, m) : null;
  }
  return null;
}
async function serve(req: FastifyRequest, reply: FastifyReply): Promise<unknown> {
  let path = req.url.split("?")[0]!;
  try { path = decodeURI(path); } catch { /* a broken address simply will not match anything */ }
  if (path.length > 1 && path.endsWith("/")) return reply.redirect(path.replace(/\/+$/, "") || "/", 301);
  if (/^www\./.test(req.hostname) && !new URL(SITE).hostname.startsWith("www.")) return reply.redirect(SITE + req.url, 301);
  const wantsMd = path.endsWith(".md") || String(req.headers.accept ?? "").startsWith("text/markdown");
  if (path.endsWith(".md")) path = path === "/index.md" ? "/" : path.slice(0, -3);
  let to = "";
  const page = (await cached(path, async () => { const r = await resolve(path); if (r && "to" in r) { to = r.to; return null; } return r; }));
  if (to) return reply.redirect(to, 301);
  countVisit(req);
  const p = page ?? P.missing();
  reply.code(p.status ?? 200).header("vary", "Accept").header("cache-control", p.status ? "no-cache" : "public, max-age=60, stale-while-revalidate=600");
  if (wantsMd) return reply.type("text/markdown; charset=utf-8").header("x-robots-tag", "noindex").send(markdown(p));
  return reply.type("text/html; charset=utf-8").header("link", `<${SITE}/llms.txt>; rel="describedby"; type="text/plain", <${SITE}/sitemap.xml>; rel="sitemap"`).send(await render(p));
}

export async function siteRoutes(app: FastifyInstance) {
  for (const u of ["/", "/index.md", "/predictions", "/predictions/*", "/predictions.md", "/markets/*", "/stats", "/stats.md", "/guides", "/guides/*", "/guides.md", "/tools/*", "/record", "/record.md", "/test", "/test/*", "/test.md", "/how-it-works", "/how-it-works.md", "/safe", "/safe.md", "/terms", "/terms.md"]) app.get(u, serve);
  app.get("/robots.txt", async (_r, reply) => reply.type("text/plain").send(robots()));
  app.get("/sitemap.xml", async (_r, reply) => reply.type("application/xml").header("cache-control", "public, max-age=900").send(await sitemap()));
  app.get("/llms.txt", async (req, reply) => { countVisit(req); return reply.type("text/plain; charset=utf-8").send(await llms()); });
  app.get("/:key.txt", async (req, reply) => { const k = await indexKey(); return (req.params as { key: string }).key === k ? reply.type("text/plain").send(k) : reply.callNotFound(); });
  const image = (reply: FastifyReply, b: Buffer) => reply.type("image/png").header("cache-control", "public, max-age=3600").send(b);
  app.get("/test.csv", async (_r, reply) => reply.type("text/csv; charset=utf-8").header("content-disposition", "attachment; filename=claudeodds-test-picks.csv").header("cache-control", "public, max-age=86400").send(testCsv()));
  app.get("/og/default.png", async (_r, reply) => image(reply, homeCard()));
  app.get("/og/match/:id", async (req, reply) => {
    limit("og:" + ip(req), 120, 60);
    const m = await matches.findOne({ id: (req.params as { id: string }).id.replace(/\.png$/, "") });
    return image(reply, m ? matchCard(m, (await getSettings()).public_chances) : homeCard());
  });
  app.get("/api/x/callback", async (req, reply) => {
    const q = req.query as { state?: string; code?: string };
    try { await finishX(String(q.state ?? ""), String(q.code ?? "")); return reply.redirect("/admin/social"); } catch (e) { return reply.redirect("/admin/social?error=" + encodeURIComponent((e as Error).message)); }
  });
  app.get("/unsubscribe", async (req, reply) => { const q = req.query as { u?: string; t?: string }; return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(await render(P.unsubscribe(String(q.u ?? ""), String(q.t ?? "")))); });
  // The "Unsubscribe" button inside Gmail and Apple Mail posts a small form straight here.
  void app.register(async (a) => {
    for (const t of ["application/x-www-form-urlencoded", "multipart/form-data"]) a.addContentTypeParser(t, { parseAs: "string", bodyLimit: 4096 }, (_r, _b, done) => done(null, {}));
    a.post("/unsubscribe", async (req, reply) => { limit("unsub:" + ip(req), 30, 600); const q = req.query as { u?: string; t?: string }; return reply.code((await stopMail(String(q.u ?? ""), String(q.t ?? ""))) ? 200 : 400).send({}); });
  });
  // Old and short links to a match by its id.
  app.get("/m/:id", async (req, reply) => { const m = await matches.findOne({ id: (req.params as { id: string }).id }); return m ? reply.redirect(matchUrl(m), 301) : reply.callNotFound(); });

  const open = (reply: FastifyReply) => reply.header("access-control-allow-origin", "*");
  app.get("/api/public/today", async (req, reply) => { limit("pub:" + ip(req), 60, 60); open(reply); return today(/^\d{4}-\d{2}-\d{2}$/.test((req.query as { day?: string }).day ?? "") ? (req.query as { day: string }).day : undefined); });
  app.get("/api/public/record", async (req, reply) => { limit("pub:" + ip(req), 60, 60); open(reply); const { daily, value, slips } = await record(); return { daily_picks: daily, value_picks: value, slips }; });
  app.get("/api/public/leagues", async (req, reply) => { limit("pub:" + ip(req), 60, 60); open(reply); return { leagues: await leagueStats() }; });
  app.options("/mcp", async (_r, reply) => open(reply).header("access-control-allow-methods", "POST, OPTIONS").header("access-control-allow-headers", "content-type, accept, mcp-protocol-version, mcp-session-id, authorization").code(204).send());
  app.get("/mcp", async (_r, reply) => reply.code(405).header("allow", "POST").send({ error: "Send MCP requests with POST" }));
  app.post("/mcp", { bodyLimit: 100_000 }, async (req, reply) => { limit("mcp:" + ip(req), 60, 60); open(reply); const r = await mcp(req.body); return r ? reply.send(r) : reply.code(202).send(); });
}
