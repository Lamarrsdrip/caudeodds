"""Honest test: train on the past, pick the future, count what happened.

    python backtest.py            # uses the data already collected on this machine
"""
import json
import sys
from collections import defaultdict
from pathlib import Path

import numpy as np
import pandas as pd

from claudeodds import basketball as bb, football as fb, picks as pk
from claudeodds.store import Store


def _bucket(rows):
    out = {}
    for t in ("banker", "strong"):
        r = [x for x in rows if x["tier"] == t]
        if r:
            out[t] = {"picks": len(r), "claimed": round(float(np.mean([x["p"] for x in r])), 4), "hit": round(float(np.mean([x["won"] for x in r])), 4)}
    return out


def run(foot: pd.DataFrame, hoops: dict[str, pd.DataFrame], start: str = "2023-07-01", out: str | None = None) -> dict:
    cards, value, menu = [], [], defaultdict(list)
    X, _ = fb.build_features(foot)
    edges = [d for d in pd.date_range(start, foot.date.max() + pd.Timedelta(days=366), freq="365D")]
    n_foot, hit3, book3 = 0, 0, 0
    for a, b in zip(edges, edges[1:]):
        tr, te = foot.date < a, (foot.date >= a) & (foot.date < b)
        if te.sum() < 50:
            continue
        T = foot[te]
        P = fb.FootballModel().fit(X[tr], foot[tr]).predict(X[te], T)
        mk = fb.devig(T.o1, T.ox, T.o2)
        y = np.where(T.hg > T.ag, 0, np.where(T.hg == T.ag, 1, 2))
        ok = np.isfinite(mk).all(axis=1)
        n_foot += int(ok.sum())
        hit3 += int((P[["1", "X", "2"]].to_numpy().argmax(1) == y)[ok].sum())
        book3 += int((mk.argmax(1) == y)[ok].sum())
        for p, o in zip(P.to_dict("records"), T.to_dict("records")):
            opts = pk.football_options(p, o)
            c, v = pk.best_pick(opts), pk.value_pick(opts)
            menu[o["date"]].append({"id": (o["hg"], o["ag"], len(cards)), "league": o["league"], "options": opts})
            if c:
                cards.append({**c, "sport": "football", "league": o["league"], "home": o["home"], "away": o["away"], "hs": int(o["hg"]), "as": int(o["ag"]), "day": o["date"], "won": pk.settle(c["market"], o["hg"], o["ag"]) == "won"})
            if v:
                value.append(v["best_price"] - 1 if pk.settle(v["market"], o["hg"], o["ag"]) == "won" else -1)
    nb, hb = 0, 0
    for d in hoops.values():
        X, _ = bb.build_features(d)
        for a, b in zip(edges, edges[1:]):
            tr, te = d.date < a, (d.date >= a) & (d.date < b)
            if te.sum() < 50 or tr.sum() < bb.MIN_GAMES:
                continue
            T = d[te]
            P = bb.BasketballModel().fit(X[tr], d[tr]).predict(X[te], T)
            nb += int(te.sum())
            hb += int(((P.p_home > .5) == (T.hp > T.ap)).sum())
            for q, o in zip(P.to_dict("records"), T.to_dict("records")):
                opts = pk.basketball_options(q, o)
                c = pk.best_pick(opts)
                menu[o["date"]].append({"id": (o["hp"], o["ap"], -len(cards)), "league": o.get("league") or "NBA", "options": opts})
                if c:
                    cards.append({**c, "sport": "basketball", "league": o.get("league") or "NBA", "home": o["home"], "away": o["away"], "hs": int(o["hp"]), "as": int(o["ap"]), "day": o["date"], "won": pk.settle(c["market"], o["hp"], o["ap"]) == "won"})
    C = pd.DataFrame(cards)
    C["id"] = np.arange(len(C))
    daily, slips = [], {"safe2": [], "safe4": [], "safe6": [], "balanced": []}
    for _, g in C[C.p >= pk.STRONG].groupby("day"):
        top = g.assign(rank=g.score + .08 * g.price_known).sort_values("rank", ascending=False).head(pk.DAILY_LIMIT).to_dict("records")
        daily += top
    for matches in menu.values():
        for sl in pk.build_slips(matches):
            slips[sl["key"]].append((all(pk.settle(g["market"], *g["id"][:2]) == "won" for g in sl["legs"]), sl["p"], sl["price"]))
    D = lambda s: [x for x in daily if x["sport"] == s]
    if out:  # every pick of the test, so anyone can check it
        rows = pd.DataFrame(sorted(daily, key=lambda x: (x["day"], -x["p"])))
        rows["day"] = pd.to_datetime(rows.day).dt.strftime("%Y-%m-%d")
        rows["label"] = [pk.label(m, h, a) for m, h, a in zip(rows.market, rows.home, rows.away)]
        rows["won"] = rows.won.astype(int)
        rows["odds"] = np.where(rows.price_known, rows.price, np.nan)
        rows[["day", "league", "home", "away", "label", "p", "odds", "hs", "as", "won"]].to_csv(out, index=False, compression={"method": "gzip", "compresslevel": 9, "mtime": 1})
    res = {
        "from": str(edges[0])[:10], "to": str(max(foot.date.max(), *(d.date.max() for d in hoops.values())) if hoops else foot.date.max())[:10],
        "football": {"matches": n_foot, "winner_hit": round(hit3 / max(1, n_foot), 4), "bookmaker_hit": round(book3 / max(1, n_foot), 4), "daily": _bucket(D("football"))},
        "basketball": {"matches": nb, "winner_hit": round(hb / max(1, nb), 4), "daily": _bucket(D("basketball"))},
        "daily": _bucket(daily), "days": int(C[C.p >= pk.STRONG].day.nunique()), "daily_picks": len(daily), "daily_hit": round(float(np.mean([x["won"] for x in daily])), 4),
        "daily_roi": round(float(np.mean([x["price"] - 1 if x["won"] else -1 for x in daily])), 4),
        "slips": {k: {"count": len(v), "hit": round(float(np.mean([x[0] for x in v])), 4), "claimed": round(float(np.mean([x[1] for x in v])), 4),
                      "avg_price": round(float(np.mean([x[2] for x in v])), 2),
                      "roi": round(float(np.mean([x[2] - 1 if x[0] else -1 for x in v])), 4)} for k, v in slips.items() if v},
        "value": {"bets": len(value), "roi": round(float(np.mean(value)), 4), "error": round(float(np.std(value) / len(value) ** .5), 4)} if value else None,
        "calibration": [], "markets": C[C.p >= pk.STRONG].market.map(pk.family).value_counts().head(12).to_dict(),
    }
    for lo in np.arange(.50, .90, .05):
        q = C[(C.p >= lo) & (C.p < lo + .05)]
        if len(q) > 60:
            res["calibration"].append({"claimed": round(float(q.p.mean()), 3), "real": round(float(q.won.mean()), 3), "n": int(len(q))})
    return res


if __name__ == "__main__":
    from claudeodds.engine import DATA
    st = Store(DATA / "engine.db")
    r = run(st.football(), {"NBA": st.basketball("NBA")}, sys.argv[1] if len(sys.argv) > 1 else "2023-07-01", str(DATA / "test-picks.csv.gz"))
    Path(DATA / "backtest.json").write_text(json.dumps(r, indent=1))
    print(json.dumps(r, indent=1))
