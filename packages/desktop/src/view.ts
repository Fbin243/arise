import type { Status, Step } from "./status.js";

export type Action = "retry" | "logs";
export type Tone = "busy" | "ok" | "error";

export interface View {
  title: string;
  message: string;
  tone: Tone;
  actions: Action[];
}

const STEP_TEXT: Record<Step, string> = {
  checking: "Looking for a running daemon…",
  attaching: "Found a running daemon. Connecting…",
  spawning: "Starting the daemon…",
  waiting: "Waiting for the daemon to answer…",
  logging_in: "Signing in…",
  restarting: "Restarting the daemon…",
};

export function viewOf(status: Status): View {
  switch (status.kind) {
    case "starting":
      return { title: "Starting Arise", message: STEP_TEXT[status.step], tone: "busy", actions: [] };
    case "ready":
      return { title: "Arise is running", message: "Opening the dashboard…", tone: "ok", actions: [] };
    case "failed":
      return { title: titleOf(status.reason), message: status.detail, tone: "error", actions: ["retry", "logs"] };
  }
}

function titleOf(reason: "port_busy" | "spawn_error" | "timeout" | "login_error"): string {
  switch (reason) {
    case "port_busy":
      return "Port already in use";
    case "spawn_error":
      return "Could not start the daemon";
    case "timeout":
      return "The daemon did not start";
    case "login_error":
      return "Could not sign in";
  }
}

export const ACTION_LABEL: Record<Action, string> = { retry: "Try again", logs: "Open logs" };
