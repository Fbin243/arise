import { type CSSProperties, type ReactNode, useId, useRef } from "react";
import type { RefObject } from "react";
import { iconButton } from "../../ui";
import { ActionLabel } from "../Icon";
import { ResizeHandle, type ResizeLimits } from "../ResizeHandle";
import { ScrollIndicator } from "../ScrollIndicator";

interface Props {
  children: ReactNode;
  header?: ReactNode;
  viewer: ReactNode;
  explorer: ReactNode;
  onCloseViewer: () => void;
}

type Pane = "file" | "explorer";

const STACKED_FRACTION = 0.8;

function pixels(value: string, fallback: number): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function paneSize(panel: HTMLElement | null, vertical: boolean): number {
  if (!panel) return 0;
  const rect = panel.getBoundingClientRect();
  return vertical ? rect.height : rect.width;
}

export function paneLimits(root: HTMLElement, name: Pane): ResizeLimits | null {
  const panel = root.querySelector<HTMLElement>(`[data-workspace-${name}]`);
  if (!panel) return null;
  const vertical = getComputedStyle(root).flexDirection === "column";
  const size = paneSize(panel, vertical);
  if (vertical) return { size, vertical, min: 180, max: Math.max(180, window.innerHeight * STACKED_FRACTION) };
  const quest = root.querySelector<HTMLElement>("[data-workspace-quest-host]");
  const other = root.querySelector<HTMLElement>(`[data-workspace-${name === "file" ? "explorer" : "file"}]`);
  const handles = [...root.querySelectorAll<HTMLElement>(".workspace-resizer")].reduce((total, handle) => total + paneSize(handle, false), 0);
  const min = pixels(getComputedStyle(panel).minWidth, 180);
  const questMin = quest ? pixels(getComputedStyle(quest).minWidth, 320) : 320;
  return { size, vertical, min, max: root.clientWidth - questMin - paneSize(other, false) - handles };
}

function Handle({ root, target, name }: { root: RefObject<HTMLDivElement | null>; target: string; name: Pane }) {
  return <ResizeHandle label={`Resize ${name === "file" ? "file pane" : "file explorer"}`} controls={target} grow={-1} className="workspace-resizer"
    limits={() => root.current ? paneLimits(root.current, name) : null}
    apply={(size, vertical) => root.current?.style.setProperty(`--${name}-${vertical ? "height" : "width"}`, `${String(size)}px`)} />;
}

export function WorkspaceLayout({ children, header, viewer, explorer, onCloseViewer }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const quest = useRef<HTMLDivElement>(null);
  const id = useId();
  return <div ref={root} className="quest-workspace" style={{ "--file-width": "42%", "--explorer-width": "16rem" } as CSSProperties}>
    <div data-workspace-quest-host="" className="workspace-quest-host scroll-host">
      <div ref={quest} data-workspace-quest="" className="workspace-quest scroll-quiet">{header && <div className="workspace-quest-header">{header}</div>}<div className="workspace-quest-body">{children}</div></div>
      <ScrollIndicator target={quest} />
    </div>
    {viewer && <>
      <Handle root={root} target={`${id}-file`} name="file" />
      <section id={`${id}-file`} data-workspace-file="" aria-label="File pane" className="workspace-file">
        <div className="flex items-center justify-between border-b border-line px-2 py-1">
          <span className="text-xs text-muted">File preview</span>
          <button type="button" className={iconButton} onClick={onCloseViewer}><ActionLabel icon="close" label="Close file pane" /></button>
        </div>
        <div className="min-h-0 flex-1">{viewer}</div>
      </section>
    </>}
    {explorer && <>
      <Handle root={root} target={`${id}-explorer`} name="explorer" />
      <aside id={`${id}-explorer`} data-workspace-explorer="" aria-label="File explorer" className="workspace-explorer">{explorer}</aside>
    </>}
  </div>;
}
