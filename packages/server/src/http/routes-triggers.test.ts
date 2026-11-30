import { expect, test } from "bun:test";
import { setup } from "../app/test-support.js";

interface Compiled {
  items: { id: string; origin: string; owner: string | null; when: string[] }[];
  waits: number;
}

const files = {
  "triggers/notify.yaml": "when: custom.seen\nthen:\n  uses: pipeline.start\n  with:\n    pipeline: simple\n",
  "triggers/off.yaml": "when: custom.off\nenabled: false\nthen:\n  uses: pipeline.start\n  with:\n    pipeline: simple\n",
  "cron/nightly.yaml": "schedule: every 2h\nthen:\n  uses: pipeline.start\n  with:\n    pipeline: simple\n",
  "webhooks/gh.yaml": "then:\n  - uses: pipeline.start\n    with:\n      pipeline: simple\n",
  "webhooks/quiet.yaml": "deliverOnly: true\nthen: []\n",
};

test("lists compiled triggers with origin and owner and hides waits", async () => {
  const { engine, app } = setup({}, undefined, files);
  try {
    engine.reloadAll();
    engine.store.quests.insert({ id: "q1", repoId: null, title: "t", prompt: "p", pipeline: "simple", at: 1 });
    const binding = engine.store.waits.create({ questId: "q1", stepId: "w", cursor: 0, watch: {} });
    const base = engine.store.triggers.get("notify");
    if (base === undefined) throw new Error("missing notify trigger");
    engine.store.triggers.insert({ ...base, id: `wait:${binding.token}:0`, source: `wait:${binding.token}`, waitToken: binding.token });
    const res = await app.request("/api/compiled-triggers");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Compiled;
    const byId = new Map(body.items.map((item) => [item.id, item]));
    expect(byId.get("notify")).toMatchObject({ origin: "managed", owner: null, when: ["custom.seen"], action: { uses: "pipeline.start" } });
    expect(byId.get("cron:nightly")).toMatchObject({ origin: "cron", owner: "nightly", when: ["cron.nightly"] });
    expect(byId.get("webhook:gh")).toMatchObject({ origin: "webhook", owner: "gh" });
    expect(byId.get("webhook:gh:0")).toMatchObject({ origin: "webhook", owner: "gh", when: ["hook.gh.ready"] });
    expect(byId.has("off")).toBe(false);
    expect([...byId.keys()].some((id) => id.includes("quiet"))).toBe(false);
    expect([...byId.keys()].some((id) => id.startsWith("wait:"))).toBe(false);
    expect(body.waits).toBe(1);
  } finally {
    engine.close();
  }
});

test("serves channel targets with the local channel first", async () => {
  const { engine, app } = setup();
  try {
    const res = await app.request("/api/channel-targets");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { id: string; kind: string }[] };
    expect(body.items[0]).toMatchObject({ id: "local", kind: "local" });
  } finally {
    engine.close();
  }
});
