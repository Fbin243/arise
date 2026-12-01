interface JsonNode {
  start: number;
  end: number;
  value: unknown;
  properties?: Map<string, JsonNode>;
  trailingComma?: boolean;
}

class ConfigReader {
  private offset = 0;

  constructor(private readonly text: string) {}

  parse(): JsonNode {
    if (this.text.length > 1_048_576) throw new Error("Configuration exceeds the supported preview size");
    const node = this.node(0);
    this.space();
    if (this.offset !== this.text.length) throw new Error("Unsupported configuration syntax");
    return node;
  }

  private space(): void {
    for (;;) {
      const rest = this.text.slice(this.offset);
      const whitespace = /^[ \t\r\n]+/u.exec(rest);
      if (whitespace) {
        this.offset += whitespace[0].length;
        continue;
      }
      if (rest.startsWith("//")) {
        const end = rest.indexOf("\n");
        this.offset += end < 0 ? rest.length : end;
        continue;
      }
      if (!rest.startsWith("/*")) return;
      const end = rest.indexOf("*/", 2);
      if (end < 0) throw new Error("Unterminated configuration comment");
      this.offset += end + 2;
    }
  }

  private string(): string {
    const match = /^"(?:[^"\\]|\\(?:["\\/bfnrt]|u[a-fA-F0-9]{4}))*"/u.exec(this.text.slice(this.offset));
    if (!match) throw new Error("Invalid configuration string");
    this.offset += match[0].length;
    try {
      const value: unknown = JSON.parse(match[0]);
      if (typeof value !== "string") throw new Error("Invalid configuration key");
      return value;
    } catch {
      throw new Error("Invalid configuration string; resolve manually");
    }
  }

  private node(depth: number): JsonNode {
    if (depth > 64) throw new Error("Configuration nesting exceeds the supported limit");
    this.space();
    const start = this.offset;
    const char = this.text[this.offset];
    if (char === "{") return this.object(depth);
    if (char === "[") return this.array(depth);
    let value: unknown;
    if (char === '"') {
      value = this.string();
    } else {
      const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(this.text.slice(this.offset));
      if (!match) throw new Error("Unsupported configuration value");
      this.offset += match[0].length;
      value = JSON.parse(match[0]);
    }
    return { start, end: this.offset, value };
  }

  private delimiter(close: string): boolean {
    this.space();
    if (this.text[this.offset] === close) return false;
    if (this.text[this.offset] !== ",") throw new Error("Invalid configuration delimiter");
    this.offset++;
    this.space();
    return true;
  }

  private object(depth: number): JsonNode {
    const start = this.offset++;
    const properties = new Map<string, JsonNode>();
    let trailingComma = false;
    this.space();
    while (this.text[this.offset] !== "}") {
      const key = this.string();
      if (properties.has(key)) throw new Error("Duplicate configuration keys require manual resolution");
      this.space();
      if (this.text[this.offset++] !== ":") throw new Error("Invalid configuration property");
      properties.set(key, this.node(depth + 1));
      trailingComma = this.delimiter("}");
      if (!trailingComma) break;
    }
    if (this.text[this.offset++] !== "}") throw new Error("Unclosed configuration object");
    return {
      start,
      end: this.offset,
      properties,
      trailingComma,
      value: Object.fromEntries([...properties].map(([key, node]) => [key, node.value])),
    };
  }

  private array(depth: number): JsonNode {
    const start = this.offset++;
    const value: unknown[] = [];
    this.space();
    while (this.text[this.offset] !== "]") {
      value.push(this.node(depth + 1).value);
      if (!this.delimiter("]")) break;
    }
    if (this.text[this.offset++] !== "]") throw new Error("Unclosed configuration array");
    return { start, end: this.offset, value };
  }
}

function objectEntries(node: JsonNode): Map<string, JsonNode> {
  if (!node.properties) throw new Error("MCP configuration containers must be objects; export manually");
  return node.properties;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonical(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function insert(text: string, target: JsonNode, entry: object): string {
  const entries = objectEntries(target);
  const comma = entries.size > 0 && !target.trailingComma ? "," : "";
  const serialized = JSON.stringify(entry, null, 2).slice(1, -1);
  const at = target.end - 1;
  return `${text.slice(0, at)}${comma}${serialized}\n${text.slice(at)}`;
}

export function mergeOpenCodeServer(text: string, server: object): { content: string; changed: boolean } {
  const root = new ConfigReader(text).parse();
  const mcp = objectEntries(root).get("mcp");
  if (!mcp) return { content: insert(text, root, { mcp: { servers: { arise: server } } }), changed: true };
  const mcpEntries = objectEntries(mcp);
  if ([...mcpEntries.keys()].some((key) => key !== "servers" && key !== "timeout"))
    throw new Error("Unverified MCP settings layout; export manually rather than mix configuration versions");
  const servers = mcpEntries.get("servers");
  if (!servers) return { content: insert(text, mcp, { servers: { arise: server } }), changed: true };
  const existing = objectEntries(servers).get("arise");
  if (!existing) return { content: insert(text, servers, { arise: server }), changed: true };
  if (canonical(existing.value) !== canonical(server)) throw new Error("Existing arise MCP server conflicts; resolve manually");
  return { content: text, changed: false };
}
