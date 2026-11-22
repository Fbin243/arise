import { afterAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { writeFileSync } from "node:fs";
import { searchPacks } from "./search.js";
import { tempDir } from "./test-support.js";

const index = {
  version: 1,
  packs: [
    { id: "acme/triage", description: "Support triage", source: "github:acme/packs/triage@v1", tags: ["support"] },
    { id: "acme/seo", description: "SEO tools", source: "github:acme/packs/seo@v2", version: "2.0.0" },
  ],
};

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/index.json") return Response.json(index);
    if (url.pathname === "/bad.json") return Response.json({ version: 9 });
    if (url.pathname === "/search/repositories") {
      return Response.json({
        items: [{ full_name: "Org/Other-Pack", description: null, topics: ["arise-pack", "x"] }],
        q: url.searchParams.get("q"),
      });
    }
    return new Response("no", { status: 500 });
  },
});
afterAll(() => void server.stop(true));
const base = `http://127.0.0.1:${String(server.port)}`;
const options = { fetch: (url: string) => fetch(url), githubApi: base, indexes: [] as string[], github: false };

describe("pack discovery", () => {
  test("reads a custom json index over http and from a file, filtered by the query", async () => {
    const file = join(tempDir(), "index.json");
    writeFileSync(file, JSON.stringify(index));
    const found = await searchPacks("triage", { ...options, indexes: [`${base}/index.json`, file] });
    expect(found.problems).toEqual([]);
    expect(found.results.map((r) => r.id)).toEqual(["acme/triage"]);
    expect(found.results[0]).toMatchObject({ source: "github:acme/packs/triage@v1", tags: ["support"] });
    const all = await searchPacks("", { ...options, indexes: [file] });
    expect(all.results.map((r) => r.id)).toEqual(["acme/triage", "acme/seo"]);
  });

  test("queries the github topic arise-pack", async () => {
    const found = await searchPacks("pack", { ...options, github: true });
    expect(found.results).toEqual([
      {
        id: "org/other-pack",
        description: "",
        source: "github:Org/Other-Pack",
        version: null,
        tags: ["arise-pack", "x"],
        from: "github topic arise-pack",
      },
    ]);
  });

  test("a broken index is reported without hiding the others", async () => {
    const found = await searchPacks("", { ...options, indexes: [`${base}/bad.json`, "/nonexistent/index.json", `${base}/index.json`] });
    expect(found.results).toHaveLength(2);
    expect(found.problems).toHaveLength(2);
    expect(found.problems[1]).toContain("no such file");
  });
});
