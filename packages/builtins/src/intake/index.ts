import { API_VERSION, type Module } from "@arise/sdk";
import { routeAction } from "./route-action.js";

export const intake: Module = {
  id: "intake",
  apiVersion: API_VERSION,
  description: "Orchestrator that clarifies every request and routes it to the right pipeline, with a general pipeline as fallback",
  actions: [routeAction],
};
