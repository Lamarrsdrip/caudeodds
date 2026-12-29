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


def test_prices_and_dates():
    assert col.american("-326") == 1.307 and col.american("+263") == 3.63 and col.american("EVEN") == 2.0 and col.american(None) is None and col.american("OFF") is None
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
    names = e.names("E0")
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
