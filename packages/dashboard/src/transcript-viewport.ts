interface Anchor {
  element: Element;
  offset: number;
}

export interface TranscriptViewport {
  read(finding: boolean): void;
  update(finding: boolean): void;
  latest(): void;
}

interface VisibleChild {
  element: Element;
  bounds: DOMRect;
}

function firstVisibleChild(parent: Element, viewport: DOMRect): VisibleChild | undefined {
  const children = parent.children;
  let start = 0;
  let end = children.length;
  let visible: VisibleChild | undefined;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    const element = children.item(middle);
    if (!element) break;
    const bounds = element.getBoundingClientRect();
    if (bounds.bottom <= viewport.top) {
      start = middle + 1;
    } else {
      visible = { element, bounds };
      end = middle;
    }
  }
  return visible && visible.bounds.top < viewport.bottom ? visible : undefined;
}

function visibleAnchor(viewport: HTMLElement): Anchor | undefined {
  const bounds = viewport.getBoundingClientRect();
  let current: Element = viewport;
  let anchor: Anchor | undefined;
  let child = firstVisibleChild(current, bounds);
  while (child) {
    current = child.element;
    if (current.hasAttribute("data-transcript-anchor")) anchor = { element: current, offset: child.bounds.top - bounds.top };
    if (current.hasAttribute("data-transcript-entry")) break;
    child = firstVisibleChild(current, bounds);
  }
  return anchor;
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
