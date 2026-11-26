import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("desktop icon uses the same paths and colors as the dashboard brand mark", () => {
  const mark = readFileSync(new URL("../packages/dashboard/public/mark.svg", import.meta.url), "utf8");
  const icon = readFileSync(new URL("../packages/desktop/src-tauri/icons/source.svg", import.meta.url), "utf8");
  const paths = mark.match(/<path[^>]+\/>/g) ?? [];
  expect(paths).toHaveLength(2);
  for (const path of paths) expect(icon).toContain(path);
  expect(icon).toContain('width="1024" height="1024"');
  for (const name of ["icon.png", "32x32.png", "128x128.png", "128x128@2x.png"]) {
    const png = readFileSync(new URL(`../packages/desktop/src-tauri/icons/${name}`, import.meta.url));
    expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(png.readUInt32BE(16)).toBe(png.readUInt32BE(20));
  }
});

test("macOS menu bar mark preserves the brand paths without a colored tile or fill", () => {
  const mark = readFileSync(new URL("../packages/dashboard/public/mark.svg", import.meta.url), "utf8");
  const template = readFileSync(new URL("../packages/desktop/src-tauri/icons/tray-template.svg", import.meta.url), "utf8");
  const paths = [...mark.matchAll(/\bd="([^"]+)"/g)].map((match) => match[1]);
  expect(paths).toHaveLength(2);
  for (const path of paths) expect(template).toContain(`d="${path}"`);
  expect(template).toContain('fill="none"');
  expect(template).toContain('stroke="#000000"');
  expect(template).not.toContain("<rect");
  expect(template.match(/fill=/g)).toHaveLength(1);
  expect(template.match(/#[0-9a-f]{6}/gi)).toEqual(["#000000"]);
  const png = readFileSync(new URL("../packages/desktop/src-tauri/icons/tray-template.png", import.meta.url));
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20), png[25]]).toEqual([36, 36, 6]);
});

test("macOS app icon keeps the brand inside standard transparent Dock margins", () => {
  const mark = readFileSync(new URL("../packages/dashboard/public/mark.svg", import.meta.url), "utf8");
  const icon = readFileSync(new URL("../packages/desktop/src-tauri/icons/macos.svg", import.meta.url), "utf8");
  expect(icon).toContain('width="1024" height="1024" viewBox="0 0 1024 1024" fill="none"');
  expect(icon).toContain('<svg x="100" y="100" width="824" height="824" viewBox="1 1 38 38">');
  for (const path of mark.match(/<path[^>]+\/>/g) ?? []) expect(icon).toContain(path);
  const icns = readFileSync(new URL("../packages/desktop/src-tauri/icons/icon.icns", import.meta.url));
  expect(icns.subarray(0, 4).toString()).toBe("icns");
  expect(icns.readUInt32BE(4)).toBe(icns.length);
  const representations: string[] = [];
  let fullSize: Buffer | undefined;
  for (let offset = 8; offset < icns.length; ) {
    const type = icns.subarray(offset, offset + 4).toString();
    const length = icns.readUInt32BE(offset + 4);
    expect(length).toBeGreaterThan(8);
    expect(offset + length).toBeLessThanOrEqual(icns.length);
    representations.push(type);
    if (type === "ic10") fullSize = icns.subarray(offset + 8, offset + length);
    offset += length;
  }
  expect(representations).toEqual(expect.arrayContaining(["is32", "il32", "ic07", "ic08", "ic09", "ic10"]));
  expect(fullSize?.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([fullSize?.readUInt32BE(16), fullSize?.readUInt32BE(20), fullSize?.[25]]).toEqual([1024, 1024, 6]);
});

test("brand letter keeps the original geometric A without a font dependency", () => {
  const mark = readFileSync(new URL("../packages/dashboard/public/mark.svg", import.meta.url), "utf8");
  expect(mark).toContain('d="M8 20 L14 7 L20 20 M10.6 15 H17.4"');
  expect(mark).toContain('stroke-width="1.6" stroke-linecap="square"');
  expect(mark).not.toContain("data-typeface");
  expect(mark).not.toContain("<text");
  expect(mark).not.toContain("font-family");
});
