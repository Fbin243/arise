import { useEffect, useRef, useState } from "react";
import { ApiError } from "@arise/client";
import { upgradeApi, type UpgradeChannel, type UpgradeInspection } from "./upgrade-api";
import { confirmable } from "./upgrade-model";
import { forgetOperation, onOperationChange, operationId, saveOperation } from "./upgrade-storage";

export function useUpgradeActions() {
  const [review, setReview] = useState<UpgradeInspection>();
  const [pending, setPending] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [error, setError] = useState("");
  const [id, setId] = useState(operationId);
  const lock = useRef(false);
  const key = useRef("");
  useEffect(() => onOperationChange(setId), []);

  const inspect = async (target: string, channel: UpgradeChannel) => {
    if (lock.current || recovery || id !== null) return;
    lock.current = true;
    setPending(true);
    setReview(undefined);
    setError("");
    try {
      const next = await upgradeApi.inspect(target, channel);
      key.current = crypto.randomUUID();
      setReview(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Inspection failed");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };

  const confirm = async () => {
    if (lock.current || !review || review.token === null || !maySubmit()) return;
    lock.current = true;
    setPending(true);
    setError("");
    try {
      const result = await upgradeApi.apply({ inspectionToken: review.token, confirm: review.digest, idempotencyKey: key.current });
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
    if (failure === null) {
      setId((current) => current === operation ? null : current);
      setError("");
    }
    return failure;
  };
  const resetReview = () => { setReview(undefined); setError(""); };
  const report = (cause: unknown) => setError(cause instanceof Error ? cause.message : "Upgrade request failed");
  return {
    review, pending, recovery, error, id, dismiss, resetReview,
    inspect: (target: string, channel: UpgradeChannel) => { inspect(target, channel).catch(report); },
    confirm: () => { confirm().catch(report); },
  };
}

export type UpgradeActions = ReturnType<typeof useUpgradeActions>;
