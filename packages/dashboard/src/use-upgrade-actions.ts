import { useEffect, useRef, useState } from "react";
import { ApiError } from "@arise/client";
import { upgradeApi, type UpgradeChannel, type UpgradeInspection } from "./upgrade-api";
import { confirmable } from "./upgrade-model";
import { forgetOperation, onOperationChange, operationId, saveOperation } from "./upgrade-storage";
import { useVersion } from "./use-version";

type Identity = ReturnType<typeof useVersion>["identity"];

export function desktopOwned(installation: NonNullable<Identity>["installation"] | undefined) {
  return installation?.kind === "desktop-sidecar" || installation?.applyMechanism === "desktop";
}

function upgradeScope(identity: Identity) {
  const installation = identity?.installation;
  if (!installation?.canApply || desktopOwned(installation)) return null;
  return JSON.stringify([identity?.bootId, identity?.buildId, installation.destination]);
}

export function useUpgradeActions() {
  const scope = upgradeScope(useVersion().identity);
  const [reviewScope, setReviewScope] = useState<string | null>(null);
  const [review, setReview] = useState<UpgradeInspection>();
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState("");
  const [cleanupWarning, setCleanupWarning] = useState("");
  const [id, setId] = useState(operationId);
  const lock = useRef(false);
  const key = useRef("");
  const blocked = review !== undefined && (scope === null || reviewScope !== scope);
  useEffect(() => onOperationChange(setId), []);

  const inspect = async (target: string, channel: UpgradeChannel, newerOnly?: true) => {
    if (scope === null || lock.current || recovery || id !== null) return;
    lock.current = true;
    setPending(true);
    setReview(undefined);
    setError("");
    try {
      const next = await upgradeApi.inspect(target, channel, newerOnly);
      key.current = crypto.randomUUID();
      setReviewScope(scope);
      setReview(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Inspection failed");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };

  const confirm = async () => {
    if (blocked || lock.current || !review || review.token === null || !maySubmit()) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const result = await upgradeApi.apply({ inspectionToken: review.token, confirm: review.digest, idempotencyKey: key.current });
      setCleanupWarning("");
      setError(saveOperation(result.operationId) ?? "");
      setId(result.operationId);
      setReview(undefined);
      setRecovery(false);
    } catch (cause) {
      setRecovery(!(cause instanceof ApiError) || cause.status >= 500);
      setError(cause instanceof Error ? cause.message : "Apply response unknown. Recover with the same confirmation.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };

  const maySubmit = () => recovery || (id === null && review !== undefined && confirmable(review, Date.now()));
  const dismiss = (operation: string) => {
    const failure = forgetOperation(operation);
    setCleanupWarning(failure ?? "");
    setId((current) => current === operation ? null : current);
    setError("");
  };
  const resetReview = () => { setReview(undefined); setError(""); };
  const report = (cause: unknown) => setError(cause instanceof Error ? cause.message : "Upgrade request failed");
  return {
    review, pending, recovery, blocked, error, cleanupWarning, id, dismiss, resetReview,
    inspect: (target: string, channel: UpgradeChannel, newerOnly?: true) => { inspect(target, channel, newerOnly).catch(report); },
    confirm: () => { confirm().catch(report); },
  };
}

export type UpgradeActions = ReturnType<typeof useUpgradeActions>;
