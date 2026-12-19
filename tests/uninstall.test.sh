#!/usr/bin/env bash
set -euo pipefail
cmd=$(cd "$(dirname "$0")/../fpk/cmd" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf -- "${work:?}"' EXIT
volume="$(cd "$work" && pwd -P)/vol1"
var="$volume/@appdata/cindy"
etc="$volume/@appconf/cindy"
home="$volume/@apphome/cindy"
share="$volume/@appshare/cindy"
workspace="$share/workspace"
sibling="$volume/@appdata/other"
log="$work/error"
mkdir -p "$volume/@appcenter/cindy" "$var/profile" "$var/logs" "$etc" "$home" "$workspace" "$sibling"
printf 'conversation' > "$var/profile/local.db"
printf 'log' > "$var/logs/host.log"
printf 'key' > "$etc/credential.key"
printf 'cn' > "$etc/region"
printf 'state' > "$home/.state"
printf 'document' > "$workspace/document"
printf 'unrelated' > "$sibling/file"
ln -s "$workspace" "$var/profile/workspace"

hook() {
  local script="$cmd/$1"
  shift
  # Reproduce a CLI uninstall without inheriting any wizard values or PATH.
  env -i TRIM_APP_STATUS=UNINSTALL TRIM_APPDEST="$volume/@appcenter/cindy" \
    TRIM_PKGVAR="$var" TRIM_PKGETC="$etc" TRIM_PKGHOME="$home" \
    TRIM_DATA_SHARE_PATHS="$share:$workspace" TRIM_TEMP_LOGFILE="$log" "$@" "$script"
}

fail() { echo "$*" >&2; exit 1; }

preserved() {
  [[ $(<"$var/profile/local.db") == conversation ]] || fail 'Lost conversation'
  [[ $(<"$var/logs/host.log") == log ]] || fail 'Lost log'
  [[ -L "$var/profile/workspace" ]] || fail 'Lost workspace link'
  [[ $(<"$etc/credential.key") == key ]] || fail 'Lost credential key'
  [[ $(<"$etc/region") == cn ]] || fail 'Lost edition'
  [[ $(<"$home/.state") == state ]] || fail 'Lost home state'
}

kept() {
  hook uninstall_init "$@"
  hook uninstall_callback "$@"
  preserved
  [[ ! -s "$log" ]] || fail 'Unexpected error'
}

refused() {
  : > "$log"
  if hook uninstall_init wizard_remove_data=delete "$@" 2>"$work/stderr"; then
    fail "Unexpectedly accepted $*"
  fi
  grep -Eq 'Cindy.*目录.*未删除' "$log" || fail 'Missing directory error'
}

case "${1:-unset}" in
  unset) kept ;;
  keep) kept wizard_remove_data=keep ;;
  empty) kept wizard_remove_data= ;;
  unknown) kept wizard_remove_data=true ;;
  upgrade) kept TRIM_APP_STATUS=UPGRADE wizard_remove_data=delete ;;
  delete)
    hook uninstall_init wizard_remove_data=delete
    hook uninstall_init wizard_remove_data=delete
    shopt -s dotglob nullglob
    for dir in "$var" "$etc" "$home"; do
      [[ -d "$dir" ]] || fail "Removed package directory $dir"
      entries=("$dir"/*)
      [[ ${#entries[@]} == 0 ]] || fail "Data remains in $dir"
    done
    # The post-removal callback must never start a second cleanup.
    printf 'new' > "$var/marker"
    hook uninstall_callback wizard_remove_data=delete
    [[ $(<"$var/marker") == new && ! -s "$log" ]] || fail 'Unexpected callback cleanup or error' ;;
  unsafe-var|unsafe-etc|unsafe-home)
    case "$1" in
      unsafe-var) field=TRIM_PKGVAR ;;
      unsafe-etc) field=TRIM_PKGETC ;;
      unsafe-home) field=TRIM_PKGHOME ;;
    esac
    for path in '' / relative "$workspace" "$sibling" "$var/../cindy"; do
      refused "$field=$path"
      preserved
    done ;;
  wrong-volume)
    refused TRIM_APPDEST="$work/vol2/@appcenter/cindy"
    preserved ;;
  missing-home)
    mv "$home" "$work/saved"
    refused
    mv "$work/saved" "$home"
    preserved ;;
  symlink-root|symlink-parent)
    target="$home"
    if [[ $1 == symlink-parent ]]; then target="$volume/@appconf"; fi
    mv "$target" "$workspace/redirected"
    ln -s "$workspace/redirected" "$target"
    refused
    preserved ;;
  permission-error)
    chmod 500 "$var/profile"
    status=0
    hook uninstall_init wizard_remove_data=delete 2>"$work/stderr" || status=$?
    chmod 700 "$var/profile"
    [[ $status == 1 ]] || fail 'Expected cleanup failure'
    grep -Eq 'Cindy.*部分数据.*权限' "$log" || fail 'Missing partial cleanup warning'
    [[ $(<"$etc/credential.key") == key ]] || fail 'Lost key after profile cleanup failed' ;;
  *) exit 2 ;;
esac
[[ $(<"$workspace/document") == document ]] || fail 'Lost shared document'
[[ $(<"$sibling/file") == unrelated ]] || fail 'Lost sibling data'
