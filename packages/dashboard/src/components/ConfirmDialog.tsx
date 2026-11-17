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
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      className="m-auto w-[min(440px,calc(100%-2rem))] rounded-panel border border-line-2 bg-bg-2 p-5 text-fg shadow-panel backdrop:bg-black/60 backdrop:backdrop-blur-[2px]"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          onConfirm();
        }}
        className="flex flex-col gap-3"
      >
        <h2 className="text-xl font-bold">{title}</h2>
        {children}
        <div className="mt-1 flex justify-end gap-2">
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
