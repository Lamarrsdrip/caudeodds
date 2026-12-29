"""Pretend internet for tests: same formats as the real feeds, no network.
Results come from the shipped history, upcoming games are made up."""
import json
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import requests

from claudeodds.leagues import BASKETBALL, FOOTBALL

SEED = Path(__file__).resolve().parent.parent / "seed"
ESPN_STYLE = {"Man United": "Manchester United", "Man City": "Manchester City", "Nott'm Forest": "Nottingham Forest", "Ath Madrid": "Atlético Madrid", "Ath Bilbao": "Athletic Club",
              "Inter": "Internazionale", "Milan": "AC Milan", "Ein Frankfurt": "Eintracht Frankfurt", "M'gladbach": "Borussia Mönchengladbach", "Paris SG": "Paris Saint-Germain", "Newcastle": "Newcastle United",
              "Tottenham": "Tottenham Hotspur", "West Ham": "West Ham United", "Leeds": "Leeds United", "Sociedad": "Real Sociedad", "Betis": "Real Betis", "Dortmund": "Borussia Dortmund", "Leverkusen": "Bayer Leverkusen"}


class Reply:
    def __init__(self, body):
        self.content, self.ok, self.status_code = body.encode("utf-8"), True, 200

    def json(self):
        return json.loads(self.content)


class FakeFeeds:
    def __init__(self, leagues=("E0", "SP1", "I1", "D1"), now=None):
        self.now = now or datetime.now(timezone.utc)
        d = pd.read_csv(SEED / "football.csv.gz")
        self.foot = d[d.league.isin(leagues) & (d.date >= "2025-07-01")]
        self.nba = pd.read_csv(SEED / "nba.csv.gz")
        self.finals: dict[str, tuple] = {}
        self.games = []
        for lg in leagues:
            season = self.foot[(self.foot.league == lg) & (self.foot.date >= "2026-07-01")]
            teams = sorted(set(season.home))[:16]
            for i in range(0, len(teams) - 1, 2):
                k = (self.now + timedelta(hours=3 + (i * 2.5) % 24)).replace(minute=0, second=0, microsecond=0)
                last = season.sort_values("date").iloc[i]
                self.games.append(dict(id=f"{lg}{i}", sport="football", league=lg, home=teams[i], away=teams[i + 1], k=k, o=[last.o1, last.ox, last.o2, last.o_o25, last.o_u25]))
        nt = sorted(set(self.nba[self.nba.date >= "2023-10-01"].home))
        for i in range(0, 14, 2):
            self.games.append(dict(id=f"nba{i}", sport="basketball", league="NBA", home=nt[i], away=nt[-i - 1], k=self.now + timedelta(hours=10 + i % 4), o=[-326 + 60 * i, 263 - 20 * i, -8.5 + 1.5 * i, 219.5 + i]))

    def espn_name(self, n):
        return ESPN_STYLE.get(n, n)

    def __call__(self, url, **_):
        if "/new/" in url or "new_league" in url:
            r = requests.Response(); r.status_code = 404
            raise requests.HTTPError("404", response=r)
        if url.endswith("fixtures.csv"):
            return Reply("Div,Date,Time,HomeTeam,AwayTeam,Referee,AvgH,AvgD,AvgA,MaxH,MaxD,MaxA,Avg>2.5,Avg<2.5,Max>2.5,Max<2.5\n" + "\n".join(
                f"{g['league']},{g['k']:%d/%m/%Y},{g['k']:%H:%M},{g['home']},{g['away']},," + ",".join(f"{x:.2f}" for x in (*g["o"][:3], *(v * 1.05 for v in g["o"][:3]), g["o"][3], g["o"][4], g["o"][3] * 1.05, g["o"][4] * 1.05))
                for g in self.games if g["sport"] == "football"))
        m = re.search(r"/mmz4281/(\d{4})/(\w+)\.csv", url)
        if m:
            y = "20" + m[1][:2]
            d = self.foot[(self.foot.league == m[2]) & (self.foot.date >= f"{y}-07-01") & (self.foot.date < f"{int(y) + 1}-07-01")]
            return Reply("\ufeffDiv,Date,Time,HomeTeam,AwayTeam,FTHG,FTAG,HST,AST,HC,AC,AvgH,AvgD,AvgA,Avg>2.5,Avg<2.5\n" + "\n".join(
                f"{r.league},{pd.Timestamp(r.date):%d/%m/%Y},15:00,{r.home},{r.away},{r.hg},{r.ag},{r.hst},{r.ast},{r.hc},{r.ac},{r.o1},{r.ox},{r.o2},{r.o_o25},{r.o_u25}" for r in d.itertuples()))
        assert not re.search(r"dates=\d{8}-\d{8}", url), "ESPN answers 400 to a date range: " + url
        m = re.search(r"/(soccer|basketball)/([\w.-]+)/scoreboard\?.*dates=(\d{6,8})", url)
        if len(m[3]) == 8:
            a = b = datetime.strptime(m[3], "%Y%m%d").strftime("%Y-%m-%d")
        else:  # a whole month
            a = f"{m[3][:4]}-{m[3][4:]}-01"
            b = f"{m[3][:4]}-{m[3][4:]}-31"
        ev = []
        if m[1] == "soccer":
            lg = next(k for k, v in FOOTBALL.items() if v[3] == m[2])
            for i, r in enumerate(self.foot[(self.foot.league == lg) & (self.foot.date >= a) & (self.foot.date <= b)].itertuples()):
                ev.append(self.event(f"r{lg}{r.Index}", r.date + "T15:00Z", r.home, r.away, (r.hg, r.ag)))
        else:
            lg = next(k for k, v in BASKETBALL.items() if v[2] == m[2])
        for g in self.games:
            if g["league"] == lg and a <= g["k"].strftime("%Y-%m-%d") <= b:
                ev.append(self.event(g["id"], g["k"].strftime("%Y-%m-%dT%H:%MZ"), g["home"], g["away"], self.finals.get(g["id"]), g))
        return Reply(json.dumps({"events": ev}))

    def event(self, id_, date, home, away, score, g=None):
        side = lambda n, ha, s: {"homeAway": ha, "score": str(int(s)) if s is not None else "0", "team": {"displayName": self.espn_name(n), "logo": None}}
        sc = score or (None, None)
        c = {"competitors": [side(home, "home", sc[0]), side(away, "away", sc[1])]}
        if g and g["sport"] == "basketball":
            o = g["o"]
            c["odds"] = [{"provider": {"name": "X"}, "spread": o[2], "overUnder": o[3], "moneyline": {"home": {"close": {"odds": f"{o[0]:+d}"}}, "away": {"close": {"odds": f"{o[1]:+d}"}}},
                          "pointSpread": {"home": {"close": {"line": f"{o[2]:+g}", "odds": "-110"}}}}]
        t = {"name": "STATUS_FULL_TIME", "state": "post", "completed": True, "shortDetail": "FT"} if score else {"name": "STATUS_SCHEDULED", "state": "pre", "completed": False, "shortDetail": "Scheduled"}
        return {"id": id_, "date": date, "season": {"type": 2}, "status": {"type": t}, "competitions": [c]}
