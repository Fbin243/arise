import { githubEvidenceReader } from "@arise/builtins";
import { Hono } from "hono";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import type { QuestService } from "../app/quest-service.js";

const markdown = unified().use(remarkParse).use(remarkGfm).use(remarkRehype);

function referencesImage(prompt: string, source: string): boolean {
  const nodes = [...markdown.runSync(markdown.parse(prompt)).children];
  for (let node = nodes.pop(); node !== undefined; node = nodes.pop()) {
    if (node.type !== "element") continue;
    if (node.tagName === "img" && node.properties["src"] === source) return true;
    for (const child of node.children) nodes.push(child);
  }
  return false;
}

export function questEvidenceRoutes(engine: QuestService, fetchImage: Parameters<typeof githubEvidenceReader>[0]) {
  const readImage = githubEvidenceReader(fetchImage);
  return new Hono().get("/quests/:id/evidence-image", async (c) => {
    c.header("Cache-Control", "private, no-store");
    c.header("Cross-Origin-Resource-Policy", "same-origin");
    c.header("X-Content-Type-Options", "nosniff");
    const quest = engine.store.quests.get(c.req.param("id"));
    const source = c.req.query("source");
    const repo = quest?.repo_id ? engine.store.repos.get(quest.repo_id) : undefined;
    if (!repo || !quest || !source || source.length > 4096 || !referencesImage(quest.prompt, source)) {
      return c.json({ error: "image unavailable" }, 404);
    }
    const image = await readImage({ source, repoPath: repo.path, signal: c.req.raw.signal, token: engine.secrets.get("GITHUB_TOKEN") });
    if (!image) return c.json({ error: "image unavailable" }, 404);
    return c.newResponse(image.body, { headers: image.headers });
  });
}
