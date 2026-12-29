"""Free data only. No paid sports API is used anywhere.

football-data.co.uk  results since the 1990s, match stats and bookmaker prices
ESPN public feed     fixtures, live scores, final scores, basketball lines
"""
from __future__ import annotations

import difflib
import io
import json
import logging
import re
import time
import unicodedata
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import requests
from scipy.optimize import linear_sum_assignment

from .leagues import BASKETBALL, FOOTBALL
from .store import HOOP, Store

log = logging.getLogger("claudeodds.collect")
FD, ESPN = "https://www.football-data.co.uk", "https://site.api.espn.com/apis/site/v2/sports"
LONDON, NY = ZoneInfo("Europe/London"), ZoneInfo("America/New_York")
_http = requests.Session()
_http.headers["User-Agent"] = "Mozilla/5.0 (compatible; ClaudeOddsEngine/2.0)"
_last: dict[str, float] = {}


def fetch(url: str, tries: int = 3, gap: float = .7) -> requests.Response:
    host = url.split("/")[2]
    for n in range(tries):
        time.sleep(max(0, _last.get(host, 0) + gap - time.time()))
        _last[host] = time.time()
        try:
            r = _http.get(url, timeout=30)
            if r.status_code in (400, 401, 403, 404):  # refusals do not change on a retry
                r.raise_for_status()
            if r.ok:
                return r
        except requests.HTTPError:
            raise
        except requests.RequestException as e:
            log.warning("%s: %s", url, e)
        time.sleep(2 ** n * 2)
    raise RuntimeError(f"no answer from {url}")


# ---------------------------------------------------------------- football-data

def _first(df, *names):
    out = pd.Series(np.nan, index=df.index, dtype=float)
    for n in names:
        if n in df:
            out = out.fillna(pd.to_numeric(df[n], errors="coerce"))
    return out


def parse_main(text: str) -> pd.DataFrame:
    d = pd.read_csv(io.StringIO(text), on_bad_lines="skip")
    d.columns = [str(c).replace("ï»¿", "").replace("\ufeff", "").strip() for c in d.columns]
    d = d.dropna(subset=["HomeTeam", "AwayTeam", "Date"])
    o = pd.DataFrame({"league": d["Div"].astype(str).str.strip(), "home": d["HomeTeam"].astype(str).str.strip(),
                      "away": d["AwayTeam"].astype(str).str.strip(),
                      "date": pd.to_datetime(d["Date"], dayfirst=True, format="mixed", errors="coerce")})
    o["time"] = d["Time"].astype(str) if "Time" in d else None
    for a, b in (("hg", "FTHG"), ("ag", "FTAG"), ("hst", "HST"), ("ast", "AST"), ("hc", "HC"), ("ac", "AC")):
        o[a] = _first(d, b)
    o["o1"], o["ox"], o["o2"] = _first(d, "AvgH", "BbAvH", "B365H"), _first(d, "AvgD", "BbAvD", "B365D"), _first(d, "AvgA", "BbAvA", "B365A")
    o["o_o25"], o["o_u25"] = _first(d, "Avg>2.5", "BbAv>2.5", "B365>2.5"), _first(d, "Avg<2.5", "BbAv<2.5", "B365<2.5")
    o["m1"], o["mx"], o["m2"] = _first(d, "MaxH", "BbMxH"), _first(d, "MaxD", "BbMxD"), _first(d, "MaxA", "BbMxA")
    o["m_o25"], o["m_u25"] = _first(d, "Max>2.5", "BbMx>2.5"), _first(d, "Max<2.5", "BbMx<2.5")
    return o.dropna(subset=["date"])


def parse_extra(text: str, code: str | None = None) -> pd.DataFrame:
    d = pd.read_csv(io.StringIO(text), on_bad_lines="skip")
    d.columns = [str(c).replace("ï»¿", "").replace("\ufeff", "").strip() for c in d.columns]
    d = d.dropna(subset=["Home", "Away", "Date"])
    by_country = {v[1].lower(): k for k, v in FOOTBALL.items() if v[2] != "main"}
    lg = code if code else d["Country"].astype(str).str.strip().str.lower().map(by_country)
    o = pd.DataFrame({"league": lg, "home": d["Home"].astype(str).str.strip(), "away": d["Away"].astype(str).str.strip(),
                      "date": pd.to_datetime(d["Date"], dayfirst=True, format="mixed", errors="coerce")})
    o["time"] = d["Time"].astype(str) if "Time" in d else None
    o["hg"], o["ag"] = _first(d, "HG"), _first(d, "AG")
    o["o1"], o["ox"], o["o2"] = _first(d, "AvgCH", "AvgH", "PSCH", "PH"), _first(d, "AvgCD", "AvgD", "PSCD", "PD"), _first(d, "AvgCA", "AvgA", "PSCA", "PA")
    o["m1"], o["mx"], o["m2"] = _first(d, "MaxCH", "MaxH"), _first(d, "MaxCD", "MaxD"), _first(d, "MaxCA", "MaxA")
    for c in ("hst", "ast", "hc", "ac", "o_o25", "o_u25", "m_o25", "m_u25"):
        o[c] = np.nan
    return o.dropna(subset=["date", "league"])


