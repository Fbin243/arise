---

name: research-chatgpt
description: Research external information through the ChatGPT web interface using chrome-devtools, returning a summary with source links and verbatim quotes.
---

# research-chatgpt

Use for external information gathering when `research.provider` is `chatgpt-web` and a GUI browser session is available.

1. Open https://chatgpt.com in the connected Chrome session and start a new chat.
2. Submit the research question, asking for sources with URLs and verbatim quotes.
3. Wait for the reply to finish streaming, then read the full answer and its cited sources from the page snapshot.
4. Return a summary where every claim carries a source link and a verbatim quote. Mark any claim without a source as `unverified`.
5. If the page is unreachable, requires login, or the answer has no sources, report the failure so the caller can fall back to the Claude web search provider.

Keep each run to one research question. Never paste secrets, tokens, or private repository contents into the chat.
