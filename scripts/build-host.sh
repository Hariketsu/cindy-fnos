#!/usr/bin/env bash
# Build the Cindy Host release for fnOS inside a Debian 12 machine (OrbStack on
# macOS, Docker on Linux/WSL2).
#
# Usage: scripts/build-host.sh [arm64|amd64]    (default: arm64)
# Output: build/host/cindy-host-linux-<arch>.tar.gz
#
# CINDY_WEB_BASE       URL path the browser loads the app from (default: /app/cindy/
#                      for fnOS gateway). Builds the renderer with Vite --base so its
#                      assets resolve under that path; the proxy in front must also
#                      set window.__CINDY_BASE__ for the shim (patches/0004).
#                      Set to / to build for root serving as upstream.
# CINDY_HOST_VERSION   Host release version (default: version in upstream.lock).
# CINDY_HOST_REGION    Cindy edition to package: cn | global (default: cn).
#                      Passed to both Vite (VITE_CINDY_AUTH_REGION) and
#                      @cindy/host build (--region) as required by v0.1.192+.
# CINDY_BUILD_BACKEND  orb | docker (default: orb on macOS, docker on Linux)
#
# Why Debian 12: fnOS is Debian 12 (glibc 2.36). The release contains native
# modules compiled on the build machine, so the glibc must match the target.
# See docs/development.md for details.
set -euo pipefail

ARCH=${1:-arm64}
ROOT=$(cd "$(dirname "$0")/.." && pwd)
source "$ROOT/scripts/lib/build-machine.sh"

MACHINE=${CINDY_BUILD_MACHINE:-cindy-build-$ARCH}
COMMIT=$(sed -n 's/^commit=//p' "$ROOT/upstream.lock")
REPO=$(sed -n 's/^repository=//p' "$ROOT/upstream.lock")
if [[ $REPO != https://github.com/makecindy/cindy.git || ! $COMMIT =~ ^[0-9a-f]{40}$ ]]; then
  echo "upstream.lock must specify repository=https://github.com/makecindy/cindy.git and a full 40-char commit SHA." >&2
  exit 1
fi
NODE_VERSION=22.22.3          # upstream .nvmrc
PNPM_VERSION=11.28.9          # upstream packageManager
HARNESSES=pi-bin,ripgrep-bin  # see docs/plan.md: only Pi is bundled
# Match host-package-release.ts before interpolating into the machine command.
HOST_VERSION=${CINDY_HOST_VERSION-$(sed -n 's/^version=//p' "$ROOT/upstream.lock")}
if [[ ! $HOST_VERSION =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9_.-]+)?$ ]]; then
  echo "CINDY_HOST_VERSION must be a release version such as 0.1.192 or 0.1.192-rc.1 (check upstream.lock)." >&2
  exit 1
fi
REGION=${CINDY_HOST_REGION:-cn}
if [[ $REGION != cn && $REGION != global ]]; then
  echo "CINDY_HOST_REGION must be cn or global (got $REGION)" >&2
  exit 1
fi
WEB_BASE=${CINDY_WEB_BASE:-/app/cindy/}
if [[ $WEB_BASE == / ]]; then
  WEB_BASE=
elif [[ ! $WEB_BASE =~ ^/([A-Za-z0-9._~-]+/)*$ || $WEB_BASE =~ /\.\.?/ ]]; then
  echo "CINDY_WEB_BASE must be / or an absolute path ending in /, e.g. /app/cindy/" >&2
  exit 1
fi
case "$ARCH" in
  amd64) NODE_ARCH=x64 ;;
  arm64) NODE_ARCH=arm64 ;;
  *) echo "Expected amd64 or arm64, got $ARCH" >&2; exit 1 ;;
esac
OUT=$ROOT/build/host
mkdir -p "$OUT"

# The release tarball is ~0.8 GB and the build machine grows by several GB.
FREE_GB=$(cindy_free_gb "$ROOT")
if (( FREE_GB < 10 )); then
  echo "Only ${FREE_GB} GB free; need at least 10 GB. See docs/development.md (disk space)." >&2
  exit 1
fi

cindy_ensure_machine "$MACHINE" "$ARCH" "$ROOT"

cindy_run_in_machine "$MACHINE" "set -euo pipefail
if [[ ! -x \$HOME/.local/node/bin/node ]] || [[ \$(\$HOME/.local/node/bin/node -v) != v$NODE_VERSION ]]; then
  cd /tmp
  curl -fsSLO https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz
  curl -fsSL https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt | grep ' node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz\$' | sha256sum -c -
  mkdir -p \$HOME/.local && tar -xJf node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz -C \$HOME/.local
  ln -sfn \$HOME/.local/node-v$NODE_VERSION-linux-$NODE_ARCH \$HOME/.local/node
fi
export PATH=\$HOME/.local/node/bin:\$PATH
# pnpm 11 checks dependencies before every run/exec and would reinstall every
# platform from pnpm-workspace.yaml, undoing install --os/--cpu below.
export pnpm_config_verify_deps_before_run=false
corepack enable --install-directory \$HOME/.local/node/bin
corepack prepare pnpm@$PNPM_VERSION --activate >/dev/null

# Fresh checkout of the pinned commit, with our patches applied.
if [[ ! -d \$HOME/cindy/.git ]]; then
  GIT_LFS_SKIP_SMUDGE=1 git clone -q --filter=blob:none $REPO \$HOME/cindy
fi
cd \$HOME/cindy
git fetch -q origin $COMMIT
git checkout -q --force '$COMMIT'
git clean -qfd
for p in '$ROOT'/patches/*.patch; do [[ -e \$p ]] && git apply --index \"\$p\"; done
git lfs pull --include='apps/desktop/native/sqlite-vec/linux-*'

# Upstream installs the optional native packages of every desktop platform
# (supportedArchitectures); this machine only needs its own (~2.3 GB by du it never uses).
# The release copies none of them (node-pty's bundled prebuilds are unaffected).
# Skip best-effort agent binary download during pnpm install (avoids downloading unused
# claude/codex harnesses), then fail-closed fetch only the bundled pi and ripgrep binaries.
XDT_SKIP_AGENT_BIN_INSTALL=1 pnpm install --frozen-lockfile --config.confirmModulesPurge=false --os=linux --cpu=$NODE_ARCH
node scripts/ensure-agent-binaries.mjs --kinds=pi,ripgrep
CLI=\$(cd apps/host && node -p \"require('path').join(require('path').dirname(require.resolve('playwright-core/package.json')),'cli.js')\")
node \"\$CLI\" install chromium   # Chromium bundled into the release
VITE_CINDY_AUTH_REGION=$REGION pnpm --filter desktop exec vite build --config vite.renderer.config.ts ${WEB_BASE:+--base=$WEB_BASE}

rm -rf \$HOME/out && mkdir -p \$HOME/out
CINDY_HOST_VERSION=$HOST_VERSION CINDY_HOST_HARNESSES=$HARNESSES pnpm --filter @cindy/host build --output \$HOME/out/cindy-host --region $REGION
node '$ROOT/scripts/prune-host.mjs' \$HOME/out/cindy-host   # see docs/fnos-platform-notes.md
tar -C \$HOME/out -cf - cindy-host | gzip -1 > '$OUT/cindy-host-linux-$ARCH.tar.gz'
"
echo "Built $OUT/cindy-host-linux-$ARCH.tar.gz (upstream $COMMIT, version $HOST_VERSION, region $REGION)"
