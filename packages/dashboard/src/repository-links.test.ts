import { expect, test } from "bun:test";
import { linkDestination } from "./link-destination";
import { linkTokens } from "./link-tokens";
import { repositoryContext, resolveReference } from "./repository-links";

test("uses corroborated quest facts and distinguishes explicitly named pull requests", () => {
  const context = repositoryContext({ "pr.url": "https://github.com/Team/Tool/pull/123", "pr.repo": "team/tool" });
  expect(resolveReference("#123", context)).toEqual({ href: "https://github.com/Team/Tool/pull/123" });
  expect(resolveReference("#124", context)).toEqual({ href: "https://github.com/Team/Tool/issues/124" });
  expect(resolveReference("PR #124", context)).toEqual({ href: "https://github.com/Team/Tool/pull/124" });
  expect(resolveReference("#4", repositoryContext({ "pr.repo": "team/another" }))).toEqual({ href: "https://github.com/team/another/issues/4" });
});

test("uses GitLab repository URLs and keeps issue and merge request numbers separate", () => {
  const context = repositoryContext({ repositoryUrl: "https://gitlab.com/team/subgroup/project.git", "mr.url": "https://gitlab.com/team/subgroup/project/-/merge_requests/4" });
  expect(resolveReference("#4", context)).toEqual({ href: "https://gitlab.com/team/subgroup/project/-/issues/4" });
  expect(resolveReference("!4", context)).toEqual({ href: "https://gitlab.com/team/subgroup/project/-/merge_requests/4" });
  expect(resolveReference("MR !5", context)).toEqual({ href: "https://gitlab.com/team/subgroup/project/-/merge_requests/5" });
  expect(resolveReference("!7", repositoryContext({ provider: "github", repo: "team/project" })).blockedReason).toContain("not supported");
});

test("does not infer repositories from generic slugs, lookalike URLs, or conflicting facts", () => {
  for (const fields of [{ repo: "team/project" }, { "repo.url": "https://github.com.example.org/team/project" }, { repository: "/local/project" }]) {
    expect(resolveReference("#3", repositoryContext(fields)).blockedReason).toContain("repository is unknown");
  }
  expect(resolveReference("#3", repositoryContext({ "pr.repo": "team/one", "repo.url": "https://github.com/team/two" })).blockedReason).toContain("metadata conflicts");
  expect(resolveReference("#3", repositoryContext({ "pr.url": "https://github.com/team/one/pull/3", "mr.url": "https://github.com/team/one/pull/4" })).blockedReason).toContain("metadata conflicts");
});

test("validates dashboard routes and mirrors the native external scheme allowlist", () => {
  for (const href of ["#/settings", "#/quests/Alpha%20Beta", "#/integrations", "#/error"]) {
    expect(linkDestination(href, true)).toEqual({ kind: "internal", href });
    expect(linkDestination(href, false).kind).toBe("blocked");
  }
  for (const href of ["#/unknown", "//example.com", "https:///example.com", "http://a:b@host", "https://exa\tmple.com", "mailto:", "vbscript:msgbox(1)", "https://", ""]) {
    expect(linkDestination(href, true).kind).toBe("blocked");
  }
  for (const href of ["HTTPS://example.com", "http://127.0.0.1:4321/guide", "mailto:a@example.com?subject=Hi"]) {
    expect(linkDestination(href, false)).toEqual({ kind: "external", href });
  }
});

test("literal tokens exclude trailing punctuation without changing the original text", () => {
  const text = "  (https://example.com/Call(x)).\nsee #123, PR #7 and !42; not x#23 or #123abc.";
  expect(linkTokens(text).map(({ text: label }) => label).join("")).toBe(text);
  expect(linkTokens(text).flatMap(({ target }) => target ? [target] : [])).toEqual([
    "https://example.com/Call(x)", "#123", "PR #7", "!42",
  ]);
});

test("token boundaries exclude embedded addresses and identifiers but preserve delimiters", () => {
  const text = "#1,#2; PR #3 and MR !4; not x#5 /#6 ##7 !#8 #9x #10/x #11-y @https://bad.test /https://bad.test. [https://good.test] and (mailto:a@good.test), #12.";
  const tokens = linkTokens(text);
  expect(tokens.map(({ text: label }) => label).join("")).toBe(text);
  expect(tokens.flatMap(({ target }) => target ? [target] : [])).toEqual([
    "#1", "#2", "PR #3", "MR !4", "https://good.test", "mailto:a@good.test", "#12",
  ]);
  expect(linkTokens("https://good.test")).toEqual([{ text: "https://good.test", target: "https://good.test" }]);
});

test("validates links and repository evidence without the static URL parser", () => {
  const descriptor = Object.getOwnPropertyDescriptor(URL, "parse");
  Reflect.deleteProperty(URL, "parse");
  try {
    expect(URL.parse).toBeUndefined();
    const href = "https://github.com/team/tool/pull/3";
    expect(linkDestination(href, false)).toEqual({ kind: "external", href });
    expect(resolveReference("#3", repositoryContext({ "pr.url": href }))).toEqual({ href });
    for (const invalid of ["https://[broken", "http://host:99999", "https://user@github.com/team/tool/pull/3", "https:///github.com", "https://exa\tmple.com"]) {
      expect(linkDestination(invalid, false).kind).toBe("blocked");
      expect(repositoryContext({ "pr.url": invalid })).toBeUndefined();
    }
  } finally {
    if (descriptor) Object.defineProperty(URL, "parse", descriptor);
  }
});
