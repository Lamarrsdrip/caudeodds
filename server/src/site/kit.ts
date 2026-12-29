import { readFileSync } from "node:fs";
import { getKv } from "../db.js";
import { env } from "../env.js";

export const NAME = "ClaudeOdds";
export const SITE = env.SITE_URL;
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const slug = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’.]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const pct = (p: number) => Math.round(p * 100) + "%";
export const nice = (n: number) => n.toLocaleString("en-US");
const utc = (iso: string) => new Date(iso);
export const hour = (iso: string) => utc(iso).toISOString().slice(11, 16);
export const longDay = (iso: string) => utc(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const shortDay = (iso: string) => utc(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** Printed in UTC; the page script switches it to the reader's own clock. */
export const time = (iso: string, kind: "hour" | "day" = "hour") => `<time datetime="${esc(iso)}" data-t="${kind}">${kind === "hour" ? hour(iso) : shortDay(iso)}</time>`;

// ---------------------------------------------------------------- leagues
export interface Stat { sport: string; games: number; from: string; to: string; goals: number; home: number; draw: number; away: number; o15: number; o25: number; o35: number; btts: number; corners: number | null; score: [string, number]; points: number; margin: number; close: number }
export interface League { code: string; name: string; country: string; sport: "football" | "basketball"; rank: number; slug: string; title: string; stat: Stat | null }
const shipped = JSON.parse(readFileSync(new URL("../../data/leagues.json", import.meta.url), "utf8")) as { leagues: Omit<League, "slug" | "title" | "stat">[]; stats: Record<string, Stat> };
const CLEAR = new Set(["Premier League", "La Liga", "Bundesliga", "Ligue 1", "Eredivisie", "MLS", "Liga MX", "NBA", "WNBA"]);
export async function leagues(): Promise<League[]> {
  const fresh = (await getKv<{ league_stats?: Record<string, Stat> }>("engine_status", {})).league_stats ?? {};
  return shipped.leagues.map((l) => {
    const own = l.sport === "basketball" || (CLEAR.has(l.name) && !["RUS", "AUT"].includes(l.code));
    return { ...l, slug: l.sport === "basketball" ? slug(l.name) : slug(l.country + " " + l.name), title: own ? l.name : `${l.country} ${l.name}`, stat: fresh[l.code] ?? shipped.stats[l.code] ?? null };
  }).sort((a, b) => (a.sport === b.sport ? a.rank - b.rank : a.sport === "football" ? -1 : 1));
}
export const matchSlug = (m: { home: string; away: string; kickoff: string }) => `${slug(m.home)}-vs-${slug(m.away)}-${utc(m.kickoff).toISOString().slice(0, 10)}`;
export const leagueSlug = (code: string) => { const l = shipped.leagues.find((x) => x.code === code); return l ? (l.sport === "basketball" ? slug(l.name) : slug(l.country + " " + l.name)) : "other"; };
export const matchUrl = (m: Record<string, any>) => `/predictions/${leagueSlug(m["league"])}/${m["slug"] ?? matchSlug(m as never)}`;

// ---------------------------------------------------------------- drawings
const initials = (name: string) => { const w = name.replace(/\b(FC|CF|AC|AS|SC|SV|1\.)\b/g, "").trim().split(/\s+/); return (w.length > 1 ? w[0]![0]! + w[1]![0]! : name.slice(0, 2)).toUpperCase(); };
/** The club's logo from the feed, or a plain disc with its initials. */
export function crest(name: string, logo?: string | null, size = 24): string {
  if (logo) return `<img class="crest" src="${esc(logo)}" alt="" width="${size}" height="${size}" loading="lazy">`;
  return `<svg class="crest" width="${size}" height="${size}" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19.5" fill="#fff"/><text x="20" y="25.5" text-anchor="middle" font-family="Archivo" font-size="15" font-weight="700" fill="#0a3b2e">${esc(initials(name))}</text></svg>`;
}
export function poisson(h: number, a: number): number[][] {
  const f = [1, 1, 2, 6, 24, 120], p = (l: number, k: number) => (Math.exp(-l) * l ** k) / f[k]!;
  return Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => Math.round(p(h, i) * p(a, j) * 1000)));
}
/** A bubble filled up to our chance. The tangerine line is the chance the odds need. */
export const chance = (p: number, price: number | null, size = 64) => `<span class="cb" style="--p:${p.toFixed(3)};--d:${size}px${price ? `;--need:${Math.min(0.97, 1 / price).toFixed(3)}` : ""}"><b>${pct(p)}</b>${price ? "<i></i>" : ""}</span>`;
/** The score map: every scoreline from 0-0 to 5-5, darker when likelier. */
export function scoreMap(grid: number[][], home: string, away: string): string {
  const max = Math.max(...grid.flat()), top = grid.flat().indexOf(max);
  return `<figure class="smap" role="img" aria-label="Score map. Likeliest score: ${esc(home)} ${Math.floor(top / 6)}, ${esc(away)} ${top % 6}"><div class="cells">${grid.map((r, i) => r.map((v, j) => { const s = v / max; return `<i class="${i === j ? "d" : ""}${s > 0.45 ? " dk" : ""}${i * 6 + j === top ? " best" : ""}" style="--s:${s.toFixed(2)}">${s >= 0.3 ? `${i}–${j}` : ""}</i>`; }).join("")).join("")}</div><figcaption>Darker means likelier. ${esc(home)} goals go down, ${esc(away)} goals go across.</figcaption></figure>`;
}
export const formDots = (f: unknown[][]) => `<span class="formdots">${f.map((g) => `<span class="${esc(g[0])}">${esc(g[0])}</span>`).join("")}</span>`;
export const tri = (p: { h: number; d?: number; a: number }, home: string, away: string, sport = "football") => {
  const cells: [string, number, string][] = p.d == null ? [["h", p.h, home], ["a", p.a, away]] : [["h", p.h, home], ["d", p.d, "Draw"], ["a", p.a, away]];
  return `<div class="tribar ${sport}" role="img" aria-label="${cells.map((c) => `${esc(c[2])} ${pct(c[1])}`).join(", ")}">${cells.map(([k, v]) => `<span class="${k}" style="flex:${Math.max(0.12, v).toFixed(3)}">${pct(v)}</span>`).join("")}</div><div class="triname">${cells.map(([, , n]) => `<span>${esc(n)}</span>`).join("")}</div>`;
};

