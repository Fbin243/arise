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
trap 'rm -rf "$tmp"' EXIT INT TERM

echo "install: downloading $name"
curl -fsSL -o "$tmp/$name" "$base/v$version/$name" || fail "cannot download $base/v$version/$name"
curl -fsSL -o "$tmp/SHA256SUMS" "$base/v$version/SHA256SUMS" || fail "cannot download SHA256SUMS"

expected=$(awk -v file="$name" '$2 == file || $2 == "*" file {count++; hash=$1; if (NF != 2) bad=1} END {if (count == 1 && !bad) print hash}' "$tmp/SHA256SUMS")
[ -n "$expected" ] || fail "$name is not listed in SHA256SUMS"
printf '%s\n' "$expected" | grep -Eq '^[0-9a-f]{64}$' || fail "invalid SHA256SUMS entry for $name"
actual=$(checksum "$tmp/$name")
[ "$expected" = "$actual" ] || fail "checksum mismatch for $name"

tar -xzOf "$tmp/$name" "$stem/arise" > "$tmp/arise" || fail "$name does not contain arise"

mkdir -p "$dir"
cp "$tmp/arise" "$dir/arise.new"
chmod 755 "$dir/arise.new"
mv -f "$dir/arise.new" "$dir/arise"
printf '{"schema":1,"source":"install.sh","version":"%s"}\n' "$version" > "$dir/.arise-install.json.new"
mv -f "$dir/.arise-install.json.new" "$dir/.arise-install.json"

echo "install: installed $("$dir/arise" version) to $dir/arise"
case ":$PATH:" in
  *":$dir:"*) ;;
  *) echo "install: add $dir to your PATH" ;;
esac
