#!/usr/bin/env bash
# Assemble the Cindy fnOS app package from the Host release and the adapter.
#
# Usage: scripts/build-fpk.sh [arm64|amd64]   (default: arm64)
# Input:  build/host/cindy-host-linux-<arch>.tar.gz   (scripts/build-host.sh)
# Output: build/fpk/cindy-<version>-<region>-<arch>.fpk
#
# CINDY_FNOS_VERSION        package version (default 0.1.0)
# CINDY_FNOS_ADAPTER_LOGIN  set to 1 to fall back to the adapter's CLI sign-in
#                           page instead of Cindy's native web sign-in (patches/0005).
#                           Default: 0 (use Cindy's native web login page).
set -euo pipefail

ARCH=${1:-arm64}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VERSION=${CINDY_FNOS_VERSION:-0.1.0}
case "$ARCH" in
  amd64) PLATFORM=x86 ;;
  arm64) PLATFORM=arm ;;
  *) echo "Expected amd64 or arm64, got $ARCH" >&2; exit 1 ;;
esac
LOGIN=${CINDY_FNOS_ADAPTER_LOGIN:-0}
if [[ $LOGIN != 0 && $LOGIN != 1 ]]; then
  echo "CINDY_FNOS_ADAPTER_LOGIN must be 0 or 1" >&2
  exit 1
fi
TARBALL=$ROOT/build/host/cindy-host-linux-$ARCH.tar.gz
OUT=$ROOT/build/fpk
STAGE=$OUT/cindy

[[ -f $TARBALL ]] || { echo "Missing $TARBALL; run scripts/build-host.sh $ARCH first." >&2; exit 1; }
[[ -f $ROOT/adapter/server.mjs ]] || { echo "Missing adapter/server.mjs." >&2; exit 1; }
[[ -s $ROOT/adapter/check-startup.mjs ]] || { echo "Missing or empty adapter/check-startup.mjs." >&2; exit 1; }
[[ -s $ROOT/bridge/fnos-bridge.js ]] || { echo "Missing or empty bridge/fnos-bridge.js." >&2; exit 1; }

rm -rf "$STAGE" && mkdir -p "$OUT"
cp -R "$ROOT/fpk" "$STAGE"
find "$STAGE" -name .gitkeep -delete
if [[ $LOGIN == 0 ]]; then
  # Without CINDY_FNOS_MAIN the adapter has no sign-in command and turns its page off.
  sed -i.bak 's/ CINDY_FNOS_MAIN="${SELF}"//' "$STAGE/cmd/main" && rm "$STAGE/cmd/main.bak"
  grep -q CINDY_FNOS_MAIN "$STAGE/cmd/main" && { echo "Could not remove CINDY_FNOS_MAIN from cmd/main." >&2; exit 1; }
fi
sed -e "s/@VERSION@/$VERSION/" -e "s/@PLATFORM@/$PLATFORM/" "$ROOT/fpk/manifest" > "$STAGE/manifest"

# Host release (already pruned by build-host.sh) and the adapter, without its tests.
mkdir -p "$STAGE/app/host" "$STAGE/app/adapter"
tar -xzf "$TARBALL" -C "$STAGE/app/host" --strip-components=1
# fnOS keeps wizard_region for CLI installs. The Host locks the edition, so
# render both the form and the legacy region file from the same release.
REGION=$(python3 - "$STAGE" <<'PY'
import json
import sys
from pathlib import Path

stage = Path(sys.argv[1])
try:
    release = json.loads((stage / 'app/host/release.json').read_text(encoding='utf-8'))
    region = release.get('region') if isinstance(release, dict) else None
except (OSError, ValueError):
    region = None
if region not in ('cn', 'global'):
    sys.exit('Host release.json must specify region cn or global. Rebuild the Host archive.')
edition = '中国大陆版' if region == 'cn' else '国际版'
for template in (stage / 'wizard/install', stage / 'cmd/install_callback'):
    text = template.read_text(encoding='utf-8')
    if '@REGION@' not in text:
        sys.exit(f'Missing @REGION@ in {template}')
    template.write_text(text.replace('@REGION@', region).replace('@EDITION@', edition), encoding='utf-8')
print(region)
PY
)
case "$REGION" in
  cn|global) ;;
  *) echo "Host release.json produced an invalid region: $REGION" >&2; exit 1 ;;
