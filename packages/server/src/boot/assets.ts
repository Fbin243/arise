export type RuntimeKind = "source" | "compiled";

const COMPILED_PREFIX = "/$bunfs";

export function runtimeKind(main: string = Bun.main): RuntimeKind {
  return main.startsWith(COMPILED_PREFIX) ? "compiled" : "source";
}

export function daemonRestartArgv(kind: RuntimeKind, execPath: string, argv: readonly string[]): string[] {
  if (kind === "compiled") return [execPath, "daemon"];
  return [execPath, ...argv.slice(1)];
}