def season_code(day: datetime, back: int = 0) -> str:
    y = (day.year if day.month >= 7 else day.year - 1) - back
    return f"{y % 100:02d}{(y + 1) % 100:02d}"


def update_football_history(st: Store, seasons: int = 2) -> dict:
    now, stats = datetime.now(timezone.utc), {"rows": 0, "failed": []}
    for code, (_, _, kind, _, _) in FOOTBALL.items():
        urls = [f"{FD}/mmz4281/{season_code(now, b)}/{code}.csv" for b in range(seasons)] if kind == "main" else [f"{FD}/new/{kind}.csv"]
        for u in urls:
            try:
                r = fetch(u)
                text = r.content.decode("utf-8", "replace") if b"\xef\xbb\xbf" in r.content[:4] else r.content.decode("cp1252", "replace")
                d = parse_main(text) if kind == "main" else parse_extra(text, code)
                d = d.dropna(subset=["hg", "ag"])
                if kind != "main":
                    # The file holds every season, so carry on from the last game we have.
                    last = st.db.execute("SELECT max(date) FROM foot WHERE league=? AND src<>'espn'", (code,)).fetchone()[0]
                    d = d[d.date >= pd.Timestamp(last or "2012-01-01") - pd.Timedelta(days=30)]
                stats["rows"] += st.add_football(d, "fd")
            except Exception as e:  # one broken file must never stop the rest
                stats["failed"].append(code)
                log.warning("football-data %s: %s", code, e)
    return stats


def football_price_board() -> pd.DataFrame:
    """Upcoming games with bookmaker prices (average and best)."""
    out = []
    for name, fn in (("fixtures.csv", parse_main), ("new_league_fixtures.csv", parse_extra)):
        try:
            out.append(fn(fetch(f"{FD}/{name}").content.decode("utf-8", "replace")))
        except Exception as e:
            log.warning("price board %s: %s", name, e)
    if not out:
        return pd.DataFrame()
    d = pd.concat(out, ignore_index=True)
    def ko(r):
        t = str(r["time"]) if re.match(r"^\d{1,2}:\d{2}", str(r["time"])) else "15:00"
        h, m = t.split(":")[:2]
        return r["date"].to_pydatetime().replace(hour=int(h), minute=int(m), tzinfo=LONDON).astimezone(timezone.utc)
    d["kickoff"] = [ko(r) for _, r in d.iterrows()]
    return d[d.league.isin(FOOTBALL)]


# ------------------------------------------------------------------------ ESPN

def american(x) -> float | None:
    """-150 / '+220' / 'EVEN' -> decimal price."""
    if x is None:
        return None
    s = str(x).strip().upper().replace("+", "")
    if s in ("EVEN", "EV"):
        return 2.0
    try:
        v = float(s)
    except ValueError:
        return None
    if abs(v) < 100:
        return None
    return round(1 + (v / 100 if v > 0 else 100 / -v), 3)


def _dig(o, *path):
    for p in path:
        o = o.get(p) if isinstance(o, dict) else None
    return o


def _num(x):
    try:
        return float(re.sub(r"[^\d.+-]", "", str(x)))
    except ValueError:
        return None


