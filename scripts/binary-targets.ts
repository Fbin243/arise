export const TARGETS = ["bun-darwin-arm64", "bun-darwin-x64", "bun-linux-x64", "bun-linux-arm64"] as const;

export type Target = (typeof TARGETS)[number];

const isTarget = (value: string): value is Target => TARGETS.some((target) => target === value);

export function hostTarget(platform: string = process.platform, arch: string = process.arch): Target {
  const candidate = `bun-${platform}-${arch}`;
  if (isTarget(candidate)) return candidate;
  throw new Error(`unsupported platform ${platform}-${arch}`);
}

export function parseTargets(args: readonly string[], host: Target = hostTarget()): Target[] {
  const wanted = args.flatMap((arg) => (arg.startsWith("--target=") ? [arg.slice("--target=".length)] : []));
  if (args.includes("--host")) wanted.push(host);
  if (wanted.length === 0) return [...TARGETS];
  return wanted.map((value) => {
    const target = value.startsWith("bun-") ? value : `bun-${value}`;
    if (isTarget(target)) return target;
    throw new Error(`unknown target ${value}; expected one of ${TARGETS.join(", ")}`);
  });
}

export function outfileFor(target: Target, dir = "dist"): string {
  return `${dir}/arise-${target.slice("bun-".length)}`;
}
