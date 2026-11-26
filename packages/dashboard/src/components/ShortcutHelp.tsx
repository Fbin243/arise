import { useEffect, useRef, useState } from "react";
import { ActionLabel } from "./Icon";
import { useSettings } from "../settings-store";
import { ACTION_GROUPS, ACTIONS, effectiveBindings } from "../shortcuts";
import { navigate } from "../router";
import { button, field } from "../ui";
import { KeyCombo } from "./Kbd";
import { useDismissLayer } from "../use-dismiss-layer";
import { usePresenceState } from "./Presence";

export function ShortcutHelp({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const state = usePresenceState();
  useDismissLayer(state === "open", ref, onClose);
  const settings = useSettings();
  const bindings = effectiveBindings(settings.shortcuts);
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const matches = (a: (typeof ACTIONS)[number]): boolean =>
    needle === "" || `${a.label} ${a.group} ${bindings[a.id] ?? ""}`.toLowerCase().includes(needle);
  const groups = ACTION_GROUPS.filter((g) => ACTIONS.some((a) => a.group === g && matches(a)));
  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (el && !el.open) el.showModal();
    el?.querySelector<HTMLInputElement>("input[type=search]")?.focus();
    return () => {
      el?.close();
      opener?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      data-shortcut-help="true"
      data-state={state}
      inert={state === "closed"}
      tabIndex={-1}
      aria-labelledby="shortcut-help-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
      className="frame m-auto outline-none w-[min(34rem,calc(100%-2rem))] motion-modal overflow-visible border border-accent/50 bg-bg-2 p-5 text-fg backdrop:bg-bg/80"
    >
      <div className="flex max-h-[calc(100dvh-5rem)] flex-col gap-3">
        <h2 id="shortcut-help-title" className="font-display text-xl font-semibold tracking-[0.03em]">
          Keyboard shortcuts
        </h2>
        <p className="text-xs text-muted">Ctrl+C always acts as Esc, including in text fields. Cmd+C still copies.</p>
        {!settings.shortcutsEnabled && <p className="text-md text-warn">Shortcuts are switched off in Settings.</p>}
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search shortcuts"
          aria-label="Search shortcuts"
          className={`${field} w-full`}
        />
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1">
          {groups.length === 0 && <p className="text-md text-muted">No shortcuts match.</p>}
          {groups.map((group) => (
            <section key={group} aria-label={group}>
              <h3 className="mb-1 border-b border-line pb-1 font-display text-2xs font-semibold tracking-[0.16em] text-muted uppercase">
                {group}
              </h3>
              <ul className="m-0 grid list-none gap-1 p-0">
                {ACTIONS.filter((a) => a.group === group && matches(a)).map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-3 text-md">
                    <span className="min-w-0 wrap-anywhere">{a.label}</span>
                    <KeyCombo binding={bindings[a.id]} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className={button}
            onClick={() => {
              onClose();
              navigate("settings");
            }}
          >
            <ActionLabel icon="settings" label="Customise" />
          </button>
          <button type="button" className={button} onClick={onClose}>
            <ActionLabel icon="close" label="Close" />
          </button>
        </div>
      </div>
    </dialog>
  );
}
