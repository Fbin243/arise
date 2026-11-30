import type { Registries } from "./load.js";

const CHAINING = /;|&&|\|\||\||`|\$\(/;

export function shellPatternWarnings(agent: string, patterns: readonly string[], unrestricted: boolean): string[] {
  const out: string[] = [];
  if (unrestricted && patterns.length > 0) {
    out.push(`agent ${agent}: permissions.shell is redundant because runtimeOptions.opencode.tools.shell is true`);
  }
  for (const pattern of patterns) {
    if (pattern.trim() === "*") {
      out.push(`agent ${agent}: permissions.shell "*" allows every command; set runtimeOptions.opencode.tools.shell: true if intended`);
    } else if (CHAINING.test(pattern)) {
      out.push(`agent ${agent}: permissions.shell "${pattern}" contains shell operators; prefix matching may let chained commands through`);
    }
  }
  return out;
}

export function shellPermissionWarnings(r: Registries): string[] {
  const out: string[] = toolDeprecationWarnings(r);
  for (const entry of r.agents.values()) {
    if (!entry.enabled) continue;
    const unrestricted = entry.value.runtimeOptions.opencode.tools["shell"] === true;
    out.push(...shellPatternWarnings(entry.id, entry.value.permissions.shell, unrestricted));
  }
  return out;
}

export function toolDeprecationWarnings(r: Registries): string[] {
  const out: string[] = [];
  for (const entry of r.tools.values()) {
    if (!entry.enabled) continue;
    const pattern = [entry.value.command, ...entry.value.args, "*"].join(" ");
    out.push(`tool ${entry.id} is deprecated; use agent permissions.shell: ["${pattern}"]`);
  }
  return out;
}
