interface Anchor {
  element: HTMLElement;
  offset: number;
}

export interface TranscriptViewport {
  read(finding: boolean): void;
  update(finding: boolean): void;
  latest(): void;
}

function visibleAnchor(viewport: HTMLElement): Anchor | undefined {
  const bounds = viewport.getBoundingClientRect();
  const hit = viewport.ownerDocument.elementFromPoint?.(bounds.left + 16, bounds.top + 16);
  const element = hit?.closest<HTMLElement>("[data-transcript-anchor]");
  if (!element || !viewport.contains(element)) return undefined;
  return { element, offset: element.getBoundingClientRect().top - bounds.top };
}

export function createTranscriptViewport(viewport: HTMLElement, changed: (following: boolean) => void): TranscriptViewport {
  let following = true;
  let top = viewport.scrollTop;
  let anchor: Anchor | undefined;
  const follow = (value: boolean) => {
    if (following === value) return;
    following = value;
    changed(value);
  };
  const save = () => {
    top = viewport.scrollTop;
    anchor = visibleAnchor(viewport);
  };
  const latest = () => {
    follow(true);
    viewport.scrollTop = Math.max(0, viewport.scrollHeight - viewport.clientHeight);
    save();
  };
  return {
    latest,
    read(finding) {
      follow(!finding && viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop <= 40);
      save();
    },
    update(finding) {
      if (finding) {
        follow(false);
        save();
        return;
      }
      if (following) {
        latest();
        return;
      }
      if (anchor && viewport.contains(anchor.element)) {
        const offset = anchor.element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        viewport.scrollTop += offset - anchor.offset;
      } else {
        viewport.scrollTop = top;
      }
      save();
    },
  };
}
