"""Turns chances into picks a person can use, and picks into slips."""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from .basketball import p_cover, p_over

# How often each football market lands in an ordinary game. A pick scores higher
# when the brain sees MORE than ordinary, so it does not just spam "over 1.5".
BASE = {"1": .44, "X": .26, "2": .30, "1X": .70, "X2": .56, "12": .74, "O15": .75, "U15": .25, "O25": .50, "U25": .50,
        "O35": .28, "U35": .72, "BTTS": .51, "NOBTTS": .49, "ML": .55, "HC": .60, "OU": .60}
PRICE_COL = {"1": ("o1", "m1"), "X": ("ox", "mx"), "2": ("o2", "m2"), "O25": ("o_o25", "m_o25"), "U25": ("o_u25", "m_u25")}
MARGIN = 1.06          # what bookmakers usually keep, for prices we can only estimate
BANKER, STRONG = .78, .68
DAILY_LIMIT = 15
# A day of games runs from 05:00 to 05:00 UTC, so a late NBA night belongs to the evening it started in, not to the
# next morning. The server and the apps use the same hour (dayOf). A day's picks are chosen once, from all of its games,
# 12 hours before it starts. Slips use games from 11:00 UTC on, so people have the morning to place them.
DAY_START, OPENS, SLIP_FROM = 5, 12, 11


def game_day(kickoff: datetime) -> str:
    return str((kickoff.astimezone(timezone.utc) - timedelta(hours=DAY_START)).date())


def at_hour(day: str, hour: int) -> datetime:
    return datetime.fromisoformat(day).replace(tzinfo=timezone.utc) + timedelta(hours=hour)


def next_open(t: datetime) -> datetime:
    """The next moment a new day of picks can be published."""
    opens = at_hour(str(t.astimezone(timezone.utc).date()), 24 + DAY_START - OPENS)
    return opens if opens > t else opens + timedelta(days=1)


def tier(p: float) -> str:
    return "banker" if p >= BANKER else "strong" if p >= STRONG else "lean"


def label(market: str, home: str, away: str) -> str:
    fixed = {"1": f"{home} to win", "X": "Draw", "2": f"{away} to win", "1X": f"{home} win or draw", "X2": f"{away} win or draw",
             "12": "No draw", "O15": "Over 1.5 goals", "U15": "Under 1.5 goals", "O25": "Over 2.5 goals", "U25": "Under 2.5 goals",
             "O35": "Over 3.5 goals", "U35": "Under 3.5 goals", "BTTS": "Both teams to score", "NOBTTS": "Not both to score",
             "H": f"{home} to win", "A": f"{away} to win"}
    if market in fixed:
        return fixed[market]
    kind, line = market.split(":")
    if kind in ("HH", "HA"):
        return f"{home if kind == 'HH' else away} {float(line):+g}"
    return f"{'Over' if kind == 'O' else 'Under'} {float(line):g} points"


def _mk(market, p, price=None, best=None, base=None):
    p = float(p)
    known = price is not None and price == price and price > 1
    top = best if best is not None and best == best and best > 1 else price if known else None
    return {"market": market, "p": round(p, 4), "fair": round(1 / p, 3), "min_odds": math.ceil(100 / p - 1e-9) / 100,
            "price": round(float(price), 2) if known else round(max(1.01, 1 / p / MARGIN), 2), "price_known": bool(known),
            "best_price": round(float(top), 2) if top else None, "edge": round(p * top - 1, 4) if top else None,
            "tier": tier(p), "score": round(p + .5 * (p - BASE[base or market]), 4)}


def football_options(p: dict, odds: dict | None) -> list[dict]:
    odds = odds or {}
    return [_mk(m, p[m], *(odds.get(c) for c in PRICE_COL.get(m, ()))) for m in
            ("1", "X", "2", "1X", "X2", "O15", "U15", "O25", "U25", "O35", "U35", "BTTS", "NOBTTS", "12")]


def _halves(x: float, reach: float) -> list[float]:
    """The .5 lines no further than `reach` from a bookmaker's line."""
    return [k + .5 for k in range(math.floor(x - reach) - 1, math.ceil(x + reach) + 1) if abs(k + .5 - x) <= reach]


