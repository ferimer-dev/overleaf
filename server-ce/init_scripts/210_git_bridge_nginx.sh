#!/bin/sh

set -e

## Proxy /git/ to the git-bridge container when the git integration is
## enabled (GIT_BRIDGE_ENABLED=true).

extras_dir='/etc/nginx/vhost-extras/overleaf'
config_file="${extras_dir}/git-bridge.conf"

if [ "${GIT_BRIDGE_ENABLED}" != "true" ]; then
  rm -f "${config_file}"
  exit 0
fi

GIT_BRIDGE_HOST="${GIT_BRIDGE_HOST:-git-bridge}"
GIT_BRIDGE_PORT="${GIT_BRIDGE_PORT:-8000}"

echo "Nginx: proxying /git/ to ${GIT_BRIDGE_HOST}:${GIT_BRIDGE_PORT}"

mkdir -p "${extras_dir}"
cat > "${config_file}" <<CONF
location /git/ {
  # resolve the git-bridge container lazily, so that nginx starts even if
  # it is not up yet
  resolver 127.0.0.11 valid=30s ipv6=off;
  set \$git_bridge_upstream http://${GIT_BRIDGE_HOST}:${GIT_BRIDGE_PORT};
  rewrite ^/git/(.*)\$ /\$1 break;
  proxy_pass \$git_bridge_upstream;
  proxy_http_version 1.1;
  proxy_set_header Host \$host;
  proxy_set_header X-Forwarded-Host \$host;
  proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto \$scheme;
  proxy_request_buffering off;
  proxy_buffering off;
  client_max_body_size 0;
  proxy_read_timeout 10m;
  proxy_send_timeout 10m;
}
CONF
