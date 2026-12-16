#!/usr/bin/env bash
# Deploy the Nerith site + API to the VPS (https://nerith.xyz).
#   ./deploy.sh          upload web/, src/ and public data, restart nerith-web
#   ./deploy.sh --studio update the owner panel (nerith-studio)
#   ./deploy.sh --setup  first time: systemd unit + nginx (http), then cert once DNS points here
# The keeper (nerith-keeper) and its key in /opt/nerith/secrets are not touched.
set -euo pipefail
IP=203.194.113.116; HOST="${HOST:-root@$IP}"; R=/opt/nerith; DOMAIN=nerith.xyz; PORT=5955
cd "$(dirname "$0")"

# ./deploy.sh --studio : update the owner panel (/studio, /api/studio/, /api/token) and restart it. Its data and keys stay on the server.
if [ "${1:-}" = "--studio" ]; then
  rsync -az --exclude node_modules --exclude data studio/ "$HOST:$R/studio/"
  ssh "$HOST" "cd $R/studio && npm ci --omit=dev --silent && systemctl restart nerith-studio && sleep 3 && systemctl is-active nerith-studio"
  exit 0
fi

rsync -az --delete --exclude .DS_Store web/ "$HOST:$R/web/"
rsync -az src/live.mjs src/server.mjs "$HOST:$R/src/"
rsync -az data/backtest.json data/sessions.json data/deploy-mainnet.json "$HOST:$R/data/"

if [ "${1:-}" = "--setup" ]; then
ssh "$HOST" "cat > /etc/systemd/system/nerith-web.service <<UNIT
[Unit]
Description=Nerith site + API (https://$DOMAIN)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$R
Environment=HOST=127.0.0.1
Environment=PORT=$PORT
ExecStart=/usr/bin/node $R/src/server.mjs
Restart=always
RestartSec=5
DynamicUser=yes
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
InaccessiblePaths=$R/secrets

[Install]
WantedBy=multi-user.target
UNIT
mkdir -p /var/www/nerith
cat > /etc/nginx/conf.d/$DOMAIN.conf <<'CONF'
# nerith.xyz: Nerith site + API (node on 127.0.0.1:$PORT), http only until the certificate exists
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN www.$DOMAIN;
    location /.well-known/acme-challenge/ { root /var/www/nerith; }
    location / { proxy_pass http://127.0.0.1:$PORT; proxy_http_version 1.1; proxy_set_header Host \$host; }
}
CONF
systemctl daemon-reload && systemctl enable --now nerith-web && nginx -t 2>&1 | tail -1 && systemctl reload nginx"
fi

ssh "$HOST" "systemctl restart nerith-web && for i in \$(seq 1 40); do curl -sf -o /dev/null http://127.0.0.1:$PORT/ && break; sleep 1; done; systemctl is-active nerith-web && curl -s -o /dev/null -w 'local %{http_code}\n' http://127.0.0.1:$PORT/"
echo "Deployed. https://$DOMAIN"