def basketball_options(q: dict, odds: dict | None) -> list[dict]:
    """Only bets people can really find. Bookmakers offer a handful of lines close to their own
    one: on SportyBet about 3 points either way for the handicap and 7 for the total. We stay
    well inside that. With no bookmaker line yet, only the winner is safe to name."""
    o, ph = odds or {}, float(q["p_home"])
    known = lambda v: v is not None and v == v
    out = [_mk("H", ph, o.get("ml_h"), base="ML"), _mk("A", 1 - ph, o.get("ml_a"), base="ML")]
    m, sm, t, st = q["margin"], q["sd_m"], q["total"], q["sd_t"]
    if known(o.get("spread")):
        for ln in _halves(float(o["spread"]), 1.5):
            if abs(ln) > 1:  # half a point is the same bet as the winner
                p = p_cover(m, sm, ln)
                out += [_mk(f"HH:{ln:g}", p, base="HC"), _mk(f"HA:{-ln:g}", 1 - p, base="HC")]
    if known(o.get("total")):
        for ln in _halves(float(o["total"]), 4.5)[::2]:
            p = p_over(t, st, ln)
            out += [_mk(f"O:{ln:g}", p, base="OU"), _mk(f"U:{ln:g}", 1 - p, base="OU")]
    return out


def best_pick(options: list[dict], muted: set[str] = frozenset()) -> dict | None:
    """The one pick we stand behind: likely to land and still worth a price."""
    ok = [o for o in options if o["market"] not in ("12", "X", "U15") and family(o["market"]) not in muted and o["p"] <= .90 and o["price"] >= 1.12]
    return max(ok, key=_rank, default=None)


def value_pick(options: list[dict]) -> dict | None:
    """Only where a real bookmaker price is better than the true chance."""
    ok = [o for o in options if o["price_known"] and o["edge"] is not None and .04 <= o["edge"] <= .25 and 1.4 <= o["best_price"] <= 5]
    return max(ok, key=lambda o: o["edge"], default=None)


def family(market: str) -> str:
    return market.split(":")[0]


def settle(market: str, home: float, away: float) -> str:
    h, a, t = home, away, home + away
    simple = {"1": h > a, "X": h == a, "2": h < a, "1X": h >= a, "X2": h <= a, "12": h != a, "O15": t > 1, "U15": t < 2, "O25": t > 2,
              "U25": t < 3, "O35": t > 3, "U35": t < 4, "BTTS": h > 0 and a > 0, "NOBTTS": h == 0 or a == 0, "H": h > a, "A": a > h}
    if market in simple:
        return "won" if simple[market] else "lost"
    kind, line = market.split(":")
    d = {"HH": h - a + float(line), "HA": a - h + float(line), "O": t - float(line), "U": float(line) - t}[kind]
    return "void" if d == 0 else "won" if d > 0 else "lost"


# key, name, target odds, lowest odds, most legs, chance band for each leg
# A 10x "bold" slip was tested too: it lost almost half the stake, so it is left out.
SLIPS = (("balanced", "Balanced", 4.0, 3.68, 5, .55, .76),)

# Safe is the two likeliest picks of the day, from the four kinds this engine is best at: win or
# draw, NBA home win, over 1.5 goals and under 3.5 goals. Both must land, so each has to be about
# 90% for the slip to land more than 80% of the time. Measured on every game from 2017 to 2026,
# always trained on the past only: 84% landed in 2017-23 and 85% in 2023-26, over 80% in nearly
# every season. The price of that is short odds, about 1.09 for both. Straight wins were left out,
# and a third pick brings it down to about 70%. Leagues are not ranked: one that did better than
# promised before 2023 did not do better after, so that was luck.
SAFE_TYPES = {"1X", "X2", "H", "O15", "U35"}
SAFE_UNTESTED = {"NCAAB", "WNBA"}   # no past games to test on, so never in Safe
SAFE_LEGS, SAFE_MOST, SAFE_LEAST = 2, .97, .70   # picks, highest chance per pick (above it there is no price left), lowest chance for the slip


def slip_leg(options: list[dict], lo: float, hi: float, muted: set[str] = frozenset()) -> dict | None:
    """Strongest option of one match inside the slip's chance band."""
    ok = [o for o in options if lo <= o["p"] <= hi and o["market"] not in ("12", "X", "U15") and family(o["market"]) not in muted and o["price"] >= 1.12]
    return max(ok, key=_rank, default=None)


def _rank(o: dict) -> float:
    # Tested on past seasons: picks with a real bookmaker price behind them cost
    # about 1% of stakes, picks with only a guessed price about 6%. So a known
    # price gets a head start. Chasing the "best value" leg did worse than this.
    return o["score"] + (.08 if o["price_known"] else 0)


