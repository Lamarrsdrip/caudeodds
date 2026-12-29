import { fileURLToPath } from "node:url";
import { Resvg } from "@resvg/resvg-js";
import { crest, esc, NAME, pct, poisson, shortDay, hour } from "./kit.js";

const font = (f: string) => fileURLToPath(new URL("../../fonts/" + f, import.meta.url));
const fonts = [font("Archivo-400.ttf"), font("Archivo-600.ttf"), font("LibreCaslonDisplay.ttf")];
const cache = new Map<string, Buffer>();
function map(grid: number[][], x: number, y: number, size: number): string {
  const max = Math.max(...grid.flat()), c = size / 6;
  return grid.map((r, i) => r.map((v, j) => `<rect x="${x + j * c}" y="${y + i * c}" width="${c - 3}" height="${c - 3}" fill="#f3e9d7" fill-opacity="${(0.05 + 0.9 * (v / max)).toFixed(2)}"${v === max ? ' stroke="#dcae4a" stroke-width="5"' : ""}/>`).join("")).join("");
}
const fit = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const shell = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#0c1a33"/>
<text x="64" y="92" font-family="Libre Caslon Display" font-size="42" fill="#f3e9d7">Claude<tspan fill="#e2b453">Odds</tspan></text>${inner}</svg>`;
export function png(key: string, svg: () => string): Buffer {
  const hit = cache.get(key);
  if (hit) return hit;
  const out = Buffer.from(new Resvg(shell(svg()), { font: { fontFiles: fonts, loadSystemFonts: false, defaultFontFamily: "Archivo" } }).render().asPng());
  if (cache.size > 150) cache.delete(cache.keys().next().value!);
  cache.set(key, out);
  return out;
}
export const homeCard = () => png("home", () => `<text font-family="Archivo" font-weight="700" font-size="78" fill="#fff" letter-spacing="-2"><tspan x="64" y="262">Know the real</tspan><tspan x="64" y="346">chance before</tspan><tspan x="64" y="430">you bet.</tspan></text><text x="64" y="560" font-family="Archivo" font-size="29" fill="#b3c0d6">Football and NBA predictions with a public record</text>${map(poisson(1.8, 0.9), 742, 132, 390)}`);
export function matchCard(m: Record<string, any>, chances: boolean): Buffer {
  const p = m["probs"], foot = m["sport"] === "football", done = m["state"] === "final" && m["hs"] != null, rows: [string, number][] = p && (chances || done) ? (foot ? [["Home", p["1"]], ["Draw", p["X"]], ["Away", p["2"]]] : [["Home", p["H"]], ["Away", p["A"]]]) : [];
  const badge = (n: string, x: number, y: number) => `<g transform="translate(${x} ${y})">${crest(n, null, 92)}</g>`; // drawn badge: no club logo is copied into a picture
  let x = 64;
  const w = 1072, bars = rows.map(([n, v], i) => { const bw = Math.max(0.12, v) / rows.reduce((a, r) => a + Math.max(0.12, r[1]), 0) * w - 6, c = i === 0 ? "#f3e9d7" : n === "Draw" ? "#8d9ab0" : "#48618d", s = `<rect x="${x}" y="488" width="${bw}" height="66" rx="8" fill="${c}"/><text x="${x + bw / 2}" y="532" text-anchor="middle" font-family="Archivo" font-weight="700" font-size="32" fill="${i === 0 ? "#0c1a33" : "#fff"}">${pct(v)}</text><text x="${x}" y="586" font-family="Archivo" font-size="23" fill="#b3c0d6">${n}</text>`; x += bw + 6; return s; }).join("");
  return png(`${m["id"]}:${m["state"]}:${m["updated_at"] ?? ""}:${chances}`, () => `<text x="1136" y="88" text-anchor="end" font-family="Archivo" font-size="27" fill="#b3c0d6">${esc(m["league_name"])}, ${done ? "result" : `${shortDay(m["kickoff"])} ${hour(m["kickoff"])}`}</text>${badge(m["home"], 64, 176)}${badge(m["away"], 64, 318)}<text font-family="Archivo" font-weight="700" font-size="70" letter-spacing="-1.5" fill="#fff"><tspan x="186" y="250">${esc(fit(m["home"], 22))}</tspan><tspan x="186" y="392">${esc(fit(m["away"], 22))}</tspan></text>${done ? `<text font-family="Archivo" font-weight="700" font-size="78" fill="#dcae4a" text-anchor="end"><tspan x="1136" y="250">${m["hs"]}</tspan><tspan x="1136" y="392">${m["as"]}</tspan></text>` : ""}${bars || `<text x="64" y="545" font-family="Archivo" font-size="30" fill="#b3c0d6">${NAME} has studied this game</text>`}`);
}
/** The day's picks as one row of marks, won or lost, for the results post. */
export function resultsCard(day: string, rows: { status: string; p: number }[]): Buffer {
  const won = rows.filter((r) => r.status === "won").length, w = Math.min(66, 1072 / rows.length);
  return png("results:" + day + ":" + won + ":" + rows.length, () => `<text x="64" y="300" font-family="Archivo" font-weight="700" font-size="104" fill="#fff">${won} of ${rows.length} landed</text><text x="64" y="362" font-family="Archivo" font-size="32" fill="#b3c0d6">Daily picks, ${shortDay(day + "T12:00:00Z")}</text>${rows.map((r, i) => `<rect x="${64 + i * w}" y="440" width="${w - 8}" height="96" rx="5" fill="${r.status === "won" ? "#1d8f69" : "#b5322d"}"/>`).join("")}`);
}
