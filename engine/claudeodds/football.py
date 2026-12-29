"""Football brain.

1. Walks through every match in date order and keeps live ratings for each team
   (Elo, attack, defence, shots on target, corners, form, rest).
2. Learns expected goals for both sides from those ratings.
3. Turns expected goals into a full score grid, so every market (1X2, goals,
   both teams to score, double chance...) agrees with every other market.
4. Blends that with the bookmaker price when one is known, then calibrates, so
   "75%" really means about 75 in 100.

Every feature is computed BEFORE the match result is seen, so a backtest here
never peeks at the future.
"""
from __future__ import annotations

import math
from collections import defaultdict

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier, HistGradientBoostingRegressor
from sklearn.linear_model import LogisticRegression

MAXG = 10
FEATURES = [
    "elo_h", "elo_a", "elo_d", "lam_s_h", "lam_s_a", "lam_f_h", "lam_f_a", "sot_h", "sot_a",
    "has_sot", "ppg_h", "ppg_a", "gf_h", "ga_h", "gf_a", "ga_a", "hform", "aform",
    "rest_h", "rest_a", "n_h", "n_a", "lg_goals", "lg_home", "lg_draw", "month",
]
MARKETS = ["1", "X", "2", "1X", "X2", "12", "O15", "U15", "O25", "U25", "O35", "U35", "BTTS", "NOBTTS"]


class _Team:
    __slots__ = ("elo", "att", "dfn", "attf", "dfnf", "sa", "sd", "ca", "cd", "ppg", "gf", "ga",
                 "hform", "aform", "last", "n", "recent")

    def __init__(self, elo: float):
        self.elo = elo
        self.att = self.dfn = self.attf = self.dfnf = 0.0
        self.sa = self.sd = self.ca = self.cd = 0.0
        self.ppg = 1.35
        self.gf = self.ga = 1.35
        self.hform = 1.55
        self.aform = 1.15
        self.last = None
        self.n = 0
        self.recent: list = []


class _League:
    __slots__ = ("mh", "ma", "sh", "sa", "ch", "ca", "draw", "seen")

    def __init__(self):
        self.mh, self.ma = math.log(1.5), math.log(1.15)
        self.sh, self.sa = math.log(4.7), math.log(3.8)
        self.ch, self.ca = math.log(5.4), math.log(4.5)
        self.draw = 0.26
        self.seen = 0


