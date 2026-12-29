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
FEED_STYLE = {"LA Clippers": "Los Angeles Clippers", "Man United": "Manchester United", "Man City": "Manchester City", "Nott'm Forest": "Nottingham Forest", "Ath Madrid": "Atlético Madrid", "Ath Bilbao": "Athletic Club",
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
        self.live: dict[str, tuple] = {}
        self.asked: list = []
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

    def feed_name(self, n):
        return FEED_STYLE.get(n, n)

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
        m = re.search(r"sportscore\.com/api/v1/fixtures/\?sport=(\w+)&date=(\d{4}-\d\d-\d\d)&competition=([\w-]+)&limit=200$", url)
        assert m, "unknown address: " + url
        self.asked.append((m[3], m[2]))
        sport, day, slug = m[1], m[2], m[3]
        lg, out = next(k for k, v in (FOOTBALL if sport == "football" else BASKETBALL).items() if v[3 if sport == "football" else 2] == slug), []
        if sport == "football":
            for r in self.foot[(self.foot.league == lg) & (self.foot.date == day)].itertuples():
                out.append(self.match(slug, day + "T15:00:00+00:00", r.home, r.away, (r.hg, r.ag)))
        elif lg == "NBA":  # an evening in New York is already the next day in UTC
            eve = str((datetime.fromisoformat(day) - timedelta(days=1)).date())
            for r in self.nba[self.nba.date == eve].itertuples():
                out.append(self.match(slug, day + "T00:30:00+00:00", r.home, r.away, (r.hp, r.ap)))
        for g in self.games:
            if g["league"] == lg and g["k"].strftime("%Y-%m-%d") == day:
                out.append(self.match(slug, g["k"].isoformat(), g["home"], g["away"], self.finals.get(g["id"]), self.live.get(g["id"])))
        return Reply(json.dumps({"sport": sport, "date": day, "count": len(out), "matches": out}))

    def match(self, slug, time, home, away, score, live=None):
        s, name = score or live or (None, None), self.feed_name
        text = lambda x: None if x is None else str(int(x))
        return {"home": name(home), "away": name(away), "home_logo": "https://img.thesports.com/x.png", "away_logo": "", "home_score": text(s[0]), "away_score": text(s[1]),
                "status": "finished" if score else "live" if live else "upcoming", "status_text": "Finished" if score else "1st half" if live else "Not started", "live_minute": "26" if live else None,
                "time": time, "home_slug": re.sub(r"\W+", "-", name(home).lower()), "away_slug": re.sub(r"\W+", "-", name(away).lower()), "competition_slug": slug}
