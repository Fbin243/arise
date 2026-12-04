import { useState } from "react";
import { ActionLabel } from "./Icon";
import { ExternalLink } from "./ExternalLink";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { runtimeNotice } from "../runtime-notice";
import { ghostButton } from "../ui";
import { Presence } from "./Presence";
import { Collapse } from "./Motion";
import { COLLAPSE_EXIT_MS } from "../motion";

export function RuntimeBanner() {
  const doctor = useQuery({ queryKey: ["doctor"], queryFn: api.doctor, refetchInterval: 30_000 });
  const [copied, setCopied] = useState(false);
  const notice = runtimeNotice(doctor.data);
  const copy = () => {
    if (!notice) return;
    void navigator.clipboard.writeText(notice.command).then(() => setCopied(true));
  };
  return (
    <Presence show={notice !== undefined} duration={COLLAPSE_EXIT_MS}>
    <Collapse>
    {notice && <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-warn/50 bg-warn/10 px-6 py-2 text-sm max-md:px-3.5"
    >
      <b className="font-medium text-warn">{notice.title}</b>
      <span className="min-w-0 text-muted">
        Pipelines without agent steps run normally.{" "}
        <ExternalLink href={notice.link}>
          opencode.ai
        </ExternalLink>
      </span>
      <code className="ml-auto break-all text-fg max-md:ml-0">{notice.command}</code>
      <button type="button" className={`${ghostButton} min-h-7 px-2 py-0.5`} onClick={copy}>
        <ActionLabel icon={copied ? "check" : "copy"} label={copied ? "Copied" : "Copy"} />
      </button>
    </div>}
    </Collapse>
    </Presence>
  );
}
