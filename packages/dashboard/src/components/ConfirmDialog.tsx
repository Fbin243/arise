import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { ActionLabel, type IconName } from "./Icon";
import { button, dangerButton, primaryButton } from "../ui";
import { useDismissLayer } from "../use-dismiss-layer";
import { usePresenceState } from "./Presence";

interface Props {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  confirmIcon?: IconName;
  danger?: boolean;
  disabled?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  opener?: HTMLElement | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, confirmIcon, danger = false, disabled = false, initialFocus, opener, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const state = usePresenceState();
  const dismiss = () => {
    const dialog = ref.current;
    if (!dialog?.open) return;
    dialog.close();
    const target = returnFocus.current;
    if (target?.isConnected && !target.matches(":disabled")) target.focus({ preventScroll: true });
    onCancel();
  };
  useDismissLayer(state === "open", ref, dismiss);
  useEffect(() => {
    const el = ref.current;
    if (!el || state !== "open") return;
    if (!el.open) {
      const focused = document.activeElement;
      returnFocus.current = opener ?? (focused instanceof HTMLElement ? focused : null);
      el.showModal();
    }
    initialFocus?.current?.focus();
  }, [state, opener, initialFocus]);
  useEffect(() => {
    const el = ref.current;
    return () => el?.close();
  }, []);
  const tone = danger ? "border-bad/60 [--frame-color:var(--color-bad)]" : "border-accent/50";
  return (
    <dialog
      ref={ref}
      aria-label={title}
      data-state={state}
      inert={state === "closed"}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        dismiss();
      }}
      className={`frame m-auto w-[min(28.75rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] motion-modal overflow-visible border bg-bg-2 p-5 text-fg backdrop:bg-bg/80 ${tone}`}
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm();
        }}
        className="flex max-h-[calc(100dvh-4rem)] flex-col gap-3 -m-1 overflow-y-auto p-1"
      >
        <h2 className="font-display text-xl font-semibold tracking-[0.03em] wrap-anywhere">{title}</h2>
        {children}
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          <button type="button" className={button} onClick={dismiss}>
            <ActionLabel icon="close" label="Cancel" showLabel />
          </button>
          <button type="submit" className={danger ? dangerButton : primaryButton} disabled={disabled}>
            <ActionLabel icon={confirmIcon ?? (danger ? "delete" : "check")} label={confirmLabel} showLabel />
          </button>
        </div>
      </form>
    </dialog>
  );
}
