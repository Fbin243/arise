import { useMemo } from "react";

const previewLines = 50;
const fullLines = 2 * previewLines;

function breakStart(text: string, lf: number): number {
  return text[lf - 1] === "\r" ? lf - 1 : lf;
}

export function useLinePreview(text: string) {
  return useMemo(() => {
    let lf = -1;
    let head = 0;
    for (let line = 1; line <= fullLines; line++) {
      lf = text.indexOf("\n", lf + 1);
      if (lf === -1 || lf === text.length - 1) return;
      if (line === previewLines) head = lf;
    }
    return { headEnd: head + 1, headLimit: breakStart(text, head) };
  }, [text]);
}

export function useLinePreviewTail(text: string, collapsed: boolean): number {
  return useMemo(() => {
    if (!collapsed) return text.length;
    let lf = text.endsWith("\n") ? text.length - 1 : text.length;
    for (let line = 0; line < previewLines; line++) {
      lf = text.lastIndexOf("\n", lf - 1);
    }
    return breakStart(text, lf);
  }, [text, collapsed]);
}