def parse_events(js: dict, sport: str, league: str) -> list[dict]:
    out = []
    for e in js.get("events") or []:
        try:
            c = e["competitions"][0]
            if sport == "basketball" and _dig(e, "season", "type") == 1:  # pre-season
                continue
            sides = {x["homeAway"]: x for x in c["competitors"]}
            h, a = sides["home"], sides["away"]
            t = (e.get("status") or c.get("status"))["type"]
            nm = t.get("name", "")
            state = {"pre": "scheduled", "in": "live", "post": "final"}.get(t.get("state"), "scheduled")
            if any(w in nm for w in ("POSTPONED", "CANCELED", "ABANDONED", "SUSPENDED", "FORFEIT")):
                state = "off"
            elif state == "final" and not t.get("completed"):
                state = "off"
            o = next((x for x in (c.get("odds") or e.get("odds") or []) if isinstance(x, dict)), {})
            ml = lambda side: american(_dig(o, "moneyline", side, "close", "odds") or _dig(o, "moneyline", side, "open", "odds")
                                       or _dig(o, f"{side}TeamOdds", "moneyLine") or (_dig(o, "drawOdds", "moneyLine") if side == "draw" else None))
            spread = _num(_dig(o, "pointSpread", "home", "close", "line") or "")
            row = {
                "id": f"{league}-{e['id']}", "sport": sport, "league": league,
                "kickoff": datetime.fromisoformat(e["date"].replace("Z", "+00:00")).astimezone(timezone.utc).isoformat(),
                "home": h["team"]["displayName"], "away": a["team"]["displayName"], "state": state,
                "hs": _num(h.get("score")) if state in ("live", "final") else None,
                "as_": _num(a.get("score")) if state in ("live", "final") else None,
                "clock": t.get("shortDetail") or "", "neutral": bool(c.get("neutralSite")),
                "logo_h": h["team"].get("logo"), "logo_a": a["team"].get("logo"),
                # Football is judged at 90 minutes, so extra-time finishes are flagged.
                "extra": bool(sport == "football" and re.search(r"AET|PEN|OVERTIME|EXTRA", nm + t.get("shortDetail", ""), re.I)),
                "ml_h": ml("home"), "ml_d": ml("draw"), "ml_a": ml("away"),
                "spread": spread if spread is not None else o.get("spread"), "total": o.get("overUnder"),
                "over": american(_dig(o, "total", "over", "close", "odds")), "under": american(_dig(o, "total", "under", "close", "odds")),
            }
            out.append(row)
        except (KeyError, TypeError, StopIteration, ValueError) as err:
            log.debug("skipped event: %s", err)
    return out


def scoreboard(sport: str, league: str, start: datetime, end: datetime) -> list[dict]:
    slug, extra = (FOOTBALL[league][3], "") if sport == "football" else (BASKETBALL[league][2], BASKETBALL[league][4])
    if not slug:
        return []
    path = "soccer" if sport == "football" else "basketball"
    # ESPN answers 400 to a date range (dates=A-B) since late 2026. Short spans go one day at a time;
    # long ones (learning team names over 200 days) one calendar month at a time, cut back to the span.
    out: dict[str, dict] = {}
    if (end.date() - start.date()).days > 10:
        keys, m = [], start.replace(day=1)
        while m.date() <= end.date():
            keys.append(f"{m:%Y%m}")
            m = (m + timedelta(days=32)).replace(day=1)
        lo, hi = start.date().isoformat(), end.date().isoformat()
        keep = lambda e: lo <= e["kickoff"][:10] <= hi
    else:
        keys = [f"{start + timedelta(days=i):%Y%m%d}" for i in range((end.date() - start.date()).days + 1)]
        keep = lambda e: True
    for k in keys:
        for e in parse_events(fetch(f"{ESPN}/{path}/{slug}/scoreboard?limit=1000&dates={k}{extra}").json(), sport, league):
            if keep(e):
                out[e["id"]] = e
    return list(out.values())


def save_events(st: Store, rows: list[dict]) -> None:
    st.upsert("espn", ["id", "sport", "league", "kickoff", "home", "away", "state", "hs", "as_", "body"],
              [(r["id"], r["sport"], r["league"], r["kickoff"], r["home"], r["away"], r["state"], r["hs"], r["as_"], json.dumps(r)) for r in rows])
    hoop = [r for r in rows if r["sport"] == "basketball" and r["state"] == "final" and r["hs"] and r["as_"]]
    old = {}
    for r in hoop:  # keep the closing line: finished games often lose their prices
        day = datetime.fromisoformat(r["kickoff"]).astimezone(NY).strftime("%Y-%m-%d")
        r["_day"] = day
        x = st.db.execute("SELECT spread,total,ml_h,ml_a FROM hoop WHERE league=? AND home=? AND away=? AND date=?", (r["league"], r["home"], r["away"], day)).fetchone()
        old[r["id"]] = x or st.get("line:" + r["id"]) or (None,) * 4
    st.upsert("hoop", HOOP, [(r["league"], r["_day"], r["home"], r["away"], r["hs"], r["as_"], float(r["neutral"]),
                              *(b if b is not None else a for a, b in zip((r["spread"], r["total"], r["ml_h"], r["ml_a"]), old[r["id"]]))) for r in hoop])
    for r in rows:
        if r["sport"] == "basketball" and r["state"] == "scheduled" and r["spread"] is not None:
            st.set("line:" + r["id"], [r["spread"], r["total"], r["ml_h"], r["ml_a"]])


