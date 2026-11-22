export function envVar(name: string): string | undefined {
  return process.env[name];
}

export function envSnapshot(): Record<string, string | undefined> {
  return process.env;
}
