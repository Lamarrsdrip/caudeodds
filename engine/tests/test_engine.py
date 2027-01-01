import json
import math
from datetime import datetime, timedelta, timezone

import numpy as np
import pandas as pd
import pytest

from claudeodds import basketball as bb, collectors as col, football as fb, picks as pk
from fake_feeds import FakeFeeds


def test_devig_and_grid():
    p = fb.devig(np.array([1.5, 2.0]), np.array([4.2, 3.4]), np.array([7.0, 3.9]))
    assert np.allclose(p.sum(axis=1), 1) and p[0, 0] > .6
    assert np.isnan(fb.devig(np.array([np.nan]), np.array([3.0]), np.array([3.0]))).all()
    g = fb.score_grid(np.array([1.6]), np.array([1.1]), -.05)
    assert abs(g.sum() - 1) < 1e-9


def test_score_map_is_fitted_to_the_final_chances():
    lean, over = np.array([.85, -.40, 0.0, .20]), np.array([.80, .55, .45, .30])
    lh, la = fb.fit_goals(np.array([1.0, 2.0, 1.4, 1.3]), np.array([2.2, .8, 1.2, 1.1]), -.04, lean, over)
    g = fb.score_grid(lh, la, -.04)
    side = lambda m: g[:, fb._MASK[m]].sum(axis=1)
    assert np.abs(side("1") - side("2") - lean).max() < .01 and np.abs(side("O25") - over).max() < .01


@pytest.mark.parametrize("market,score,res", [("1", (2, 1), "won"), ("X2", (2, 1), "lost"), ("U35", (2, 1), "won"), ("O25", (1, 1), "lost"), ("BTTS", (1, 1), "won"), ("NOBTTS", (3, 0), "won"),
                                               ("HH:-5.5", (110, 100), "won"), ("HA:5.5", (110, 100), "lost"), ("O:209.5", (110, 100), "won"), ("U:210", (110, 100), "void"), ("A", (90, 99), "won")])
def test_settle(market, score, res):
    assert pk.settle(market, *score) == res


def test_football_settle_matches_model_masks():
    for m in fb.MARKETS:
        for h in range(5):
            for a in range(5):
                assert (pk.settle(m, h, a) == "won") == fb.won(m, h, a)


def test_ratings_never_see_the_future():
    days = pd.to_datetime(["2024-01-01", "2024-01-08", "2024-01-15"])
    d = pd.DataFrame({"league": "E0", "date": days, "home": "A", "away": "B", "hg": [1, 2, 0], "ag": [0, 2, 3], "hst": np.nan, "ast": np.nan, "hc": np.nan, "ac": np.nan})
    x1, _ = fb.build_features(d)
    d2 = d.copy()
    d2.loc[2, ["hg", "ag"]] = [9, 0]
    x2, _ = fb.build_features(d2)
    pd.testing.assert_frame_equal(x1, x2)


def test_dates():
    assert col.season_code(datetime(2026, 12, 29)) == "2627" and col.season_code(datetime(2027, 3, 1), 1) == "2526"
    b = col.parse_main("Div,Date,Time,HomeTeam,AwayTeam,AvgH,AvgD,AvgA\nE0,31/12/26,20:00,Arsenal,Leeds,1.4,4.5,8\n")
    assert str(b.date[0])[:10] == "2026-12-31" and b.o1[0] == 1.4


def test_min_odds_always_beats_fair():
    for p in np.linspace(.3, .9, 25):
        o = pk._mk("1", p, 2.0, 2.1)
        assert 1 <= round(o["min_odds"] * p, 6) < 1.01 and math.isclose(o["edge"], p * 2.1 - 1, abs_tol=1e-3)


@pytest.fixture(scope="module")
def engine(tmp_path_factory):
    from claudeodds import engine as E
    mp = pytest.MonkeyPatch()
    tmp = tmp_path_factory.mktemp("data")
    feeds = FakeFeeds()
    mp.setattr(E, "DATA", tmp)
    mp.setattr(col, "fetch", feeds)
    for k in ("CLAUDEODDS_SITE", "CLAUDEODDS_WORKER_TOKEN"):
        mp.setenv(k, "")
    e = E.Engine()
    e.seed()
    e.update_history(1)
    e.train()
    e.refresh()
    yield e, feeds
    mp.undo()


