import { expect, test } from "bun:test";
import { modelFixture } from "./model-fixture.js";

test("matches scripted prompts after context plugins annotate user messages", async () => {
  const fixture = modelFixture();
  try {
    fixture.script("go outside", "write", { path: "/outside.txt", content: "x" });
    for (const content of ["go outside", "go outside\n<message-id>m1</message-id>", [{ type: "text", text: "go outside\nm1" }]]) {
      const response = await fetch(`${fixture.provider.settings.baseURL}/chat/completions`, {
        method: "POST",
        body: JSON.stringify({ messages: [{ role: "user", content }] }),
      });
      expect(await response.text()).toContain('"name":"write"');
    }
    const response = await fetch(`${fixture.provider.settings.baseURL}/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ messages: [{ role: "user", content: "unrelated" }] }),
    });
    expect(await response.text()).toContain('"content":"done"');
  } finally {
    fixture.close();
  }
});
