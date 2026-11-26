export function diagnosticText(message: string): { heading?: string; items?: string[]; text: string } {
  const lines = message.trim().split(/\r?\n/);
  const first = lines[0] ?? "";
  if (/^\d+ problems?:$/i.test(first) && lines.length > 1) {
    return { heading: first, items: lines.slice(1).filter((line) => line.trim()).map((line) => line.replace(/^\s*[-•]\s*/, "")), text: message };
  }
  if (/^\s*[{[]/.test(message)) {
    try {
      const value: unknown = JSON.parse(message);
      return { text: JSON.stringify(value, null, 2) };
    } catch {
      return { text: message };
    }
  }
  return { text: message };
}