esac
python3 "$ROOT/scripts/lib/check-renderer.py" "$STAGE/app/host/resources/web"
rsync -a --exclude test --exclude '*.test.mjs' "$ROOT/adapter/" "$STAGE/app/adapter/"
chmod +x "$STAGE/cmd/"* "$STAGE/app/host/cindy-host" "$STAGE/app/host/bin/node"

# The adapter's sign-in page reuses the original login artwork. The renderer's file
# names carry build hashes (and may be .png or .webp), and the Host is stopped
# during sign-in, so copy them under stable names for adapter/lib/brand.mjs.
mkdir -p "$STAGE/app/adapter/brand"
for name in hero@2x wordmark@2x wordmark-dark@2x slogan@2x slogan-dark@2x; do
  for src in "$STAGE/app/host/resources/web/assets/$name"-*.{png,webp}; do
    if [[ -f $src && -s $src ]]; then break; fi
  done
  [[ -f $src && -s $src ]] || { echo "Missing or empty renderer asset $name in the Host release." >&2; exit 1; }
  ext="${src##*.}"
  cp "$src" "$STAGE/app/adapter/brand/$name.$ext"
done

# Legal and attribution files are part of every installable package. Keep this fail-closed
# so a release cannot silently omit the notices required by the upstream license.
mkdir -p "$STAGE/app/legal"
for legal in LICENSE NOTICE THIRD_PARTY_NOTICES.md; do
  [[ -s "$ROOT/$legal" ]] || { echo "Missing or empty $ROOT/$legal." >&2; exit 1; }
  cp "$ROOT/$legal" "$STAGE/app/legal/$legal"
done

# Package fnos-bridge and @trimjs/web-app (fetched on demand because upstream
# declares no license and is not vendored in git).
SDK_VERSION=0.6.0
SDK_SHA256=1892689bff4725cc7ad5b2cf2a6a06c408a37b40cd6d5e7ff9e696f74cc27514
SDK_CACHE="$ROOT/build/cache/trimjs-web-app-${SDK_VERSION}.js"
mkdir -p "$STAGE/app/adapter/bridge"
cp "$ROOT/bridge/fnos-bridge.js" "$STAGE/app/adapter/bridge/fnos-bridge.js"
if [[ ! -f "$SDK_CACHE" ]] && command -v npm >/dev/null 2>&1; then
  mkdir -p "$ROOT/build/cache"
  tmp_sdk=$(mktemp -d)
  if ( cd "$tmp_sdk" && npm pack --ignore-scripts "@trimjs/web-app@$SDK_VERSION" --silent >/dev/null && tar -xzf trimjs-web-app-*.tgz ); then
    if printf '%s  %s\n' "$SDK_SHA256" "$tmp_sdk/package/dist/index.js" | sha256sum -c - >/dev/null 2>&1 || \
       printf '%s  %s\n' "$SDK_SHA256" "$tmp_sdk/package/dist/index.js" | shasum -a 256 -c - >/dev/null 2>&1; then
      cp "$tmp_sdk/package/dist/index.js" "$SDK_CACHE"
    else
      echo "SHA-256 mismatch for @trimjs/web-app@$SDK_VERSION dist/index.js." >&2
      rm -rf "$tmp_sdk"
      exit 1
    fi
  fi
  rm -rf "$tmp_sdk"
fi
if [[ -s "$SDK_CACHE" ]]; then
  cp "$SDK_CACHE" "$STAGE/app/adapter/bridge/sdk.js"
else
  echo "Warning: no @trimjs/web-app SDK. Native fnOS features will be unavailable." >&2
fi

( cd "$OUT" && "$ROOT/scripts/fnpack" build --directory "$STAGE" )
mv "$STAGE"/*.fpk "$OUT/cindy-$VERSION-$REGION-$ARCH.fpk" 2>/dev/null || mv "$OUT"/cindy.fpk "$OUT/cindy-$VERSION-$REGION-$ARCH.fpk"
rm -rf "$STAGE"
ls -la "$OUT/cindy-$VERSION-$REGION-$ARCH.fpk"
