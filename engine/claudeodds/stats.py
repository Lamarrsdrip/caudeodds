"""Plain facts about each league, counted from real results. Shown on public pages."""
from __future__ import annotations

import pandas as pd

from .leagues import BASKETBALL, FOOTBALL


def league_stats(foot: pd.DataFrame, hoops: dict[str, pd.DataFrame], days: int = 1096) -> dict:
    out = {}
    for code, g in foot.groupby("league"):
        if code not in FOOTBALL:
            continue
        g = g[g.date > g.date.max() - pd.Timedelta(days=days)]
        if len(g) < 150:
            continue
        t, r = g.hg + g.ag, lambda x: round(float(x.mean()), 4)
        c = (g.hc + g.ac).dropna()
        top = (g.hg.astype(int).astype(str) + "-" + g.ag.astype(int).astype(str)).value_counts(normalize=True)
        out[code] = {"sport": "football", "games": int(len(g)), "from": str(g.date.min())[:10], "to": str(g.date.max())[:10], "goals": round(float(t.mean()), 2),
                     "home": r(g.hg > g.ag), "draw": r(g.hg == g.ag), "away": r(g.hg < g.ag), "o15": r(t > 1), "o25": r(t > 2), "o35": r(t > 3),
                     "btts": r((g.hg > 0) & (g.ag > 0)), "corners": round(float(c.mean()), 1) if len(c) > 150 else None,
                     "score": [top.index[0], round(float(top.iloc[0]), 4)]}
    for code, g in hoops.items():
        g = g[g.date > g.date.max() - pd.Timedelta(days=days)] if len(g) else g
        if len(g) < 150:
            continue
        t, m = g.hp + g.ap, g.hp - g.ap
        out[code] = {"sport": "basketball", "games": int(len(g)), "from": str(g.date.min())[:10], "to": str(g.date.max())[:10], "points": round(float(t.mean()), 1),
                     "home": round(float((m > 0).mean()), 4), "away": round(float((m < 0).mean()), 4), "margin": round(float(m.abs().mean()), 1),
                     "close": round(float((m.abs() <= 5).mean()), 4)}
    return out


def directory() -> list[dict]:
    f = [{"code": k, "name": v[0], "country": v[1], "sport": "football", "rank": v[4]} for k, v in FOOTBALL.items()]
    return f + [{"code": k, "name": v[0], "country": v[1], "sport": "basketball", "rank": v[3]} for k, v in BASKETBALL.items()]
