import { type ReactNode, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ActionLabel } from "./Icon";
import { ApiError } from "@arise/client";
import { api } from "../api";
import { button } from "../ui";
import { LoadingIndicator } from "./EmptyState";
import { ErrorPage } from "../pages/ErrorPage";
import { desktopSession } from "../desktop-session";

export function SessionGate({ children }: { children: ReactNode }) {
  const native = desktopSession();
  const [reconnecting, setReconnecting] = useState(false);
  const [reconnectError, setReconnectError] = useState<string | null>(null);
  const reconnect = async () => {
    if (native === null || reconnecting) return;
    setReconnecting(true);
    setReconnectError(null);
    try {
      await native.reconnect();
    } catch {
      setReconnectError("Could not sign in again. Check that the daemon is running and allow Arise access to macOS Keychain if prompted.");
    } finally {
      setReconnecting(false);
    }
  };
  const session = useQuery({
    queryKey: ["health"],
    queryFn: api.health,
    retry: (count, error) => !(error instanceof ApiError && error.status === 401) && count < 1,
    refetchInterval: 5000,
  });
  const signIn = session.error instanceof ApiError && (session.error.status === 401 || session.error.status === 403);
  if (session.data !== undefined && !signIn) return children;
  if (session.error && !signIn) return <main className="min-h-dvh min-w-0 px-5 py-8 sm:px-8 sm:py-16">
    <ErrorPage kind="connection" message={session.error.message} busy={session.isFetching} onRetry={() => void session.refetch()} />
  </main>;
  return (
    <main className="mx-auto grid w-full max-w-lg gap-5 px-6 py-16 text-fg">
      <img src="/mark.svg" alt="" className="size-12" />
      <h1 className="font-display text-2xl font-semibold">{signIn ? "Sign in to Arise" : "Connecting to Arise"}</h1>
      {session.isPending ? <LoadingIndicator label="Checking dashboard session…" /> : <>
        {signIn ? <div className="grid gap-3 text-md text-muted">
          {native ? <p>Your desktop session has expired or the API token has changed. Sign in again here without restarting the daemon.</p> : <>
            <p>This browser needs its own dashboard session. Desktop sign-in is not shared with your browser, and sessions expire after 12 hours or when the API token changes.</p>
            <p>In the Arise tray menu, choose <strong className="text-fg">Open in Browser</strong> to open a fresh, signed-in dashboard.</p>
            <p>If you use the CLI, run <code className="text-fg">arise dashboard</code> and open the new login link. Links are single-use and expire after two minutes.</p>
          </>}
        </div> : null}
        {reconnectError ? <p role="alert" className="text-md text-muted">{reconnectError}</p> : null}
        {signIn && native ? <button type="button" className={`${button} justify-self-start`} disabled={reconnecting} onClick={() => void reconnect()}>
          {reconnecting ? <LoadingIndicator label="Signing in…" /> : <ActionLabel icon="refresh" label="Sign in again" showLabel />}
        </button> : <button type="button" className={`${button} justify-self-start`} disabled={session.isFetching} onClick={() => void session.refetch()}>
          {session.isFetching ? <LoadingIndicator label="Checking session…" /> : <ActionLabel icon="refresh" label="Check connection again" showLabel />}
        </button>}
      </>}
    </main>
  );
}
