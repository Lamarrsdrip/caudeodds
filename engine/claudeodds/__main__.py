"""python -m claudeodds run | once | train | history | status"""
import json
import logging
import logging.handlers
import sys

from .engine import DATA, Engine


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
    elif cmd == "status":
        print(json.dumps(e.status(), indent=1))
    else:
        print(__doc__)


if __name__ == "__main__":
    main()
