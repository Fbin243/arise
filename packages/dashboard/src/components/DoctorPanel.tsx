import { useEffect, useRef, useState } from "react";
import { useDismissLayer } from "../use-dismiss-layer";
import type { CheckStatus } from "../api";
import { formatTime } from "../time";
import { type HealthStatus, useDoctor } from "../use-doctor";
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

function stateOf(online: boolean, stale: boolean, health: HealthStatus): string {
  if (!online) return "Offline";
  if (stale) return "Unavailable";
  if (health.checkedAt === 0) return "…";
  return health.stopped ? "Halted" : "Online";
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

export function HealthIndicator({ health }: { health: HealthStatus }) {
  const [open, setOpen] = useState(false);
  const presence = usePresence(open);
  const trigger = useRef<HTMLButtonElement>(null);
  const popup = useRef<HTMLElement>(null);
  useDismissLayer(open, popup, () => setOpen(false), { trigger, preserveNavigation: true, onTab: tabWithinDoctor });
  useEffect(() => {
    if (open) popup.current?.focus({ preventScroll: true });
  }, [open]);
  const [position, setPosition] = useState({ top: 60, right: 16 });
  const { doctor, online, statusStale, reportStale, recheck, error } = useDoctor(health);
  const status = reportStale ? undefined : doctor.data?.status;
  const tone = statusStale ? "neutral" : toneOf(health.stopped, status);
  const state = stateOf(online, statusStale, health);
  const attention = status === undefined ? 0 : (doctor.data?.checks ?? []).filter((c) => c.status !== "ok").length;
  const system = `System ${state}${attention ? ` · Checks needing attention: ${attention}` : ""}`;
  const checked = doctor.data ? `checked ${formatTime(doctor.data.at)}` : "";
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
              disabled={online && doctor.isFetching} onClick={recheck}>Re-check</button>
            <button type="button" aria-label="Close Doctor" className="px-2 py-1 text-xs text-muted hover:bg-accent/10 hover:text-accent"
              onClick={() => {
                setOpen(false);
                trigger.current?.focus({ preventScroll: true });
              }}>Close</button>
          </div>
          <div role="status" className="text-xs text-warn">
            {error && <div className="mb-3"><MessageDetails message={error} managedScrollFocus /></div>}
          </div>
          <Reveal loading={doctor.isPending} fallback={<p className="text-xs text-muted">{online ? "Checking system health…" : "Waiting for a connection…"}</p>}>
            {checked && reportStale && <p className="mb-2 font-mono text-2xs text-warn">Last successful check · Stale · {checked}</p>}
            {doctor.data && <DoctorChecks doctor={doctor.data} />}
            {checked && !reportStale && <p className="mt-2 font-mono text-2xs text-dim">{checked}</p>}
          </Reveal>
        </section>, document.body)}
    </>
  );
}
