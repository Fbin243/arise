import { useState } from "react";
import { safeWebUrl } from "../provider-form";
import type { useProviderConnection } from "../use-provider-connection";
import { button, errorText, field, primaryButton } from "../ui";
import { LoadingIndicator } from "./EmptyState";
import { ProviderSignInLink } from "./ProviderSignInLink";
import { ActionLabel } from "./Icon";

export function ProviderAttempt({ connection }: { connection: ReturnType<typeof useProviderConnection> }) {
  const [code, setCode] = useState("");
  const { attempt, status, complete, cancel } = connection;
  if (!attempt) return null;
  const url = safeWebUrl(status.data?.url ?? attempt.url);
  const terminal = status.data?.status === "failed" || status.data?.status === "expired";
  return (
    <div className="grid gap-4 border border-accent/40 bg-accent/5 p-4">
      <div role="status" className="grid gap-2">
        {terminal ? <p className="font-medium">Sign-in did not complete</p> : <LoadingIndicator label="Waiting for sign-in…" />}
        {attempt.instructions && <p className="text-md whitespace-pre-wrap wrap-anywhere text-muted">{attempt.instructions}</p>}
        {status.data?.message && <p className={errorText}>{status.data.message}</p>}
        {status.data?.status === "expired" && <p className={errorText}>This sign-in expired. Start again to get a new link or code.</p>}
      </div>
      {url && !terminal && <ProviderSignInLink url={url} />}
      {(attempt.needsCode || attempt.paste) && !terminal && (
        <form className="grid gap-2" onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) complete.mutate(code.trim());
        }}>
          <label className="grid gap-1.5 text-xs text-muted">
            {attempt.paste ? "Paste the callback URL or authorization code" : "Authorization code"}
            <input aria-label={attempt.paste ? "Callback URL or authorization code" : "Authorization code"}
              className={field} type="password" autoComplete="off" value={code}
              onChange={(e) => setCode(e.target.value)} required />
          </label>
          <button type="submit" className={primaryButton} disabled={!code.trim() || complete.isPending}>
            <ActionLabel icon={complete.isPending ? "loader" : "check"} label={complete.isPending ? "Submitting…" : "Complete sign-in"} showLabel />
          </button>
        </form>
      )}
      {!terminal && <p className="text-xs text-muted">Connection status updates automatically. Keep this panel open while signing in.</p>}
      {(complete.error ?? cancel.error ?? status.error) && <p role="alert" className={errorText}>
        {(complete.error ?? cancel.error ?? status.error)?.message}
      </p>}
      <div className="flex flex-wrap gap-2">
        {!terminal && <button type="button" className={button} onClick={() => void status.refetch()} disabled={status.isFetching}>
          {status.isFetching ? <LoadingIndicator label="Checking status…" /> : <ActionLabel icon="refresh" label="Check status" />}
        </button>}
        <button type="button" className={button} onClick={() => cancel.mutate()} disabled={cancel.isPending}>
          <ActionLabel icon={cancel.isPending ? "loader" : "close"} label={cancel.isPending ? "Cancelling…" : "Cancel sign-in"} />
        </button>
      </div>
    </div>
  );
}
