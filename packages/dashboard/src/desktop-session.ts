export function desktopSession(): { reconnect(): Promise<void> } | null {
  const value: unknown = Reflect.get(window, "__ARISE_SESSION__");
  if (typeof value !== "object" || value === null || !("reconnect" in value) || typeof value.reconnect !== "function") return null;
  const reconnect = value.reconnect.bind(value);
  return { reconnect: async () => { await reconnect(); } };
}
