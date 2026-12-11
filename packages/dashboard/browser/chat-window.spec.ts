import { expect, test } from "playwright/test";
import { startScrollLayerFixture } from "./scroll-layer-fixture";

test("loading uses the running rune while message replies keep dots and both honor reduced motion", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.goto(`${server.url}?global`);
    await page.getByRole("button", { name: "Open Arise chat" }).click();
    const rune = page.locator('[data-chat-status="working"] .sys-loader');
    const dots = page.getByRole("status", { name: "Replying" });
    await expect(rune.locator("[data-rune]")).toHaveCount(3);
    await expect(dots.locator(":scope > span")).toHaveCount(3);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect(rune.locator('[data-rune="outer"]')).toHaveCSS("animation-name", "sys-spin");
    await expect(rune.locator('[data-rune="inner"]')).toHaveCSS("animation-name", "sys-spin-rev");
    await expect(dots.locator("span").first()).toHaveCSS("animation-name", "typing-pulse");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(rune.locator('[data-rune="outer"]')).toHaveCSS("animation-name", "none");
    await expect(dots.locator("span").first()).toHaveCSS("animation-name", "none");
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => document.documentElement.setAttribute("data-motion", "reduce"));
    await expect(rune.locator('[data-rune="outer"]')).toHaveCSS("animation-name", "none");
    await expect(dots.locator("span").first()).toHaveCSS("animation-name", "none");
  } finally {
    await server.stop();
  }
});

test("chat sidebar resizes, keeps one-line titles and puts controls inside the sidebar", async ({ page }, info) => {
  const server = await startScrollLayerFixture();
  try {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`${server.url}?global`);
    await page.getByRole("button", { name: "Open Arise chat" }).click();
    const sidebar = page.getByRole("complementary", { name: "Arise conversations" });
    await expect(sidebar.getByRole("button", { name: "Collapse conversations" })).toBeVisible();
    const title = sidebar.locator("[data-conversation-title]").last();
    await expect(title).toHaveCSS("white-space", "nowrap");
    await expect(title).toHaveCSS("text-overflow", "ellipsis");
    const running = sidebar.locator('[data-chat-status="working"]');
    await expect(running).toContainText("Tool · registry_validate");
    await expect(running.getByLabel("Turn duration")).toHaveText(/\d+m \d+s/);
    const grip = sidebar.getByRole("separator", { name: "Resize conversations" });
    const before = await sidebar.boundingBox();
    const box = await grip.boundingBox();
    if (!before || !box) throw new Error("Missing sidebar geometry");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 48, box.y + box.height / 2, { steps: 5 });
    await page.mouse.up();
    const resized = await sidebar.boundingBox();
    expect(resized?.width).toBeCloseTo(before.width + 48, 0);
    const history = await sidebar.getByRole("navigation", { name: "Conversation history" }).boundingBox();
    const newChat = await sidebar.getByRole("button", { name: "New chat", exact: true }).boundingBox();
    expect(newChat?.y).toBeGreaterThanOrEqual((history?.y ?? 0) + (history?.height ?? 0));
    await sidebar.getByRole("button", { name: "Collapse conversations" }).click();
    await expect(sidebar.getByRole("navigation")).toHaveCount(0);
    await sidebar.getByRole("button", { name: "Expand conversations" }).click();
    expect((await sidebar.boundingBox())?.width).toBe(resized?.width);
    await page.screenshot({ path: info.outputPath("chat-sidebar-status.png") });
    await page.getByRole("button", { name: "Close Arise chat", exact: true }).click();
    await page.getByRole("button", { name: "Process janitor: idle" }).click();
    await expect(page.getByLabel("Process janitor details")).toContainText("Sessions are not reconciled");
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Process janitor details")).toHaveCount(0);
  } finally {
    await server.stop();
  }
});

test("g h opens the Arise bubble and focuses its preserved draft without navigating", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.goto(`${server.url}?global`);
    await expect(page.getByRole("button", { name: "Open Arise chat" })).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    const area = page.getByRole("textbox", { name: "Message Arise" });
    await expect(area).toBeFocused();
    await area.pressSequentially("g h draft");
    await expect(area).toHaveValue("g h draft");
    await expect(page.locator("main")).toHaveText("Current page: quests");
    expect(new URL(page.url()).hash).toBe("");
    await page.getByRole("button", { name: "Close Arise chat", exact: true }).click();
    await page.locator("main").click();
    await page.keyboard.press("g");
    await page.keyboard.press("h");
    await expect(area).toBeFocused();
    await expect(area).toHaveValue("g h draft");
    await expect(page.getByRole("dialog", { name: "Quest chat" })).toBeVisible();
  } finally {
    await server.stop();
  }
});

