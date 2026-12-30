export interface User { admin?: boolean; id: string; email: string; name: string; plan: string; access_until: string | null; active: boolean; ref_code: string; notify: Record<"picks" | "results" | "mail_picks" | "mail_week", boolean>; bookmaker: Bookmaker | null; stake_limit: number | null; sign: string }
export type Bookmaker = "sportybet" | "stake";
export type PickStatus = "open" | "won" | "lost" | "void";
export interface Option { market: string; label: string; p: number; fair: number; min_odds: number; price: number; price_known: boolean; best_price?: number; place?: { where: string; tap: string; means?: string; find?: string[] } | null }
export interface Live { state: string; hs: number | null; as: number | null; clock?: string; grid?: number[][] }
export interface Pick extends Option { id: string; locked?: false; match_id: string; kind: "daily" | "value"; sport: Sport; league_name: string; kickoff: string; home: string; away: string; logo_h?: string; logo_a?: string; tier: string; status: PickStatus; reasons?: string[]; score?: number[] | null; free?: boolean; live?: Live | null }
export interface LockedPick { id: string; locked: true; sport: Sport; kind: "daily" | "value"; league_name: string; kickoff: string; tier: string; status: "open" }
export type Leg = Omit<Pick, "kind" | "tier" | "fair"> & { fair?: number }
export interface Slip { id: string; key: string; name: string; price: number; p: number; status: PickStatus; kickoff: string; legs: Leg[]; locked?: false; code?: string | null; stake?: string | null }
export interface LockedSlip { id: string; key: string; name: string; price: number; p: number; count: number; locked: true; status: PickStatus }
export type Sport = "football" | "basketball";
export interface Today { day: string; open: boolean; daily: (Pick | LockedPick)[]; value: (Pick | LockedPick)[]; slips: (Slip | LockedSlip)[] }
export type FormGame = [result: "W" | "D" | "L", us: number, them: number, team: string, place: "H" | "A", day: string];
export interface Match { id: string; sport: Sport; clock?: string; state: string; league_name: string; country: string; kickoff: string; home: string; away: string; logo_h?: string; logo_a?: string; hs: number | null; as: number | null; pick: Option | null; locked?: boolean; options: Option[]; reasons: string[]; form: [FormGame[], FormGame[]]; exp: number[]; rating: number[]; grid?: number[][]; corners?: number | null }
export interface Config { trial_days: number; referral_days: number; plans: { id: string; name: string; days: number; price: string }[]; support: unknown; links: Record<Bookmaker, string>; sporty?: string }
export interface Tally { n: number; won: number; hit: number | null; claimed: number | null; units: number; priced: number }
export interface RecordData { all: { daily: Tally; value: Tally; slips: Record<string, { name: string; n: number; won: number }> }; recent: Pick[]; backtest: { daily_hit: number; daily_picks: number; daily_roi: number; from: string; to: string } | null }
export interface Bets { bets: { id: string; label: string; title: string; odds: number; stake: number; status: PickStatus }[]; stats: { profit: number; won: number; settled: number; month: number; limit: number | null } }
export interface Chat { messages: { role: "user" | "assistant"; content: string }[]; left: number }
