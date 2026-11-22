import { describe, expect, it } from "bun:test";
import { ChangeBroadcaster } from "../infra/cdc.js";
import { ActivityHub } from "../infra/activity.js";
import { announceUrl, createClientParts, createPublicUrl } from "./client-parts.js";
import { setup } from "./test-support.js";

function parts() {
  const s = setup();
  const url = createPublicUrl();
  const cdc = new ChangeBroadcaster(s.engine.store);
  const activity = new ActivityHub();
  return { ...s, url, cdc, activity, parts: createClientParts({ app: s.engine, activity, cdc, url }) };
}

describe("client parts", () => {
  it("control creates quests and reader lists and gets them", async () => {
    const { parts: p, engine } = parts();
    const id = await p.control.create("build it", { repo: "proj", pipeline: "simple" });
    expect(engine.store.quests.get(id)?.prompt).toBe("build it");
    const listed = await p.reader.list();
    expect(listed.map((q) => q.id)).toContain(id);
    expect((await p.reader.get(id))?.title).toBeDefined();
    expect(await p.reader.get("missing")).toBeUndefined();
    expect((await p.reader.repos()).map((r) => r.name)).toEqual(["proj"]);
    await p.control.stop(id, "done");
    expect(engine.store.quests.get(id)?.terminated).toBeGreaterThan(0);
  });

  it("events emit, subscribe, annotate and notify", async () => {
    const { parts: p, engine, fake } = parts();
    const seen: string[] = [];
    const off = p.events.onEvent("custom.ping", (e) => seen.push(e.name));
    expect(p.events.emit("custom.ping", { a: 1 }, { key: "k1" })).toBe(true);
    off();
    expect(seen).toEqual(["custom.ping"]);
    const id = await p.control.create("x", { repo: "proj", pipeline: "simple" });
    p.events.annotate(id, "note", "hello");
    expect(engine.store.questEvents.list(id).some((e) => e.kind === "note")).toBe(true);
    await p.events.notify({ questId: id, kind: "info", title: "t", text: "body" });
    expect(fake.channel).toBeDefined();
  });

  it("feed relays quest changes, activity, repo additions and the public url", async () => {
    const { parts: p, engine, cdc, activity, url, repo } = parts();
    const changes: string[][] = [];
    const lines: string[] = [];
    const repos: string[] = [];
    const urls: string[] = [];
    const offs = [
      p.feed.onQuestChange((ids) => changes.push(ids)),
      p.feed.onActivity((line) => lines.push(line.text)),
      p.feed.onRepoAdded((r) => repos.push(r.name)),
      p.feed.onPublicUrl((u) => urls.push(u)),
    ];
    const id = await p.control.create("go", { repo: "proj", pipeline: "simple" });
    cdc.tick();
    expect(changes.flat()).toContain(id);
    activity.push({ questId: id, agent: "a", kind: "text", text: "hi", ts: 1 });
    expect(lines).toEqual(["hi"]);
    expect(await engine.connectRepo(repo)).toBeDefined();
    expect(repos).toEqual(["proj"]);
    expect(p.feed.publicUrl()).toBeUndefined();
    announceUrl(url, "https://x.test");
    expect(urls).toEqual(["https://x.test"]);
    expect(p.feed.publicUrl()).toBe("https://x.test");
    for (const off of offs) off();
  });
});
