import { expect, test } from "bun:test";
import { conversationTitle } from "./conversation-title";

test("conversation labels extract a short opening request rather than follow-up explanations", () => {
  expect(conversationTitle("Please help me fix chat scrolling because long logs are clipped")).toBe("fix chat scrolling");
  expect(conversationTitle("Giúp tôi sửa phần chat vì log đang bị cắt")).toBe("sửa phần chat");
  expect(conversationTitle("## Restore the sidebar\nKeep drafts intact")).toBe("Restore the sidebar");
  expect(conversationTitle("Hi")).toBe("Hi");
  expect(conversationTitle("  ")).toBe("New conversation");
  expect(conversationTitle("one two three four five six seven eight nine ten")).toBe("one two three four five six seven eight nine…");
});
