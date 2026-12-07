import { unwrap } from "@arise/client";
import { z } from "zod";
import { id, register, type ToolContext } from "./tools.js";

export function registerDoctorTools(ctx: ToolContext): void {
  const doctor = ctx.api.api.quests[":id"].doctor;
  register(ctx, {
    name: "arise_quest_doctor",
    operation: "quest_doctor",
    shape: { id },
    run: (a) => unwrap(doctor.$post({ param: a })),
  });
  register(ctx, {
    name: "arise_quest_doctor_get",
    operation: "quest_doctor_get",
    shape: { id },
    run: (a) => unwrap(doctor.$get({ param: a })),
  });
  register(ctx, {
    name: "arise_quest_doctor_decide",
    operation: "quest_doctor_decide",
    shape: { id, child: id, solution: id.optional(), feedback: z.string().max(8000).optional() },
    run: ({ id: quest, ...json }) => unwrap(doctor.decide.$post({ param: { id: quest }, json })),
  });
}
