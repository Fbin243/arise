import { useVersion } from "../use-version";

const TONES = { ok: "text-muted", stale: "text-warn", unavailable: "text-dim" } as const;

export function VersionBadge() {
  const { display } = useVersion();
  return (
    <span data-testid="arise-version" title={display.title} className={`font-mono text-xs whitespace-nowrap ${TONES[display.tone]}`}>
      {display.text}
    </span>
  );
}
