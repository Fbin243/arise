import { onlineManager, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { api } from "./api";

export interface HealthStatus {
  stopped: boolean;
  checkedAt: number;
  failed: boolean;
}

function subscribeOnline(listener: () => void) {
  return onlineManager.subscribe(listener);
}

function isOnline() {
  return onlineManager.isOnline();
}

function useLastUnavailableCheck(unavailable: boolean, checkedAt: number) {
  const [last, setLast] = useState<number | null>(null);
  if (unavailable && last !== checkedAt) setLast(checkedAt);
  return unavailable || last === checkedAt;
}

export function useDoctor(health: HealthStatus) {
  const online = useSyncExternalStore(subscribeOnline, isOnline, isOnline);
  const doctor = useQuery({
    queryKey: ["doctor"], queryFn: api.doctor, refetchInterval: 30_000, refetchOnReconnect: "always", retry: false,
  });
  const [offlineRecheck, setOfflineRecheck] = useState<{ checkedAt: number; failedAt: number } | null>(null);
  const [statusFailure, setStatusFailure] = useState<{ statusCheckedAt: number; reportCheckedAt: number } | null>(null);
  if (health.failed && statusFailure?.statusCheckedAt !== health.checkedAt) {
    setStatusFailure({ statusCheckedAt: health.checkedAt, reportCheckedAt: doctor.dataUpdatedAt });
  }
  const statusStale = useLastUnavailableCheck(!online || health.failed, health.checkedAt);
  const reportStaleSinceOffline = useLastUnavailableCheck(!online, doctor.dataUpdatedAt);
  const reportStale = reportStaleSinceOffline || health.failed || doctor.isError ||
    statusFailure?.reportCheckedAt === doctor.dataUpdatedAt;
  const daemonFailed = useRef(false);
  const { refetch } = doctor;
  useEffect(() => {
    if (health.failed) daemonFailed.current = true;
    if (statusStale || !daemonFailed.current) return;
    daemonFailed.current = false;
    if (reportStale) void refetch({ cancelRefetch: false });
  }, [health.failed, statusStale, reportStale, refetch]);

  const recheck = () => {
    if (isOnline()) {
      void refetch();
      return;
    }
    setOfflineRecheck({ checkedAt: doctor.dataUpdatedAt, failedAt: doctor.errorUpdatedAt });
  };
  const showOfflineError = offlineRecheck?.checkedAt === doctor.dataUpdatedAt &&
    (!online || offlineRecheck.failedAt === doctor.errorUpdatedAt);
  const error = showOfflineError
    ? "Could not re-check: the browser is offline"
    : doctor.error?.message;
  return { doctor, online, statusStale, reportStale, recheck, error };
}
