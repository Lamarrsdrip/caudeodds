"""One small SQLite file on the VPS holds everything the engine has learned from."""
from __future__ import annotations

import json
import sqlite3
from pathlib import Path

import pandas as pd

FOOT = ["league", "date", "home", "away", "hg", "ag", "hst", "ast", "hc", "ac", "o1", "ox", "o2", "o_o25", "o_u25",
        "m1", "mx", "m2", "m_o25", "m_u25", "src"]
HOOP = ["league", "date", "home", "away", "hp", "ap", "neutral", "spread", "total", "ml_h", "ml_a"]


class Store:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, timeout=60)
        self.db.execute("PRAGMA journal_mode=WAL")
        num = lambda cols: ",".join(f"{c} REAL" for c in cols)
        self.db.executescript(f"""
        CREATE TABLE IF NOT EXISTS foot(league TEXT,date TEXT,home TEXT,away TEXT,{num(FOOT[4:-1])},src TEXT,
          PRIMARY KEY(league,home,away,date));
        CREATE TABLE IF NOT EXISTS hoop(league TEXT,date TEXT,home TEXT,away TEXT,{num(HOOP[4:])},
          PRIMARY KEY(league,home,away,date));
        CREATE TABLE IF NOT EXISTS espn(id TEXT PRIMARY KEY,sport TEXT,league TEXT,kickoff TEXT,home TEXT,away TEXT,
          state TEXT,hs REAL,as_ REAL,body TEXT);
        CREATE INDEX IF NOT EXISTS espn_l ON espn(sport,league,kickoff);
        CREATE TABLE IF NOT EXISTS picks(id TEXT PRIMARY KEY,sport TEXT,league TEXT,kickoff TEXT,market TEXT,p REAL,
          price REAL,tier TEXT,status TEXT,body TEXT);
        CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY,v TEXT);
        """)
        self.db.commit()

    def get(self, k, default=None):
        r = self.db.execute("SELECT v FROM kv WHERE k=?", (k,)).fetchone()
        return json.loads(r[0]) if r else default

    def set(self, k, v):
        self.db.execute("INSERT OR REPLACE INTO kv VALUES(?,?)", (k, json.dumps(v)))
        self.db.commit()

    def upsert(self, table: str, cols: list[str], rows) -> int:
        rows = [tuple(None if (isinstance(v, float) and v != v) else v for v in r) for r in rows]
        self.db.executemany(f"INSERT OR REPLACE INTO {table}({','.join(cols)}) VALUES({','.join('?' * len(cols))})", rows)
        self.db.commit()
        return len(rows)

    def football(self, since: str = "2005-07-01", cols: list[str] | None = None) -> pd.DataFrame:
        """cols narrows the read to what the caller needs: predicting only replays ratings, not the odds columns."""
        d = pd.read_sql(f"SELECT {','.join(cols or FOOT)} FROM foot WHERE date>=? AND hg IS NOT NULL ORDER BY date,league,home", self.db, params=(since,))
        d["date"] = pd.to_datetime(d["date"])
        for c in FOOT[4:-1]:
            if c in d:
                d[c] = pd.to_numeric(d[c], errors="coerce")
        return d

    def basketball(self, league: str, cols: list[str] | None = None) -> pd.DataFrame:
        d = pd.read_sql(f"SELECT {','.join(cols or HOOP)} FROM hoop WHERE league=? AND hp IS NOT NULL ORDER BY date,home", self.db, params=(league,))
        d["date"] = pd.to_datetime(d["date"])
        for c in HOOP[4:]:
            if c in d:
                d[c] = pd.to_numeric(d[c], errors="coerce")
        return d

    def add_football(self, df: pd.DataFrame, src: str) -> int:
        """Results from football-data replace the quick copy of the same game (src espn, from the live score feed)."""
        df = df.copy()
        df["src"] = src
        for c in FOOT:
            if c not in df:
                df[c] = None
        df["date"] = pd.to_datetime(df["date"]).dt.strftime("%Y-%m-%d")
        if src != "espn":
            self.db.executemany("DELETE FROM foot WHERE src='espn' AND league=? AND home=? AND away=? AND abs(julianday(date)-julianday(?))<=2",
                                df[["league", "home", "away", "date"]].values.tolist())
        return self.upsert("foot", FOOT, df[FOOT].astype(object).where(df[FOOT].notna(), None).values.tolist())
