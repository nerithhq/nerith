#!/usr/bin/env bash
# Waits until nerith.xyz resolves to the VPS, then gets the certificate and enables the HTTPS server block.
set -uo pipefail
IP=203.194.113.116; HOST=root@$IP; D=nerith.xyz; PORT=5955
for i in $(seq 1 360); do
  a=$(dig +short $D @8.8.8.8 | tail -1); w=$(dig +short www.$D @8.8.8.8 | tail -1)
  [ "$a" = "$IP" ] && [ "$w" = "$IP" ] && break
  sleep 60
done
[ "$a" = "$IP" ] || { echo "DNS-NOT-READY after 6h ($D=$a www=$w)"; exit 1; }
echo "DNS ok $(date -u +%H:%M)"; sleep 30
ssh $HOST "certbot certonly --webroot -w /var/www/nerith -d $D -d www.$D --non-interactive --agree-tos --register-unsafely-without-email --keep-until-expiring 2>&1 | tail -2
test -f /etc/letsencrypt/live/$D/fullchain.pem || { echo CERT-FAILED; exit 1; }
cat > /etc/nginx/conf.d/$D.conf <<'CONF'
# nerith.xyz: Nerith site + API (node on 127.0.0.1:$PORT), behind the SNI router like the other sites
server {
    listen 80;
    listen [::]:80;
    server_name $D www.$D;
    location /.well-known/acme-challenge/ { root /var/www/nerith; }
    location / { return 301 https://$D\$request_uri; }
}

server {
    listen 127.0.0.1:8443 ssl http2 proxy_protocol;
    server_name $D www.$D;
    ssl_certificate /etc/letsencrypt/live/$D/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/$D/privkey.pem;
    if (\$host = www.$D) { return 301 https://$D\$request_uri; }
    add_header Strict-Transport-Security \"max-age=31536000\" always;
    gzip on;
    gzip_types text/css application/javascript text/plain application/json image/svg+xml;
    location / {
        proxy_pass http://127.0.0.1:$PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$proxy_protocol_addr;
        proxy_read_timeout 60s;
    }
}
CONF
nginx -t 2>&1 | tail -1 && systemctl reload nginx && echo NGINX-RELOADED"
sleep 3
echo "HTTPS: $(curl -s -o /dev/null -w "%{http_code}" https://$D/) www: $(curl -s -o /dev/null -w "%{http_code} %{redirect_url}" https://www.$D/)"
