#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd -- "$(dirname -- "$(realpath -- "$0")")/.." && pwd)"
NODE_BIN="$(which node)"
SERVICE_DIR="$HOME/.config/systemd/user"
SERVICE_FILE="$SERVICE_DIR/kajet.service"
WD_SCRIPT="$HOME/.local/bin/kajet-watchdog"
WD_SERVICE="$SERVICE_DIR/kajet-watchdog.service"
WD_TIMER="$SERVICE_DIR/kajet-watchdog.timer"

mkdir -p "$SERVICE_DIR" "$HOME/.local/bin"

# 1. Main Kajet Server Service (auto-restart always)
cat > "$SERVICE_FILE" <<EOF
[Unit]
Description=Kajet — Self-Hosted Obsidian Vault Server (Local + WireGuard + LAN)
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$PROJECT_DIR
ExecStart=$NODE_BIN $PROJECT_DIR/dist/server/server/src/index.js
Restart=always
RestartSec=2
StartLimitIntervalSec=0
Environment=NODE_ENV=production

[Install]
WantedBy=default.target
EOF

# 2. Active Health Watchdog Script (checks localhost + WireGuard HTTP responsiveness)
cat > "$WD_SCRIPT" <<EOF
#!/usr/bin/env bash
set -euo pipefail
ENV_FILE="$PROJECT_DIR/.env"
EOF
cat >> "$WD_SCRIPT" <<'EOF'

setting() { sed -nE "s/^$1=(.*)$/\1/p" "$ENV_FILE" | tail -n 1; }
PORT="$(setting PORT)"; PORT="${PORT:-3847}"
HOSTS="$(setting BIND_HOSTS)"; HOSTS="${HOSTS:-127.0.0.1}"

for host in ${HOSTS//,/ }; do
  # Skip addresses that are not up right now, such as a stopped VPN.
  ip -brief addr show | grep -qF " $host/" || continue
  if ! curl -sf --max-time 4 "http://$host:$PORT/api/health" >/dev/null 2>&1; then
    echo "[kajet-watchdog] $host:$PORT nie odpowiada — restartuję kajet.service"
    systemctl --user restart kajet.service
    exit 0
  fi
done
EOF
chmod +x "$WD_SCRIPT"

# 3. Watchdog systemd oneshot + 60-second timer
cat > "$WD_SERVICE" <<EOF
[Unit]
Description=Kajet Health Watchdog

[Service]
Type=oneshot
ExecStart=$WD_SCRIPT
EOF

cat > "$WD_TIMER" <<EOF
[Unit]
Description=Run Kajet Health Watchdog every 60s

[Timer]
OnBootSec=30s
OnUnitActiveSec=60s
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now kajet.service
systemctl --user enable --now kajet-watchdog.timer
systemctl --user status kajet.service --no-pager
systemctl --user list-timers kajet-watchdog.timer --no-pager
