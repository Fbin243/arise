export function RunningIndicator({ decorative = false, compact = false, label = "Running" }: {
  decorative?: boolean; compact?: boolean; label?: string;
}) {
  return (
    <span className="sys-loader" aria-hidden={decorative || undefined} data-size={compact ? "compact" : undefined}
      role={decorative ? undefined : "status"} aria-label={decorative ? undefined : label}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true">
        <polygon data-rune="outer" points="12,1.5 21.1,6.75 21.1,17.25 12,22.5 2.9,17.25 2.9,6.75" strokeDasharray="9 5" />
        <polygon data-rune="inner" points="12,5.5 17.63,8.75 17.63,15.25 12,18.5 6.37,15.25 6.37,8.75" strokeDasharray="4 3" strokeWidth="1" />
        <polygon data-rune="core" points="12,9.5 14.5,12 12,14.5 9.5,12" fill="currentColor" stroke="none" />
      </svg>
    </span>
  );
}
