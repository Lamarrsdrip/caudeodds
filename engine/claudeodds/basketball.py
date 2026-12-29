"""Basketball brain: predicts the winning margin and total points, then turns
them into chances for winner, handicap and over/under at any line.

One model per league (NBA, EuroLeague...). A league only goes live once it has
enough finished games to learn from.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd
from scipy.stats import norm
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.ensemble import HistGradientBoostingRegressor

FEATURES = ["elo_d", "elo_h", "elo_a", "m_slow", "m_fast", "t_slow", "t_fast", "form_h", "form_a", "home_h",
            "road_a", "rest_h", "rest_a", "b2b_h", "b2b_a", "g7_h", "g7_a", "n_h", "n_a", "lg_total"]
# Learned on 2012-2022 NBA closing lines; used until this server has collected
# enough of its own prices to learn better weights.
DEFAULT_MARKET_WEIGHT = {"margin": 0.94, "total": 0.96}
MIN_GAMES = 1200


class _T:
    __slots__ = ("elo", "o", "d", "of", "df", "form", "hm", "rm", "days", "n", "recent")

    def __init__(self):
        self.elo = 1500.0
        self.o = self.d = self.of = self.df = 0.0
        self.form = self.hm = self.rm = 0.0
        self.days: list = []
        self.n = 0
        self.recent: list = []


class BasketballRatings:
    HOME = 70.0

    def __init__(self, base: float = 100.0):
        self.teams: dict[str, _T] = {}
        self.base, self.hca = base, 2.6
        self.season_gap = 80

    def team(self, n):
        return self.teams.setdefault(n, _T())

    def _rest(self, t, day):
        return 5.0 if not t.days else float(min(max((day - t.days[-1]).days, 0), 7))

    def features(self, home, away, day, neutral=False):
        h, a = self.team(home), self.team(away)
        adv = 0.0 if neutral else 1.0
        g7 = lambda t: float(sum(1 for x in t.days if 0 < (day - x).days <= 7))
        rh, ra = self._rest(h, day), self._rest(a, day)
        return {
            "elo_h": h.elo, "elo_a": a.elo, "elo_d": h.elo - a.elo + self.HOME * adv,
            "m_slow": (h.o - h.d) - (a.o - a.d) + self.hca * adv, "m_fast": (h.of - h.df) - (a.of - a.df) + self.hca * adv,
            "t_slow": 2 * self.base + h.o + h.d + a.o + a.d, "t_fast": 2 * self.base + h.of + h.df + a.of + a.df,
            "form_h": h.form, "form_a": a.form, "home_h": h.hm, "road_a": a.rm,
            "rest_h": rh, "rest_a": ra, "b2b_h": float(rh == 1), "b2b_a": float(ra == 1),
            "g7_h": g7(h), "g7_a": g7(a), "n_h": float(min(h.n, 90)), "n_a": float(min(a.n, 90)), "lg_total": 2 * self.base,
        }

    def update(self, home, away, day, hp, ap, neutral=False):
        h, a = self.team(home), self.team(away)
        for t in (h, a):  # new season: pull everyone part-way back to average
            if t.days and (day - t.days[-1]).days > self.season_gap:
                t.elo = 1500 + .72 * (t.elo - 1500)
                for s in ("o", "d", "of", "df", "form", "hm", "rm"):
                    setattr(t, s, .65 * getattr(t, s))
                t.n = 0
        adv = 0.0 if neutral else 1.0
        m = hp - ap
        e = 1 / (1 + 10 ** (-(h.elo - a.elo + self.HOME * adv) / 400))
        dr = (h.elo - a.elo + self.HOME * adv) * (1 if m > 0 else -1)
        k = 18 * ((abs(m) + 3) ** .8) / (7.5 + .006 * dr)
        c = k * ((m > 0) - e)
        h.elo += c
        a.elo -= c
        for o, d, lr in (("o", "d", .045), ("of", "df", .12)):
            ph = self.base + self.hca * adv / 2 + getattr(h, o) + getattr(a, d)
            pa = self.base - self.hca * adv / 2 + getattr(a, o) + getattr(h, d)
            eh, ea = max(-30, min(30, hp - ph)), max(-30, min(30, ap - pa))
            setattr(h, o, getattr(h, o) + lr * eh); setattr(a, d, getattr(a, d) + lr * eh)
            setattr(a, o, getattr(a, o) + lr * ea); setattr(h, d, getattr(h, d) + lr * ea)
            if o == "o":
                self.base += .004 * (eh + ea) / 2
                self.hca += .002 * (eh - ea) * adv
        h.form += .12 * (m - h.form); a.form += .12 * (-m - a.form)
        h.hm += .15 * (m - h.hm); a.rm += .15 * (-m - a.rm)
        for t, pf, pa_, opp, ha in ((h, hp, ap, away, "H"), (a, ap, hp, home, "A")):
            t.days.append(day)
            del t.days[:-8]
            t.n += 1
            t.recent.append(("W" if pf > pa_ else "L", int(pf), int(pa_), opp, ha, str(day)[:10]))
            del t.recent[:-6]


RATING_COLS = ["league", "date", "home", "away", "hp", "ap", "neutral"]


def build_ratings(df: pd.DataFrame) -> BasketballRatings:
    """The same replay as build_features, without making the feature rows predicting throws away."""
    r = BasketballRatings(float((df.hp + df.ap).head(300).mean() / 2) if len(df) else 100.0)
    days = df.date.dt.to_pydatetime()
    H, A, hp, ap = df.home.to_numpy(), df.away.to_numpy(), df.hp.to_numpy(float), df.ap.to_numpy(float)
    N = df.neutral.fillna(False).astype(bool).to_numpy() if "neutral" in df else np.zeros(len(df), bool)
    for q in range(len(df)):
        r.update(H[q], A[q], days[q], hp[q], ap[q], N[q])
    return r


def build_features(df: pd.DataFrame):
    base = float((df.hp + df.ap).head(300).mean() / 2) if len(df) else 100.0
    r = BasketballRatings(base)
    out, days = [], list(df.date.dt.to_pydatetime())
    H, A, hp, ap = df.home.to_numpy(), df.away.to_numpy(), df.hp.to_numpy(float), df.ap.to_numpy(float)
    N = df.neutral.fillna(False).astype(bool).to_numpy() if "neutral" in df else np.zeros(len(df), bool)
    i = 0
    while i < len(df):
        j = i
        while j < len(df) and days[j] == days[i]:
            out.append(r.features(H[j], A[j], days[j], N[j]))
            j += 1
        for q in range(i, j):
            r.update(H[q], A[q], days[q], hp[q], ap[q], N[q])
        i = j
    return pd.DataFrame(out, index=df.index, columns=FEATURES), r


def ml_fair(a, b):
    """Two decimal prices -> fair chance for the first side."""
    x, y = 1 / np.asarray(a, float), 1 / np.asarray(b, float)
    s = x + y
    return np.where((s > .97) & (s < 1.2), x / s, np.nan)


class BasketballModel:
    def fit(self, X, d, calib_frac=.15):
        n = int(len(d) * (1 - calib_frac))
        self._core(X.iloc[:n], d.iloc[:n])
        pm, pt = self._raw(X.iloc[n:])
        c = d.iloc[n:]
        m, t = (c.hp - c.ap).to_numpy(float), (c.hp + c.ap).to_numpy(float)
        self.w = dict(DEFAULT_MARKET_WEIGHT)
        if "spread" in c and c.spread.notna().sum() >= 600:
            for key, own, line, real in (("margin", pm, -c.spread, m), ("total", pt, c.total, t)):
                ok = line.notna().to_numpy()
                diff = (own - line.to_numpy(float))[ok]
                own_w = float(np.dot(diff, real[ok] - line.to_numpy(float)[ok]) / np.dot(diff, diff))
                self.w[key] = float(np.clip(1 - own_w, .8, .97))
        self.sm, self.st = float(np.std(m - pm)), float(np.std(t - pt))
        self._core(X, d)
        self.trained_to, self.n_train = str(d.date.max())[:10], len(d)
        return self

    def _core(self, X, d):
        m, t = (d.hp - d.ap).to_numpy(float), (d.hp + d.ap).to_numpy(float)
        age = (d.date.max() - d.date).dt.days.to_numpy() / 365
        w = np.exp(-age / 5)
        kw = dict(learning_rate=.03, max_iter=160, max_leaf_nodes=8, min_samples_leaf=150, l2_regularization=30, random_state=7)
        self.mu, self.sd = X.mean(), X.std().replace(0, 1)
        Z = (X - self.mu) / self.sd
        self.rm, self.rt = Ridge(80).fit(Z, m, sample_weight=w), Ridge(80).fit(Z, t, sample_weight=w)
        self.gm = HistGradientBoostingRegressor(**kw).fit(X, m, sample_weight=w)
        self.gt = HistGradientBoostingRegressor(**kw).fit(X, t, sample_weight=w)

    def _raw(self, X):
        Z = (X - self.mu) / self.sd
        return .6 * self.rm.predict(Z) + .4 * self.gm.predict(X), .6 * self.rt.predict(Z) + .4 * self.gt.predict(X)

    def predict(self, X, odds: pd.DataFrame | None = None) -> pd.DataFrame:
        m, t = self._raw(X)
        used = np.zeros(len(X), bool)
        if odds is not None:
            s, tt = -odds.spread.to_numpy(float), odds.total.to_numpy(float)
            a, b = np.isfinite(s), np.isfinite(tt)
            m = np.where(a, self.w["margin"] * np.nan_to_num(s) + (1 - self.w["margin"]) * m, m)
            t = np.where(b, self.w["total"] * np.nan_to_num(tt) + (1 - self.w["total"]) * t, t)
            used = a
        sm = np.where(used, self.sm * .965, self.sm)
        return pd.DataFrame({"margin": m, "total": t, "p_home": norm.cdf(m / sm), "sd_m": sm, "sd_t": self.st,
                             "market_used": used}, index=X.index)


def p_cover(margin, sd, line):
    """Chance the home side beats `line` (e.g. -5.5)."""
    return float(norm.cdf((margin + line) / sd))


def p_over(total, sd, line):
    return float(1 - norm.cdf((line - total) / sd))
