import { renderView } from "./render.js";
import { INITIAL, parseStatus, reduce, type Status, type StatusEvent } from "./status.js";
import { viewOf } from "./view.js";

export interface Bridge {
  invoke(command: string): Promise<unknown>;
  listen(handler: (payload: unknown) => void): Promise<void>;
}

export interface Surface {
  show(html: string): void;
  onAction(handler: (action: string) => void): void;
}

export async function start(bridge: Bridge, surface: Surface): Promise<void> {
  let state: Status = INITIAL;
  let steps: string[] = [viewOf(INITIAL).message];
  const show = (): void => surface.show(renderView(viewOf(state), steps));
  const apply = (event: StatusEvent): void => {
    const next = reduce(state, event);
    if (next.kind === "failed" || (next.kind === "starting" && state.kind === "failed")) steps = [];
    state = next;
    const message = viewOf(state).message;
    if (state.kind !== "failed" && steps.at(-1) !== message) steps = [...steps, message];
    show();
  };
  const accept = (payload: unknown): void => {
    const status = parseStatus(payload);
    if (status !== undefined) apply({ type: "status", status });
  };
  surface.onAction((action) => {
    if (action === "retry") {
      apply({ type: "retry" });
      void bridge.invoke("retry");
    }
    if (action === "logs") void bridge.invoke("open_logs");
  });
  show();
  await bridge.listen(accept);
  accept(await bridge.invoke("status"));
}
