import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { MessageDetails } from "./MessageDetails";
import { Presence, usePresenceState } from "./Presence";
import { ghostButton } from "../ui";

export type ToastKind = "ok" | "error" | "attention";

export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
  title?: string;
  action?: ToastAction;
  onDismiss?: () => void;
}

export interface ToastOptions {
  title?: string;
  action?: ToastAction;
  onDismiss?: () => void;
}

interface ToastApi {
  push: (kind: ToastKind, text: string, options?: ToastOptions) => void;
}

const ToastContext = createContext<ToastApi>({ push: () => undefined });

const tone: Record<ToastKind, string> = {
  ok: "border-accent/50",
  error: "border-bad/60 [--frame-color:var(--color-bad)]",
  attention: "border-warn/60 [--frame-color:var(--color-warn)]",
};

export const TOAST_LIFETIME: Record<ToastKind, number> = { ok: 3500, error: 7000, attention: 30_000 };

function ToastMessage({ item, dismiss }: { item: ToastItem; dismiss: () => void }) {
  const state = usePresenceState();
  const action = item.action;
  return <div data-state={state} role={item.kind === "attention" ? "alert" : undefined} className={`frame motion-pop border bg-bg-2 px-4 py-3 text-md wrap-anywhere text-fg ${tone[item.kind]}`}>
    {item.title && <div className="mb-1 font-medium">{item.title}</div>}
    <MessageDetails message={item.text} />
    {action && <div className="mt-2 flex justify-end gap-2">
      <button type="button" className={ghostButton} onClick={dismiss}>Dismiss</button>
      <button type="button" className={ghostButton} onClick={() => { action.run(); dismiss(); }}>{action.label}</button>
    </div>}
  </div>;
}

function TimedToast({ item, remove }: { item: ToastItem; remove: (id: number) => void }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const lifetime = TOAST_LIFETIME[item.kind];
    const hide = window.setTimeout(() => setVisible(false), lifetime);
    const cleanup = window.setTimeout(() => remove(item.id), lifetime + 180);
    return () => { window.clearTimeout(hide); window.clearTimeout(cleanup); };
  }, [item, remove]);
  useEffect(() => {
    if (visible) return;
    const cleanup = window.setTimeout(() => remove(item.id), 180);
    return () => window.clearTimeout(cleanup);
  }, [visible, item.id, remove]);
  return <Presence show={visible}><ToastMessage item={item} dismiss={() => { item.onDismiss?.(); setVisible(false); }} /></Presence>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const remove = useCallback((id: number) => setItems((cur) => cur.filter((t) => t.id !== id)), []);
  const push = useCallback((kind: ToastKind, text: string, options: ToastOptions = {}) => {
    const id = Date.now() + Math.random();
    setItems((cur) => [...cur, { id, kind, text, ...options }]);
  }, []);
  const api = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div aria-live="polite" className="fixed right-4 bottom-4 z-40 flex max-h-[70dvh] w-[min(23.75rem,calc(100%-2rem))] flex-col gap-2.5 overflow-y-auto overscroll-contain">
        {items.map((t) => (
          <TimedToast key={t.id} item={t} remove={remove} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  return useContext(ToastContext);
}
