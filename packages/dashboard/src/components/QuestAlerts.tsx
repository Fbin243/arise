import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { newAlerts } from "../quest-alerts";
import { questListOptions, useQuestFallback } from "../quest-queries";
import { navigate } from "../router";
import { shortTitle } from "../title";
import { useToast } from "./Toast";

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
  const seen = useRef(new Set<string>());
  useEffect(() => {
    if (!quests) return;
    const alerts = newAlerts(quests, Date.now(), seen.current);
    for (const alert of alerts.slice(0, MAX_BURST)) {
      toast.push("attention", alert.text, {
        title: shortTitle(alert.title),
        action: { label: "Open quest", run: () => navigate("quests", alert.questId) },
      });
    }
    if (alerts.length > MAX_BURST) {
      toast.push("attention", `${alerts.length - MAX_BURST} more quests may be stuck`, {
        action: { label: "Open quests", run: () => navigate("quests") },
      });
    }
  }, [quests, now, toast]);
  return null;
}
