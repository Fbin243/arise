export const CHAT_PAGE = 40;

interface Identified {
  id: number;
}

export interface ChatHistory<M extends Identified> {
  latest: readonly M[] | undefined;
  messages: readonly M[];
  complete: boolean;
  older: number;
}

export function emptyHistory<M extends Identified>(): ChatHistory<M> {
  return { latest: undefined, messages: [], complete: false, older: 0 };
}

export function mergeMessages<M extends Identified>(current: readonly M[], incoming: readonly M[]): readonly M[] {
  if (incoming.length === 0) return current;
  const byId = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) byId.set(message.id, message);
  const merged = [...byId.values()].sort((a, b) => a.id - b.id);
  const same = merged.length === current.length && merged.every((message, index) => message === current[index]);
  return same ? current : merged;
}

export function withLatest<M extends Identified>(history: ChatHistory<M>, latest: readonly M[], size: number): ChatHistory<M> {
  const messages = mergeMessages(history.messages, latest);
  const complete = history.older === 0 ? latest.length < size : history.complete;
  return { latest, messages, complete, older: history.older };
}

export function withOlder<M extends Identified>(history: ChatHistory<M>, page: readonly M[], size: number): ChatHistory<M> {
  return { ...history, messages: mergeMessages(history.messages, page), complete: page.length < size, older: history.older + 1 };
}

export function cursorOf<M extends Identified>(history: ChatHistory<M>): number | undefined {
  return history.complete ? undefined : history.messages[0]?.id;
}