def test_full_day(engine):
    e, feeds = engine
    assert e.st.get("training")["report"]["football"]["ok"] and e.st.get("training")["report"]["NBA"]["ok"]
    assert not e.st.get("training")["report"]["WNBA"]["ok"]
    names = e.names("football", "E0")
    assert names["Manchester United"] == "Man United" and names["Nottingham Forest"] == "Nott'm Forest"
    cards = e.predict()
    assert {c["sport"] for c in cards} == {"football", "basketball"} and len(cards) >= 30
    for c in cards:
        if c["sport"] == "football":
            p = c["probs"]
            assert abs(p["1"] + p["X"] + p["2"] - 1) < .001 and p["O15"] >= p["O25"] >= p["O35"] and c["priced"]
            g = np.array(c["grid"]) / 1000  # the score map must lean the same way as the chances
            lean = np.tril(g, -1).sum() - np.triu(g, 1).sum()
            assert abs(p["1"] - p["2"]) < .03 or lean * (p["1"] - p["2"]) > 0
    picks = [json.loads(r[0]) for r in e.st.db.execute("SELECT body FROM picks")]
    daily = [p for p in picks if p["kind"] == "daily"]
    assert daily and all(p["p"] >= pk.STRONG for p in daily)
    assert max(pd.Series([p["day"] for p in daily]).value_counts()) <= pk.DAILY_LIMIT
    # publishing again must not change anything already locked
    e.predict()
    again = {json.loads(r[0])["id"]: json.loads(r[0]) for r in e.st.db.execute("SELECT body FROM picks")}
    assert all(again[p["id"]] == p for p in picks)


def test_games_are_listed_once_and_keep_their_id(engine):
    e, feeds = engine
    fx = e.football_fixtures()
    assert len({(f["league"], f["th"], f["ta"]) for f in fx}) == len(fx) == len([g for g in feeds.games if g["sport"] == "football"])
    assert all(f["id"].startswith(f"{f['league']}-fd-") and f["odds"] for f in fx)  # the id the price board gives the same game
    # A game first published by the old source: the pick hangs on that id, so the result must land there.
    g = next(g for g in feeds.games if g["league"] == "NBA")
    k = g["k"].isoformat()
    e.st.db.execute("DELETE FROM espn WHERE league='NBA' AND home=? AND away=?", (g["home"], g["away"]))
    e.st.upsert("espn", ["id", "sport", "league", "kickoff", "home", "away", "state", "hs", "as_", "body"], [("NBA-401", "basketball", "NBA", k, g["home"], g["away"], "scheduled", None, None, "{}")])
    feeds.finals[g["id"]] = (110, 99)
    e.pull("basketball", "NBA", [k[:10]])
    assert e._final("NBA-401", k) == ((110, 99), "final")
    assert e.st.db.execute("SELECT count(*) FROM espn WHERE league='NBA' AND home=? AND away=? AND kickoff=?", (g["home"], g["away"], k)).fetchone()[0] == 1


def test_live_scores_reach_the_site(engine):
    e, feeds = engine
    g = next(g for g in feeds.games if g["league"] == "E0")
    soon, was = datetime.now(timezone.utc) - timedelta(minutes=27), g["k"]
    g["k"], feeds.live[g["id"]] = soon, (2, 1)
    e.pull("football", "E0", [str(soon.date())])
    row = next(x for x in e.scores() if g["home"].replace(" ", "_") in x["id"])
    assert (row["state"], row["hs"], row["as"], row["clock"]) == ("live", 2, 1, "26'") and "E0" in e.live_leagues()
    g["k"] = was
    del feeds.live[g["id"]]


def test_asks_sparingly(engine):
    e, feeds = engine
    e.asked.clear()
    e.refresh()
    first, feeds.asked = len(feeds.asked), []
    e.refresh()
    today = str(datetime.now(timezone.utc).date())
    assert first > 150 and len(feeds.asked) < 50 and {d for _, d in feeds.asked} == {today}


def test_reads_the_score_feed():
    row = lambda **x: {"home": "Port Vale", "away": "Bristol Rovers", "home_logo": "https://img.thesports.com/a.png", "away_logo": "", "home_score": "0", "away_score": "2", "status": "live", "status_text": "1st half",
                       "live_minute": "27", "time": "2026-12-29T19:45:00+00:00", "home_slug": "port-vale", "away_slug": "bristol-rovers", "competition_slug": "english-football-league-two", **x}
    read = lambda *m, sport="football", lg="E3", slug="english-football-league-two": col.parse_fixtures({"matches": list(m)}, sport, lg, slug)
    a, b, c, d = read(row(), row(status_text="Half-time", live_minute=None), row(status="upcoming", home_score=None, away_score=None), row(status="postponed"))
    assert (a["state"], a["hs"], a["as_"], a["clock"]) == ("live", 0, 2, "27'") and b["clock"] == "Half-time" and a["logo_a"] is None
    assert (c["state"], c["hs"], c["clock"]) == ("scheduled", None, "") and (d["state"], d["hs"]) == ("off", None)
    assert read(row(competition_slug="scottish-league-two")) == [] and read({"home": "x"}) == [] and read(row(time="soon")) == []
    n = "national-collegiate-athletic-association"
    assert read(row(status_text="2nd quarter", live_minute=None, competition_slug=n), sport="basketball", lg="NCAAB", slug=n)[0]["clock"] == "Live"