def safe_slip(matches: list[dict], muted: set[str] = frozenset()) -> dict | None:
    """On a quiet day without two picks this sure, there is no Safe slip."""
    pool = []
    for m in matches:
        ok = [o for o in m["options"] if o["market"] in SAFE_TYPES and BANKER <= o["p"] <= SAFE_MOST and family(o["market"]) not in muted]
        if ok and m.get("league") not in SAFE_UNTESTED:
            pool.append({"id": m["id"], **max(ok, key=lambda o: o["p"])})
    legs = sorted(pool, key=lambda g: -g["p"])[:SAFE_LEGS]
    p = math.prod(g["p"] for g in legs)
    if len(legs) < SAFE_LEGS or p < SAFE_LEAST:
        return None
    return {"key": "safe", "name": "Safe", "legs": legs, "price": round(math.prod(g["price"] for g in legs), 2), "p": round(p, 4)}


def build_slips(matches: list[dict], muted: set[str] = frozenset()) -> list[dict]:
    """matches: [{id, league, options}] for one day. One leg per match, strongest first. Safe comes first."""
    safe = safe_slip(matches, muted)
    out = [safe] if safe else []
    for key, name, target, least, most, lo, hi in SLIPS:
        pool = [(m["id"], leg) for m in matches if (leg := slip_leg(m["options"], lo, hi, muted))]
        pool.sort(key=lambda x: -_rank(x[1]))
        legs, price, p = [], 1.0, 1.0
        for mid, leg in pool:
            if price >= target or len(legs) == most:
                break
            legs.append({"id": mid, **leg})
            price *= leg["price"]
            p *= leg["p"]
        if len(legs) >= 2 and price >= least:
            # Long slips landed a little less often than the maths says, so be modest.
            p *= .97 ** max(0, len(legs) - 2)
            out.append({"key": key, "name": name, "legs": legs, "price": round(price, 2), "p": round(p, 4)})
    return out


# ------------------------------------------------------------------- the reasons

def _form(rec):
    return "".join(x[0] for x in rec[-5:])


def football_reasons(home, away, f: dict, p: dict, rec_h, rec_a, market_used: bool) -> list[str]:
    out = []
    gap = f["elo_d"]
    if market_used and gap * (p["1"] - p["2"]) < 0 and abs(p["1"] - p["2"]) > .12 and abs(gap) > 35:
        s, w = (home, away) if gap > 0 else (away, home)
        out.append(f"On past results {s} look stronger, but bookmaker prices lean to {w}. That often means team news.")
    elif abs(gap) > 90:
        s, w = (home, away) if gap > 0 else (away, home)
        out.append(f"{s} rate clearly stronger than {w} once home ground is counted.")
    elif abs(gap) < 35:
        out.append("The two sides rate almost level once home ground is counted.")
    lh, la = p["xg_h"], p["xg_a"]
    out.append(f"Expected goals: {home} {lh:.1f}, {away} {la:.1f}.")
    if rec_h and rec_a:
        out.append(f"Last five: {home} {_form(rec_h)}, {away} {_form(rec_a)}.")
    if f["ga_h"] < .95:
        out.append(f"{home} have been hard to score against lately ({f['ga_h']:.1f} a game).")
    if f["ga_a"] > 1.75:
        out.append(f"{away} are conceding {f['ga_a']:.1f} a game.")
    if f["gf_h"] > 1.9:
        out.append(f"{home} are scoring {f['gf_h']:.1f} a game.")
    if f["gf_a"] > 1.8:
        out.append(f"{away} are scoring {f['gf_a']:.1f} a game.")
    if f["rest_h"] - f["rest_a"] >= 3 and f["rest_a"] <= 4:
        out.append(f"{away} have had less rest ({int(f['rest_a'])} days).")
    if f["rest_a"] - f["rest_h"] >= 3 and f["rest_h"] <= 4:
        out.append(f"{home} have had less rest ({int(f['rest_h'])} days).")
    if not market_used:
        out.append("No bookmaker price yet, so this uses team data only.")
    return out[:5]


def basketball_reasons(home, away, f: dict, q: dict, rec_h, rec_a, market_used: bool) -> list[str]:
    m = q["margin"]
    out = [f"Projected: {home if m > 0 else away} by {abs(m):.0f}, about {q['total']:.0f} points in total."]
    if rec_h and rec_a:
        out.append(f"Last five: {home} {_form(rec_h)}, {away} {_form(rec_a)}.")
    if f["b2b_a"] and not f["b2b_h"]:
        out.append(f"{away} also played last night.")
    if f["b2b_h"] and not f["b2b_a"]:
        out.append(f"{home} also played last night.")
    if f["home_h"] > 6:
        out.append(f"{home} are winning home games by {f['home_h']:.0f} on average.")
    if f["road_a"] < -6:
        out.append(f"{away} are losing road games by {-f['road_a']:.0f} on average.")
    if not market_used:
        out.append("No bookmaker line yet, so this uses team data only.")
    return out[:5]
