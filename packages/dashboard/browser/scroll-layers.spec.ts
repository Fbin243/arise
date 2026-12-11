import { expect, test } from "playwright/test";
import { startScrollLayerFixture } from "./scroll-layer-fixture";

test("notifications cover sticky transcript rows and jump controls without native scrollbar gutters", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(server.url);
    const transcript = page.getByRole("region", { name: "Transcript output" });
    await transcript.waitFor();
    await transcript.evaluate((node) => {
      node.scrollTop = 100;
      node.dispatchEvent(new Event("scroll"));
    });
    const jump = page.getByRole("button", { name: "Jump to latest" });
    await jump.waitFor();
    const indicator = page.locator("[data-scroll-indicator='y']");
    await indicator.waitFor();
    expect(await indicator.evaluate((node) => node.parentElement?.getAttribute("aria-label"))).toBe("Transcript output");
    expect(await indicator.evaluate((node) => getComputedStyle(node).zIndex)).toBe("1");
    await page.getByRole("button", { name: "Notifications (100)" }).click();
    const notifications = page.getByRole("region", { name: "Notification history" });
    await notifications.waitFor();
    expect(await indicator.evaluate((node) => {
      if (!(node instanceof HTMLElement)) throw new Error("Expected indicator");
      const previous = node.style.pointerEvents;
      node.style.pointerEvents = "auto";
      try {
        const box = node.getBoundingClientRect();
        const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return hit !== null && document.querySelector("[aria-label='Notification history']")?.parentElement?.contains(hit) === true;
      } finally {
        node.style.pointerEvents = previous;
      }
    })).toBe(true);
    expect(
      await transcript.evaluate((node) => {
        if (!(node instanceof HTMLElement)) throw new Error("Expected HTML transcript");
        return {
        scrollbar: getComputedStyle(node).scrollbarWidth,
        gutter: node.offsetWidth - node.clientWidth,
        isolation: getComputedStyle(node).isolation,
        wrapperIsolation: node.parentElement === null ? "" : getComputedStyle(node.parentElement).isolation,
        };
      }),
    ).toEqual({ scrollbar: "none", gutter: 0, isolation: "isolate", wrapperIsolation: "isolate" });
    const covered = await jump.evaluate((node) => {
      const box = node.getBoundingClientRect();
      const target = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return target !== null && target.closest("[aria-label='Notification history']") !== null;
    });
    expect(covered).toBe(true);
    const panel = notifications.locator("..");
    expect(await panel.evaluate((node) => {
      const box = node.getBoundingClientRect();
      for (const x of [0.1, 0.5, 0.9]) {
        for (const y of [0.2, 0.5, 0.8]) {
          const hit = document.elementFromPoint(box.x + box.width * x, box.y + box.height * y);
          if (hit === null || !node.contains(hit)) return false;
        }
      }
      return true;
    })).toBe(true);
    await panel.evaluate((node) => {
      node.scrollTop = 150;
      node.dispatchEvent(new Event("scroll"));
    });
    expect(await panel.evaluate((node) => {
      if (!(node instanceof HTMLElement)) throw new Error("Expected HTML notification panel");
      return { top: node.scrollTop, gutter: node.offsetWidth - node.clientWidth };
    })).toEqual({
      top: 150,
      gutter: 2,
    });
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await jump.click();
    await jump.waitFor({ state: "hidden" });
    await expect(transcript).toHaveJSProperty("scrollTop", await transcript.evaluate((node) => node.scrollHeight - node.clientHeight));
  } finally {
    await server.stop();
  }
});

test("timeline opens only the latest row and keeps manually opened logs stable through fast scrolling", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`${server.url}?timeline`);
    const transcript = page.getByRole("region", { name: "Transcript output" });
    await expect(transcript.locator("[data-transcript-entry]")).toHaveCount(25);
    const headings = transcript.locator("[data-timeline-toggle]");
    await expect(headings.nth(0)).toHaveAttribute("aria-expanded", "false");
    await expect(headings.nth(1)).toHaveAttribute("aria-expanded", "true");
    await headings.nth(0).hover();
    await expect(headings.nth(0)).toHaveCSS("filter", "none");
    await headings.nth(0).click();
    await expect(headings.nth(0)).toHaveAttribute("aria-expanded", "true");
    await expect(headings.nth(1)).toHaveAttribute("aria-expanded", "false");
    await expect(transcript.locator("[data-transcript-entry]")).toHaveCount(25);
    await expect(transcript.locator("[data-transcript-turn] > details")).toHaveCount(0);
    await expect(transcript.locator("[data-transcript-anchor='summary']")).toHaveCount(2);
    const initial = await transcript.locator("[data-transcript-entry]").allTextContents();
    for (const fraction of [0, 1, 0.1, 0.9, 0.2, 0.8, 0]) {
      await transcript.evaluate((node, value) => {
        node.scrollTop = (node.scrollHeight - node.clientHeight) * value;
        node.dispatchEvent(new Event("scroll"));
      }, fraction);
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
      expect(await transcript.locator("[data-transcript-entry]").allTextContents()).toEqual(initial);
    }
    expect(await transcript.locator("[data-timeline-meta]").evaluateAll((nodes) => nodes.map((node) => {
      const sizes = [node, ...node.querySelectorAll("*")].map((child) => getComputedStyle(child).fontSize);
      return new Set(sizes).size;
    }))).toEqual([1, 1]);
    await expect(transcript).toContainText("builder line 9999");
    await expect(transcript).not.toContainText("builder line 0");
    await page.screenshot({ path: "/private/var/folders/2f/fl21gyts7t1_4qf3p_b4221m0000gn/T/opencode/timeline-compact.png" });
    await page.getByRole("button", { name: "Show more logs", exact: false }).first().click();
    await expect(transcript.locator("[data-transcript-entry]")).toHaveCount(50);
    await expect(transcript).toContainText("builder line 9950");
    await headings.nth(0).press("Enter");
    await expect(transcript.locator("[data-transcript-entry]")).toHaveCount(0);
    await headings.nth(1).press("Space");
    await expect(transcript.locator("[data-transcript-entry]")).toHaveCount(25);
  } finally {
    await server.stop();
  }
});
