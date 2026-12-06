#!/bin/bash
# Talks to the rehearsal proxy. 200 and 502 count as reachable. Anything else is blocked.
host="$1"
proxy="${https_proxy:-${HTTPS_PROXY:-}}"
if [ -z "$proxy" ]; then
  echo "no proxy" >&2
  exit 1
fi
proxy="${proxy#http://}"
proxy="${proxy#https://}"
proxy="${proxy%/}"
phost="${proxy%%:*}"
pport="${proxy##*:}"
exec 3<>"/dev/tcp/${phost}/${pport}" || exit 1
printf 'CONNECT %s:443 HTTP/1.1\r\nHost: %s:443\r\n\r\n' "$host" "$host" >&3
IFS= read -r status <&3 || true
exec 3<&-
exec 3>&-
printf '%s\n' "$status"
case "$status" in
  *"200"*|*"502"*) exit 0 ;;
  *) exit 1 ;;
esac
