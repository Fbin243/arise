import { caps, defineAction, outcome } from "@arise/sdk/plugin";
import { kernel } from "../exec/kernel-cap.js";
import { z } from "zod";
import { ApprovalOptionsSchema } from "../registry/action-options.js";

const ChoiceOutputsSchema = z.object({ choice: z.string() });

export const approvalAction = defineAction({
  id: "approval",
  options: ApprovalOptionsSchema,
  outputs: ChoiceOutputsSchema,
  requires: [caps.human, kernel],
  async run(ctx) {
    if (ctx.entering) {
      const text = ctx.with.message ?? `${ctx.step.id}: approval required`;
      await ctx.use(caps.human).approve(text);
    }
    return outcome("wait", "awaiting approval");
  },
  signal(ctx, signal) {
    switch (signal.kind) {
      case "decide":
        if (signal.choice === "approve") {
          return Promise.resolve({
            handled: true,
            status: "success",
            detail: "approved",
            event: { kind: "approved", detail: ctx.step.id },
            outputs: { choice: "approve" },
          });
        }
        if (signal.choice === "reject") {
          return Promise.resolve({
            handled: true,
            status: "fail",
            detail: signal.note ?? "rejected",
            event: { kind: "rejected", detail: ctx.step.id },
            outputs: { choice: "reject" },
          });
        }
        return Promise.resolve({ handled: false });
      case "message":
        if (!ctx.step.rules.revise) return Promise.resolve({ handled: false });
        return Promise.resolve({ handled: true, status: "revise", detail: signal.text });
    }
  },
});
