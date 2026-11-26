import { useState } from "react";
import { api, http } from "../api";
import { IconButton } from "./IconButton";
import { ConfirmDialog } from "./ConfirmDialog";
import { Presence } from "./Presence";

const POLL_MS = 1000;
const DOWN_MS = 1500;
const GIVE_UP_MS = 60000;

async function alive(): Promise<boolean> {
  try {
    return (await http().api.health.$get(undefined, { init: { cache: "no-store" } })).ok;
  } catch {
    return false;
  }
}

async function waitForRestart(): Promise<boolean> {
  const started = Date.now();
  await new Promise((r) => setTimeout(r, DOWN_MS));
  while (Date.now() - started < GIVE_UP_MS) {
    if (await alive()) return true;
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  return false;
}

export function RestartButton() {
  const [asking, setAsking] = useState(false);
  const [state, setState] = useState<"idle" | "restarting" | "failed">("idle");
  const confirm = async () => {
    setAsking(false);
    setState("restarting");
    try {
      await api.restartServer();
    } catch {
      setState("failed");
      return;
    }
    if (await waitForRestart()) window.location.reload();
    else setState("failed");
  };
  return (
    <>
      <IconButton icon={state === "restarting" ? "loader" : "reset"} label={state === "restarting" ? "Restarting…" : "Restart"}
        disabled={state === "restarting"} onClick={() => setAsking(true)} />
      {state === "failed" && (
        <span role="alert" className="text-xs text-bad">
          Server did not come back
        </span>
      )}
      <Presence show={asking}>
        <ConfirmDialog
          title="Restart the arise server?"
          confirmLabel="Restart"
          confirmIcon="reset"
          danger
          onConfirm={() => void confirm()}
          onCancel={() => setAsking(false)}
        >
          <p className="text-sm text-muted">
            Running steps are interrupted and picked up again by recovery. Use this after changing config, scripts or env. The dashboard
            reloads when the server is back.
          </p>
        </ConfirmDialog>
      </Presence>
    </>
  );
}