def backfill_basketball(st: Store, league: str, seasons: int) -> int:
    now, n = datetime.now(timezone.utc), 0
    done = set(st.get(f"backfill:{league}", []))
    step = 4 if league == "NCAAB" else 14
    day = datetime(now.year - seasons, 9, 1, tzinfo=timezone.utc)
    while day < now:
        end, key = day + timedelta(days=step - 1), day.strftime("%Y%m%d")
        if key not in done and (day.month in BASKETBALL[league][5] or end.month in BASKETBALL[league][5]):
            try:
                rows = scoreboard("basketball", league, day, end)
                save_events(st, rows)
                n += len(rows)
                if end < now - timedelta(days=3):
                    done.add(key)
            except Exception as e:
                log.warning("backfill %s %s: %s", league, key, e)
            st.set(f"backfill:{league}", sorted(done))
        day += timedelta(days=step)
    return n


# --------------------------------------------------------------- team name match

_DROP = {"fc", "cf", "afc", "sc", "ac", "as", "ss", "ssc", "us", "sv", "vfb", "vfl", "tsg", "rc", "cd", "ud", "sd", "ca", "club", "de",
         "calcio", "fk", "sk", "if", "bk", "cp", "sporting", "the", "1", "04", "05", "1899", "1907", "1909", "1913", "1919"}
_ALIAS = {"man": "manchester", "utd": "united", "nott": "nottingham", "m": "", "weds": "wednesday", "qpr": "queens park rangers",
          "psg": "paris saint germain", "sg": "saint germain", "st": "saint", "ath": "athletic", "sp": "sporting", "ein": "eintracht",
          "fortuna": "fortuna", "m'gladbach": "monchengladbach", "mgladbach": "monchengladbach", "wolves": "wolverhampton", "spurs": "tottenham",
          "inter": "internazionale", "sociedad": "real sociedad", "betis": "real betis", "vallecano": "rayo vallecano", "dortmund": "borussia dortmund",
          "leverkusen": "bayer leverkusen", "koln": "cologne", "nott'm": "nottingham", "espanol": "espanyol"}


def norm(name: str) -> str:
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    toks = [_ALIAS.get(t, t) for t in re.split(r"[^a-z0-9']+", s) if t]
    keep = [t for t in " ".join(toks).split() if t not in _DROP]
    return " ".join(keep) or s


def similar(a: str, b: str) -> float:
    x, y = norm(a), norm(b)
    if x == y:
        return 1.0
    sx, sy = set(x.split()), set(y.split())
    shared = len(sx & sy) / max(1, min(len(sx), len(sy)))
    return max(difflib.SequenceMatcher(None, x, y).ratio(), .9 * shared if shared == 1 else .6 * shared)


def match_teams(espn: pd.DataFrame, fd: pd.DataFrame) -> dict[str, str]:
    """Learn which ESPN name is which football-data name.

    Two clues are added together: how alike the names look, and how often both
    sources show the same score on the same day for that pair of teams.
    """
    if espn.empty or fd.empty:
        return {}
    E, F = sorted(set(espn.home) | set(espn.away)), sorted(set(fd.home) | set(fd.away))
    votes = defaultdict(float)
    by_day = defaultdict(list)
    for r in fd.itertuples():
        by_day[r.date.date()].append(r)
    for g in espn[espn.state == "final"].itertuples():
        day = datetime.fromisoformat(g.kickoff).date()
        hits = [r for k in (-1, 0, 1) for r in by_day.get(day + timedelta(days=k), []) if r.hg == g.hs and r.ag == g.as_]
        for r in hits:
            votes[g.home, r.home] += 1 / len(hits)
            votes[g.away, r.away] += 1 / len(hits)
    S = np.array([[similar(e, f) for f in F] for e in E])
    V = np.array([[votes[e, f] for f in F] for e in E])
    share = V / np.maximum(V.sum(axis=1, keepdims=True), 3)
    i, j = linear_sum_assignment(-(S + 1.5 * share))
    return {E[a]: F[b] for a, b in zip(i, j) if S[a, b] >= .84 or (share[a, b] >= .45 and V[a, b] >= 2) or (S[a, b] >= .55 and share[a, b] >= .25)}
