import { readFileSync } from "node:fs";
import { getKv } from "../db.js";
import { env } from "../env.js";

export const NAME = "ClaudeOdds";
export const SITE = env.SITE_URL;
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const slug = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/['’.]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
export const pct = (p: number) => Math.round(p * 100) + "%";
export const nice = (n: number) => n.toLocaleString("en-US");
const lagos = (iso: string) => new Date(Date.parse(iso) + 3600_000);
export const hour = (iso: string) => lagos(iso).toISOString().slice(11, 16);
export const longDay = (iso: string) => lagos(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
export const shortDay = (iso: string) => lagos(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
/** Printed in Lagos time; the page script switches it to the reader's own clock. */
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
export const matchSlug = (m: { home: string; away: string; kickoff: string }) => `${slug(m.home)}-vs-${slug(m.away)}-${lagos(m.kickoff).toISOString().slice(0, 10)}`;
export const leagueSlug = (code: string) => { const l = shipped.leagues.find((x) => x.code === code); return l ? (l.sport === "basketball" ? slug(l.name) : slug(l.country + " " + l.name)) : "other"; };
export const matchUrl = (m: Record<string, any>) => `/predictions/${leagueSlug(m["league"])}/${m["slug"] ?? matchSlug(m as never)}`;

// ---------------------------------------------------------------- drawings
const KITS: [string, string][] = [["#c8102e", "#f7e9ea"], ["#0b4ea2", "#dbe7fb"], ["#6cabdd", "#1c2c5b"], ["#f2b514", "#231f20"], ["#0a7d43", "#f2d64b"], ["#7a263a", "#8fd0ee"], ["#d7343a", "#171313"], ["#5a2d81", "#e0d5ec"], ["#f0803c", "#0f4c8a"], ["#1a2f66", "#f4f4f4"], ["#147f86", "#f3e9d7"], ["#8c2f39", "#f0c33c"]];
/** Team badge: the club logo when the feed has one, else a shield cut by our slash. */
export function crest(name: string, logo?: string | null, size = 26): string {
  if (logo) return `<img class="crest" src="${esc(logo)}" alt="" width="${size}" height="${size}" loading="lazy" style="width:${size}px;height:${size}px">`;
  let h = 7;
  for (const c of name) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  const [a, b] = KITS[h % KITS.length]!, id = "k" + h.toString(36) + size, words = name.replace(/\b(FC|CF|AC|AS|SC|SV|1\.)\b/g, "").trim().split(/\s+/), init = (words.length > 1 ? words[0]![0]! + words[1]![0]! : name.slice(0, 2)).toUpperCase();
  return `<svg class="crest" width="${size}" height="${size}" viewBox="0 0 40 44" aria-hidden="true"><clipPath id="${id}"><path d="M20 1 38 6v17c0 10-8 16-18 20C10 39 2 33 2 23V6z"/></clipPath><g clip-path="url(#${id})"><path d="M0 0h40v44H0z" fill="${a}"/><path d="M27 0h13v44H9z" fill="${b}"/></g><path d="M20 1 38 6v17c0 10-8 16-18 20C10 39 2 33 2 23V6z" fill="none" stroke="#0c1a33" stroke-opacity=".22" stroke-width="1.6"/><text x="20" y="27" text-anchor="middle" font-size="14.5" font-weight="700" fill="#fff" stroke="#0c1a33" stroke-width="3" paint-order="stroke" stroke-linejoin="round">${esc(init)}</text></svg>`;
}
export function poisson(h: number, a: number): number[][] {
  const f = [1, 1, 2, 6, 24, 120], p = (l: number, k: number) => (Math.exp(-l) * l ** k) / f[k]!;
  return Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => Math.round(p(h, i) * p(a, j) * 1000)));
}
/** The score map: every scoreline from 0-0 to 5-5, brighter when more likely. */
export function scoreMap(grid: number[][], home: string, away: string): string {
  const max = Math.max(...grid.flat()), cells = grid.map((r, i) => r.map((v, j) => {
    const s = Math.sqrt(v / max), kind = i > j ? "h" : i === j ? "d" : "a";
    return `<i class="${kind}${v === max ? " top" : ""}" style="--s:${s.toFixed(2)};--n:${i + j}">${v === max || v >= max * 0.55 ? `${i}–${j}` : ""}</i>`;
  }).join("")).join(""), top = grid.flat().indexOf(max);
  return `<figure class="smap" role="img" aria-label="Score map. Likeliest score: ${esc(home)} ${Math.floor(top / 6)}, ${esc(away)} ${top % 6}"><div class="cells">${cells}</div><figcaption><span><b class="h"></b>${esc(home)}</span><span><b class="d"></b>Draw</span><span><b class="a"></b>${esc(away)}</span></figcaption></figure>`;
}
export const PITCH = `<svg class="pitch" viewBox="0 0 1200 520" preserveAspectRatio="xMidYMax slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><path d="M-160 520 250 96h700l410 424M600 96v424M59 293h1082"/><ellipse cx="600" cy="262" rx="150" ry="58"/><ellipse cx="600" cy="262" rx="5" ry="2.4" fill="currentColor"/><path d="M395 96 366 142h468l-29-46M480 96l-11 20h262l-11-20M523 142q77 32 154 0"/><path d="M130 520 268 402h664l138 118"/></g></svg>`;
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
    const m = JSON.parse(readFileSync(new URL("../../public/manifest.build.json", import.meta.url), "utf8")) as Record<string, { file: string; css?: string[]; assets?: string[] }>;
    const e = m["src/site.js"]!;
    return (assets = { css: "/" + e.css![0], js: "/" + e.file, fonts: Object.values(m).map((x) => x.file).concat(Object.values(m).flatMap((x) => x.assets ?? [])).filter((f, i, a) => /(archivo-latin-wdth|caslon-display-latin-400).*woff2$/.test(f) && a.indexOf(f) === i) });
  } catch { return { css: "", js: "", fonts: [] as string[] }; }
}
const NAV: [string, string][] = [["/predictions", "Predictions"], ["/stats", "Stats"], ["/guides", "Guides"], ["/record", "Record"]];
export const ORG = { "@type": "Organization", "@id": SITE + "/#org", name: NAME, url: SITE + "/", logo: SITE + "/icon-512.png", description: "Football and NBA predictions with the real chance of each pick and a public record of every result." };
const json = (o: object) => JSON.stringify(o).replace(/</g, "\\u003c");

