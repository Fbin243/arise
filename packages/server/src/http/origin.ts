export function isAllowedOrigin(origin: string | undefined, allowed: string[], authenticated = false): boolean {
  if (!origin) return authenticated;
  return allowed.includes(origin);
}

export function defaultOrigins(port: number, extra: string[] = []): string[] {
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, "http://127.0.0.1:5173", "http://localhost:5173", ...extra];
}
