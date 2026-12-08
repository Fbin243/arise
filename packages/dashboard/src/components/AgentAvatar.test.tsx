import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { avatarOf } from "../agent-avatar";
import { AgentAvatar } from "./AgentAvatar";
import { ChatBubble } from "./ChatBubble";

test("the avatar renders the animal chosen for the agent id", () => {
  const html = renderToStaticMarkup(<AgentAvatar id="builder" size={40} />);
  expect(html).toContain(`data-animal="${avatarOf("builder").animal.name}"`);
  expect(html).toContain('width="40"');
});

test("agent bubbles carry an avatar and user bubbles do not", () => {
  const agent = renderToStaticMarkup(<ChatBubble side="agent" author="worker" agent="worker">hi</ChatBubble>);
  const user = renderToStaticMarkup(<ChatBubble side="user" author="You">hi</ChatBubble>);
  expect(agent).toContain("<svg");
  expect(user).not.toContain("<svg");
});

test("the avatar draws the stored animal and color when the agent has one", () => {
  const html = renderToStaticMarkup(<AgentAvatar id="builder" avatar={{ animal: "owl", color: "ember" }} />);
  expect(html).toContain('data-animal="owl"');
  expect(html).toContain('data-palette="ember"');
});
