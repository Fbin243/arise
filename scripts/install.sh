#!/bin/sh
set -eu

repo="Fbin243/arise"
base="${ARISE_RELEASE_BASE:-https://github.com/$repo/releases/download}"
dir="${ARISE_INSTALL_DIR:-$HOME/.local/bin}"

fail() {
  echo "install: $*" >&2
  exit 1
}

need() {
  command -v "$1" >/dev/null 2>&1 || fail "$1 is required"
}

checksum() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail "sha256sum or shasum is required"
  fi
}

need curl
need tar
need awk
need grep
need stat
need id

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "unsupported operating system: $(uname -s)" ;;
esac

case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) fail "unsupported architecture: $(uname -m)" ;;
esac

if [ -n "${ARISE_VERSION:-}" ]; then
  version="${ARISE_VERSION#v}"
else
  latest=$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$repo/releases/latest") || fail "cannot resolve the latest release"
  version="${latest##*/v}"
fi

case "$version" in
  *[!0-9.rc-]*) fail "invalid release version" ;;
esac
printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[0-9]+)?$' || fail "invalid release version; set ARISE_VERSION, for example ARISE_VERSION=1.0.0-rc.1"

stem="arise-$version-$os-$arch"
name="$stem.tar.gz"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' INT TERM

echo "install: downloading $name"
curl -fsSL -o "$tmp/$name" "$base/v$version/$name" || fail "cannot download $base/v$version/$name"
curl -fsSL -o "$tmp/SHA256SUMS" "$base/v$version/SHA256SUMS" || fail "cannot download SHA256SUMS"

expected=$(awk -v file="$name" '$2 == file || $2 == "*" file {count++; hash=$1; if (NF != 2) bad=1} END {if (count == 1 && !bad) print hash}' "$tmp/SHA256SUMS")
[ -n "$expected" ] || fail "$name is not listed in SHA256SUMS"
printf '%s\n' "$expected" | grep -Eq '^[0-9a-f]{64}$' || fail "invalid SHA256SUMS entry for $name"
actual=$(checksum "$tmp/$name")
[ "$expected" = "$actual" ] || fail "checksum mismatch for $name"

tar -xzOf "$tmp/$name" "$stem/arise" > "$tmp/arise" || fail "$name does not contain arise"
runtime_version=$(tar -xzOf "$tmp/$name" "$stem/opencode-version") || fail "$name does not contain its agent runtime version"
tar -xzOf "$tmp/$name" "$stem/install-runtime.sh" > "$tmp/install-runtime.sh" || fail "$name does not contain its agent runtime installer"
sh "$tmp/install-runtime.sh" "$runtime_version" || fail "agent runtime prerequisite failed; arise was not installed"

mkdir -p "$dir"
[ ! -L "$dir" ] || fail "install directory is a symlink"
dir=$(CDPATH= cd "$dir" && pwd -P)
uid=$(id -u)
owner() {
  case "$os" in
    darwin) stat -f '%u' "$1" ;;
    linux) stat -c '%u' "$1" ;;
  esac
}

[ "$(owner "$dir")" = "$uid" ] || fail "install directory is not user-owned"
marker="$dir/.arise-install.json"
for path in "$dir/arise" "$marker"; do
  [ ! -L "$path" ] || fail "$path is a symlink"
  if [ -e "$path" ]; then
    [ -f "$path" ] || fail "$path is not a regular file"
    [ "$(owner "$path")" = "$uid" ] || fail "$path is not user-owned"
  fi
done
stage=
marker_stage=
backup=
pending=0
cleanup() {
  if [ "$pending" = 1 ]; then
    if [ -n "$backup" ]; then
      mv -f "$backup" "$dir/arise" || { echo "install: cannot restore previous binary: $backup" >&2; return 1; }
    else
      rm -f "$dir/arise" || return 1
    fi
  fi
  for path in "$stage" "$marker_stage" "$backup"; do
    [ -z "$path" ] || rm -f "$path"
  done
  rm -rf "$tmp"
}
trap cleanup EXIT
stage=$(mktemp "$dir/.arise.XXXXXX")
marker_stage=$(mktemp "$dir/.arise-marker.XXXXXX")
cp "$tmp/arise" "$stage"
chmod 755 "$stage"
installed_version=$("$stage" version) || fail "installed binary version check failed"
printf '{"schema":1,"source":"install.sh","version":"%s"}\n' "$version" > "$marker_stage"
chmod 600 "$marker_stage"
if [ -f "$dir/arise" ]; then
  backup=$(mktemp "$dir/.arise-backup.XXXXXX")
  cp -p "$dir/arise" "$backup"
fi
pending=1
mv -f "$stage" "$dir/arise" || fail "cannot replace arise binary"
mv -f "$marker_stage" "$marker" || fail "cannot publish installation marker"
pending=0

echo "install: installed $installed_version to $dir/arise"
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "install: add $dir to your PATH" ;;
esac
