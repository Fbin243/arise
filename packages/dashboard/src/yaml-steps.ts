import { type CST, isAlias, isMap, isSeq, parseDocument } from "yaml";

export interface StepSource {
  id: string;
  text: string;
}

interface ItemRange {
  start: number;
  end: number;
}

type StepResult<T> = { value: T } | { problem: string };

const invalidYaml = "The draft must be valid YAML with a top-level steps sequence.";
const invalidEdit = "Enter valid YAML for exactly one step with a unique, non-empty id.";

function stepId(item: unknown) {
  if (!isMap(item)) return null;
  const id: unknown = item.get("id");
  return typeof id === "string" && id.trim() !== "" ? id : null;
}

function sequenceOf(raw: string) {
  const doc = parseDocument(raw, { keepSourceTokens: true });
  const root = doc.contents;
  if (doc.errors.length > 0 || !isMap(root)) return null;
  const steps = root.get("steps", true);
  if (!isSeq(steps)) return null;
  const token = steps.srcToken;
  if (token?.type !== "block-seq" && token?.type !== "flow-collection") return null;
  return {
    steps,
    token,
    indent: root.srcToken?.type === "block-map" ? root.srcToken.indent : 0,
    ids: steps.items.map((item) => stepId(isAlias(item) ? item.resolve(doc) : item)),
  };
}

type Sequence = NonNullable<ReturnType<typeof sequenceOf>>;

function blockEnd(raw: string, range: [number, number, number]) {
  if (raw[range[1] - 1] === "\n") return range[1];
  const tail = /^[ \t]*(?:#[^\r\n]*)?(?:\r?\n|$)/.exec(raw.slice(range[1], range[2]))?.[0] ?? "";
  return range[1] + tail.length;
}

function itemRange(raw: string, { steps, token }: Sequence, index: number): ItemRange | null {
  const item = steps.items[index];
  if (!isMap(item) || item.range == null) return null;
  const before = token.items[index]?.start;
  if (token.type === "flow-collection") {
    const property = before?.find((part) => part.type === "anchor" || part.type === "tag");
    return { start: property?.offset ?? item.range[0], end: item.range[1] };
  }
  const dash = before?.find((part) => part.type === "seq-item-ind");
  if (dash === undefined) return null;
  return { start: dash.offset - dash.indent, end: blockEnd(raw, item.range) };
}

interface Target {
  sequence: Sequence;
  index: number;
  range: ItemRange;
  text: string;
}

function target(raw: string, id: string): StepResult<Target> {
  const sequence = sequenceOf(raw);
  if (sequence === null) return { problem: invalidYaml };
  const index = sequence.ids.indexOf(id);
  if (index < 0) return { problem: `Step ${id} is missing from the draft.` };
  if (index !== sequence.ids.lastIndexOf(id)) return { problem: `Step ${id} is ambiguous in the draft.` };
  const range = itemRange(raw, sequence, index);
  if (range === null) return { problem: `Step ${id} has no editable YAML item. Use the full YAML editor.` };
  return { value: { sequence, index, range, text: raw.slice(range.start, range.end) } };
}

const normalized = (text: string) => text.replaceAll("\r\n", "\n");

export function readStep(raw: string, id: string): StepResult<StepSource> {
  const found = target(raw, id);
  if ("problem" in found) return found;
  return { value: { id, text: normalized(found.value.text) } };
}

function replacementText(original: string, replacement: string) {
  const text = normalized(replacement);
  const eol = original.endsWith("\n") && !text.endsWith("\n") ? "\n" : "";
  const next = text + eol;
  return original.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next;
}

function validReplacement(raw: string, found: Target, length: number) {
  const sequence = sequenceOf(raw);
  if (sequence === null || sequence.ids.length !== found.sequence.ids.length) return false;
  const id = sequence.ids[found.index];
  if (id === undefined || id === null || sequence.ids.indexOf(id) !== sequence.ids.lastIndexOf(id)) return false;
  const range = itemRange(raw, sequence, found.index);
  return range?.start === found.range.start && range.end === range.start + length;
}

function splice(raw: string, range: ItemRange, text: string) {
  return raw.slice(0, range.start) + text + raw.slice(range.end);
}

function commaAt(item: CST.CollectionItem | undefined) {
  return item?.start.find((part) => part.type === "comma")?.offset;
}

function removeItem(raw: string, { sequence: { token, ids, indent }, range, index, text }: Target) {
  if (token.type === "block-seq") {
    if (ids.length > 1) return splice(raw, range, "");
    const listIndent = Math.max(indent + 1, token.indent);
    const ending = /\r?\n$/.exec(text)?.[0] ?? "";
    return splice(raw, range, `${" ".repeat(listIndent)}[]${ending}`);
  }
  const withoutItem = splice(raw, range, "");
  const comma = commaAt(token.items[index === 0 ? 1 : index]);
  if (comma === undefined) return withoutItem;
  const at = comma < range.start ? comma : comma - (range.end - range.start);
  return splice(withoutItem, { start: at, end: at + 1 }, "");
}

export function updateStep(raw: string, source: StepSource, replacement: string | null): StepResult<string> {
  const found = target(raw, source.id);
  if ("problem" in found) return found;
  const item = found.value;
  if (normalized(item.text) !== source.text) return { problem: `Step ${source.id} changed in the draft. Close and reopen the step action.` };
  if (replacement === null) return { value: removeItem(raw, item) };
  if (normalized(replacement) === source.text) return { value: raw };
  const text = replacementText(item.text, replacement);
  const next = splice(raw, item.range, text);
  return validReplacement(next, item, text.length) ? { value: next } : { problem: invalidEdit };
}
