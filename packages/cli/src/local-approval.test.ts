import { expect, test } from "bun:test";
import { PassThrough } from "node:stream";
import { approvalTerminal, approveInTerminal, type ApprovalTerminal } from "./local-approval.js";
import { runOutput } from "./output.js";

const request = { operation: "install", dest: "/fixture/skills", requestHash: "a".repeat(64), files: [{ name: "SKILL.md", hash: "b" }] };

test("local authorization requires the exact normalized operation hash from a trusted terminal", async () => {
  let prompt = "";
  const terminal: ApprovalTerminal = {
    available: true,
    async ask(message) {
      prompt = message;
      return `approve ${request.requestHash}`;
    },
  };
  expect(await approveInTerminal(request, terminal)).toBe(true);
  expect(prompt).toContain(JSON.stringify(request));
  expect(prompt).toContain("exact local operation");
  expect(await approveInTerminal({ ...request, requestHash: "b".repeat(64) }, terminal)).toBe(false);
});

test("JSON, missing terminal and malformed challenges fail closed without asking", async () => {
  let prompts = 0;
  const terminal: ApprovalTerminal = {
    available: true,
    async ask() {
      prompts += 1;
      return "";
    },
  };
  expect(await approveInTerminal(null, terminal)).toBe(false);
  expect(await approveInTerminal({ requestHash: "not-a-hash" }, terminal)).toBe(false);
  expect(await approveInTerminal(request, { ...terminal, available: false })).toBe(false);
  const log = console.log;
  const output: unknown[] = [];
  console.log = (value: unknown) => output.push(value);
  try {
    await runOutput(true, async () => {
      expect(await approveInTerminal(request, terminal)).toBe(false);
    });
    expect(prompts).toBe(0);
    expect(output).toEqual(['{"data":null}']);
  } finally {
    console.log = log;
  }
});

test("terminal cancellation is denial while unexpected I/O failures propagate", async () => {
  expect(
    await approveInTerminal(request, {
      available: true,
      ask: async () => {
        throw new DOMException("Cancelled", "AbortError");
      },
    }),
  ).toBe(false);
  await expect(
    approveInTerminal(request, {
      available: true,
      ask: async () => {
        throw new Error("Terminal unavailable");
      },
    }),
  ).rejects.toThrow("Terminal unavailable");
});

test("private terminal streams collect explicit approval and close only owned streams", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const terminal = approvalTerminal({
    available: true,
    openInput: () => input,
    openOutput: () => output,
  });
  const operation = approveInTerminal(request, terminal);
  queueMicrotask(() => input.write(`approve ${request.requestHash}\n`));
  expect(await operation).toBe(true);
  expect(input.destroyed).toBe(true);
  expect(output.destroyed).toBe(true);
});

test("failure opening terminal output closes the owned input without consuming private stdin", async () => {
  const input = new PassThrough();
  const terminal = approvalTerminal({
    available: true,
    openInput: () => input,
    openOutput: () => {
      throw new Error("fixture output unavailable");
    },
  });
  await expect(approveInTerminal(request, terminal)).rejects.toThrow("fixture output unavailable");
  expect(input.destroyed).toBe(true);
});
