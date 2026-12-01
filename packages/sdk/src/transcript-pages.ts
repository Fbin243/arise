export interface TranscriptPageInput {
  questId: string;
  sessionId: string;
  limit: number;
  maxBytes: number;
  cursor?: string | undefined;
  signal: AbortSignal;
}

export interface TranscriptPageMessage {
  id: string;
  type: string;
  created: number;
  text: string;
  truncated: boolean;
}

export interface TranscriptPage {
  sessionId: string;
  messages: TranscriptPageMessage[];
  nextCursor: string | null;
  truncated: boolean;
  completeness: "complete" | "more";
  consistency: "live";
  upstreamStorageBound: "unknown";
  upstreamBounded: "contract-only";
  clientVersion: string;
  serverVersionPolicy: string;
  serverCompatibility: "unverified";
  privacy: "text-only-redacted";
}

export type TranscriptPageErrorCode =
  | "transcript_page_unsupported"
  | "transcript_page_invalid_cursor"
  | "transcript_page_too_large"
  | "transcript_page_cancelled"
  | "transcript_page_upstream_error";

export type TranscriptPageResult =
  | { ok: true; page: TranscriptPage }
  | { ok: false; code: TranscriptPageErrorCode; error: string; actionNeeded?: string };

export interface TranscriptPagesPort {
  transcriptPage(input: TranscriptPageInput): Promise<TranscriptPageResult>;
}
