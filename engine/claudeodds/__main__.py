"""python -m claudeodds run | once | train | history | feeds | status"""
import json
import logging
import logging.handlers
import os
import sys

# Learning uses every core if nobody stops it. This engine often shares a VPS with trading
# terminals, so it takes half at most. Must be set before numpy and scikit-learn load.
# CLAUDEODDS_THREADS in engine/.env lowers it further (1 on a VPS that is short of memory).
_env = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
_threads = next((ln.split("=", 1)[1].strip().strip('"') for ln in open(_env, encoding="utf-8-sig") if ln.startswith("CLAUDEODDS_THREADS=")), "") if os.path.exists(_env) else ""
for k in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ.setdefault(k, _threads or str(max(1, (os.cpu_count() or 2) // 2)))

from .engine import DATA, Engine  # noqa: E402


def main():
    DATA.mkdir(parents=True, exist_ok=True)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=[
        logging.StreamHandler(), logging.handlers.RotatingFileHandler(DATA / "engine.log", maxBytes=2_000_000, backupCount=3, encoding="utf-8")])
    cmd = sys.argv[1] if len(sys.argv) > 1 else "run"
    e = Engine()
    if cmd == "run":
        e.run()
    elif cmd == "once":
        e.seed()
        if e.model("football") is None:
            e.update_history(2)
            e.train()
        e.cycle()
    elif cmd == "train":
        e.seed()
        print(json.dumps(e.train(), indent=1))
    elif cmd == "history":
        e.seed()
        e.update_history(2)
    elif cmd == "feeds":  # can this computer reach the free sources? Saves nothing.
        from datetime import datetime, timezone
        from . import collectors as col
        day = str(datetime.now(timezone.utc).date())
        for name, ask in (("football-data.co.uk", lambda: col.parse_main(col.fetch(f"{col.FD}/fixtures.csv").content.decode("utf-8", "replace"))), ("SportScore football", lambda: col.scoreboard("football", "E1", [day])),
                          ("SportScore NBA", lambda: col.scoreboard("basketball", "NBA", [day])), ("SportScore college", lambda: col.scoreboard("basketball", "NCAAB", [day]))):
            try:
                print(f"{name}: OK, {len(ask())} games")
            except Exception as err:
                print(f"{name}: FAILED, {err}")
    elif cmd == "status":
        print(json.dumps(e.status(), indent=1))
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
