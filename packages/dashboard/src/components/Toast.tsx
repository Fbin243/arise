import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { MessageDetails } from "./MessageDetails";
import { Presence, usePresenceState } from "./Presence";

export type ToastKind = "ok" | "error";

interface ToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

interface ToastApi {
  push: (kind: ToastKind, text: string) => void;
}

const ToastContext = createContext<ToastApi>({ push: () => undefined });

const tone: Record<ToastKind, string> = {
  ok: "border-accent/50",
  error: "border-bad/60 [--frame-color:var(--color-bad)]",
};

function ToastMessage({ item }: { item: ToastItem }) {
  const state = usePresenceState();
  return <div data-state={state} className={`frame motion-pop border bg-bg-2 px-4 py-3 text-md wrap-anywhere text-fg ${tone[item.kind]}`}>
    <MessageDetails message={item.text} />
  </div>;
}

function TimedToast({ item, remove }: { item: ToastItem; remove: (id: number) => void }) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    const hide = window.setTimeout(() => setVisible(false), item.kind === "error" ? 7000 : 3500);
    const cleanup = window.setTimeout(() => remove(item.id), (item.kind === "error" ? 7000 : 3500) + 180);
    return () => { window.clearTimeout(hide); window.clearTimeout(cleanup); };
  }, [item, remove]);
  return <Presence show={visible}><ToastMessage item={item} /></Presence>;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const remove = useCallback((id: number) => setItems((cur) => cur.filter((t) => t.id !== id)), []);
  const push = useCallback((kind: ToastKind, text: string) => {
    const id = Date.now() + Math.random();
    setItems((cur) => [...cur, { id, kind, text }]);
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
