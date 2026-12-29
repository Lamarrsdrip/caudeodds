import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { crest, esc, NAME, pct, shortDay, hour } from "./kit.js";

const font = (f: string) => fileURLToPath(new URL("../../fonts/" + f, import.meta.url));
const fonts = [font("Archivo-400.ttf"), font("Archivo-600.ttf"), font("Gabarito-700.ttf")];
const cache = new Map<string, Buffer>();
const LOGO = `<defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16a86b"/><stop offset="1" stop-color="#075440"/></linearGradient></defs><rect width="512" height="512" rx="150" fill="url(#lg)"/><g transform="translate(256 256) scale(1.06) translate(-256 -256)"><path d="M372 104 L140 408" stroke="#8ff0bd" stroke-width="42" stroke-linecap="round"/><path d="M233.5 126.5 A64 64 0 1 0 233.5 217.5" transform="translate(-6 -2)" fill="none" stroke="#ffffff" stroke-width="50" stroke-linecap="round"/><circle cx="338" cy="348" r="86" fill="#ff8a1f"/><path d="M288 326 A54 54 0 0 1 326 296" fill="none" stroke="#fff" stroke-opacity=".75" stroke-width="15" stroke-linecap="round"/></g>`;
/** One bubble, filled up to its chance. */
const bubble = (id: string, x: number, y: number, r: number, p: number, c: string, words: string) => `<clipPath id="${id}"><circle cx="${x}" cy="${y}" r="${r}"/></clipPath><circle cx="${x}" cy="${y}" r="${r}" fill="#fff" fill-opacity=".75"/><rect x="${x - r}" y="${y + r - 2 * r * p}" width="${2 * r}" height="${2 * r * p}" fill="${c}" clip-path="url(#${id})"/><circle cx="${x}" cy="${y}" r="${r - 1.5}" fill="none" stroke="#0a3b2e" stroke-opacity=".14" stroke-width="3"/><ellipse cx="${x - r * 0.42}" cy="${y - r * 0.56}" rx="${r * 0.2}" ry="${r * 0.11}" fill="#fff" fill-opacity=".85" transform="rotate(-32 ${x - r * 0.42} ${y - r * 0.56})"/><text x="${x}" y="${y + r * 0.21}" text-anchor="middle" font-family="Gabarito" font-size="${r * 0.6}" fill="#0b2a22">${words}</text>`;
const fit = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const glow = (id: string, x: string, y: string, r: string, c: string) => `<radialGradient id="${id}" cx="${x}" cy="${y}" r="${r}"><stop offset="0" stop-color="${c}"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
const shell = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><defs>${glow("a", "0", "0", ".7", "#b6ecc9")}${glow("b", "1", "0", ".65", "#b5e0f7")}${glow("c", ".9", "1", ".7", "#ffd3b0")}</defs><rect width="1200" height="630" fill="#f3f9f5"/>${["a", "b", "c"].map((i) => `<rect width="1200" height="630" fill="url(#${i})"/>`).join("")}
<g transform="translate(60 44) scale(.125)">${LOGO}</g><text x="138" y="91" font-family="Gabarito" font-size="40" fill="#0b2a22">${NAME}</text>${inner}</svg>`;
export function png(key: string, svg: () => string): Buffer {
  const hit = cache.get(key);
  if (hit) return hit;
  const out = Buffer.from(new Resvg(shell(svg()), { font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: "Archivo" } }).render().asPng());
  if (cache.size > 150) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
export const homeCard = () => png("home", () => `<text font-family="Gabarito" font-size="90" fill="#0b2a22" letter-spacing="-2"><tspan x="64" y="258">Every bet has</tspan><tspan x="64" y="346">a real chance.</tspan><tspan x="64" y="434">See it first.</tspan></text><text x="64" y="556" font-family="Archivo" font-size="29" fill="#4d675f">Football and NBA predictions with a public record</text>${bubble("p", 900, 250, 152, 0.84, "#86e3b1", "84%")}${bubble("q", 1084, 446, 88, 0.62, "#a4d9f5", "62%")}${bubble("r", 846, 492, 70, 0.48, "#ffb977", "48%")}`);
export function matchCard(m: Record<string, any>, chances: boolean): Buffer {
  const p = m["probs"], foot = m["sport"] === "football", done = m["state"] === "final" && m["hs"] != null, rows: [string, number][] = p && (chances || done) ? (foot ? [["Home", p["1"]], ["Draw", p["X"]], ["Away", p["2"]]] : [["Home", p["H"]], ["Away", p["A"]]]) : [];
  const badge = (n: string, x: number, y: number) => `<g transform="translate(${x} ${y})">${crest(n, null, 92)}</g>`; // drawn badge: no club logo is copied into a picture
  let x = 64;
  const w = 1072, bars = rows.map(([n, v], i) => { const bw = Math.max(0.12, v) / rows.reduce((a, r) => a + Math.max(0.12, r[1]), 0) * w - 6, c = i === 0 ? "#0a3b2e" : n === "Draw" ? "#8fa9a0" : "#2b7fae", s = `<rect x="${x}" y="488" width="${bw}" height="66" rx="18" fill="${c}"/><text x="${x + bw / 2}" y="532" text-anchor="middle" font-family="Gabarito" font-size="34" fill="#fff">${pct(v)}</text><text x="${x}" y="586" font-family="Archivo" font-size="23" fill="#4d675f">${n}</text>`; x += bw + 6; return s; }).join("");
  return png(`${m["id"]}:${m["state"]}:${m["updated_at"] ?? ""}:${chances}`, () => `<text x="1136" y="88" text-anchor="end" font-family="Archivo" font-size="27" fill="#4d675f">${esc(m["league_name"])}, ${done ? "result" : `${shortDay(m["kickoff"])} ${hour(m["kickoff"])} UTC`}</text>${badge(m["home"], 64, 176)}${badge(m["away"], 64, 318)}<text font-family="Gabarito" font-size="74" letter-spacing="-1" fill="#0b2a22"><tspan x="186" y="250">${esc(fit(m["home"], 22))}</tspan><tspan x="186" y="392">${esc(fit(m["away"], 22))}</tspan></text>${done ? `<text font-family="Gabarito" font-size="82" fill="#0b7f50" text-anchor="end"><tspan x="1136" y="250">${m["hs"]}</tspan><tspan x="1136" y="392">${m["as"]}</tspan></text>` : ""}${bars || `<text x="64" y="545" font-family="Archivo" font-size="30" fill="#4d675f">${NAME} has studied this game</text>`}`);
}
/** The day's picks as one row of marks, won or lost, for the results post. */
export function resultsCard(day: string, rows: { status: string; p: number }[]): Buffer {
  const won = rows.filter((r) => r.status === "won").length, w = Math.min(70, 1072 / rows.length);
  return png("results:" + day + ":" + won + ":" + rows.length, () => `<text x="64" y="300" font-family="Gabarito" font-size="112" fill="#0b2a22">${won} of ${rows.length} landed</text><text x="64" y="362" font-family="Archivo" font-size="32" fill="#4d675f">Daily picks, ${shortDay(day + "T12:00:00Z")}</text>${rows.map((r, i) => `<circle cx="${64 + i * w + w / 2}" cy="480" r="${w / 2 - 5}" fill="${r.status === "won" ? "#3cbf84" : "none"}" stroke="${r.status === "won" ? "#3cbf84" : "#c8323a"}" stroke-width="5"/>`).join("")}`);
}
