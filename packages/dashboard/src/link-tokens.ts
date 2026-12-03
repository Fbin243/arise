const candidates = /(?<![\w@/])(?:[a-z][a-z\d+.-]*:\/\/|mailto:)[^\s<>"'`]*|(?<![\w/#!])(?:(?:PR|MR) )?[#!][1-9]\d*(?![\w/-])/gi;

function trimAddress(address: string): string {
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  const balance = new Map<string, number>();
  for (const char of address) balance.set(char, (balance.get(char) ?? 0) + 1);
  let end = address.length;
  while (end > 0) {
    const char = address.charAt(end - 1);
    const opener = pairs[char];
    if (!/[.,;:!?]/.test(char) && (!opener || (balance.get(char) ?? 0) <= (balance.get(opener) ?? 0))) break;
    balance.set(char, (balance.get(char) ?? 0) - 1);
    end--;
  }
  return address.slice(0, end);
}

export interface LinkToken {
  text: string;
  target?: string;
}

export function linkTokens(text: string): LinkToken[] {
  const tokens: LinkToken[] = [];
  let offset = 0;
  for (const match of text.matchAll(candidates)) {
    const target = match[0].includes(":") ? trimAddress(match[0]) : match[0];
    if (match.index > offset) tokens.push({ text: text.slice(offset, match.index) });
    tokens.push({ text: target, target });
    offset = match.index + target.length;
  }
  if (offset < text.length) tokens.push({ text: text.slice(offset) });
  return tokens;
}
