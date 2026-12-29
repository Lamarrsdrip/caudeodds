#!/usr/bin/env bash
# ClaudeOdds engine for a Linux VPS: sudo bash install-worker.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
[ "$(id -u)" = 0 ] || { echo "Run it with sudo"; exit 1; }
command -v python3 >/dev/null || { apt-get update && apt-get install -y python3; }
python3 -c 'import sys;sys.exit(sys.version_info<(3,11))' || { echo "Python 3.11 or newer is needed"; exit 1; }
python3 -m venv venv 2>/dev/null || { apt-get update && apt-get install -y python3-venv && python3 -m venv venv; }
venv/bin/pip install -q --upgrade pip && venv/bin/pip install -q -r requirements.txt
if [ ! -f .env ]; then
  read -rp "Your site address (example https://claudeodds.com): " site
  read -rsp "Paste the key from Admin > Engine: " key; echo
  (umask 077; printf 'CLAUDEODDS_SITE=%s\nCLAUDEODDS_WORKER_TOKEN=%s\n' "${site%/}" "$key" > .env)
fi
id claudeodds >/dev/null 2>&1 || useradd --system --no-create-home claudeodds
mkdir -p data && chown -R claudeodds data .env
cat > /etc/systemd/system/claudeodds-engine.service <<UNIT
[Unit]
Description=ClaudeOdds engine
After=network-online.target
Wants=network-online.target
[Service]
User=claudeodds
WorkingDirectory=$PWD
ExecStart="$PWD/venv/bin/python" -m claudeodds run
Restart=always
RestartSec=30
Nice=10
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable claudeodds-engine && systemctl restart claudeodds-engine
echo "Done. The first start gets the results and learns, so give it 20 to 40 minutes."
echo "Watch it in Admin > Engine, or run: journalctl -u claudeodds-engine -f"
