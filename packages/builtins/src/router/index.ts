import { API_VERSION, type Module } from "@arise/sdk";
import { routeAction } from "./route-action.js";

export const router: Module = {
  id: "router",
  apiVersion: API_VERSION,
  description: "Clarifies requests and routes them to an explicitly allowed pipeline",
  actions: [routeAction],
};
