import { useEffect, useRef, type ReactNode } from "react";
import { button, dangerButton, primaryButton } from "../ui";

interface Props {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  disabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ title, children, confirmLabel, danger = false, disabled = false, onConfirm, onCancel }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  const tone = danger ? "border-bad/60 [--frame-color:var(--color-bad)]" : "border-accent/50";
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className={`frame m-auto w-[min(28.75rem,calc(100%-2rem))] max-h-[calc(100dvh-2rem)] animate-enter overflow-visible border bg-bg-2 p-5 text-fg backdrop:bg-bg/80 ${tone}`}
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
            Cancel
          </button>
          <button type="submit" className={danger ? dangerButton : primaryButton} disabled={disabled}>
            {confirmLabel}
          </button>
        </div>
      </form>
    </dialog>
  );
}
