import { expect, test } from "bun:test";
import { Window } from "happy-dom";

test("nested scroll regions contain their own axes without trapping the surrounding page", async () => {
  const css = await Bun.file(new URL("./styles.css", import.meta.url)).text();
  const rules = css.match(/:where\([^)]*\.overflow-(?:auto|x-auto|y-auto)[^)]*\)\s*\{[^}]*\}/g) ?? [];
  expect(rules).toHaveLength(3);
  const window = new Window();
  try {
    const style = window.document.createElement("style");
    style.textContent = rules.join("\n");
    window.document.head.append(style);
    for (const name of ["overflow-auto", "overflow-scroll", "textarea"]) {
      const element = window.document.createElement(name === "textarea" ? "textarea" : "div");
      element.className = name;
      window.document.body.append(element);
      expect(window.getComputedStyle(element).getPropertyValue("overscroll-behavior")).toBe("contain");
    }
    for (const axis of ["x", "y"]) {
      for (const overflow of ["auto", "scroll"]) {
        const element = window.document.createElement("div");
        element.className = `overflow-${axis}-${overflow}`;
        window.document.body.append(element);
        const computed = window.getComputedStyle(element);
        expect(computed.getPropertyValue(`overscroll-behavior-${axis}`)).toBe("contain");
        expect(computed.getPropertyValue(`overscroll-behavior-${axis === "x" ? "y" : "x"}`)).not.toBe("contain");
      }
    }
    for (const element of [window.document.documentElement, window.document.body, window.document.createElement("div")]) {
      expect(window.getComputedStyle(element).getPropertyValue("overscroll-behavior")).not.toBe("contain");
    }
  } finally {
    await window.happyDOM.close();
  }
});
