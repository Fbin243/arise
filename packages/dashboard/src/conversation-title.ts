export function conversationTitle(prompt: string): string {
  const intent = prompt.trim().replace(/^[#>*\s]+/, "")
    .replace(/^(?:(?:hi|hello|hey|chào|xin chào)[,!.:\s]+)?(?:(?:please|can you|could you|help me|hãy|giúp tôi|giúp mình|bạn có thể)\s+)+/iu, "")
    .split(/[\n.!?]|\s+(?:because|vì|bởi vì)\s+/iu)[0]?.trim() ?? "";
  if (!intent) return "New conversation";
  const words = intent.split(/\s+/);
  let title = "";
  for (const word of words.slice(0, 9)) {
    if (title && title.length + word.length + 1 > 52) break;
    title += `${title ? " " : ""}${word}`;
  }
  return title.length < intent.length || title.length > 52 ? `${title.slice(0, 52)}…` : title;
}