export async function render(p: Page): Promise<string> {
  const url = SITE + p.path, f = files(), v = await getKv<{ google?: string; bing?: string }>("seo_verify", {}), img = SITE + (p.image ?? "/og/default.png");
  const graph: object[] = [ORG, { "@type": "WebSite", "@id": SITE + "/#site", url: SITE + "/", name: NAME, inLanguage: "en", publisher: { "@id": SITE + "/#org" } },
    { "@type": "WebPage", "@id": url, url, name: p.title, description: p.description, isPartOf: { "@id": SITE + "/#site" }, inLanguage: "en", ...(p.modified ? { dateModified: p.modified } : {}) }, ...(p.ld ?? [])];
  if (p.crumbs) graph.push({ "@type": "BreadcrumbList", itemListElement: [["Home", "/"], ...p.crumbs, [p.title, p.path]].map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: SITE + path })) });
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>${esc(p.title.includes(NAME) || p.title.length > 53 ? p.title : `${p.title} | ${NAME}`)}</title><meta name="description" content="${esc(p.description)}">
<link rel="canonical" href="${esc(url)}"><meta name="robots" content="${p.index === false ? "noindex, follow" : "index, follow, max-image-preview:large, max-snippet:-1"}"><meta name="theme-color" content="#081225">
<meta property="og:type" content="${p.type ?? "website"}"><meta property="og:site_name" content="${NAME}"><meta property="og:title" content="${esc(p.title)}"><meta property="og:description" content="${esc(p.description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:image" content="${esc(img)}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image"><meta name="rating" content="adult-gambling">
${v.google ? `<meta name="google-site-verification" content="${esc(v.google)}">` : ""}${v.bing ? `<meta name="msvalidate.01" content="${esc(v.bing)}">` : ""}<link rel="icon" href="/favicon.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/manifest.json"><link rel="alternate" type="text/markdown" href="${esc(p.path === "/" ? "/index.md" : p.path + ".md")}">
${f.fonts.map((x) => `<link rel="preload" href="/${x}" as="font" type="font/woff2" crossorigin>`).join("")}${f.css ? `<link rel="stylesheet" href="${f.css}"><script type="module" src="${f.js}"></script>` : ""}<script type="application/ld+json">${json({ "@context": "https://schema.org", "@graph": graph })}</script></head><body class="site">
<a class="skip" href="#main">Skip to content</a><header class="top"><div class="in"><a href="/" class="brand"><img src="/mark.png" alt="" width="30" height="30">Claude<em>Odds</em></a><nav class="nav row" aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}"${p.path.startsWith(h) ? ' class="active" aria-current="page"' : ""}>${t}</a>`).join("")}</nav><span class="row"><a class="btn line mini ondark" href="/login" data-guest>Sign in</a><a class="btn gold mini" href="/join" data-cta>Start free</a></span></div><nav class="subnav" aria-label="Sections">${NAV.map(([h, t]) => `<a href="${h}"${p.path.startsWith(h) ? ' class="active"' : ""}>${t}</a>`).join("")}</nav></header>
<main id="main" class="${p.wide ? "" : "main narrow"}">${p.crumbs ? `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${p.crumbs.map(([n, h]) => `<a href="${h}">${esc(n)}</a>`).join("")}</nav>` : ""}${p.body}</main>
<footer class="foot"><div class="cols4"><section><h2>Predictions</h2><a href="/predictions">Today</a><a href="/predictions/tomorrow">Tomorrow</a><a href="/predictions/england-premier-league">Premier League</a><a href="/predictions/nba">NBA</a></section><section><h2>Markets</h2><a href="/markets/over-2-5-goals">Over 2.5 goals</a><a href="/markets/over-1-5-goals">Over 1.5 goals</a><a href="/markets/both-teams-to-score">Both teams to score</a><a href="/markets/double-chance">Double chance</a></section><section><h2>Free tools</h2><a href="/tools/slip-calculator">Slip calculator</a><a href="/tools/odds-checker">Odds checker</a><a href="/stats">League stats</a><a href="/guides">Guides</a></section><section><h2>${NAME}</h2><a href="/how-it-works">How it works</a><a href="/record">Record</a><a href="/safe">Play safe</a><a href="/terms">Terms and privacy</a></section></div><div><p>18+ only. ${NAME} gives information, it does not take bets. No pick is certain. Only bet what you can afford to lose.</p><p>Made by emriz.eth</p></div></footer></body></html>`;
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
