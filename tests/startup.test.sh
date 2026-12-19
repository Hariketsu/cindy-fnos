#!/usr/bin/env bash
# Run without arguments for the Host failure check, or use node --test
# tests/startup.test.mjs for a live loopback Host and all scenarios.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
main="$root/fpk/cmd/main"
# Keep the Unix socket path short even on macOS.
work=$(mktemp -d /tmp/cindy-start.XXXXXXXX)
export TRIM_APPDEST="$work/app" TRIM_PKGVAR="$work/var" TRIM_PKGETC="$work/etc"
export TRIM_PKGHOME="$work" TRIM_TEMP_LOGFILE="$work/error" SCENARIO="${1:-host-exit}"
run="$TRIM_PKGVAR/run"
profile="$TRIM_PKGVAR/profile"
key="$TRIM_PKGETC/credential.key"
socket="$TRIM_APPDEST/app.sock"
cleanup() {
  for file in "$run/host.pid" "$run/adapter.pid"; do
    if [ -s "$file" ]; then kill "$(<"$file")" 2>/dev/null || true; fi
  done
  rm -rf "$work"
}
trap cleanup EXIT
mkdir -p "$TRIM_APPDEST/host/bin" "$TRIM_PKGETC" "$profile"
cp -R "$root/adapter" "$TRIM_APPDEST/adapter"
ln -s "${NODE:-$(command -v node)}" "$TRIM_APPDEST/host/bin/node"
printf '%s\n' '{"region":"cn"}' > "$TRIM_APPDEST/host/release.json"
cat > "$TRIM_APPDEST/host/cindy-host" <<'HOST'
#!/bin/bash
[ "${1:-}" != stop ] || exit 0
case "$SCENARIO" in
  host-exit) echo 'private-host-detail' >&2; exit 1 ;;
  endpoint-timeout) exec sleep 60 ;;
  delayed-endpoint) sleep 3 ;;
esac
printf 'fixture-token\n' > "$CINDY_HOST_DATA_DIR/host-api-token"
printf '{"baseUrl":"http://127.0.0.1:%s","pid":%s}' "$HOST_PORT" "$$" > "$CINDY_HOST_DATA_DIR/host-endpoint.json"
exec sleep 60
HOST
chmod +x "$TRIM_APPDEST/host/cindy-host"

case "$SCENARIO" in
  host-exit) reason='Host.*退出.*host.log' ;;
  bind-error|retry-bind-error)
    if [ "$SCENARIO" = retry-bind-error ]; then
      mkdir -p "$run"
      sleep 60 &
      existing=$!
      echo "$existing" > "$run/host.pid"
    fi
    printf 'occupied' > "$socket"
    reason='适配器.*app.sock.*adapter.log' ;;
  data-dir)
    : > "$run"
    reason='数据目录.*权限' ;;
  key-missing)
    printf 'fixture-token' > "$profile/host-api-token"
    reason='凭据密钥.*恢复' ;;
  key-empty)
    : > "$key"
    reason='凭据密钥.*恢复' ;;
  key-blank)
    printf ' \n' > "$key"
    reason='凭据密钥.*恢复' ;;
  key-symlink)
    ln -s "$work/target" "$key"
    reason='凭据密钥.*恢复' ;;
  key-create)
    rmdir "$TRIM_PKGETC"
    reason='凭据密钥.*权限' ;;
  endpoint-timeout)
    # An old, nonempty record must not count as a newly published endpoint.
    printf '{"baseUrl":"http://example.invalid:8080","pid":1}' > "$profile/host-endpoint.json"
    printf 'existing-key' > "$key"
    printf 'fixture-token' > "$profile/host-api-token"
    reason='Host.*端点.*host.log' ;;
  socket-timeout)
    printf 'setInterval(() => {}, 1000);\n' > "$TRIM_APPDEST/adapter/server.mjs"
    reason='适配器.*app.sock.*adapter.log' ;;
  delayed-endpoint)
    bash "$main" start
    [ -s "$profile/host-endpoint.json" ] && [ -S "$socket" ] || { echo 'returned before ready' >&2; exit 1; }
    [ -s "$key" ] && [ ! -s "$TRIM_TEMP_LOGFILE" ] || exit 1
    bash "$main" status
    # A CLI sign-in temporarily owns the profile without a running Host.
    kill "$(<"$run/host.pid")"
    rm -f "$run/host.pid" "$profile/host-endpoint.json"
    echo $$ > "$run/login.pid"
    bash "$main" start
    [ ! -e "$run/host.pid" ]
    exit 0 ;;
  *) exit 2 ;;
esac

status=0
bash "$main" start || status=$?
[ "$status" = 1 ] || { echo "start returned $status instead of 1" >&2; exit 1; }
grep -Eq "$reason" "$TRIM_TEMP_LOGFILE" || { echo "missing diagnostic for $SCENARIO" >&2; exit 1; }
if grep -Eq 'private-host-detail|fixture-token|existing-key' "$TRIM_TEMP_LOGFILE"; then exit 1; fi
[ ! -e "$run/adapter.pid" ]
if [ "$SCENARIO" = retry-bind-error ]; then
  [ "$(<"$run/host.pid")" = "$existing" ]
  kill -0 "$existing"
else
  [ ! -e "$run/host.pid" ]
fi
case "$SCENARIO" in
  bind-error|retry-bind-error) [ "$(<"$socket")" = occupied ] ;;
  key-symlink) [ ! -e "$work/target" ] ;;
  key-missing) [ ! -e "$key" ] ;;
  key-empty) [ ! -s "$key" ] ;;
esac
