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
  returnFocus?: RefObject<HTMLElement | null>;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, confirmIcon, danger = false, disabled = false, initialFocus, returnFocus, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const state = usePresenceState();
  useDismissLayer(state === "open", ref, onCancel);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    initialFocus?.current?.focus();
    return () => {
      el?.close();
      returnFocus?.current?.focus({ preventScroll: true });
    };
  }, [initialFocus, returnFocus]);
  const tone = danger ? "border-bad/60 [--frame-color:var(--color-bad)]" : "border-accent/50";
  return (
    <dialog
      ref={ref}
      aria-label={title}
      data-state={state}
      inert={state === "closed"}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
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
          <button type="button" className={button} onClick={onCancel}>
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