class FootballRatings:
    """Running memory of every team. Can be pickled and resumed."""

    HOME_ELO, K = 62.0, 18.0

    def __init__(self):
        self.teams: dict[tuple, _Team] = {}
        self.leagues: dict[str, _League] = defaultdict(_League)

    @staticmethod
    def country(league: str) -> str:
        """Teams move between divisions of one country and keep their rating."""
        c = league.rstrip("0123456789")
        return "E" if c == "EC" else c

    def team(self, league: str, name: str) -> _Team:
        key = (self.country(league), name)
        t = self.teams.get(key)
        if t is None:
            tier = {"E1": 1, "E2": 2, "E3": 3, "EC": 4, "SC1": 1, "SC2": 2, "SC3": 3}.get(
                league, 1 if league[-1:] == "2" else 0)
            t = self.teams[key] = _Team(1500.0 - 110.0 * tier)
        return t

    def features(self, league: str, home: str, away: str, day) -> dict:
        L, h, a = self.leagues[league], self.team(league, home), self.team(league, away)
        rest = lambda t: 14.0 if t.last is None else float(min(max((day - t.last).days, 1), 21))
        has_sot = float(h.sa != 0.0 and a.sa != 0.0)
        return {
            "elo_h": h.elo, "elo_a": a.elo, "elo_d": h.elo - a.elo + self.HOME_ELO,
            "lam_s_h": math.exp(L.mh + h.att - a.dfn), "lam_s_a": math.exp(L.ma + a.att - h.dfn),
            "lam_f_h": math.exp(L.mh + h.attf - a.dfnf), "lam_f_a": math.exp(L.ma + a.attf - h.dfnf),
            "sot_h": math.exp(L.sh + h.sa - a.sd) if has_sot else np.nan,
            "sot_a": math.exp(L.sa + a.sa - h.sd) if has_sot else np.nan, "has_sot": has_sot,
            "ppg_h": h.ppg, "ppg_a": a.ppg, "gf_h": h.gf, "ga_h": h.ga, "gf_a": a.gf, "ga_a": a.ga,
            "hform": h.hform, "aform": a.aform, "rest_h": rest(h), "rest_a": rest(a),
            "n_h": float(min(h.n, 60)), "n_a": float(min(a.n, 60)),
            "lg_goals": math.exp(L.mh) + math.exp(L.ma), "lg_home": L.mh - L.ma, "lg_draw": L.draw,
            "month": float(day.month),
        }

    def corners(self, league: str, home: str, away: str) -> float | None:
        L, h, a = self.leagues[league], self.team(league, home), self.team(league, away)
        if h.ca == 0.0 or a.ca == 0.0:
            return None
        return math.exp(L.ch + h.ca - a.cd) + math.exp(L.ca + a.ca - h.cd)

    @staticmethod
    def _push(x_h, x_a, L, mh, ma, h, a, atts, lr, llr):
        """One online step of a log-linear (Poisson-style) attack/defence model."""
        at, df = atts
        ph = math.exp(getattr(L, mh) + getattr(h, at) - getattr(a, df))
        pa = math.exp(getattr(L, ma) + getattr(a, at) - getattr(h, df))
        eh, ea = (x_h - ph) / max(ph, .4) ** .5, (x_a - pa) / max(pa, .4) ** .5
        setattr(h, at, getattr(h, at) + lr * eh)
        setattr(a, df, getattr(a, df) - lr * eh)
        setattr(a, at, getattr(a, at) + lr * ea)
        setattr(h, df, getattr(h, df) - lr * ea)
        if llr:
            setattr(L, mh, getattr(L, mh) + llr * eh)
            setattr(L, ma, getattr(L, ma) + llr * ea)

    def update(self, league, home, away, day, hg, ag, hst=None, ast=None, hc=None, ac=None):
        L, h, a = self.leagues[league], self.team(league, home), self.team(league, away)
        exp_h = 1.0 / (1.0 + 10 ** (-(h.elo - a.elo + self.HOME_ELO) / 400.0))
        res = 1.0 if hg > ag else 0.5 if hg == ag else 0.0
        mov = math.log(abs(hg - ag) + 1.0) * 1.1 + (0.55 if hg == ag else 0.35)
        k = self.K * (1.6 if min(h.n, a.n) < 12 else 1.0)
        d = k * mov * (res - exp_h)
        h.elo += d
        a.elo -= d
        g_h, g_a = min(hg, 6), min(ag, 6)
        self._push(g_h, g_a, L, "mh", "ma", h, a, ("att", "dfn"), .022, .003)
        self._push(g_h, g_a, L, "mh", "ma", h, a, ("attf", "dfnf"), .055, 0)
        if hst is not None and not math.isnan(hst):
            self._push(hst, ast, L, "sh", "sa", h, a, ("sa", "sd"), .022, .003)
        if hc is not None and not math.isnan(hc):
            self._push(hc, ac, L, "ch", "ca", h, a, ("ca", "cd"), .015, .003)
        pts_h, pts_a = (3, 0) if hg > ag else (1, 1) if hg == ag else (0, 3)
        w = .12
        h.ppg += w * (pts_h - h.ppg); a.ppg += w * (pts_a - a.ppg)
        h.gf += w * (hg - h.gf); h.ga += w * (ag - h.ga)
        a.gf += w * (ag - a.gf); a.ga += w * (hg - a.ga)
        h.hform += .18 * (pts_h - h.hform); a.aform += .18 * (pts_a - a.aform)
        L.draw += .004 * ((hg == ag) - L.draw)
        L.seen += 1
        for t, gf, ga, opp, ha in ((h, hg, ag, away, "H"), (a, ag, hg, home, "A")):
            t.last = day
            t.n += 1
            t.recent.append(("W" if gf > ga else "D" if gf == ga else "L", int(gf), int(ga), opp, ha, str(day)[:10]))
            del t.recent[:-6]


RATING_COLS = ["league", "date", "home", "away", "hg", "ag", "hst", "ast", "hc", "ac"]