def test_college_names_need_proof():
    d = lambda i: pd.Timestamp("2026-12-01") + pd.Timedelta(days=i)
    known = pd.DataFrame([(d(0), "Delaware Blue Hens", "Houston Cougars", 61, 80), (d(2), "Delaware State Hornets", "UMass Lowell River Hawks", 70, 66), (d(4), "Houston Cougars", "Delaware State Hornets", 90, 51),
                          (d(6), "UMass Lowell River Hawks", "Delaware Blue Hens", 72, 75)], columns=["date", "home", "away", "hg", "ag"])
    r = lambda i, h, a, x, y: ((d(i) + pd.Timedelta(hours=24)).isoformat() + "+00:00", h, a, "final", x, y)
    feed = pd.DataFrame([r(0, "Delaware", "Houston University", 61, 80), r(2, "Delaware State", "Massachusetts Lowell River Hawks", 70, 66), r(4, "Houston University", "Delaware State", 90, 51),
                         r(6, "Massachusetts Lowell River Hawks", "Delaware", 72, 75), r(6, "Georgian Court University", "Emerson Lions", 60, 44)], columns=["kickoff", "home", "away", "state", "hs", "as_"])
    assert col.match_teams(feed, known, careful=True) == {"Delaware": "Delaware Blue Hens", "Delaware State": "Delaware State Hornets", "Houston University": "Houston Cougars", "Massachusetts Lowell River Hawks": "UMass Lowell River Hawks"}


def test_settles_only_finished_games(engine):
    e, feeds = engine
    r = e.st.db.execute("SELECT id,body FROM picks WHERE sport='football' LIMIT 1").fetchone()
    b = json.loads(r[1])
    past = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
    e.st.db.execute("UPDATE picks SET kickoff=? WHERE id=?", (past, r[0]))
    b["kickoff"] = past
    e.st.db.execute("UPDATE picks SET body=? WHERE id=?", (json.dumps(b), r[0]))
    assert e.settle() == 0
    e.st.db.execute("UPDATE espn SET state='final',hs=2,as_=1 WHERE id=?", (b["match_id"],))
    assert e.settle() == 1
    s = e.st.db.execute("SELECT status FROM picks WHERE id=?", (r[0],)).fetchone()[0]
    assert s == pk.settle(b["market"], 2, 1)


def test_bad_market_gets_benched(engine):
    e, _ = engine
    k = (datetime.now(timezone.utc) - timedelta(days=3)).isoformat()
    e.st.upsert("picks", ["id", "sport", "league", "kickoff", "market", "p", "price", "tier", "status", "body"],
                [(f"x{i}", "football", "E0", k, "BTTS", .75, 1.4, "strong", "won" if i % 2 else "lost", "{}") for i in range(60)])
    e.review()
    assert "BTTS" in e.st.get("muted")


def test_ratings_only_replay_matches_full_replay():
    """Predicting replays ratings without feature rows; the ratings must be exactly the same."""
    from pathlib import Path
    import pandas as pd
    from claudeodds import basketball as bb, football as fb
    st = lambda o: {k: getattr(o, k) for k in getattr(type(o), "__slots__", ())} or vars(o)
    seed = Path(__file__).resolve().parent.parent / "seed"
    d = pd.read_csv(seed / "football.csv.gz", parse_dates=["date"]).sort_values(["date", "league", "home"]).tail(40000).reset_index(drop=True)
    for c in ("hst", "ast", "hc", "ac"):
        if c not in d:
            d[c] = float("nan")
    full, lean = fb.build_features(d)[1], fb.build_ratings(d[fb.RATING_COLS])
    assert full.teams.keys() == lean.teams.keys() and full.leagues.keys() == lean.leagues.keys()
    assert all(st(full.teams[k]) == st(lean.teams[k]) for k in full.teams)
    assert all(st(full.leagues[k]) == st(lean.leagues[k]) for k in full.leagues)
    h = pd.read_csv(seed / "nba.csv.gz", parse_dates=["date"]).sort_values(["date", "home"]).reset_index(drop=True)
    h = h[h.league == h.league.iloc[0]].reset_index(drop=True)
    full, lean = bb.build_features(h)[1], bb.build_ratings(h)
    assert (full.base, full.hca) == (lean.base, lean.hca) and full.teams.keys() == lean.teams.keys()
    assert all(st(full.teams[k]) == st(lean.teams[k]) for k in full.teams)


