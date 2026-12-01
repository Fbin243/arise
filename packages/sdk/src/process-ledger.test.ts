import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openProcessLedger, publishProcessRecord } from "./process-ledger.js";

const owner = { pid: 101, startId: "owner", groupId: 100 };
const child = { pid: 202, startId: "child", groupId: 202 };

function directory(): string {
  return realpathSync(mkdtempSync(join(tmpdir(), "arise-ledger-")));
}

test("durably stores only identities in a private directory and removes an exact record", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(join(root, "ledger"), true);
    const entry = ledger.register(owner, child);
    expect(ledger.read()).toEqual([entry]);
    expect(lstatSync(ledger.root).mode & 0o777).toBe(0o700);
    const path = join(ledger.root, `${entry.id}.json`);
    expect(lstatSync(path).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(readFileSync(path, "utf8"))).sort()).toEqual(["createdAt", "id", "owner", "process", "version"]);
    ledger.remove(entry);
    expect(ledger.read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects unsafe directory modes, symlinks and non-leader registrations", () => {
  const root = directory();
  try {
    chmodSync(root, 0o755);
    expect(() => openProcessLedger(root)).toThrow("unsafe");
    chmodSync(root, 0o700);
    symlinkSync(root, join(root, "link"));
    expect(() => openProcessLedger(join(root, "link"))).toThrow("unsafe");
    const ledger = openProcessLedger(join(root, "ledger"), true);
    expect(() => ledger.register(owner, { ...child, groupId: 999 })).toThrow("lead");
    expect(readdirSync(ledger.root)).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("corruption, unknown versions and unsafe entries fail closed without rewriting", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(root);
    const entry = ledger.register(owner, child);
    const path = join(root, `${entry.id}.json`);
    for (const content of ["{", JSON.stringify({ ...entry, version: 2 }), JSON.stringify({ ...entry, extra: true })]) {
      writeFileSync(path, content);
      expect(() => ledger.read()).toThrow();
      expect(readFileSync(path, "utf8")).toBe(content);
    }
    writeFileSync(path, JSON.stringify(entry));
    chmodSync(path, 0o644);
    expect(() => ledger.read()).toThrow("unsafe");
    chmodSync(path, 0o600);
    expect(() => ledger.remove({ ...entry, createdAt: entry.createdAt + 1 })).toThrow("changed");
    expect(ledger.read()).toEqual([entry]);
    writeFileSync(join(root, "unknown"), "untouched");
    expect(() => ledger.read()).toThrow("unknown");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects hard-linked, oversized and identity-mismatched records", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(root);
    const entry = ledger.register(owner, child);
    const path = join(root, `${entry.id}.json`);
    const alias = join(root, "alias");
    linkSync(path, alias);
    expect(() => ledger.read()).toThrow();
    unlinkSync(alias);
    writeFileSync(path, " ".repeat(4097));
    expect(() => ledger.read()).toThrow("unsafe");
    writeFileSync(path, JSON.stringify({ ...entry, process: { ...child, groupId: 999 } }));
    expect(() => ledger.read()).toThrow("identity mismatch");
    writeFileSync(path, JSON.stringify({ ...entry, id: "e16b4412-fc18-47c5-b118-a2534b00407f" }));
    expect(() => ledger.read()).toThrow("identity mismatch");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("pins the directory identity and refuses a replacement at the same path", () => {
  const root = directory();
  try {
    const path = join(root, "ledger");
    const ledger = openProcessLedger(path, true);
    const entry = ledger.register(owner, child);
    renameSync(path, join(root, "original"));
    openProcessLedger(path, true);
    expect(() => ledger.read()).toThrow("directory changed");
    expect(() => ledger.register(owner, child)).toThrow("directory changed");
    expect(() => ledger.remove(entry)).toThrow("directory changed");
    expect(openProcessLedger(join(root, "original")).read()).toEqual([entry]);
    expect(openProcessLedger(path).read()).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("publication hides partial contents and cleans up failed writes", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(root);
    const first = ledger.register(owner, child);
    const next = { ...first, id: randomUUID() };
    publishProcessRecord(root, next, (fd, data) => {
      writeSync(fd, data.slice(0, 1));
      expect(ledger.read()).toEqual([first]);
      writeSync(fd, data.slice(1));
    });
    expect(ledger.read()).toHaveLength(2);
    const interrupted = { ...first, id: randomUUID() };
    expect(() =>
      publishProcessRecord(root, interrupted, (fd) => {
        writeSync(fd, "{");
        expect(ledger.read()).toHaveLength(2);
        throw new Error("interrupted write");
      }),
    ).toThrow("interrupted write");
    expect(readdirSync(root).sort()).toEqual([`${first.id}.json`, `${next.id}.json`].sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a writer killed during publication leaves only unpublished staging, not a corrupt record", async () => {
  const root = directory();
  const ledger = openProcessLedger(root);
  const first = ledger.register(owner, child);
  const entry = { ...first, id: randomUUID() };
  const source = `
    import { writeSync } from "node:fs";
    import { publishProcessRecord } from ${JSON.stringify(join(import.meta.dir, "process-ledger.ts"))};
    publishProcessRecord(${JSON.stringify(root)}, ${JSON.stringify(entry)}, (fd) => {
      writeSync(fd, "{");
      writeSync(1, "staged");
      process.kill(process.pid, "SIGSTOP");
      throw new Error("writer resumed unexpectedly");
    });
  `;
  const writer = Bun.spawn([process.execPath, "-e", source], { stdout: "pipe", stderr: "pipe" });
  try {
    const chunk = await writer.stdout.getReader().read();
    expect(new TextDecoder().decode(chunk.value)).toBe("staged");
    expect(ledger.read()).toEqual([first]);
    writer.kill("SIGKILL");
    await writer.exited;
    expect(readFileSync(join(root, `.${entry.id}.pending`), "utf8")).toBe("{");
    expect(ledger.read()).toEqual([first]);
    const subsequent = ledger.register(owner, child);
    ledger.remove(subsequent);
    expect(ledger.read()).toEqual([first]);
  } finally {
    writer.kill("SIGKILL");
    await writer.exited;
    rmSync(root, { recursive: true, force: true });
  }
}, 15000);

test("concurrent readers, publishers and removers never observe partial or missing records as corruption", async () => {
  const root = directory();
  const ledger = openProcessLedger(root);
  const source = `
    import { openProcessLedger } from ${JSON.stringify(join(import.meta.dir, "process-ledger.ts"))};
    const ledger = openProcessLedger(${JSON.stringify(root)});
    for (let i = 0; i < 75; i++) {
      const entry = ledger.register(${JSON.stringify(owner)}, ${JSON.stringify(child)});
      ledger.read();
      ledger.remove(entry);
      ledger.remove(entry);
    }
  `;
  const writers = Array.from({ length: 3 }, () => Bun.spawn([process.execPath, "-e", source], { stdout: "ignore", stderr: "pipe" }));
  let done = false;
  const results = Promise.all(
    writers.map(async (writer) => ({ code: await writer.exited, error: await new Response(writer.stderr).text() })),
  );
  const completed = results.finally(() => {
    done = true;
  });
  try {
    let reads = 0;
    while (!done) {
      ledger.read();
      reads++;
      await Bun.sleep(0);
    }
    expect(reads).toBeGreaterThan(0);
    expect(await completed).toEqual(Array.from({ length: 3 }, () => ({ code: 0, error: "" })));
    expect(ledger.read()).toEqual([]);
    expect(readdirSync(root)).toEqual([]);
  } finally {
    for (const writer of writers) writer.kill("SIGKILL");
    await completed;
    rmSync(root, { recursive: true, force: true });
  }
}, 20000);

test("staging paths must remain private regular files and unknown names still fail closed", () => {
  const root = directory();
  try {
    const ledger = openProcessLedger(root);
    const entry = ledger.register(owner, child);
    const pending = join(root, `.${randomUUID()}.pending`);
    symlinkSync(join(root, `${entry.id}.json`), pending);
    expect(() => ledger.read()).toThrow("unsafe");
    unlinkSync(pending);
    writeFileSync(pending, "{", { mode: 0o644 });
    expect(() => ledger.read()).toThrow("unsafe");
    chmodSync(pending, 0o600);
    expect(ledger.read()).toEqual([entry]);
    writeFileSync(join(root, ".unknown.pending"), "{", { mode: 0o600 });
    expect(() => ledger.read()).toThrow("unknown");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
