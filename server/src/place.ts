// Where to find a pick at the bookmaker, in the same words SportyBet uses on its match page,
// and what the bet means in plain words. One place, so the site, the app, the admin and the
// copied list always agree.
export interface Place { where: string; tap: string; means?: string; /** What to type in the bookmaker's search: the clearer team first, the other one as a backup. */ find?: string[] }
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
// Short names the results feed uses, written the way people search for them.
const FULL: Record<string, string> = { "Ath Bilbao": "Athletic Bilbao", "Ath Madrid": "Atletico Madrid", "Nott'm Forest": "Nottingham Forest", "M'gladbach": "Monchengladbach", "Ein Frankfurt": "Frankfurt", "FC Koln": "Koln", "For Sittard": "Fortuna Sittard", "Queen of Sth": "Queen of the South", "Raith Rvs": "Raith Rovers", "Bristol Rvs": "Bristol Rovers", Peterboro: "Peterborough", "Sheffield Weds": "Sheffield Wednesday", Espanol: "Espanyol",
  Vallecano: "Rayo Vallecano", "La Coruna": "Deportivo La Coruna", Sociedad: "Real Sociedad", "Sociedad B": "Real Sociedad B", Santander: "Racing Santander", Betis: "Real Betis", Celta: "Celta Vigo", Goztep: "Goztepe", Buyuksehyr: "Basaksehir", Guimaraes: "Vitoria Guimaraes", Waregem: "Zulte Waregem", "St. Gilloise": "Gilloise", "St Truiden": "Truiden", Nijmegen: "NEC Nijmegen", "Boston Utd": "Boston United", "Airdrie Utd": "Airdrieonians", "Inverness C": "Inverness", "Sp Lisbon": "Sporting CP", "Sp Gijon": "Sporting Gijon", "Sp Braga": "Braga", "Milton Keynes Dons": "MK Dons", Milan: "AC Milan" };
/** How likely a name is to miss in a search: initials, marks, very short words and names many clubs share. */
const murky = (n: string) => (/[A-Z]{2,}/.test(n) ? 3 : 0) + (/[^\p{L}\p{N} ]/u.test(n) ? 2 : 0) + (n.split(" ").every((w) => w.length < 4) ? 2 : 0) + (/^(Inter|Rangers|Nacional|Aris|Standard|Everton|Arsenal|Barcelona|Red Star)$/.test(n) ? 2 : 0) + (n === "Sporting CP" ? 9 : 0) + (/ B$/.test(n) ? 1 : 0);
export function search(home: string, away: string): string[] {
  const [h, a] = [FULL[home] ?? home, FULL[away] ?? away];
  return murky(a) < murky(h) ? [a, h] : [h, a];
}
type Row = Record<string, unknown>;
/** Adds `place` to a pick, a slip leg or a match option. */
export function placed<T extends Row | null | undefined>(x: T, m?: Row): T {
  if (!x || typeof x["market"] !== "string") return x;
  const home = String((m ?? x)["home"] ?? "Home"), away = String((m ?? x)["away"] ?? "Away"), p = place(x["market"], home, away);
  return { ...x, place: p && { ...p, find: search(home, away) } };
}