// ------------------------------------------------------------------ layout
export interface Page {
  path: string; title: string; description: string; body: string; crumbs?: [string, string][]; ld?: object[]; image?: string; index?: boolean; status?: number; type?: "website" | "article"; modified?: string; wide?: boolean;
}
let assets: { css: string; js: string; fonts: string[] } | null = null;
function files() {
  if (assets) return assets;
  try {
    const m = JSON.parse(readFileSync(new URL("../../public/manifest.build.json", import.meta.url), "utf8")) as Record<string, { file: string; css?: string[]; assets?: string[]; imports?: string[] }>;
    const e = m["src/site.js"]!, css = e.css?.[0] ?? (e.imports ?? []).flatMap((i) => m[i]?.css ?? [])[0]; // the build may move shared styles into their own chunk
    if (!css) throw new Error("No stylesheet in the web build");
    return (assets = { css: "/" + css, js: "/" + e.file, fonts: Object.values(m).map((x) => x.file).concat(Object.values(m).flatMap((x) => x.assets ?? [])).filter((f, i, a) => /(archivo-latin-wdth|gabarito-latin-wght).*woff2$/.test(f) && a.indexOf(f) === i) });
  } catch { return { css: "", js: "", fonts: [] as string[] }; }
}
const NAV: [string, string][] = [["/predictions", "Predictions"], ["/record", "Record"], ["/stats", "Stats"], ["/guides", "Guides"]];
export const ORG = { "@type": "Organization", "@id": SITE + "/#org", name: NAME, url: SITE + "/", logo: SITE + "/icon-512.png", description: "Football and NBA predictions with the real chance of each pick and a public record of every result." };
const json = (o: object) => JSON.stringify(o).replace(/</g, "\\u003c");

export async function render(p: Page): Promise<string> {
  const url = SITE + p.path, f = files(), v = await getKv<{ google?: string; bing?: string }>("seo_verify", {}), img = SITE + (p.image ?? "/og/default.png");
  const graph: object[] = [ORG, { "@type": "WebSite", "@id": SITE + "/#site", url: SITE + "/", name: NAME, inLanguage: "en", publisher: { "@id": SITE + "/#org" } },
    { "@type": "WebPage", "@id": url, url, name: p.title, description: p.description, isPartOf: { "@id": SITE + "/#site" }, inLanguage: "en", ...(p.modified ? { dateModified: p.modified } : {}) }, ...(p.ld ?? [])];
  if (p.crumbs) graph.push({ "@type": "BreadcrumbList", itemListElement: [["Home", "/"], ...p.crumbs, [p.title, p.path]].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + path })) });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"><title>${esc(p.title.includes(NAME) || p.title.length > 53 ? p.title : `${p.title} | ${NAME}`)}</title><meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${esc(url)}"><meta name="robots" content="${p.index === false ? "noindex, follow" : "index, follow, max-image-preview:large, max-snippet:-1"}"><meta name="theme-color" content="#dff3e8">
