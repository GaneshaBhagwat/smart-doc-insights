#!/bin/sh
set -eu

: "${DOMAIN:?DOMAIN is required}"
: "${LETSENCRYPT_EMAIL:?LETSENCRYPT_EMAIL is required}"
: "${API_BASE_URL:=/api}"
: "${MAX_UPLOAD_SIZE_MB:=25}"

mkdir -p /etc/nginx/tls /var/www/certbot
if [ -s /etc/letsencrypt/live/smart-doc-insights/fullchain.pem ] && [ -s /etc/letsencrypt/live/smart-doc-insights/privkey.pem ]; then
    cp /etc/letsencrypt/live/smart-doc-insights/fullchain.pem /etc/nginx/tls/fullchain.pem
    cp /etc/letsencrypt/live/smart-doc-insights/privkey.pem /etc/nginx/tls/privkey.pem
elif [ ! -s /etc/nginx/tls/fullchain.pem ] || [ ! -s /etc/nginx/tls/privkey.pem ]; then
    openssl req -x509 -nodes -newkey rsa:2048 -days 1 \
        -keyout /etc/nginx/tls/privkey.pem \
        -out /etc/nginx/tls/fullchain.pem \
        -subj "/CN=${DOMAIN}"
fi

envsubst '${DOMAIN} ${MAX_UPLOAD_SIZE_MB}' \
    < /etc/nginx/templates/default.conf.template \
    > /etc/nginx/conf.d/default.conf
printf 'window.__SMART_DOC_INSIGHTS_CONFIG__ = { apiBaseUrl: "%s" };\n' \
    "$API_BASE_URL" > /usr/share/nginx/html/app-config.js

nginx -g 'daemon off;' &
nginx_pid=$!

(
    while [ ! -s /etc/letsencrypt/live/smart-doc-insights/fullchain.pem ]; do
        certbot certonly --webroot -w /var/www/certbot \
            --cert-name smart-doc-insights \
            -d "$DOMAIN" \
            --email "$LETSENCRYPT_EMAIL" \
            --agree-tos --non-interactive --keep-until-expiring \
            --deploy-hook 'cp /etc/letsencrypt/live/smart-doc-insights/fullchain.pem /etc/nginx/tls/fullchain.pem && cp /etc/letsencrypt/live/smart-doc-insights/privkey.pem /etc/nginx/tls/privkey.pem && nginx -s reload' \
            || sleep 60
    done
    while sleep 12h; do
        certbot renew --webroot -w /var/www/certbot \
            --deploy-hook 'cp /etc/letsencrypt/live/smart-doc-insights/fullchain.pem /etc/nginx/tls/fullchain.pem && cp /etc/letsencrypt/live/smart-doc-insights/privkey.pem /etc/nginx/tls/privkey.pem && nginx -s reload'
    done
) &
renewal_pid=$!
trap 'kill "$renewal_pid" 2>/dev/null || true; kill "$nginx_pid" 2>/dev/null || true; wait "$nginx_pid" 2>/dev/null || true' INT TERM
wait "$nginx_pid"
