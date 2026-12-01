import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Provider } from "../api";
import { ProviderAlternatives } from "./ProviderAlternatives";
import { ProviderConnectionHelp } from "./ProviderConnectionHelp";
import { groupProviders } from "../provider-groups";

const anthropic: Provider = { id: "anthropic", name: "Anthropic", connected: false, methods: [{ kind: "key", id: "key", label: "API key" }] };
const native: Provider = { id: "claude-agent", name: "Claude Agent", connected: false,
  methods: [{ kind: "external", id: "claude-login", label: "Claude Code login" }] };

test("Anthropic exposes the distinct native login without promising unsupported direct OAuth", () => {
  const merged = groupProviders([anthropic, native])[0];
  if (!merged) throw new Error("Missing merged provider");
  const html = renderToStaticMarkup(<ProviderAlternatives provider={merged} />);
  expect(html).toContain("listed together");
  expect(html).toContain("own runtime integration");
  expect(html).toContain("does not offer direct Claude subscription OAuth");
  expect(html).toContain("Official authentication guidance");
  expect(renderToStaticMarkup(<ProviderAlternatives provider={anthropic} />))
    .toContain("No unsupported sign-in option");
});

test("Azure explains conditional CLI availability while unrelated providers stay uncluttered", () => {
  const html = renderToStaticMarkup(<ProviderAlternatives provider={{ ...anthropic, id: "azure" }} />);
  expect(html).toContain("az login");
  expect(html).toContain("only when Azure CLI is installed");
  expect(renderToStaticMarkup(<ProviderAlternatives provider={{ ...anthropic, id: "unknown" }} />))
    .toBe("");
});

test("native external methods show official setup commands and credential ownership before confirmation", () => {
  const method = native.methods[0];
  if (!method) throw new Error("Missing method fixture");
  const html = renderToStaticMarkup(<ProviderConnectionHelp provider="claude-agent" method={method} />);
  expect(html).toContain("claude auth login");
  expect(html).toContain("Each new account has isolated login, runtime and history directories");
  expect(html).toContain("failed attempts leave other accounts unchanged");
  expect(html).not.toContain("native login is shared");
  expect(html).toContain("claude-agent/");
  expect(html).toContain("https://code.claude.com/docs/en/authentication");
  expect(renderToStaticMarkup(<ProviderConnectionHelp provider="anthropic" method={{ kind: "key", id: "key", label: "API key" }} />)).toBe("");
});
