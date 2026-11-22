export interface TemplateIssue {
  message: string;
  offset: number;
}

export const TEMPLATE_FIELDS = ["with", "prompt", "facts", "labels", "message", "dedupeKey", "key", "checkpoint", "exhausted"] as const;

const PATH = "[A-Za-z_][A-Za-z0-9_-]*(?:\\.[A-Za-z0-9_-]+)*";
const BODY = new RegExp(`^\\s*${PATH}(?:\\s*\\|\\s*${PATH})*\\s*$`);

function explain(body: string): string {
  if (body.trim() === "") return "an empty template; write a dotted path such as {{ quest.title }}";
  if (/^[#/^>!]/.test(body.trim())) return `"{{${body}}}" looks like a block helper; templates only look up values`;
  if (/[()[\]"'`+*/%?:<>=!,;&]|\s-\s/.test(body)) {
    return `"{{${body}}}" uses an operator, a call or a literal; templates only allow a dotted path with | fallbacks`;
  }
  return `"{{${body}}}" is not a dotted path (letters, digits, _ and -, separated by dots)`;
}

export function templateIssues(text: string): TemplateIssue[] {
  const issues: TemplateIssue[] = [];
  let from = 0;
  while (from < text.length) {
    const open = text.indexOf("{{", from);
    const stray = text.indexOf("}}", from);
    if (stray !== -1 && (open === -1 || stray < open)) {
      issues.push({ message: 'unmatched "}}"', offset: stray });
      from = stray + 2;
      continue;
    }
    if (open === -1) break;
    const close = text.indexOf("}}", open + 2);
    if (close === -1) {
      issues.push({ message: 'unclosed "{{"', offset: open });
      break;
    }
    const body = text.slice(open + 2, close);
    if (body.includes("{{")) issues.push({ message: "templates cannot be nested", offset: open });
    else if (!BODY.test(body)) issues.push({ message: explain(body), offset: open });
    from = close + 2;
  }
  if (/\{%|%\}|\{#/.test(text)) {
    issues.push({ message: "Jinja or Handlebars blocks ({% %}, {# #}) are not supported", offset: Math.max(0, text.search(/\{%|\{#/)) });
  }
  return issues;
}

export function hasTemplate(text: string): boolean {
  return text.includes("{{");
}
