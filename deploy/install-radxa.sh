#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OWNER="${SUDO_USER:-just_alim}"
GROUP="$(id -gn "$OWNER")"

install -d -o "$OWNER" -g "$GROUP" /opt/radxa-chat /opt/radxa-chat-mobile
install -o "$OWNER" -g "$GROUP" -m 0644 "$REPO_DIR/server.py" /opt/radxa-chat/server.py

# Replace built files as one small bundle, then discard the old hashed assets.
DIST_TMP="$(mktemp -d /opt/radxa-chat/dist-next.XXXXXX)"
cp -a "$REPO_DIR/web/dist/." "$DIST_TMP/"
chown -R "$OWNER:$GROUP" "$DIST_TMP"
rm -rf /opt/radxa-chat/dist-old
if [ -d /opt/radxa-chat/dist ]; then mv /opt/radxa-chat/dist /opt/radxa-chat/dist-old; fi
mv "$DIST_TMP" /opt/radxa-chat/dist
rm -rf /opt/radxa-chat/dist-old

install -o "$OWNER" -g "$GROUP" -m 0644 "$REPO_DIR/mobile/App.tsx" /opt/radxa-chat-mobile/App.tsx
install -o "$OWNER" -g "$GROUP" -m 0644 "$REPO_DIR/mobile/app.json" /opt/radxa-chat-mobile/app.json

# Keep generation state in /run (RAM), never in the SD-card application tree.
install -d -m 0755 /etc/systemd/system/radxa-chat.service.d
cat >/etc/systemd/system/radxa-chat.service.d/20-cyberdeck-runtime.conf <<'EOF'
[Service]
RuntimeDirectory=cyberdeck-ai
RuntimeDirectoryMode=0700
Environment=RADXA_CHAT_JOBS_DB=/run/cyberdeck-ai/jobs.sqlite3
StandardOutput=null
EOF

# Drop noisy Metro console output. App errors remain available in the system journal.
install -d -m 0755 /etc/systemd/system/radxa-chat-mobile.service.d
cat >/etc/systemd/system/radxa-chat-mobile.service.d/20-cyberdeck-logs.conf <<'EOF'
[Service]
StandardOutput=null
EOF

systemctl daemon-reload
systemctl restart radxa-chat.service
systemctl restart radxa-chat-mobile.service
systemctl --no-pager --full status radxa-chat.service radxa-chat-mobile.service