<meta property="og:type" content="${p.type ?? "website"}"><meta property="og:site_name" content="${NAME}"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="rating" content="adult-gambling">
${v.google ? `<meta name="google-site-verification" content="${esc(v.google)}">` : ""}${v.bing ? `<meta name="msvalidate.01" content="${esc(v.bing)}">` : ""}<link rel="icon" href="/favicon.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.json"><link rel="alternate" type="text/markdown" href="${esc(p.path === "/" ? "/index.md" : p.path + ".md")}">
${f.fonts.map((x) => `<link rel="preload" href="/${x}" as="font" type="font/woff2" crossorigin>`).join("")}${f.css ? `<link rel="stylesheet" href="${f.css}"><script type="module" src="${f.js}"></script>` : ""}<script type="application/ld+json">${json({ "@context": "https://schema.org", "@graph": graph })}</script></head><body class="site">
<a class="skip" href="#main">Skip to content</a><header class="top"><div class="in"><a href="/" class="brand"><img src="/mark.png" alt="" width="30" height="30">ClaudeOdds</a><nav class="nav row" aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}"${p.path.startsWith(h) ? ' class="active" aria-current="page"' : ""}>${t}</a>`).join("")}</nav><span class="row"><a class="btn line mini ondark" href="/login" data-guest>Sign in</a><a class="btn gold mini" href="/join" data-cta>Start free</a></span></div></header><nav class="subnav" aria-label="Sections">${NAV.map(([h, t]) => `<a href="${h}"${p.path.startsWith(h) ? ' class="active"' : ""}>${t}</a>`).join("")}</nav>
<main id="main" class="${p.wide ? "" : "main narrow"}">${p.crumbs ? `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${p.crumbs.map(([n, h]) => `<a href="${h}">${esc(n)}</a>`).join("")}</nav>` : ""}${p.body}</main>
<footer class="foot"><div class="cols4"><section><h2>Predictions</h2><a href="/predictions">Today</a><a href="/predictions/tomorrow">Tomorrow</a><a href="/predictions/england-premier-league">Premier League</a><a href="/predictions/nba">NBA</a></section><section><h2>Markets</h2><a href="/markets/over-2-5-goals">Over 2.5 goals</a><a href="/markets/over-1-5-goals">Over 1.5 goals</a><a href="/markets/both-teams-to-score">Both teams to score</a><a href="/markets/double-chance">Double chance</a></section><section><h2>Free tools</h2><a href="/tools/slip-calculator">Slip calculator</a><a href="/tools/odds-checker">Odds checker</a><a href="/stats">League stats</a><a href="/guides">Guides</a></section><section><h2>${NAME}</h2><a href="/how-it-works">How it works</a><a href="/record">Record</a><a href="/test">The past-season test</a><a href="/safe">Play safe</a><a href="/terms">Terms and privacy</a></section></div><div><p>18+ only. ${NAME} gives information, it does not take bets. No pick is certain. Only bet what you can afford to lose.</p><p>Sports data: <a href="https://sportscore.com/" rel="noopener">SportScore</a></p><p>Made by emriz.eth</p></div></footer></body></html>`;
}

/** The same page as clean text, for AI readers. Built from the page itself so the two never differ. */
export function markdown(p: Page): string {
  const t = p.body.replace(/<(svg|figure|form|script|style)\b[\s\S]*?<\/\1>/g, "").replace(/<div class="triname">[\s\S]*?<\/div>/g, "")
    .replace(/<div class="tribar[^>]*aria-label="([^"]*)"[\s\S]*?<\/div>/g, "\nChances: $1\n").replace(/<div class="bar"[^>]*>[\s\S]*?<\/div>/g, "")
    .replace(/<a class="mrow" href="([^"]+)"><span class="mtime[^>]*>([\s\S]*?)<\/span><span class="mteams"><span>([\s\S]*?)<\/span><span>([\s\S]*?)<\/span><\/span>([\s\S]*?)<\/a>/g, (_, h: string, k: string, x: string, y: string, z: string) => { const c = (v: string) => v.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); return `\n- ${c(k)} [${c(x)} v ${c(y)}](${SITE}${h})${c(z) ? ": " + c(z).split(" ").join(" / ") : ""}\n`; })
    .replace(/<div><div class="v[^>]*>([\s\S]*?)<\/div><div class="k">([\s\S]*?)<\/div><\/div>/g, "\n- $2: $1\n")
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g, (_, h: string, x: string) => { const l = x.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); return l ? ` [${l}](${h.startsWith("/") ? SITE + h : h}) ` : ""; })
    .replace(/<tr[^>]*>([\s\S]*?)<\/tr>/g, (_, r: string) => { const c = [...r.matchAll(/<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/g)].map((x) => x[1]!.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()); return `\n| ${c.join(" | ")} |${/<th/.test(r) && !/<td/.test(r) ? `\n|${c.map(() => " --- |").join("")}` : ""}`; })
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/g, "\n# $1\n").replace(/<(h2|summary)[^>]*>([\s\S]*?)<\/\1>/g, "\n## $2\n").replace(/<h3[^>]*>([\s\S]*?)<\/h3>/g, "\n### $1\n").replace(/<li[^>]*>/g, "\n- ")
    .replace(/<\/(p|div|section|article|ul|ol|table|details|header)>/g, "\n").replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, " ");
  const plain = t.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/ ([.,;:])/g, "$1").replace(/\n{3,}/g, "\n\n").trim();
  return `${plain}\n\n---\nSource: ${SITE}${p.path}\n18+ only. No pick is certain.\n`;
}
