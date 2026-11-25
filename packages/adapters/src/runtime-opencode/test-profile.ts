import type { Profile } from "./policy.js";

export const profile: Profile = {
  id: "reader",
  model: "test/model",
  binding: { system: "", permissions: { workspace: "read" }, skills: [], tools: [], mcps: [] },
};
