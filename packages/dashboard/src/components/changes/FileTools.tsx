import { useMutation } from "@tanstack/react-query";
import { problemsOf } from "../../api";
import { button, errorText, iconButton } from "../../ui";
import { workdirApi } from "../../workdir-api";
import { ActionLabel } from "../Icon";

export function FileTools({ id, path, range, readOnly, vcs }: { id: string; path: string; range?: string | undefined; readOnly: boolean; vcs: boolean }) {
  const patch = useMutation({
    mutationFn: () => workdirApi.patch(id, path, range),
    onSuccess: ({ text }) => {
      const url = URL.createObjectURL(new Blob([text], { type: "text/x-diff" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `${path.split("/").at(-1) ?? "changes"}.patch`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const editor = useMutation({ mutationFn: () => workdirApi.editor(id, path) });
  const error = patch.error ?? editor.error;
  return (
    <>
      {vcs && <button type="button" className={iconButton} disabled={patch.isPending} onClick={() => patch.mutate()}><ActionLabel icon="download" label="Download patch" /></button>}
      {!readOnly && <button type="button" className={iconButton} disabled={editor.isPending} onClick={() => editor.mutate()}><ActionLabel icon="external" label="Open in VS Code" /></button>}
      {editor.data && <a href={editor.data.uri} className={button}>Launch VS Code on this device</a>}
      {error && <span className={errorText}>{problemsOf(error).join("\n")}</span>}
    </>
  );
}
