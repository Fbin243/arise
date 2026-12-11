import { type ClipboardEvent, type DragEvent, useEffect, useRef, useState } from "react";
import { addFiles, carriesFiles, formatSize, type PendingFile, previewable, transferFiles } from "../chat-files";
import { hint } from "../ui";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

function pendingOf(file: File): PendingFile {
  return { id: crypto.randomUUID(), file, preview: previewable(file.type) ? URL.createObjectURL(file) : null };
}

function release(files: PendingFile[]) {
  for (const item of files) if (item.preview !== null) URL.revokeObjectURL(item.preview);
}

export function useChatAttachments() {
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const current = useRef(files);
  current.current = files;
  const depth = useRef(0);
  useEffect(() => () => release(current.current), []);
  const add = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const result = addFiles(current.current, incoming, pendingOf);
    current.current = result.files;
    setFiles(result.files);
    setError(result.error);
  };
  const remove = (id: string) => {
    release(current.current.filter((item) => item.id === id));
    current.current = current.current.filter((item) => item.id !== id);
    setFiles(current.current);
    setError(null);
  };
  const clear = (sent: File[]) => {
    release(current.current.filter((item) => sent.includes(item.file)));
    current.current = current.current.filter((item) => !sent.includes(item.file));
    setFiles(current.current);
  };
  const leave = () => {
    depth.current = 0;
    setDragging(false);
  };
  const drop = {
    onDragEnter: (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent) => {
      if (!carriesFiles(event.dataTransfer)) return;
      event.preventDefault();
      leave();
      add(transferFiles(event.dataTransfer));
    },
  };
  const paste = (event: ClipboardEvent) => {
    const pasted = transferFiles(event.clipboardData);
    if (pasted.length === 0) return;
    event.preventDefault();
    add(pasted);
  };
  return { files, error, dragging, add, remove, clear, drop, paste };
}

export function AttachButton({ add, disabled }: { add: (files: File[]) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} type="file" multiple hidden aria-hidden="true" tabIndex={-1} data-chat-file-input=""
      onChange={(event) => { add(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = ""; }} />
    <IconButton icon="attach" label="Attach files" disabled={disabled} className="grid size-8 place-items-center"
      onClick={() => input.current?.click()} />
  </>;
}

export function AttachmentChips({ files, remove }: { files: PendingFile[]; remove: (id: string) => void }) {
  if (files.length === 0) return null;
  return <ul aria-label="Attached files" className="m-0 flex list-none flex-wrap gap-2 p-0">
    {files.map((item) =>
      <li key={item.id} className="flex max-w-56 items-center gap-2 rounded-md border border-line bg-panel-2 py-1 pr-1 pl-1.5 text-xs">
        {item.preview === null
          ? <Icon name="file" className="text-muted" />
          : <img src={item.preview} alt="" className="size-8 rounded object-cover" />}
        <span className="min-w-0 flex-1 truncate" title={item.file.name}>{item.file.name}</span>
        <span className={hint}>{formatSize(item.file.size)}</span>
        <IconButton icon="close" label={`Remove ${item.file.name}`} className="grid size-6 place-items-center" onClick={() => remove(item.id)} />
      </li>)}
  </ul>;
}

export function DropOverlay({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return <div role="status" className="pointer-events-none absolute inset-1 z-20 grid place-items-center rounded-lg border-2 border-dashed border-accent bg-bg/85 text-sm text-accent">
    <span className="flex items-center gap-2"><Icon name="attach" />Drop files to attach</span>
  </div>;
}
