import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

export interface TestRow { day: string; league: string; home: string; away: string; label: string; p: number; odds: number | null; hs: number; as: number; won: boolean }
export interface TestData { rows: TestRow[]; total: number; won: number; months: { name: string; n: number; won: number; hit: number }[] }
let data: TestData | null = null, raw = "";
export function testCsv(): string { return (raw ||= gunzipSync(readFileSync(new URL("../../data/test-picks.csv.gz", import.meta.url))).toString("utf8")); }
/** One line of CSV, with quoted fields. */
export function split(line: string): string[] { return [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] != null ? m[1].replace(/""/g, '"') : m[2]!)); }
/** Written by engine/backtest.py. Newest first. */
export function testData(): TestData {
  if (data) return data;
  const rows = testCsv().trim().split(/\r?\n/).slice(1).map((l) => { const [day, league, home, away, label, p, odds, hs, as, won] = split(l) as string[]; return { day: day!, league: league!, home: home!, away: away!, label: label!, p: Number(p), odds: odds ? Number(odds) : null, hs: Number(hs), as: Number(as), won: won === "1" }; }).reverse();
  const by = new Map<string, { n: number; won: number }>();
  for (const r of rows) { const k = r.day.slice(0, 7), m = by.get(k) ?? { n: 0, won: 0 }; m.n++; if (r.won) m.won++; by.set(k, m); }
  // Months with only a handful of games say nothing, so the chart leaves them out. The list does not.
  const months = [...by].sort(([a], [b]) => (a < b ? -1 : 1)).filter(([, m]) => m.n >= 30).map(([k, m]) => ({ name: new Date(k + "-15T00:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" }), ...m, hit: m.won / m.n }));
  return (data = { rows, total: rows.length, won: rows.filter((r) => r.won).length, months });
}
