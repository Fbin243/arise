import { unwrap } from "@arise/client";
import { http, type TranscriptSession } from "./api";

export function transcriptReader(id: string) {
  let previous: { sessions: TranscriptSession[] } | undefined;
  let tag: string | null = null;
  return async () => {
    const response = await http().api.quests[":id"].transcript.$get(
      { param: { id } },
      { headers: tag && previous ? { "If-None-Match": tag } : {} },
    );
    if (Number(response.status) === 304 && previous) return previous;
    const next = await unwrap(response);
    tag = response.headers.get("etag");
    previous = next;
    return next;
  };
}

export function chatTranscriptReader(id: string) {
  let previous: { sessions: TranscriptSession[] } | undefined;
  let tag: string | null = null;
  return async () => {
    const response = await http().api.chats[":id"].transcript.$get(
      { param: { id } },
      { headers: tag && previous ? { "If-None-Match": tag } : {} },
    );
    if (Number(response.status) === 304 && previous) return previous;
    const next = await unwrap(response);
    tag = response.headers.get("etag");
    previous = next;
    return next;
  };
}
