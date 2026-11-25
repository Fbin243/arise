import { describe, expect, it } from "bun:test";
import { type PullsApi, mergePull, openPull } from "./pulls.js";

const slug = { owner: "o", repo: "r" };

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`http ${status}`);
  }
}

function fake(init: { merged?: boolean; open?: { number: number; html_url: string }[]; mergeError?: Error } = {}) {
  const state = { merged: init.merged ?? false, open: init.open ?? [], merges: 0, creates: 0, gets: 0 };
  const api: PullsApi = {
    get: async () => {
      state.gets += 1;
      return { data: { merged: state.merged } };
    },
    merge: async () => {
      state.merges += 1;
      if (init.mergeError) throw init.mergeError;
      state.merged = true;
      return {};
    },
    list: async () => ({ data: state.open }),
    create: async () => {
      state.creates += 1;
      const made = { number: 7, html_url: "https://example.test/pull/7" };
      state.open = [made];
      return { data: made };
    },
  };
  return { api, state };
}

describe("mergePull", () => {
  it("merges an open pull request once", async () => {
    const { api, state } = fake();
    await mergePull(api, slug, 1);
    expect(state.merges).toBe(1);
    expect(state.merged).toBe(true);
  });

  it("does not merge again when re-run after success", async () => {
    const { api, state } = fake();
    await mergePull(api, slug, 1);
    await mergePull(api, slug, 1);
    expect(state.merges).toBe(1);
  });

  it("skips the merge call for an already merged pull request", async () => {
    const { api, state } = fake({ merged: true });
    await mergePull(api, slug, 1);
    expect(state.merges).toBe(0);
  });

  it("treats a 405 or 409 as success when the pull request turns out to be merged", async () => {
    for (const status of [405, 409]) {
      const { api, state } = fake({ mergeError: new HttpError(status) });
      const merge = api.merge;
      api.merge = async (a) => {
        state.merged = true;
        return merge(a);
      };
      await mergePull(api, slug, 1);
      expect(state.merges).toBe(1);
    }
  });

  it("rethrows a 405 when the pull request is still open", async () => {
    const { api } = fake({ mergeError: new HttpError(405) });
    await expect(mergePull(api, slug, 1)).rejects.toThrow("http 405");
  });

  it("rethrows errors without a conflict status", async () => {
    const { api, state } = fake({ mergeError: new HttpError(500) });
    await expect(mergePull(api, slug, 1)).rejects.toThrow("http 500");
    expect(state.gets).toBe(1);
    const plain = fake({ mergeError: new Error("boom") });
    await expect(mergePull(plain.api, slug, 1)).rejects.toThrow("boom");
  });
});

describe("openPull", () => {
  const pr = { branch: "arise/x", base: "main", title: "t", body: "b" };

  it("creates a pull request when none is open", async () => {
    const { api, state } = fake();
    expect(await openPull(api, slug, pr)).toEqual({ number: 7, url: "https://example.test/pull/7" });
    expect(state.creates).toBe(1);
  });

  it("returns the open pull request instead of creating a second one", async () => {
    const { api, state } = fake({ open: [{ number: 3, html_url: "https://example.test/pull/3" }] });
    expect(await openPull(api, slug, pr)).toEqual({ number: 3, url: "https://example.test/pull/3" });
    expect(state.creates).toBe(0);
  });

  it("is idempotent across repeated runs", async () => {
    const { api, state } = fake();
    const first = await openPull(api, slug, pr);
    const second = await openPull(api, slug, pr);
    expect(second).toEqual(first);
    expect(state.creates).toBe(1);
  });
});
