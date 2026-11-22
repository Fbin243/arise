import type { ScriptPort } from "@arise/sdk/ports";
import type { Telemetry } from "./telemetry.js";

export function instrumentScripts(port: ScriptPort, telemetry: Telemetry): ScriptPort {
  return {
    run: (args) =>
      telemetry.scoped("script.exec", { attributes: { "script.path": args.path } }, async (span) => {
        const started = Date.now();
        const result = await port.run(args);
        span.set("script.exit_code", result.exitCode ?? -1);
        span.set("script.timed_out", result.timedOut);
        telemetry.log.debug(
          { path: args.path, exit_code: result.exitCode, timed_out: result.timedOut, ms: Date.now() - started },
          "script executed",
        );
        return result;
      }),
  };
}
