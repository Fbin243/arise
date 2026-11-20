import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import type { CheckStatus } from "../api-types";
import { formatTime } from "../time";
import { ghostButton, label } from "../ui";

const dot: Record<CheckStatus, string> = { ok: "bg-ok", warn: "bg-warn", fail: "bg-bad" };
const text: Record<CheckStatus, string> = { ok: "text-ok", warn: "text-warn", fail: "text-bad" };

function toneOf(stopped: boolean, status: CheckStatus | undefined): string {
  if (stopped) return "bg-bad";
  return status === undefined ? "bg-line-2" : dot[status];
}

function stateOf(known: boolean, stopped: boolean): string {
  if (!known) return "…";
  return stopped ? "Halted" : "Online";
}

export function HealthIndicator({ stopped, known }: { stopped: boolean; known: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const doctor = useQuery({ queryKey: ["doctor"], queryFn: api.doctor, refetchInterval: 30_000 });
  useEffect(() => {
    if (!open) return;
    const close = (ev: MouseEvent) => {
      if (ref.current && !ref.current.contains(ev.target as Node)) setOpen(false);
    };
    const esc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const status = doctor.data?.status;
  const tone = toneOf(stopped, status);
  const state = stateOf(known, stopped);
  const attention = (doctor.data?.checks ?? []).filter((c) => c.status !== "ok").length;
  return (
    <span ref={ref} className="relative max-sm:hidden">
      <button
        type="button"
        className={`${label} flex min-h-9 items-center gap-2 border border-transparent px-2 hover:border-line-2`}
        title="Daemon state and health checks"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        <span aria-hidden="true" className={`size-1.5 ${known ? tone : "bg-line-2"}`} />
        System {state}
        {attention > 0 && <span className={`font-mono tracking-normal ${status === "fail" ? "text-bad" : "text-warn"}`}>{attention}</span>}
      </button>
      {open && (
        <section
          role="dialog"
          aria-label="Health checks"
          className="frame absolute top-full right-0 z-10 mt-2 w-[min(30rem,90vw)] border border-line-2 bg-bg-2 p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center gap-2">
            <h2 className={label}>Doctor</h2>
            {status && <span className={`font-mono text-2xs uppercase ${text[status]}`}>{status}</span>}
            <button type="button" className={`${ghostButton} ml-auto min-h-7 px-2 py-0.5`} onClick={() => void doctor.refetch()}>
              Re-check
            </button>
          </div>
          {doctor.error && <p className="text-xs text-bad">{doctor.error.message}</p>}
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {(doctor.data?.checks ?? []).map((c) => (
              <li key={c.id} className="grid grid-cols-[auto_8rem_1fr] items-baseline gap-2 text-xs">
                <span aria-hidden="true" className={`size-1.5 translate-y-px ${dot[c.status]}`} />
                <span className="font-medium">
                  {c.label}
                  <span className="sr-only"> {c.status}</span>
                </span>
                <span className="min-w-0 wrap-anywhere text-muted">{c.detail}</span>
              </li>
            ))}
          </ul>
          {doctor.data && <p className="mt-2 font-mono text-2xs text-dim">checked {formatTime(doctor.data.at)}</p>}
        </section>
      )}
    </span>
  );
}