def test_basketball_only_offers_bets_people_can_find():
    # SportyBet, 29 Dec 2026, Florida State v Syracuse: handicap +1.5 to +5.5, total 146.5 to 160.5.
    q = dict(p_home=.42, margin=-2.5, sd_m=11.5, total=153.0, sd_t=17.0)
    opts = pk.basketball_options(q, {"spread": 2.5, "total": 153.5})
    hc = sorted(float(o["market"][3:]) for o in opts if o["market"].startswith("HH:"))
    ou = sorted(float(o["market"][2:]) for o in opts if o["market"].startswith("O:"))
    assert hc == [1.5, 2.5, 3.5] and ou[0] >= 146.5 and ou[-1] <= 160.5 and all(x % 1 == .5 for x in hc + ou)
    assert all(round(a["p"] + b["p"], 3) == 1 for a, b in zip(opts[::2], opts[1::2]))
    # Close games never get the half point that is the same as picking the winner.
    assert not [o for o in pk.basketball_options(q, {"spread": 0.0, "total": None}) if o["market"][1:] in ("H:0.5", "H:-0.5", "A:0.5", "A:-0.5")]
    # No bookmaker line yet: the winner only.
    for none in (None, {}, {"spread": None, "total": float("nan")}):
        assert [o["market"] for o in pk.basketball_options(q, none)] == ["H", "A"]


def test_the_two_slips_of_a_day():
    g = lambda i, p, mk="1X", league="E0", price=None: {"id": i, "league": league, "options": [pk._mk(mk, p, price, base="ML" if mk in "HA" else None)]}
    slips = lambda day, muted=frozenset(): {s["key"]: s for s in pk.build_slips(day, muted)}
    day = [g("a", .80), g("b", .87), g("c", .86), g("nba", .88, "H", "NBA"), g("d", .78), g("e", .76, "O15"), g("f", .75), g("sure", .95), g("surer", .96, "O15"), g("win", .94, "1"), g("no price", .985), g("college", .89, "H", "NCAAB"), g("o25", .89, "O25"), g("weak", .70)]
    s = slips(day)
    assert [(k, v["name"]) for k, v in s.items()] == [("safe2", "Safe 2 games"), ("safe4", "Safe 4 games"), ("safe6", "Safe 6 games"), ("balanced", "Balanced")]
    legs = lambda k: [x["id"] for x in s[k]["legs"]]
    assert legs("safe2") == ["b", "c"]                                  # College games and over 2.5 look strong, but were never proved.
    assert s["safe2"]["p"] == round(.87 * .86, 4) and 1.1 < s["safe2"]["price"] < 1.3
    assert legs("safe4") == ["b", "c", "surer", "sure"] and legs("safe6") == ["b", "c", "surer", "sure", "nba", "a"]  # The same two, then the likeliest left.
    assert s["safe2"]["price"] < s["safe4"]["price"] < s["safe6"]["price"] and s["safe2"]["p"] > s["safe4"]["p"] > s["safe6"]["p"]
    b = s["balanced"]; ids = {x["id"] for x in b["legs"]}
    assert 3 <= len(b["legs"]) <= 5 and 2 <= b["price"] <= 3 and not ids & {"college", "o25", "weak"}
    assert len(ids) == len(b["legs"])                                   # Never two picks from the same game.
    assert "b" not in {x["id"] for v in slips(day, {"1X"}).values() for x in v["legs"]}  # A benched kind of pick stays out.
    assert not slips([g("a", .85), g("weak", .70)])                     # One strong pick alone is not a slip.
    assert list(slips([g("a", .88), g("b", .87), g("c", .86)])) == ["safe2"]  # Three short prices do not reach 2 odds.
    # A bookmaker's real price that is better than fair goes first. One that is far too good is a mistake.
    best = slips(day + [g("good", .75, "1", price=1.45), g("wrong", .75, "1", price=2.4)])["balanced"]["legs"]
    assert best[0]["id"] == "good" and "wrong" not in {x["id"] for x in best}