def build_ratings(df: pd.DataFrame) -> FootballRatings:
    """The same replay as build_features, without making the feature rows predicting throws away."""
    r = FootballRatings()
    cols = [df[c].to_numpy() for c in ("league", "home", "away", "hg", "ag", "hst", "ast", "hc", "ac")]
    days = df["date"].dt.to_pydatetime()
    for q in range(len(df)):
        r.update(cols[0][q], cols[1][q], cols[2][q], days[q], *(float(c[q]) for c in cols[3:]))
    return r


def build_features(df: pd.DataFrame) -> tuple[pd.DataFrame, FootballRatings]:
    """df sorted by date: league,date,home,away,hg,ag,hst,ast,hc,ac."""
    r = FootballRatings()
    out = []
    cols = [df[c].to_numpy() for c in ("league", "home", "away", "hg", "ag", "hst", "ast", "hc", "ac")]
    days = [d for d in df["date"].dt.to_pydatetime()]
    # Same-day matches are all featurised before any of them is learned from.
    i, n = 0, len(df)
    while i < n:
        j = i
        while j < n and days[j] == days[i]:
            out.append(r.features(cols[0][j], cols[1][j], cols[2][j], days[j]))
            j += 1
        for q in range(i, j):
            r.update(cols[0][q], cols[1][q], cols[2][q], days[q], *(float(c[q]) for c in cols[3:]))
        i = j
    return pd.DataFrame(out, index=df.index)[FEATURES], r


def devig(*odds) -> np.ndarray:
    """Bookmaker odds -> fair chances (power method: handles favourite bias)."""
    inv = 1.0 / np.column_stack(odds).astype(float)
    ok = np.isfinite(inv).all(axis=1) & (inv.sum(axis=1) > .97) & (inv.sum(axis=1) < 1.35)
    out = np.full_like(inv, np.nan)
    x = inv[ok]
    lo, hi = np.full(len(x), .7), np.full(len(x), 1.8)
    for _ in range(40):
        k = (lo + hi) / 2
        s = (x ** k[:, None]).sum(axis=1)
        lo, hi = np.where(s > 1, k, lo), np.where(s > 1, hi, k)
    p = x ** ((lo + hi) / 2)[:, None]
    out[ok] = p / p.sum(axis=1, keepdims=True)
    return out


def score_grid(lh: np.ndarray, la: np.ndarray, rho: float) -> np.ndarray:
    """Chance of every scoreline 0-0..10-10, with the Dixon-Coles low-score fix."""
    g = np.arange(MAXG + 1)
    lf = np.array([math.lgamma(x + 1) for x in g])
    ph = np.exp(g * np.log(lh)[:, None] - lh[:, None] - lf)
    pa = np.exp(g * np.log(la)[:, None] - la[:, None] - lf)
    m = ph[:, :, None] * pa[:, None, :]
    m[:, 0, 0] *= 1 - lh * la * rho
    m[:, 0, 1] *= 1 + lh * rho
    m[:, 1, 0] *= 1 + la * rho
    m[:, 1, 1] *= 1 - rho
    m = np.clip(m, 1e-12, None)
    return m / m.sum(axis=(1, 2), keepdims=True)


_I, _J = np.meshgrid(np.arange(MAXG + 1), np.arange(MAXG + 1), indexing="ij")
_MASK = {
    "1": _I > _J, "X": _I == _J, "2": _I < _J, "1X": _I >= _J, "X2": _I <= _J, "12": _I != _J,
    "O15": _I + _J > 1, "U15": _I + _J < 2, "O25": _I + _J > 2, "U25": _I + _J < 3,
    "O35": _I + _J > 3, "U35": _I + _J < 4, "BTTS": (_I > 0) & (_J > 0), "NOBTTS": (_I == 0) | (_J == 0),
}


def won(market: str, hg: int, ag: int) -> bool:
    return bool(_MASK[market][min(int(hg), MAXG), min(int(ag), MAXG)])


def _logit(p):
    p = np.clip(p, 1e-4, 1 - 1e-4)
    return np.log(p / (1 - p))


