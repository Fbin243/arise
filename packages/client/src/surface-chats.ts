import { surfaceOperation as op } from "./surface-contract.js";

export const chatSurface = {
  chat_list: op("GET", "/api/chats", "R"),
  chat_create: op("POST", "/api/chats", "X"),
  chat_get: op("GET", "/api/chats/:id", "R"),
  chat_mark: op("PATCH", "/api/chats/:id", "W"),
  chat_send: op("POST", "/api/chats/:id/messages", "X"),
  chat_interrupt: op("POST", "/api/chats/:id/interrupt", "W"),
  chat_stop: op("POST", "/api/chats/:id/stop", "W"),
  chat_delete: op("DELETE", "/api/chats/:id", "D"),
  chat_transcript: op("GET", "/api/chats/:id/transcript", "R"),
} as const;
