import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ActionButton } from "./ActionButton";
import { ActionLabel, Icon } from "./Icon";
import { NAV } from "../nav";

test("compact Lucide actions retain accessible labels, tooltips and visible confirmation labels", () => {
  const compact = renderToStaticMarkup(<ActionButton icon="save" label="Save profile" />);
  expect(compact).toContain('title="Save profile"');
  expect(compact).toContain('class="sr-only">Save profile');
  expect(compact).toContain("lucide");
  expect(compact).toContain('aria-hidden="true"');
  const confirmation = renderToStaticMarkup(<ActionLabel icon="delete" label="Delete profile" showLabel />);
  expect(confirmation).not.toContain('class="sr-only"');
  expect(confirmation).not.toContain("data-icon-action");
  expect(renderToStaticMarkup(<ActionLabel icon="refresh" label="Refresh" />)).toContain('data-icon-action=""');
  expect(renderToStaticMarkup(<Icon name="loader" className="animate-spin" />)).toContain("animate-spin");
});

test("every navigation destination uses the same bundled icon set", () => {
  for (const item of NAV.flatMap((group) => group.items)) {
    expect(renderToStaticMarkup(<Icon name={item.icon} />)).toContain("lucide");
  }
});
