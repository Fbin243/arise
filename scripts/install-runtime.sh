#!/bin/sh
set -eu
umask 077

version="${1:?OpenCode version is required}"
base="${ARISE_OPENCODE_RELEASE_BASE:-https://github.com/anomalyco/opencode/releases/download}"
dir="$HOME/.local/share/arise/runtime"

fail() {
  echo "runtime: $*" >&2
  exit 1
}

case "$version" in
  *[!0-9.]*) fail "invalid OpenCode version" ;;
esac
printf '%s\n' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || fail "invalid OpenCode version"
case "${ARISE_AGENT_RUNTIME:-opencode}" in
  opencode) ;;
  *) fail "unsupported agent runtime; OpenCode is recommended and currently supported" ;;
esac

echo "runtime: agent runtime required; recommended OpenCode $version (shared by all arise projects)"
safe_target() {
  for path in "$HOME/.local" "$HOME/.local/share" "$HOME/.local/share/arise" "$dir" "$dir/opencode"; do
    [ ! -L "$path" ] || fail "refusing symlink runtime path: $path"
  done
  [ ! -d "$dir/opencode" ] || fail "runtime binary path is a directory"
}
safe_target
matches_version() {
  actual=$("$1" --version 2>/dev/null) || return 1
  case "$actual" in
    "$version" | "opencode v$version") return 0 ;;
    *) return 1 ;;
  esac
}
if [ -x "$dir/opencode" ] && matches_version "$dir/opencode"; then
  echo "runtime: using OpenCode $version at $dir/opencode"
  exit 0
fi

case "$(uname -s)" in
  Darwin) os=darwin; extension=zip; command -v unzip >/dev/null 2>&1 || fail "unzip is required" ;;
  Linux) os=linux; extension=tar.gz ;;
  *) fail "unsupported operating system" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64-baseline ;;
  *) fail "unsupported architecture" ;;
esac
if [ "$os" = linux ]; then
  for loader in /lib/ld-musl-*.so.1; do
    if [ -e "$loader" ]; then arch="$arch-musl"; break; fi
  done
fi

checksum() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail "sha256sum or shasum is required"
  fi
}

name="opencode-$os-$arch.$extension"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' INT TERM
curl -fsSL -o "$tmp/$name" "$base/v$version/$name" || fail "cannot download OpenCode $version"
curl -fsSL -o "$tmp/SHA256SUMS" "$base/v$version/SHA256SUMS" || fail "cannot download OpenCode checksums"
expected=$(awk -v file="$name" '$2 == file || $2 == "*" file {count++; hash=$1; if (NF != 2) bad=1} END {if (count == 1 && !bad) print hash}' "$tmp/SHA256SUMS")
printf '%s\n' "$expected" | grep -Eq '^[0-9a-f]{64}$' || fail "invalid OpenCode checksum entry"
[ "$expected" = "$(checksum "$tmp/$name")" ] || fail "OpenCode checksum mismatch"
case "$extension" in
  zip) unzip -p "$tmp/$name" opencode > "$tmp/opencode" || fail "OpenCode archive does not contain opencode" ;;
  tar.gz) tar -xzOf "$tmp/$name" opencode > "$tmp/opencode" || fail "OpenCode archive does not contain opencode" ;;
esac
chmod 755 "$tmp/opencode"
matches_version "$tmp/opencode" || fail "OpenCode version mismatch"
mkdir -p "$dir"
stage=$(mktemp "$dir/.opencode.XXXXXX")
trap 'rm -f "$stage"; rm -rf "$tmp"' EXIT
cp "$tmp/opencode" "$stage"
chmod 755 "$stage"
safe_target
mv -f "$stage" "$dir/opencode"
echo "runtime: installed OpenCode $version at $dir/opencode"
