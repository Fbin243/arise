import type { ReactNode } from "react";
import { DeferredDetails } from "../DeferredDetails";

export function UpgradeDetails({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <DeferredDetails text={text} className="min-w-0 border-t border-line"
      summary={<summary className="cursor-pointer py-2 text-xs text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{title}</summary>}>
      <div className="min-w-0 space-y-2 pb-3 text-xs wrap-anywhere text-muted">{children}</div>
    </DeferredDetails>
  );
}
