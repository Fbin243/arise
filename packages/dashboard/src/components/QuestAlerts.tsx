import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { loadNotifications, saveNotifications, type Notification } from "../notifications";
import { newAlerts } from "../quest-alerts";
import { questListOptions, useQuestFallback } from "../quest-queries";
import { navigate } from "../router";
import { shortTitle } from "../title";
import { useToast } from "./Toast";
import { ghostButton, iconButton } from "../ui";
import { Icon } from "./Icon";
import { NotificationList } from "./NotificationList";

export const ALERT_TICK_MS = 30_000;
const MAX_BURST = 3;

function useTick(interval: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval);
    return () => window.clearInterval(timer);
  }, [interval]);
  return now;
}

export function QuestAlerts() {
  const toast = useToast();
  const fallback = useQuestFallback();
  const quests = useQuery({ ...questListOptions, ...fallback }).data;
  const now = useTick(ALERT_TICK_MS);
  const [items, setItems] = useState(loadNotifications);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(true);
  const history = useRef(items);
  const seen = useRef(new Set(items.map((item) => item.key)));
  const store = useCallback((next: Notification[]) => {
    history.current = next;
    setItems(next);
    setSaved(saveNotifications(next));
  }, []);
  const read = useCallback((keys: string[]) => {
    const selected = new Set(keys);
    store(history.current.map((item) => selected.has(item.key) ? { ...item, read: true } : item));
  }, [store]);
  useEffect(() => {
    if (!quests) return;
    const alerts = newAlerts(quests, Date.now(), new Set(seen.current));
    if (alerts.length === 0) return;
    for (const alert of alerts) seen.current.add(alert.key);
    store([...alerts.map((alert) => ({ ...alert, createdAt: Date.now(), read: false })), ...history.current]);
    for (const alert of alerts.slice(0, MAX_BURST)) {
      toast.push("attention", alert.text, {
        title: shortTitle(alert.title),
        onDismiss: () => read([alert.key]),
        action: { label: "Open quest", run: () => navigate("quests", alert.questId) },
      });
    }
    if (alerts.length > MAX_BURST) {
      const remaining = alerts.slice(MAX_BURST).map((alert) => alert.key);
      toast.push("attention", `${remaining.length} more notifications`, {
        onDismiss: () => read(remaining),
        action: { label: "View notifications", run: () => setOpen(true) },
      });
    }
  }, [quests, now, toast, read, store]);
  const unread = items.filter((item) => !item.read).length;
  return <div className="relative">
    <button type="button" className={`${iconButton} relative`} aria-label={`Notifications (${unread})`} title={`Notifications (${unread})`} aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon name="bell" />
      {unread > 0 && <span aria-hidden="true" className="pointer-events-none absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 font-mono text-3xs leading-none text-accent-ink tabular-nums">{unread > 99 ? "99+" : unread}</span>}
    </button>
    {open && <div className="absolute right-0 top-full z-40 mt-2 max-h-[70dvh] w-[min(30rem,calc(100vw-2rem))] overflow-y-auto border border-line bg-bg-2 p-4 text-fg" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
      <div className="mb-3 flex items-center justify-between gap-2"><h2 className="font-medium">Notifications</h2><button type="button" className={ghostButton} onClick={() => setOpen(false)}>Close</button></div>
      {!saved && <p role="alert">History could not be saved. Notifications may reappear after reload.</p>}
      <NotificationList items={items} onRead={read} />
    </div>}
  </div>;
}
