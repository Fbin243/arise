import type { ChatMessage } from "../api";
import { chatFileUrl, formatSize, previewable } from "../chat-files";
import { hint } from "../ui";
import { Icon } from "./Icon";

export function MessageFiles({ chatId, files }: { chatId: string; files: ChatMessage["files"] }) {
  if (files.length === 0) return null;
  return <ul aria-label="Attached files" className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">
    {files.map((file) => {
      const url = chatFileUrl(chatId, file.id);
      return <li key={file.id} className="max-w-full min-w-0">
        {previewable(file.mime)
          ? <a href={url} target="_blank" rel="noreferrer" title={file.name} className="block">
              <img src={url} alt={file.name} loading="lazy" className="max-h-40 max-w-56 rounded-md border border-line object-contain" />
            </a>
          : <a href={url} download={file.name} title={file.name}
              className="flex max-w-56 items-center gap-2 rounded-md border border-line bg-panel-2 px-2 py-1 text-xs text-fg no-underline hover:border-accent">
              <Icon name="file" className="text-muted" />
              <span className="min-w-0 truncate">{file.name}</span>
              <span className={hint}>{formatSize(file.size)}</span>
            </a>}
      </li>;
    })}
  </ul>;
}