def fit_goals(lh, la, rho, lean, over):
    """Nudge the expected goals until the score map agrees with the final chances.

    The final chances also know the bookmaker price, so without this the map
    could show one side stronger while the pick says the other.
    """
    x = np.log(np.column_stack([lh, la]))
    def gap(v):
        g = score_grid(np.exp(v[:, 0]), np.exp(v[:, 1]), rho)
        s = lambda m: g[:, _MASK[m]].sum(axis=1)
        return np.column_stack([s("1") - s("2") - lean, s("O25") - over])
    for _ in range(12):
        e, h = gap(x), .01
        J = np.stack([(gap(x + np.array(d) * h) - e) / h for d in ((1, 0), (0, 1))], axis=2)
        det = J[:, 0, 0] * J[:, 1, 1] - J[:, 0, 1] * J[:, 1, 0]
        det = np.where(np.abs(det) < 1e-4, 1e-4, det)
        dx = np.column_stack([J[:, 1, 1] * e[:, 0] - J[:, 0, 1] * e[:, 1], J[:, 0, 0] * e[:, 1] - J[:, 1, 0] * e[:, 0]]) / det[:, None]
        x = np.clip(x - np.clip(dx, -.4, .4), math.log(.12), math.log(6))
    return np.exp(x[:, 0]), np.exp(x[:, 1])