test("chat sends with Enter only, keeps Shift+Enter and IME editing, and has no send controls", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.goto(`${server.url}?global`);
    await page.getByRole("button", { name: "Open Arise chat" }).click();
    const dialog = page.getByRole("dialog", { name: "Quest chat" });
    const area = page.getByRole("textbox", { name: "Message Arise" });
    const sent = page.getByLabel("Sent chat messages");
    await expect(dialog.getByRole("button", { name: /^Send$/ })).toHaveCount(0);
    await expect(dialog.locator('button[type="submit"]')).toHaveCount(0);
    await area.press("Enter");
    await expect(sent).toHaveText("[]");
    await area.fill("First line");
    await area.press("Shift+Enter");
    await area.pressSequentially("Second line");
    await expect(area).toHaveValue("First line\nSecond line");
    await area.dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true, cancelable: true });
    await area.dispatchEvent("keydown", { key: "Enter", keyCode: 229, bubbles: true, cancelable: true });
    await expect(sent).toHaveText("[]");
    await area.press("Enter");
    await expect(sent).toHaveText('["First line\\nSecond line"]');
    await expect(area).toHaveValue("");
    await area.press("Enter");
    await expect(sent).toHaveText('["First line\\nSecond line"]');
    await expect(dialog.getByRole("button", { name: /Commands/ })).toHaveCount(0);
    await expect(area).toHaveCSS("resize", "none");
    const before = await area.boundingBox();
    const column = await area.locator("xpath=../..").boundingBox();
    if (!before || !column) throw new Error("Missing composer bounds");
    expect(before.x).toBe(column.x);
    expect(before.x + before.width).toBe(column.x + column.width);
    const grip = await dialog.getByRole("separator", { name: "Resize message box" }).boundingBox();
    if (!grip) throw new Error("Missing composer grip");
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2 - 80, { steps: 5 });
    await page.mouse.up();
    const after = await area.boundingBox();
    expect(after?.height).toBeCloseTo(before.height + 80, 0);
    expect((after?.y ?? 0) + (after?.height ?? 0)).toBeCloseTo(before.y + before.height, 0);
    await area.fill("/");
    await expect(dialog.getByRole("option")).toHaveCount(3);
  } finally {
    await server.stop();
  }
});

