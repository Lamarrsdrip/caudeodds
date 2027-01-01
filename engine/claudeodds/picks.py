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


# The two slips of the day. Both use only the kinds of pick this engine is best at, and only
# competitions with past games to test on. Every number here comes from all games from 2017 to
# 2026, always trained on the past only, chosen on 2017-23 and checked on 2023-26.
#
# Safe comes in three sizes. The first is the two strongest picks. Four and six games start with
# the same two and add the likeliest picks left, only win or draw, NBA home win, over 1.5 and
# under 3.5. Every game added must land too, so each size pays more and lands less often:
#   2 games: 71% and then 73%, at about 1.33 together
#   4 games: 56% and then 58%, at about 1.51
#   6 games: 43% and then 45%, at about 1.80
# Four games chosen only for the highest chance landed 66%, but paid 1.29, less than the two do.
#
# Balanced: three to five picks that together pay 2 to 3 odds. Landed 41% and then 43% of the
# time. No way of reaching 2 odds landed more than about 45%. The old Balanced paid 4.8 and
# landed 19%. A 10x "bold" slip lost almost half the stake, so it is left out.
#
# Leagues are not ranked: one that did better than promised before 2023 did not do better after.
SLIP_TYPES = {"1", "2", "1X", "X2", "O15", "U35", "H", "A"}   # who wins, win or draw, over 1.5, under 3.5
UNTESTED = {"NCAAB", "WNBA"}                                  # no past games to test on, so never in a slip
SAFE_SIZES, SAFE_LOW = (2, 4, 6), BANKER
EXTRA_TYPES, EXTRA_TOP = {"1X", "X2", "O15", "U35", "H"}, .97    # above 97% there is no price left
BALANCED_LEGS, BALANCED_LOW, BALANCED_ODDS = (3, 5), .74, (2.0, 3.0)


def _rank(o: dict) -> float:
    # Tested on past seasons: picks with a real bookmaker price behind them cost
    # about 1% of stakes, picks with only a guessed price about 6%. So a known
    # price gets a head start. Chasing the "best value" leg did worse than this.
    return o["score"] + (.08 if o["price_known"] else 0)


def _worth(o: dict) -> float:
    """How little the bookmaker keeps for the risk. Above -1 the price is better than fair."""
    return math.log(o["p"]) / math.log(o["price"])


def _pool(matches: list[dict], muted: set[str], low: float, least: float, key, top: float = .90, types: set[str] = SLIP_TYPES) -> list[dict]:
    """The best option of each match by `key`, best first."""
    out = []
    for m in matches:
        # A known price far above our chance is an old or wrong price, not a gift.
        ok = [o for o in m["options"] if o["market"] in types and low <= o["p"] <= top and o["price"] >= least
              and o["p"] * o["price"] <= 1.25 and family(o["market"]) not in muted]
        if ok and m.get("league") not in UNTESTED:
            out.append({"id": m["id"], **max(ok, key=key)})
    return sorted(out, key=lambda g: -key(g))


def _slip(key: str, name: str, legs: list[dict]) -> dict:
    return {"key": key, "name": name, "legs": legs, "price": round(math.prod(g["price"] for g in legs), 2), "p": round(math.prod(g["p"] for g in legs), 4)}


def build_slips(matches: list[dict], muted: set[str] = frozenset()) -> list[dict]:
    """matches: [{id, league, options}] for one day. One leg per match, Safe first."""
    out = []
    safe = _pool(matches, muted, SAFE_LOW, 1.08, _rank)[:SAFE_SIZES[0]]
    extra = [g for g in _pool(matches, muted, SAFE_LOW, 1.0, lambda o: o["p"], EXTRA_TOP, EXTRA_TYPES) if g["id"] not in {x["id"] for x in safe}]
    for size in SAFE_SIZES:
        legs = safe + extra[:size - len(safe)]
        if len(safe) == SAFE_SIZES[0] and len(legs) == size:
            out.append(_slip(f"safe{size}", f"Safe {size} games", legs))
    (few, most), (least, top) = BALANCED_LEGS, BALANCED_ODDS
    legs, price = [], 1.0
    for g in _pool(matches, muted, BALANCED_LOW, 1.10, _worth):
        if len(legs) == most or (len(legs) >= few and price >= least):
            break
        legs.append(g)
        price *= g["price"]
    if len(legs) >= few and least <= price <= top:
        out.append(_slip("balanced", "Balanced", legs))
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
