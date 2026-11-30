export interface Finding {
  file: string;
  reason: string;
}

const forbiddenPaths: { test: (path: string) => boolean; reason: string }[] = [
  { test: (p) => p.split("/").includes("shadows"), reason: "shadows/ must never be tracked" },
  { test: (p) => p.split("/").includes("local"), reason: "local/ must never be tracked" },
  { test: (p) => p.endsWith(".local.yaml"), reason: "*.local.yaml must never be tracked" },
  {
    test: (p) => {
      const parts = p.split("/");
      const index = parts.indexOf(".arise");
      return index >= 0 && parts.slice(index + 1).join("/") !== "config.yaml";
    },
    reason: "only .arise/config.yaml may be tracked",
  },
];

export function scanPath(path: string): Finding[] {
  return forbiddenPaths.filter((rule) => rule.test(path)).map((rule) => ({ file: path, reason: rule.reason }));
}
