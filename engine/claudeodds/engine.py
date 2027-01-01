"""The worker that runs on the VPS: collect -> learn -> predict -> settle -> sync."""
from __future__ import annotations

import json
import logging
import os
import shutil
import time
import traceback
from datetime import datetime, timedelta, timezone
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
import requests

from . import __version__, basketball as bb, collectors as col, football as fb, picks as pk
from .leagues import BASKETBALL, FOOTBALL
from .stats import league_stats
from .store import Store

log = logging.getLogger("claudeodds")
ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("CLAUDEODDS_DATA", ROOT / "data"))
SEED = ROOT / "seed"
SS = '%"src": "ss"%'  # rows of the table that came from SportScore
now = lambda: datetime.now(timezone.utc)


def load_env():
    f = ROOT / ".env"
    if f.exists():
        for line in f.read_text(encoding="utf-8-sig").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"'))


class Engine:
    def __init__(self):
        load_env()
        self.st = Store(DATA / "engine.db")
        self.site = os.environ.get("CLAUDEODDS_SITE", "").rstrip("/")
        self.token = os.environ.get("CLAUDEODDS_WORKER_TOKEN", "")
        self.models = {}
        self.may_train = os.environ.get("CLAUDEODDS_TRAIN", "1").strip() != "0"
        self.cache: dict = {}
        self.asked: dict = {}  # (league, day) -> when SportScore was last asked

    # ---------------------------------------------------------------- learning
    def seed(self):
        """First run: load the history that ships with the engine."""
        if self.st.get("seeded"):
            return
        d = pd.read_csv(SEED / "football.csv.gz")
        self.st.add_football(d, "seed")
        h = pd.read_csv(SEED / "nba.csv.gz")
        from .store import HOOP
        self.st.upsert("hoop", HOOP, h[HOOP].astype(object).where(h[HOOP].notna(), None).values.tolist())
        self.st.set("seeded", now().isoformat())
        log.info("seeded %d football and %d basketball games", len(d), len(h))

    def note(self, source: str, ok: bool, info: str = ""):
        s = self.st.get("sources", {})
        s[source] = {"ok": ok, "at": now().isoformat(), "info": info[:200]}
        self.st.set("sources", s)

    def update_history(self, seasons: int = 1):
        r = col.update_football_history(self.st, seasons)
        self.note("football-data.co.uk", len(r["failed"]) < len(FOOTBALL) / 2, f"{r['rows']} results" + (f", missing: {', '.join(sorted(set(r['failed'])))}" if r["failed"] else ""))
        for lg in BASKETBALL:  # days the engine was off
            last = self.st.db.execute("SELECT max(date) FROM hoop WHERE league=?", (lg,)).fetchone()[0]
            gap = (now().date() - datetime.fromisoformat(last).date()).days if last else 0
            days = [str(now().date() - timedelta(days=i)) for i in range(1, min(gap, 14) + 1) if (now() - timedelta(days=i)).month in BASKETBALL[lg][4]]
            if days:
                try:
                    log.info("%s: %d games added", lg, self.pull("basketball", lg, days))
                except Exception as e:
                    log.warning("%s gap: %s", lg, e)
        self.cache.clear()

    def model_path(self, name):
        return DATA / f"model_{name}.joblib"

    def model(self, name):
        if name not in self.models:
            p = self.model_path(name)
            if not p.exists():
                return None
            self.models[name] = joblib.load(p)
        return self.models[name]

    def train(self) -> dict:
        """Learn again from everything, and keep the new brain only if it passes."""
        if not self.may_train:
            log.warning("training is off here (CLAUDEODDS_TRAIN=0): train elsewhere and copy data/model_*.joblib in")
            return {}
        report = {}
        d = self.st.football()
        X, _ = fb.build_features(d)
        cut = d.date.max() - pd.Timedelta(days=90)
        tr, te = d.date <= cut, d.date > cut
        T = d[te]
        P = fb.FootballModel().fit(X[tr], d[tr]).predict(X[te], T)
        y = np.where(T.hg > T.ag, 0, np.where(T.hg == T.ag, 1, 2))
        ll = lambda p: float(-np.log(np.clip(p[np.arange(len(p)), y], 1e-9, 1)).mean())
        mine, plain = ll(P[["1", "X", "2"]].to_numpy()), ll(np.tile(np.bincount(y, minlength=3) / len(y), (len(y), 1)))
        ok = mine < plain - .02 or len(T) < 300
        report["football"] = {"ok": ok, "score": round(mine, 4), "plain": round(plain, 4), "tested_on": int(len(T)), "games": int(len(d))}
        if ok or self.model("football") is None:
            self._save("football", fb.FootballModel().fit(X, d))
        for lg in BASKETBALL:
            h = self._hoops(lg)
            if len(h) < bb.MIN_GAMES:
                report[lg] = {"ok": False, "games": int(len(h)), "why": f"needs {bb.MIN_GAMES} games to go live"}
                continue
            X, _ = bb.build_features(h)
            n = int(len(h) * .88)
            q = bb.BasketballModel().fit(X.iloc[:n], h.iloc[:n]).predict(X.iloc[n:])
            t = h.iloc[n:]
            hit = float(((q.p_home > .5) == (t.hp > t.ap)).mean())
            ok = hit > max(.55, float((t.hp > t.ap).mean()) + .02)
            report[lg] = {"ok": ok, "winner_hit": round(hit, 4), "tested_on": int(len(t)), "games": int(len(h))}
            if ok:
                self._save(lg, bb.BasketballModel().fit(X, h))
        self.st.set("league_stats", league_stats(d[d.date >= d.date.max() - pd.Timedelta(days=1500)], {lg: self._hoops(lg) for lg in BASKETBALL}))
        self.st.set("training", {"at": now().isoformat(), "report": report})
        return report

    def _save(self, name, model):
        p = self.model_path(name)
        if p.exists():
            shutil.copy(p, p.with_suffix(".previous"))
        joblib.dump(model, p, compress=3)
        self.models[name] = model

    def _hoops(self, lg, cols=None) -> pd.DataFrame:
        h = self.st.basketball(lg, cols)
        if len(h):  # exhibition sides (All-Star etc.) never play enough games to be real teams
            c = pd.concat([h.home, h.away]).value_counts()
            real = set(c[c >= (15 if lg != "NCAAB" else 8)].index)
            h = h[h.home.isin(real) & h.away.isin(real)].reset_index(drop=True)
        return h

    # -------------------------------------------------------------- live feeds
    def _days(self, lg, back, ahead) -> list[str]:
        """Which days to ask for. Today every time, a past day until all its games are over, a coming day every six hours."""
        out, asked, today = [], self.asked, now().date()
        for i in range(-back, ahead + 1):
            d = str(today + timedelta(days=i))
            ago = time.time() - asked.get((lg, d), 0)
            if i > 0 and ago < 6 * 3600 or i < 0 and ago < 300:
                continue
            if i < 0 and (lg, d) in asked and not self.st.db.execute("SELECT 1 FROM espn WHERE league=? AND substr(kickoff,1,10)=? AND state IN ('scheduled','live') AND body LIKE ?", (lg, d, SS)).fetchone():
                continue
            out.append(d)
        return out

    def refresh(self, sport=None, leagues=None, back=2, ahead=4):
        good, bad = 0, []
        for s, table in (("football", FOOTBALL), ("basketball", BASKETBALL)):
            for lg in table:
                if (sport and s != sport) or (leagues and lg not in leagues) or (s == "basketball" and now().month not in table[lg][4]):
                    continue
                days = self._days(lg, back, ahead)
                try:
                    self.pull(s, lg, days)
                    self.asked.update({(lg, d): time.time() for d in days})
                    good += 1
                except Exception as e:
                    bad.append(lg)
                    log.warning("SportScore %s: %s", lg, e)
        if not leagues:
            self.note("SportScore fixtures and scores", good > len(bad), f"{good} leagues" + (f", missing: {', '.join(bad)}" if bad else ""))

    def pull(self, sport, lg, days) -> int:
        """Fetch some days of a league and save every game whose two teams we know, under our own team names."""
        ev = col.scoreboard(sport, lg, days) if days else []
        if not ev:
            return 0
        mp, rows = self.names(sport, lg, ev), []
        for e in ev:
            h, a = mp.get(e["home"]), mp.get(e["away"])
            if h and a:
                rows.append({**e, "home": h, "away": a, "id": self._same_game(sport, lg, h, a, e)})
        col.save_events(self.st, rows)
        return len(rows)

    def _same_game(self, sport, lg, h, a, e) -> str:
        """A game keeps the id it was first published with, whichever source it came from. Picks hang on that id."""
        k, gap = datetime.fromisoformat(e["kickoff"]), timedelta(hours=36 if sport == "football" else 14)
        old = self.st.get(f"names:{lg}", {}).get("map", {})  # names of the source used before SportScore
        for i, x, y in self.st.db.execute("SELECT id,home,away FROM espn WHERE league=? AND kickoff BETWEEN ? AND ? ORDER BY id", (lg, (k - gap).isoformat(), (k + gap).isoformat())):
            if (old.get(x, x), old.get(y, y)) == (h, a):
                return i
        return f"{lg}-fd-{k:%Y%m%d}-{h}-{a}".replace(" ", "_") if sport == "football" else e["id"]

    def _known(self, sport, lg) -> pd.DataFrame:
        """Our own results, up to eleven months before the newest: the names every rating is kept under."""
        t, pts, own = ("foot", "hg,ag", " AND src<>'espn'") if sport == "football" else ("hoop", "hp AS hg,ap AS ag", "")
        d = pd.read_sql(f"SELECT date,home,away,{pts} FROM {t} WHERE league=?{own} AND date>=(SELECT date(max(date),'-330 days') FROM {t} WHERE league=?)", self.st.db, params=(lg, lg))
        d["date"] = pd.to_datetime(d["date"])
        return d

    def names(self, sport, lg, events=()) -> dict[str, str]:
        """SportScore name -> our name. Learned from games both sources have, again at most once a day when a new name turns up."""
        key = f"ss:{lg}"
        saved = self.st.get(key, {"map": {}, "seen": [], "days": [], "at": ""})
        new = {n for e in events for n in (e["home"], e["away"])} - set(saved["map"])
        if not new or saved["at"] == str(now().date()):
            return saved["map"]
        known = self._known(sport, lg)
        if known.empty:
            return saved["map"]
        # The fewest days that show every team a few times.
        want, count, pick = (12 if lg != "NCAAB" else 28) if not saved["days"] else 4, {}, []
        days = {str(d.date()): set(g.home) | set(g.away) for d, g in known[known.date >= known.date.max() - pd.Timedelta(days=120)].groupby("date")}
        while days and len(pick) < want:
            d = max(days, key=lambda x: (sum(count.get(t, 0) < 3 for t in days[x]), x))
            if not any(count.get(t, 0) < 3 for t in days[d]):
                break
            for t in days.pop(d):
                count[t] = count.get(t, 0) + 1
            if d not in saved["days"]:
                pick.append(d)
        if sport == "basketball":  # our basketball days are New York days, an evening game is already tomorrow in UTC
            pick = sorted(set(pick) | {str((datetime.fromisoformat(d) + timedelta(days=1)).date()) for d in pick})
        past = col.scoreboard(sport, lg, pick)
        row = lambda e: [e["kickoff"], e["home"], e["away"], e["state"], e["hs"], e["as_"]]
        seen = (saved["seen"] + [row(e) for e in past if e["state"] == "final"])[-4000:]
        feed = pd.DataFrame(seen + [row(e) for e in events], columns=["kickoff", "home", "away", "state", "hs", "as_"])
        mp = {**saved["map"], **col.match_teams(feed, known, careful=lg == "NCAAB")}
        self.st.set(key, {"map": mp, "seen": seen, "days": saved["days"] + pick, "at": str(now().date())})
        lost = sorted(n for n in new if n not in mp)
        log.info("%s: %d team names matched%s", lg, len(mp), f", not matched: {', '.join(lost[:12])}" if lost else "")
        return mp

    def fill_recent_results(self):
        """football-data posts results twice a week. SportScore fills the gap in between."""
        rows = []
        for lg, k, h, a, hs, as_ in self.st.db.execute("SELECT league,kickoff,home,away,hs,as_ FROM espn WHERE sport='football' AND state='final' AND hs IS NOT NULL AND kickoff>=? AND body LIKE ?", ((now() - timedelta(days=21)).isoformat(), SS)).fetchall():
            if not self.st.db.execute("SELECT 1 FROM foot WHERE league=? AND home=? AND away=? AND abs(julianday(date)-julianday(?))<=2", (lg, h, a, k[:10])).fetchone():
                rows.append({"league": lg, "date": k[:10], "home": h, "away": a, "hg": hs, "ag": as_})
        if rows:
            self.st.add_football(pd.DataFrame(rows), "espn")
            self.cache.clear()
        return len(rows)

    # -------------------------------------------------------------- predicting
    def _events(self, sport, lg):
        q = "SELECT body FROM espn WHERE sport=? AND league=? AND kickoff>=? AND kickoff<=? AND body LIKE ?"
        return [json.loads(r[0]) for r in self.st.db.execute(q, (sport, lg, (now() - timedelta(hours=30)).isoformat(), (now() + timedelta(days=4)).isoformat(), SS))]

    def football_fixtures(self) -> list[dict]:
        board = col.football_price_board()
        self.note("Bookmaker price board", not board.empty, f"{len(board)} games")
        out, seen = [], set()
        for lg in FOOTBALL:
            b = {(r.home, r.away): r._asdict() for r in board[board.league == lg].itertuples()} if len(board) else {}
            for e in self._events("football", lg):
                h, a = e["home"], e["away"]
                o = b.get((h, a))
                odds = {c: o[c] for c in ("o1", "ox", "o2", "o_o25", "o_u25", "m1", "mx", "m2", "m_o25", "m_u25")} if o else None
                out.append({**e, "th": h, "ta": a, "odds": odds})
                seen.add((lg, h, a))
            for (h, a), o in b.items():
                if (lg, h, a) not in seen and now() - timedelta(hours=3) <= o["kickoff"] <= now() + timedelta(days=4):
                    out.append({"id": f"{lg}-fd-{o['kickoff']:%Y%m%d}-{h}-{a}".replace(" ", "_"), "sport": "football", "league": lg, "kickoff": o["kickoff"].isoformat(),
                                "home": h, "away": a, "state": "scheduled", "hs": None, "as_": None, "clock": "", "th": h, "ta": a,
                                "odds": {c: o[c] for c in ("o1", "ox", "o2", "o_o25", "o_u25", "m1", "mx", "m2", "m_o25", "m_u25")}})
        return out

    def predict(self) -> list[dict]:
        cards, muted = [], set(self.st.get("muted", []))
        fx, model = self.football_fixtures(), self.model("football")
        if fx and model:
            if "foot" not in self.cache:
                self.cache["foot"] = fb.build_ratings(self.st.football(cols=fb.RATING_COLS))
            r: fb.FootballRatings = self.cache["foot"]
            fx = [f for f in fx if f["state"] == "scheduled" and min(r.team(f["league"], f["th"]).n, r.team(f["league"], f["ta"]).n) >= 6]
            if fx:
                F = [r.features(f["league"], f["th"], f["ta"], datetime.fromisoformat(f["kickoff"]).replace(tzinfo=None)) for f in fx]
                O = pd.DataFrame([f["odds"] or {} for f in fx], columns=["o1", "ox", "o2", "o_o25", "o_u25"]).astype(float)
                P = model.predict(pd.DataFrame(F)[fb.FEATURES], O)
                for f, x, p in zip(fx, F, P.to_dict("records")):
                    th, ta = r.team(f["league"], f["th"]), r.team(f["league"], f["ta"])
                    corners = r.corners(f["league"], f["th"], f["ta"])
                    cards.append(self._card(f, pk.football_options(p, f["odds"]), muted, {
                        "probs": {k: round(float(p[k]), 4) for k in fb.MARKETS}, "exp": [round(p["xg_h"], 2), round(p["xg_a"], 2)], "scores": p["scores"], "grid": p["grid"],
                        "corners": round(corners, 1) if corners else None, "form": [th.recent[-5:], ta.recent[-5:]], "rating": [round(th.elo), round(ta.elo)],
                        "reasons": pk.football_reasons(f["home"], f["away"], x, p, th.recent, ta.recent, bool(p["market_used"])), "priced": bool(p["market_used"])}))
        for lg in BASKETBALL:
            model = self.model(lg)
            ev = [e for e in self._events("basketball", lg) if e["state"] == "scheduled"] if model else []
            if not ev:
                continue
            if lg not in self.cache:
                self.cache[lg] = bb.build_ratings(self._hoops(lg, bb.RATING_COLS))
            r = self.cache[lg]
            ev = [e for e in ev if e["home"] in r.teams and e["away"] in r.teams]
            if not ev:
                continue
            days = [datetime.fromisoformat(e["kickoff"]).astimezone(col.NY).replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None) for e in ev]
            F = [r.features(e["home"], e["away"], d, e.get("neutral", False)) for e, d in zip(ev, days)]
            Q = model.predict(pd.DataFrame(F)[bb.FEATURES], pd.DataFrame([{"spread": e.get("spread"), "total": e.get("total")} for e in ev]).astype(float))
            for e, x, q in zip(ev, F, Q.to_dict("records")):
                th, ta = r.team(e["home"]), r.team(e["away"])
                cards.append(self._card(e, pk.basketball_options(q, e), muted, {
                    "probs": {"H": round(q["p_home"], 4), "A": round(1 - q["p_home"], 4)}, "exp": [round((q["total"] + q["margin"]) / 2), round((q["total"] - q["margin"]) / 2)],
                    "form": [th.recent[-5:], ta.recent[-5:]], "rating": [round(th.elo), round(ta.elo)],
                    "reasons": pk.basketball_reasons(e["home"], e["away"], x, q, th.recent, ta.recent, bool(q["market_used"])), "priced": bool(q["market_used"])}))
        self._publish(cards, muted)
        return cards

    @staticmethod
    def _card(f, options, muted, extra):
        info = FOOTBALL.get(f["league"]) if f["sport"] == "football" else BASKETBALL[f["league"]]
        rank = info[4] if f["sport"] == "football" else info[3]
        named = lambda o: {**o, "label": pk.label(o["market"], f["home"], f["away"])} if o else None
        k = datetime.fromisoformat(f["kickoff"])
        return {"id": f["id"], "sport": f["sport"], "league": f["league"], "league_name": info[0], "country": info[1], "rank": rank, "kickoff": f["kickoff"],
                "day": pk.game_day(k), "home": f["home"], "away": f["away"], "logo_h": f.get("logo_h"), "logo_a": f.get("logo_a"),
                "options": [named(o) for o in options], "pick": named(pk.best_pick(options, muted)), "value": named(pk.value_pick(options)), **extra}

    def _publish(self, cards, muted):
        """Lock the day's picks. Once published, a pick is never edited or removed."""
        known = {r[0]: r[1] for r in self.st.db.execute("SELECT id,body FROM picks")}
        per_day: dict[str, int] = {}
        for b in known.values():
            b = json.loads(b)
            if b["kind"] == "daily":
                d = pk.game_day(datetime.fromisoformat(b["kickoff"]))
                per_day[d] = per_day.get(d, 0) + 1
        # The whole day opens at once. Opening game by game filled every place with whatever kicked off first.
        ready = [c for c in cards if now() + timedelta(minutes=5) < datetime.fromisoformat(c["kickoff"]) and now() >= pk.at_hour(c["day"], pk.DAY_START - pk.OPENS)]
        def lock(c, o, kind):
            pid = f"{c['id']}:{kind}"
            if pid in known:
                return False
            body = {"id": pid, "kind": kind, "match_id": c["id"], "sport": c["sport"], "league": c["league"], "league_name": c["league_name"], "country": c["country"],
                    "kickoff": c["kickoff"], "day": c["day"], "home": c["home"], "away": c["away"], "logo_h": c["logo_h"], "logo_a": c["logo_a"], "published_at": now().isoformat(),
                    "reasons": c["reasons"], **{k: o[k] for k in ("market", "label", "p", "fair", "min_odds", "price", "price_known", "best_price", "edge", "tier")}}
            self.st.upsert("picks", ["id", "sport", "league", "kickoff", "market", "p", "price", "tier", "status", "body"],
                           [(pid, c["sport"], c["league"], c["kickoff"], o["market"], o["p"], o["price"], o["tier"], "open", json.dumps(body))])
            known[pid] = json.dumps(body)
            return True
        for c in sorted(ready, key=lambda c: -(pk._rank(c["pick"]) if c["pick"] else 0)):
            if c["pick"] and c["pick"]["p"] >= pk.STRONG and per_day.get(c["day"], 0) < pk.DAILY_LIMIT and lock(c, c["pick"], "daily"):
                per_day[c["day"]] = per_day.get(c["day"], 0) + 1
            if c["value"] and pk.family(c["value"]["market"]) not in muted:
                lock(c, c["value"], "value")
        slips = self.st.get("slips", {})
        old = [s for v in slips.values() for s in v]
        taken = {s["id"] for s in old}
        for day in sorted({c["day"] for c in ready}):
            today = [c for c in ready if c["day"] == day]
            late = [c for c in today if datetime.fromisoformat(c["kickoff"]) >= pk.at_hour(day, pk.SLIP_FROM)]
            today = late if len(late) >= 4 else today
            made = {s["key"] for s in old if pk.game_day(datetime.fromisoformat(s["kickoff"])) == day}
            for s in pk.build_slips([{"id": c["id"], "league": c["league"], "options": c["options"]} for c in today], muted):
                # A day published by an older version has one Safe already. It does not get more.
                if s["key"] in made or len(today) < 4 or (s["key"].startswith("safe") and any(k.startswith("safe") for k in made)):
                    continue
                by = {c["id"]: c for c in today}
                s["legs"] = [{**{k: by[g["id"]][k] for k in ("sport", "league_name", "kickoff", "home", "away", "logo_h", "logo_a")},
                              **{k: g[k] for k in ("id", "market", "label", "p", "price", "price_known", "min_odds")}, "status": "open"} for g in s["legs"]]
                sid = f"{day}:{s['key']}"
                slips.setdefault(day, []).append({**s, "id": sid + ":2" if sid in taken else sid, "day": day, "status": "open", "published_at": now().isoformat(), "kickoff": min(g["kickoff"] for g in s["legs"])})
        self.st.set("slips", dict(sorted(slips.items())[-21:]))

    # ---------------------------------------------------------------- settling
    def _final(self, match_id, kickoff):
        """(score, state) for a match id, whichever source it came from."""
        r = self.st.db.execute("SELECT state,hs,as_,sport,league,home,away FROM espn WHERE id=?", (match_id,)).fetchone()
        if r and r[0] == "final" and r[1] is not None:
            return (r[1], r[2]), "final"
        if r and r[0] == "off":
            return None, "void"
        x, day = None, kickoff[:10]
        if r and r[3] == "basketball":
            x = self.st.db.execute("SELECT hp,ap FROM hoop WHERE league=? AND home=? AND away=? AND hp IS NOT NULL AND abs(julianday(date)-julianday(?))<=1", (r[4], r[5], r[6], day)).fetchone()
        elif r or "-fd-" in match_id:
            if r:
                old = self.st.get(f"names:{r[4]}", {}).get("map", {})
                lg, teams = r[4], f"{old.get(r[5], r[5])}-{old.get(r[6], r[6])}".replace(" ", "_")
            else:
                lg, rest = match_id.split("-fd-")
                teams = rest[9:]
            x = self.st.db.execute("SELECT hg,ag FROM foot WHERE league=? AND replace(home,' ','_')||'-'||replace(away,' ','_')=? AND abs(julianday(date)-julianday(?))<=1", (lg, teams, day)).fetchone()
        if x:
            return (x[0], x[1]), "final"
        return None, "void" if now() - datetime.fromisoformat(kickoff) > timedelta(days=8) else "wait"

    def settle(self) -> int:
        n = 0
        for pid, body in self.st.db.execute("SELECT id,body FROM picks WHERE status='open' AND kickoff<?", (now().isoformat(),)).fetchall():
            b = json.loads(body)
            score, state = self._final(b["match_id"], b["kickoff"])
            if state == "wait":
                continue
            b["status"] = "void" if state == "void" else pk.settle(b["market"], *score)
            b["score"], b["settled_at"] = score, now().isoformat()
            self.st.db.execute("UPDATE picks SET status=?,body=? WHERE id=?", (b["status"], json.dumps(b), pid))
            n += 1
        slips = self.st.get("slips", {})
        for s in (s for day in slips.values() for s in day if any(g["status"] == "open" for g in s["legs"])):  # a lost slip still shows how its other games ended
            for g in s["legs"]:
                if g["status"] == "open" and g["kickoff"] < now().isoformat():
                    score, state = self._final(g["id"], g["kickoff"])
                    if state != "wait":
                        g["status"], g["score"] = ("void" if state == "void" else pk.settle(g["market"], *score)), score
            st = [g["status"] for g in s["legs"]]
            s["status"] = "lost" if "lost" in st else "open" if "open" in st else "void" if set(st) == {"void"} else "won"
        self.st.set("slips", slips)
        self.st.db.commit()
        self.review()
        return n

    def review(self):
        """Learn from our own record: a market that keeps missing is benched."""
        d = pd.read_sql("SELECT sport,market,p,status FROM picks WHERE status IN ('won','lost') AND kickoff>=?", self.st.db, params=((now() - timedelta(days=120)).isoformat(),))
        muted, table = [], []
        if len(d):
            d["family"] = d.market.map(pk.family)
            for f, g in d.groupby("family"):
                hit, claim, n = float((g.status == "won").mean()), float(g.p.mean()), len(g)
                z = (hit - claim) / max((claim * (1 - claim) / n) ** .5, 1e-6)
                if n >= 40 and z < -2.3:
                    muted.append(f)
                table.append({"market": f, "n": n, "hit": round(hit, 4), "claimed": round(claim, 4), "benched": f in muted})
        self.st.set("muted", muted)
        self.st.set("review", table)

    # -------------------------------------------------------------------- sync
    def _post(self, path, body):
        if not self.site or not self.token:
            raise RuntimeError("Set CLAUDEODDS_SITE and CLAUDEODDS_WORKER_TOKEN in engine/.env")
        clean = json.loads(json.dumps(body, default=str).replace("NaN", "null"))
        r = requests.post(self.site + path, json=clean, headers={"Authorization": f"Bearer {self.token}"}, timeout=60)
        r.raise_for_status()
        return r.json()

    def scores(self) -> list[dict]:
        q = "SELECT id,state,hs,as_,body FROM espn WHERE kickoff>=? AND kickoff<=? AND state<>'scheduled'"
        rows = self.st.db.execute(q, ((now() - timedelta(hours=40)).isoformat(), (now() + timedelta(hours=1)).isoformat())).fetchall()
        return [{"id": r[0], "state": r[1], "hs": r[2], "as": r[3], "clock": json.loads(r[4]).get("clock", "")} for r in rows]

    def sync(self, cards: list[dict] | None = None):
        picks = [json.loads(r[0]) | {"status": r[1]} for r in self.st.db.execute("SELECT body,status FROM picks WHERE kickoff>=?", ((now() - timedelta(days=12)).isoformat(),))]
        slips = [s for d, day in self.st.get("slips", {}).items() if d >= str((now() - timedelta(days=12)).date()) for s in day]
        for i in range(0, len(cards or []), 60):
            self._post("/api/engine/matches", {"matches": cards[i:i + 60]})
        return self._post("/api/engine/sync", {"picks": picks, "slips": slips, "scores": self.scores(), "status": self.status()})

    def status(self) -> dict:
        n = lambda q: self.st.db.execute(q).fetchone()[0]
        bt = next((p for p in (DATA / "backtest.json", SEED / "backtest.json") if p.exists()), None)
        return {"version": __version__, "at": now().isoformat(), "sources": self.st.get("sources", {}), "training": self.st.get("training"), "review": self.st.get("review", []),
                "learned": {"football": n("SELECT count(*) FROM foot"), "basketball": n("SELECT count(*) FROM hoop")},
                "last_error": self.st.get("last_error"), "league_stats": self.st.get("league_stats"), "backtest": json.loads(bt.read_text()) if bt else None}

    # -------------------------------------------------------------------- loop
    def cycle(self, full=True):
        if full:
            self.refresh()
            self.fill_recent_results()
        self.settle()
        self.sync(self.predict() if full else None)

    def commands(self):
        r = requests.get(self.site + "/api/engine/commands", headers={"Authorization": f"Bearer {self.token}"}, timeout=20)
        r.raise_for_status()
        return r.json().get("commands", [])

    def live_leagues(self):
        a, b = (now() - timedelta(hours=3, minutes=30)).isoformat(), (now() + timedelta(minutes=5)).isoformat()
        return {r[0] for r in self.st.db.execute("SELECT DISTINCT league FROM espn WHERE kickoff BETWEEN ? AND ? AND state IN ('scheduled','live')", (a, b))}

    def guard(self, name, fn):
        try:
            fn()
            return True
        except Exception as e:
            log.error("%s failed: %s", name, e)
            log.debug(traceback.format_exc())
            self.st.set("last_error", {"at": now().isoformat(), "job": name, "error": str(e)[:300]})
            return False

    def run(self):
        self.guard("seed", self.seed)
        s = self.st.get("sources", {})
        if s.pop("ESPN fixtures and scores", None):  # not used any more
            self.st.set("sources", s)
        if not self.st.get("history_day"):
            if self.guard("history", lambda: self.update_history(2)):
                self.st.set("history_day", str(now().date()))
        if self.model("football") is None:
            self.guard("train", self.train)
        next_full = next_live = 0.0
        log.info("engine %s running", __version__)
        while True:
            t = time.time()
            today = str(now().date())
            if now().hour >= 4 and self.st.get("history_day") != today:
                if self.guard("history", self.update_history):
                    self.st.set("history_day", today)
                if (self.st.get("training") or {}).get("at", "")[:10] <= str((now() - timedelta(days=7)).date()):
                    self.guard("train", self.train)
                next_full = 0
            if t >= next_full:
                ok = self.guard("full cycle", self.cycle)
                # Every hour, and right when the next day opens, so its picks are not up to an hour late.
                next_full, next_live = min(time.time() + (3600 if ok else 600), pk.next_open(now()).timestamp() + 15), time.time() + 90
            elif t >= next_live:
                live = self.live_leagues()
                if live:
                    self.guard("live", lambda: (self.refresh(leagues=live, back=1, ahead=0), self.cycle(full=False)))
                # About one request per league each time, so more leagues means a slower beat (never over 5,800 a day).
                next_live = time.time() + (max(90, 15 * len(live)) if live else 600)
            def ctl():
                nonlocal next_full
                for c in self.commands():
                    log.info("command from admin: %s", c)
                    if c == "retrain":
                        self.train()
                    if c == "history":
                        self.update_history()
                    next_full = 0
            self.guard("commands", ctl)
            time.sleep(30)