def test_a_day_is_chosen_from_all_its_games(tmp_path, monkeypatch):
    """The late NBA games of one night used to take all 15 places of the next day, because they came up first."""
    from claudeodds import engine as E
    monkeypatch.setattr(E, "DATA", tmp_path)
    e, at = E.Engine(), lambda s: datetime.fromisoformat(s + "+00:00")
    game = lambda i, k, p: e._card({"id": i, "sport": "basketball", "league": "NBA", "kickoff": at(k).isoformat(), "home": "H" + i, "away": "A" + i}, [pk._mk("H", p, base="ML")], set(), {"reasons": []})
    cards = [game(f"{n}{i}", k, p) for n, k, p in (("night", "2026-12-31T00:30", .84), ("dawn", "2026-12-31T06:00", .85), ("eve", "2026-12-31T19:00", .845), ("late", "2027-01-01T04:30", .79), ("mid", "2026-12-31T20:00", .72)) for i in range(18)]
    assert [cards[i]["day"] for i in (0, 18, 36, 54)] == ["2026-12-30", "2026-12-31", "2026-12-31", "2026-12-31"]
    # Published before this rule: tonight's games, saved under tomorrow's date.
    e.st.set("slips", {"2026-12-31": [{"id": "2026-12-31:balanced", "key": "balanced", "day": "2026-12-31", "kickoff": at("2026-12-31T00:30").isoformat(), "status": "open", "legs": []}]})
    picks = lambda: [json.loads(r[0]) for r in e.st.db.execute("SELECT body FROM picks")]
    slips = lambda: [s for v in e.st.get("slips", {}).values() for s in v]
    monkeypatch.setattr(E, "now", lambda: at("2026-12-30T16:00"))
    e._publish(cards, set())
    assert {p["day"] for p in picks()} == {"2026-12-30"} and len(picks()) == pk.DAILY_LIMIT
    assert sorted(s["id"] for s in slips()) == ["2026-12-30:safe2", "2026-12-30:safe4", "2026-12-30:safe6", "2026-12-31:balanced"]  # That night has its Balanced already.
    monkeypatch.setattr(E, "now", lambda: at("2026-12-30T17:05"))
    e._publish(cards, set())
    new = [p for p in picks() if p["day"] == "2026-12-31"]
    assert len(new) == pk.DAILY_LIMIT and not [p for p in new if p["id"].startswith("late")]
    mine = {s["id"]: s for s in slips()}
    assert set(mine) == {"2026-12-31:balanced", "2026-12-31:balanced:2"} | {f"{d}:safe{n}" for d in ("2026-12-30", "2026-12-31") for n in (2, 4, 6)}
    assert all(s["kickoff"] >= "2026-12-31T11" for i, s in mine.items() if i in ("2026-12-31:balanced:2", "2026-12-31:safe2", "2026-12-31:safe6"))
    # A lost slip still shows how its other games ended.
    lost = {"id": "old", "key": "safe", "kickoff": "2026-12-29T19:00:00+00:00", "status": "lost", "legs": [{"id": n, "status": st, "kickoff": "2026-12-29T19:00:00+00:00", "market": "H"} for n, st in (("a", "lost"), ("b", "open"))]}
    e.st.set("slips", {**e.st.get("slips", {}), "2026-12-29": [lost]})
    monkeypatch.setattr(e, "_final", lambda i, k: ((90, 80), "final") if i == "b" else (None, "wait"))
    e.settle()
    done = next(s for s in slips() if s["id"] == "old")
    assert [done["status"]] + [g["status"] for g in done["legs"]] == ["lost", "lost", "won"]
    e.st.set("slips", {k: v for k, v in e.st.get("slips", {}).items() if k != "2026-12-29"})
    e._publish(cards, set())
    assert len(slips()) == 8 and len(picks()) == 2 * pk.DAILY_LIMIT
    # A day that an older version gave its one Safe keeps just that one.
    e.st.set("slips", {"2026-12-31": [{**mine["2026-12-31:safe2"], "id": "2026-12-31:safe", "key": "safe"}]})
    e._publish(cards, set())
    assert sorted(s["id"] for s in slips() if s["day"] == "2026-12-31") == ["2026-12-31:balanced", "2026-12-31:safe"]
    assert [str(pk.next_open(at(t)))[:16] for t in ("2026-12-30T16:59", "2026-12-30T17:00")] == ["2026-12-30 17:00", "2026-12-31 17:00"]
