set -eu

if command -v bun >/dev/null 2>&1; then
  exec bun "$@"
fi

bun_home="${BUN_INSTALL:-${HOME:-}/.bun}"
if [ ! -x "$bun_home/bin/bun" ]; then
  printf '%s\n' 'Bun is unavailable. Install the packageManager version or set BUN_INSTALL to its installation directory.' >&2
  exit 127
fi

PATH="$bun_home/bin:${PATH:-}"
export PATH
exec "$bun_home/bin/bun" "$@"