class FootballModel:
    """Trained brain. `use_odds` rows get the market-aware blend, others stats only."""

    BINARY = ("O15", "O25", "O35", "BTTS")

    def fit(self, X: pd.DataFrame, d: pd.DataFrame, calib_days: int = 420) -> "FootballModel":
        cut = d["date"].max() - pd.Timedelta(days=calib_days)
        tr, ca = (d["date"] <= cut).to_numpy(), (d["date"] > cut).to_numpy()
        self._fit_core(X[tr], d[tr])
        raw = self._raw(X[ca])
        self._fit_blend(raw, d[ca])
        # Blend weights are learned on unseen matches; the core then relearns on everything.
        self._fit_core(X, d)
        self.trained_to = str(d["date"].max())[:10]
        self.n_train = len(d)
        return self

    def _fit_core(self, X, d):
        age = (d["date"].max() - d["date"]).dt.days.to_numpy() / 365.0
        w = np.exp(-age / 6.0)
        kw = dict(learning_rate=.04, max_iter=220, max_leaf_nodes=15, min_samples_leaf=250,
                  l2_regularization=20.0, random_state=7)
        self.gh = HistGradientBoostingRegressor(loss="poisson", **kw).fit(X, d.hg.clip(upper=7), sample_weight=w)
        self.ga = HistGradientBoostingRegressor(loss="poisson", **kw).fit(X, d.ag.clip(upper=7), sample_weight=w)
        y = np.where(d.hg > d.ag, 0, np.where(d.hg == d.ag, 1, 2))
        self.clf = HistGradientBoostingClassifier(**{**kw, "max_iter": 160}).fit(X, y, sample_weight=w)
        lh, la = self.gh.predict(X), self.ga.predict(X)
        hg, ag = d.hg.to_numpy(), d.ag.to_numpy()
        best = (-1e18, 0.0)
        for rho in np.arange(-.16, .05, .01):
            t = np.ones(len(d))
            t = np.where((hg == 0) & (ag == 0), 1 - lh * la * rho, t)
            t = np.where((hg == 0) & (ag == 1), 1 + lh * rho, t)
            t = np.where((hg == 1) & (ag == 0), 1 + la * rho, t)
            t = np.where((hg == 1) & (ag == 1), 1 - rho, t)
            ll = float((w * np.log(np.clip(t, 1e-6, None))).sum())
            best = max(best, (ll, float(rho)))
        self.rho = best[1]

    def _raw(self, X):
        lh, la = np.clip(self.gh.predict(X), .15, 6), np.clip(self.ga.predict(X), .15, 6)
        g = score_grid(lh, la, self.rho)
        r = {m: g[:, k].sum(axis=1) for m, k in _MASK.items()}
        r["_clf"] = self.clf.predict_proba(X)
        r["_lh"], r["_la"], r["_grid"] = lh, la, g
        return r

    @staticmethod
    def _z3(raw, mk=None):
        c = raw["_clf"]
        z = [_logit(raw["1"]), _logit(raw["X"]), _logit(raw["2"]), _logit(c[:, 0]), _logit(c[:, 1]), _logit(c[:, 2])]
        if mk is not None:
            z += [_logit(mk[:, 0]), _logit(mk[:, 1]), _logit(mk[:, 2])]
        return np.column_stack(z)

    @staticmethod
    def _zb(raw, m, mk3=None, mk25=None):
        z = [_logit(raw[m]), _logit(raw["O25"])]
        if mk25 is not None:
            z += [_logit(mk25), np.abs(_logit(mk3[:, 0]) - _logit(mk3[:, 2])), _logit(mk3[:, 1])]
        return np.column_stack(z)

    def _fit_blend(self, raw, d):
        y = np.where(d.hg > d.ag, 0, np.where(d.hg == d.ag, 1, 2))
        mk3 = devig(d.o1, d.ox, d.o2)
        mk25 = devig(d.o_o25, d.o_u25)[:, 0]
        ok3 = np.isfinite(mk3).all(axis=1)
        okb = ok3 & np.isfinite(mk25)
        sub = lambda m: {k: v[m] for k, v in raw.items()}
        lr = lambda c=.3: LogisticRegression(C=c, max_iter=600)
        self.b3 = lr().fit(self._z3(raw), y)
        self.b3m = lr().fit(self._z3(sub(ok3), mk3[ok3]), y[ok3])
        tot = (d.hg + d.ag).to_numpy()
        lab = {"O15": tot > 1, "O25": tot > 2, "O35": tot > 3, "BTTS": ((d.hg > 0) & (d.ag > 0)).to_numpy()}
        self.bb = {m: lr().fit(self._zb(raw, m), lab[m]) for m in self.BINARY}
        self.bbm = {m: lr().fit(self._zb(sub(okb), m, mk3[okb], mk25[okb]), lab[m][okb]) for m in self.BINARY}

    def predict(self, X, odds: pd.DataFrame | None = None) -> pd.DataFrame:
        raw = self._raw(X)
        n = len(X)
        p3 = self.b3.predict_proba(self._z3(raw))
        b = {m: self.bb[m].predict_proba(self._zb(raw, m))[:, 1] for m in self.BINARY}
        used = np.zeros(n, bool)
        if odds is not None:
            mk3 = devig(odds.o1, odds.ox, odds.o2)
            mk25 = devig(odds.o_o25, odds.o_u25)[:, 0]
            ok3 = np.isfinite(mk3).all(axis=1)
            okb = ok3 & np.isfinite(mk25)
            sub = lambda m: {k: v[m] for k, v in raw.items()}
            if ok3.any():
                p3[ok3] = self.b3m.predict_proba(self._z3(sub(ok3), mk3[ok3]))
            if okb.any():
                for m in self.BINARY:
                    b[m][okb] = self.bbm[m].predict_proba(self._zb(sub(okb), m, mk3[okb], mk25[okb]))[:, 1]
            used = ok3
        o15 = np.maximum(b["O15"], b["O25"] + .02)
        o35 = np.minimum(b["O35"], b["O25"] - .02)
        lh, la = fit_goals(raw["_lh"], raw["_la"], self.rho, p3[:, 0] - p3[:, 2], b["O25"])
        grid = score_grid(lh, la, self.rho)
        out = {
            "1": p3[:, 0], "X": p3[:, 1], "2": p3[:, 2], "1X": p3[:, 0] + p3[:, 1], "X2": p3[:, 1] + p3[:, 2],
            "12": p3[:, 0] + p3[:, 2], "O15": o15, "U15": 1 - o15, "O25": b["O25"], "U25": 1 - b["O25"],
            "O35": o35, "U35": 1 - o35, "BTTS": b["BTTS"], "NOBTTS": 1 - b["BTTS"],
            "xg_h": lh, "xg_a": la, "market_used": used,
        }
        res = pd.DataFrame(out, index=X.index)
        flat = grid.reshape(n, -1)
        top = np.argsort(-flat, axis=1)[:, :3]
        res["scores"] = [[[int(t // (MAXG + 1)), int(t % (MAXG + 1)), round(float(flat[i, t]), 3)] for t in top[i]] for i in range(n)]
        # 0-0 to 5-5 as whole numbers per 1000, for the score map in the app.
        res["grid"] = [[[int(round(v * 1000)) for v in row[:6]] for row in g[:6]] for g in grid]
        return res
