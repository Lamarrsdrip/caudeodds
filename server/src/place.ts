// Where to find a pick at the bookmaker, in the same words SportyBet uses on its match page,
// and what the bet means in plain words. One place, so the site, the app, the admin and the
// copied list always agree.
export interface Place { where: string; tap: string; means?: string }
const OT = " (incl. overtime)", signed = (n: number) => (n > 0 ? "+" : "") + n;
const FOOT: Record<string, [string, string]> = {
  "1": ["1X2", "Home"], X: ["1X2", "Draw"], "2": ["1X2", "Away"], "1X": ["Double Chance", "Home or Draw"], X2: ["Double Chance", "Draw or Away"], "12": ["Double Chance", "Home or Away"],
  O15: ["Over/Under", "Over 1.5"], U15: ["Over/Under", "Under 1.5"], O25: ["Over/Under", "Over 2.5"], U25: ["Over/Under", "Under 2.5"], O35: ["Over/Under", "Over 3.5"], U35: ["Over/Under", "Under 3.5"], BTTS: ["GG/NG", "Yes"], NOBTTS: ["GG/NG", "No"],
};
export function place(market: string, home = "Home", away = "Away"): Place | null {
  const f = FOOT[market];
  if (f) return { where: f[0], tap: f[1] };
  if (market === "H" || market === "A") return { where: "Winner" + OT, tap: market === "H" ? "Home" : "Away" };
  const [kind, raw] = market.split(":"), n = Number(raw);
  if (!raw || !Number.isFinite(n)) return null;
  if (kind === "O" || kind === "U") return { where: "Over/Under" + OT, tap: `${kind === "O" ? "Over" : "Under"} ${n}`, means: kind === "O" ? `Both teams together must score ${Math.floor(n) + 1} or more.` : `Both teams together must score ${Math.ceil(n) - 1} or less.` };
  if (kind !== "HH" && kind !== "HA") return null;
  const team = kind === "HH" ? home : away, by = Math.floor(Math.abs(n));
  return { where: "Handicap" + OT, tap: `${kind === "HH" ? "Home" : "Away"} ${signed(n)}`, means: n > 0 ? `${team} win, or lose by ${by} or less.` : `${team} must win by ${by + 1} or more.` };
}
type Row = Record<string, unknown>;
/** Adds `place` to a pick, a slip leg or a match option. */
export const placed = <T extends Row | null | undefined>(x: T, m?: Row): T => (x && typeof x["market"] === "string" ? { ...x, place: place(x["market"], String((m ?? x)["home"] ?? "Home"), String((m ?? x)["away"] ?? "Away")) } : x);
