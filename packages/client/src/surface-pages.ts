import { surfaceOperation as op } from "./surface-contract.js";

export const pageSurface = {
  quest_summary_page: op("GET", "/api/quest-summaries", "R"),
  quest_identity_resolve: op("GET", "/api/quest-identities/:prefix", "R"),
  quest_transcript_page: op("GET", "/api/quests/:id/transcript-page", "R"),
} as const;