test("one Arise bubble survives every sidebar page and stays opaque and hittable while hovered or open", async ({ page }, info) => {
  const server = await startScrollLayerFixture();
  try {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`${server.url}?global`);
    const sidebar = page.getByRole("navigation", { name: "Sidebar" });
    await expect(sidebar.getByRole("button", { name: "Chat", exact: true })).toHaveCount(0);
    const launcher = page.getByRole("button", { name: "Open Arise chat" });
    const before = await launcher.boundingBox();
    await launcher.hover();
    expect(await launcher.boundingBox()).toEqual(before);
    await expect(launcher).toHaveCSS("filter", "none");
    await expect(launcher).toHaveCSS("opacity", "1");
    expect(await launcher.evaluate((node) => getComputedStyle(node).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
    await launcher.click();
    await expect(launcher).toHaveCount(0);
    const dialog = page.getByRole("dialog", { name: "Quest chat" });
    const docked = await dialog.boundingBox();
    expect((docked?.x ?? 0) + (docked?.width ?? 0)).toBe(1200);
    expect((docked?.y ?? 0) + (docked?.height ?? 0)).toBe(900);
    const history = page.getByRole("complementary", { name: "Arise conversations" });
    await expect(history.locator('[aria-current="true"]')).toHaveAttribute("title", "Arise quest conversation");
    await expect(history).not.toContainText("Other agent");
    await expect(page.getByRole("tablist", { name: "Chat mode" })).toHaveCount(0);
    const area = page.getByRole("textbox", { name: "Message Arise" });
    await area.fill("Keep my conversation and draft");
    const buttons = sidebar.getByRole("button");
    const count = await buttons.count();
    for (let index = 0; index < count; index++) {
      await buttons.nth(index).click();
      await expect(area).toHaveValue("Keep my conversation and draft");
      await expect(history.locator('[aria-current="true"]')).toHaveAttribute("title", "Arise quest conversation");
      await expect(launcher).toHaveCount(0);
    }
    await area.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(launcher).toBeFocused();
    await launcher.click();
    await expect(area).toHaveValue("Keep my conversation and draft");
    const maximize = page.getByRole("button", { name: "Maximize quest chat" });
    const close = page.getByRole("button", { name: "Close Arise chat" });
    const boxes = await Promise.all([maximize.boundingBox(), close.boundingBox()]);
    expect(boxes[0]?.y).toBe(boxes[1]?.y);
    expect(boxes[0]?.height).toBe(boxes[1]?.height);
    await page.getByRole("button", { name: "Collapse conversations" }).click();
    await expect(history.getByRole("navigation", { name: "Conversation history" })).toHaveCount(0);
    await expect(area).toHaveValue("Keep my conversation and draft");
    await page.getByRole("button", { name: "Expand conversations" }).click();
    await expect(history.locator('[aria-current="true"]')).toHaveAttribute("title", "Arise quest conversation");
    await page.screenshot({ path: info.outputPath("arise-global-chat.png") });
  } finally {
    await server.stop();
  }
});

test("chat can resize, maximize and scroll to the end of long logs without changing badge borders on hover", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`${server.url}?chat`);
    const dialog = page.getByRole("dialog", { name: "Quest chat" });
    const initial = await dialog.boundingBox();
    const corner = await dialog.locator("[data-chat-resize-corner]").boundingBox();
    if (!initial || !corner) throw new Error("Missing chat bounds");
    expect(initial.x + initial.width).toBe(1200);
    expect(initial.y + initial.height).toBe(900);
    await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
    await page.mouse.down();
    await page.mouse.move(corner.x - 200, corner.y - 50, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => (await dialog.boundingBox())?.width ?? 0).toBeGreaterThan(initial.width + 190);
    const grown = await dialog.boundingBox();
    expect(grown?.height ?? 0).toBeGreaterThan(initial.height + 40);
    expect((grown?.x ?? 0) + (grown?.width ?? 0)).toBe(1200);
    expect((grown?.y ?? 0) + (grown?.height ?? 0)).toBe(900);
    const top = await page.getByRole("separator", { name: "Resize chat height" }).boundingBox();
    if (!top) throw new Error("Missing top edge");
    await page.mouse.move(top.x + top.width / 2, top.y + top.height / 2);
    await page.mouse.down();
    await page.mouse.move(top.x + top.width / 2, top.y - 60, { steps: 5 });
    await page.mouse.up();
    await expect.poll(async () => (await dialog.boundingBox())?.height ?? 0).toBeGreaterThan((grown?.height ?? 0) + 50);
    await page.getByRole("separator", { name: "Resize chat width" }).focus();
    await page.keyboard.press("ArrowLeft");
    const resized = await dialog.boundingBox();
    await page.getByRole("button", { name: "Maximize quest chat" }).click();
    await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(1200);
    await page.getByRole("button", { name: "Restore chat size" }).click();
    expect(await dialog.boundingBox()).toEqual(resized);
    const turn = page.locator("[data-chat-turn]");
    const tool = turn.locator("[data-transcript-entry]").last().locator("summary");
    await expect(tool).toContainText("-END");
    const bar = tool.locator("span").first();
    const borders = () => bar.evaluate((node) => {
      const style = getComputedStyle(node);
      return [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth, style.borderColor];
    });
    const before = await borders();
    expect(before.slice(0, 4)).toEqual(["1px", "1px", "1px", "1px"]);
    await tool.hover();
    expect(await tool.evaluate((node) => getComputedStyle(node).filter)).toBe("none");
    expect(await borders()).toEqual(before);
    expect(await turn.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    const name = tool.locator("[data-find-document$=':name']");
    await expect(name).toHaveCSS("text-overflow", "ellipsis");
    await expect(name).toHaveAttribute("title", /-END$/);
    expect(await tool.evaluate((node) => {
      const outer = node.closest("[data-chat-turn]")?.getBoundingClientRect();
      const status = node.lastElementChild?.getBoundingClientRect();
      return outer !== undefined && status !== undefined && node.getBoundingClientRect().right <= outer.right && status.right <= outer.right;
    })).toBe(true);
    await tool.click();
    await expect(turn).toContainText("Full tool output");
  } finally {
    await server.stop();
  }
});

test("reasoning stays a short non-interactive line with no duplicated expanded content", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.goto(`${server.url}?chat`);
    const rows = page.locator("[data-transcript-entry]");
    const short = rows.nth(1);
    await expect(short.locator("summary,details,button,pre")).toHaveCount(0);
    await expect(short).toContainText("Revising prompt text");
    await expect(short).not.toContainText("This is all the reasoning");
    const full = rows.nth(2);
    await expect(full).toContainText("Detailed analysis");
    await expect(full).not.toContainText("Last reasoning paragraph.");
    await expect(full.locator("[data-find-document$=':text']")).toHaveAttribute("title", "**Detailed analysis**\n\nFirst reasoning paragraph.\n\nLast reasoning paragraph.");
    await expect(full).not.toContainText("This is all the reasoning");
    const truncated = rows.nth(3);
    await expect(truncated.locator("summary")).toHaveCount(0);
    await expect(truncated).toContainText("truncated");
    await expect(truncated).not.toContainText("This is all the reasoning");
  } finally {
    await server.stop();
  }
});

test("resized chat remains inside a narrow viewport", async ({ page }) => {
  const server = await startScrollLayerFixture();
  try {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(`${server.url}?chat`);
    const dialog = page.getByRole("dialog", { name: "Quest chat" });
    await page.getByRole("separator", { name: "Resize chat width" }).focus();
    await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(390);
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(320);
    await page.getByRole("button", { name: "Maximize quest chat" }).click();
    await expect.poll(async () => (await dialog.boundingBox())?.width).toBe(390);
    await page.setViewportSize({ width: 280, height: 500 });
    const box = await dialog.boundingBox();
    if (!box) throw new Error("Missing chat bounds");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(280);
    expect(box.y + box.height).toBeLessThanOrEqual(500);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await server.stop();
  }
});
