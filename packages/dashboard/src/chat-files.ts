export const CHAT_FILE_LIMITS = { count: 8, bytes: 10 * 1024 * 1024, total: 20 * 1024 * 1024 };

const PREVIEW_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const CHUNK = 0x8000;

export interface PendingFile {
  id: string;
  file: File;
  preview: string | null;
}

export interface ChatUpload {
  name: string;
  mime: string;
  data: string;
}

export interface AddResult {
  files: PendingFile[];
  error: string | null;
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

export function previewable(type: string): boolean {
  return PREVIEW_TYPES.has(type);
}

function rejection(file: File, kept: PendingFile[]): string | null {
  if (kept.length >= CHAT_FILE_LIMITS.count) return `Attach at most ${CHAT_FILE_LIMITS.count} files per message.`;
  if (file.size > CHAT_FILE_LIMITS.bytes) return `${file.name} is larger than ${formatSize(CHAT_FILE_LIMITS.bytes)}.`;
  const total = kept.reduce((sum, item) => sum + item.file.size, file.size);
  if (total > CHAT_FILE_LIMITS.total) return `Attached files may total at most ${formatSize(CHAT_FILE_LIMITS.total)}.`;
  return null;
}

export function addFiles(current: PendingFile[], incoming: File[], pending: (file: File) => PendingFile): AddResult {
  const files = [...current];
  let error: string | null = null;
  for (const file of incoming) {
    const problem = rejection(file, files);
    if (problem === null) files.push(pending(file));
    else error ??= problem;
  }
  return { files, error };
}

export function base64Of(bytes: Uint8Array): string {
  let binary = "";
  for (let start = 0; start < bytes.length; start += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(start, start + CHUNK));
  }
  return btoa(binary);
}

export async function encodeFiles(files: File[]): Promise<ChatUpload[]> {
  return Promise.all(
    files.map(async (file) => ({
      name: file.name === "" ? "file" : file.name,
      mime: file.type === "" ? "application/octet-stream" : file.type,
      data: base64Of(new Uint8Array(await file.arrayBuffer())),
    })),
  );
}

export function transferFiles(transfer: { files: ArrayLike<File> } | null): File[] {
  return transfer === null ? [] : Array.from(transfer.files);
}

export function carriesFiles(transfer: { types: ArrayLike<string> } | null): boolean {
  return transfer !== null && Array.from(transfer.types).includes("Files");
}

export function chatFileUrl(chatId: string, fileId: string): string {
  return `/api/chats/${encodeURIComponent(chatId)}/files/${encodeURIComponent(fileId)}`;
}
