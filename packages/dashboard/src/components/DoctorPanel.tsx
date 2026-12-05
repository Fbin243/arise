import { useEffect, useRef, useState } from "react";
import { useDismissLayer } from "../use-dismiss-layer";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { CheckStatus } from "../api";
import { formatTime } from "../time";
import { createPortal } from "react-dom";
import { MessageDetails } from "./MessageDetails";
import { IconButton, type IconButtonTone } from "./IconButton";
import { DoctorChecks } from "./DoctorChecks";
import { usePresence } from "../motion";
import { Reveal } from "./Reveal";
import { Swap } from "./Motion";

const text: Record<CheckStatus, string> = { ok: "text-ok", warn: "text-warn", fail: "text-bad" };

function toneOf(stopped: boolean, status: CheckStatus | undefined): IconButtonTone {
  if (stopped || status === "fail") return "danger";
  if (status === "ok") return "success";
  return status === "warn" ? "warning" : "neutral";
}

function stateOf(known: boolean, stopped: boolean): string {
  if (!known) return "…";
  return stopped ? "Halted" : "Online";
}

function tabWithinDoctor(event: KeyboardEvent, panel: HTMLElement): void {
  const controls = [...panel.querySelectorAll<HTMLElement>("button:not([disabled]), [data-scroll-focus]")]
    .filter((control) => control.tagName === "BUTTON" || control.scrollHeight > control.clientHeight);
  const current = controls.findIndex((control) => control === panel.ownerDocument.activeElement);
  const next = event.shiftKey ? current - 1 : current + 1;
  const target = next < 0 ? controls.at(-1) : controls[next] ?? controls[0];
  event.preventDefault();
  target?.focus();
}

export function HealthIndicator({ stopped, known }: { stopped: boolean; known: boolean }) {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLElement>(null);
  useDismissLayer(open, popup, () => setOpen(false), { trigger, preserveNavigation: true, onTab: tabWithinDoctor });
  useEffect(() => {
    if (open) popup.current?.focus({ preventScroll: true });
  }, [open]);
  const [position, setPosition] = useState({ top: 60, right: 16 });
  const doctor = useQuery({ queryKey: ["doctor"], queryFn: api.doctor, refetchInterval: 30_000 });
  const status = doctor.data?.status;
  const tone = toneOf(stopped, status);
  const state = stateOf(known, stopped);
  const attention = (doctor.data?.checks ?? []).filter((c) => c.status !== "ok").length;
  const system = `System ${state}${attention ? ` · Checks needing attention: ${attention}` : ""}`;
  return (
    <>
      <IconButton ref={trigger} icon="activity" label="Health checks" title={`Health checks · ${system}`} aria-description={system}
        labelClassName="whitespace-nowrap text-xs sm:sr-only" className="max-sm:w-auto max-sm:gap-1.5 max-sm:px-2"
        tone={tone}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => {
          const rect = trigger.current?.getBoundingClientRect();
          if (rect) setPosition({ top: rect.bottom + 8, right: 16 });
          setOpen(!open);
        }}
      />
      {presence.mounted && createPortal(
        <section ref={popup} data-nav-scope data-state={presence.state} inert={!open} style={{ ...position, maxHeight: `calc(100dvh - ${position.top + 16}px)` }}
          role="dialog"
          aria-label="Health checks"
          tabIndex={-1}
          className="motion-drop fixed z-50 w-[min(34rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain border border-line-2 bg-bg-2 p-4 shadow-lg"
        >
          <div className="mb-3 flex items-center gap-2">
            <h2 className="flex-1 font-display text-sm font-semibold uppercase">Doctor</h2>
            {status && <Swap className={`font-mono text-2xs uppercase ${text[status]}`} value={status} />}
            <button type="button" className="px-2 py-1 text-xs text-muted enabled:hover:bg-accent/10 enabled:hover:text-accent disabled:opacity-55"
              disabled={doctor.isFetching} onClick={() => void doctor.refetch()}>Re-check</button>
            <button type="button" aria-label="Close Doctor" className="px-2 py-1 text-xs text-muted hover:bg-accent/10 hover:text-accent"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus({ preventScroll: true });
              }}>Close</button>
          </div>
          {doctor.error && <MessageDetails message={doctor.error.message} managedScrollFocus />}
          <Reveal loading={doctor.isPending} fallback={<p role="status" className="text-xs text-muted">Checking system health…</p>}>
          {doctor.data && <DoctorChecks doctor={doctor.data} />}
          {doctor.data && <p className="mt-2 font-mono text-2xs text-dim">checked {formatTime(doctor.data.at)}</p>}
          </Reveal>
        </section>, document.body)}
    </>
  );
}
