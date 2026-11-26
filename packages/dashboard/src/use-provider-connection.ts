import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ConnectionAttempt, type Provider, type ProviderConnect, type ProviderProfile } from "./api";
import { useToast } from "./components/Toast";
import { openSignInWindow, reserveSignInWindow } from "./sign-in-window";

export function useProviderConnection(provider: Provider, options?: { profile?: ProviderProfile; onConnected?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [attempt, setAttempt] = useState<ConnectionAttempt | null>(null);
  const [attemptProvider, setAttemptProvider] = useState(provider.id);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["providers"] });
    void qc.invalidateQueries({ queryKey: ["models"] });
    void qc.invalidateQueries({ queryKey: ["provider-profiles"] });
  };
  const connected = () => {
    setAttempt(null);
    refresh();
    toast.push("ok", `${provider.name} connected`);
    options?.onConnected?.();
  };
  const connect = useMutation({
    mutationFn: async ({ input, popup, target }: { input: ProviderConnect; popup: Window | null; target: string }) => {
      try {
        const result = await api.connectProvider(target, input);
        const opened = result.attempt ? openSignInWindow(result.attempt.url, popup) : false;
        if (!result.attempt) popup?.close();
        return { ...result, opened };
      } catch (error) {
        popup?.close();
        throw error;
      }
    },
    onSuccess: (result, variables) => {
      if (result.attempt) {
        setAttemptProvider(variables.target);
        setAttempt(result.attempt);
        if (result.attempt.url && !result.opened) toast.push("error", "Browser blocked automatic sign-in. Use Open sign-in page or copy the link.");
      }
      else connected();
    },
  });
  const begin = (input: ProviderConnect, onSuccess?: () => void, target = provider.id) => {
    const popup = input.kind === "oauth" ? reserveSignInWindow() : null;
    connect.mutate({ input: { ...input, ...(options?.profile ? { replaceProfile: options.profile.id } : {}) }, popup, target }, onSuccess ? { onSuccess } : undefined);
  };
  const status = useQuery({
    queryKey: ["provider-connection", attemptProvider, attempt?.kind, attempt?.attemptId],
    queryFn: () => {
      if (!attempt) throw new Error("No active connection");
      return api.connectionStatus(attemptProvider, attempt);
    },
    enabled: attempt !== null,
    retry: false,
    refetchInterval: (query) => {
      if (query.state.error || (query.state.data && query.state.data.status !== "pending")) return false;
      return 2000;
    },
  });
  useEffect(() => {
    if (status.data?.status !== "complete") return;
    setAttempt(null);
    void qc.invalidateQueries({ queryKey: ["providers"] });
    void qc.invalidateQueries({ queryKey: ["models"] });
    void qc.invalidateQueries({ queryKey: ["provider-profiles"] });
    toast.push("ok", `${provider.name} connected`);
    options?.onConnected?.();
  }, [status.data?.status, provider.name, qc, toast, options?.onConnected]);
  const complete = useMutation({
    mutationFn: (code: string) => {
      if (!attempt) throw new Error("No active connection");
      return api.completeOauth(attemptProvider, attempt.attemptId, code);
    },
    onSuccess: () => void status.refetch(),
  });
  const cancel = useMutation({
    mutationFn: async () => {
      if (attempt) await api.cancelConnection(attemptProvider, attempt);
    },
    onSuccess: () => setAttempt(null),
  });
  return { attempt, connect, begin, status, complete, cancel, refresh };
}
