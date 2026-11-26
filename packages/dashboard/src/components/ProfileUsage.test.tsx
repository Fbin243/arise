import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ProfileUsage } from "./ProfileUsage";
import { ProviderUsageLink } from "./ProviderUsageLink";

test("usage UI shows provider periods, remaining percent, reset countdown and reported reset credits", () => {
  const reset = Date.now() + 3_660_000;
  const html = renderToStaticMarkup(<ProfileUsage usage={{ status: "available", checkedAt: Date.now(), plan: "pro", resetCredits: 2,
    windows: [{ name: "Weekly", usedPercent: 25.5, resetsAt: reset, periodSeconds: 604_800 },
      { name: "Monthly", scope: "Spark", usedPercent: 10 }] }} />);
  expect(html).toContain("Weekly");
  expect(html).toContain("Spark · ");
  expect(html).toContain("Monthly");
  expect(html).toContain("74.5");
  expect(html).toContain("Resets in 1h");
  expect(html).toContain(new Date(reset).toISOString());
  expect(html).toContain(new Intl.DateTimeFormat(undefined, { weekday: "short" }).format(reset));
  expect(html).toContain("Available usage resets");
  expect(html).toContain("Reset time not reported");
  expect(html).toContain("pro");
  expect(html.match(/role="meter"/g)).toHaveLength(2);
  expect(html).toContain("bg-accent");
  expect(html).toContain("aria-valuenow=\"25.5\"");
  expect(html).not.toContain("bg-ok");
});

test("unknown quota stays unavailable with an explicit official-page fallback", () => {
  const html = renderToStaticMarkup(<ProfileUsage usage={{ status: "unavailable", windows: [], checkedAt: 10, message: "No quota reported" }} />);
  expect(html).toContain("Quota unavailable");
  expect(html).toContain("No quota reported");
  expect(html).not.toContain("role=\"meter\"");
  expect(renderToStaticMarkup(<ProviderUsageLink provider="anthropic" method="oauth" />)).toContain("https://claude.ai/settings/usage");
  expect(renderToStaticMarkup(<ProviderUsageLink provider="custom" method="key" />)).not.toContain("<a");
});
