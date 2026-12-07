import { API_VERSION, type Module } from "@arise/sdk";
import { DoctorConfigSchema } from "./config.js";

export const doctor: Module = {
  id: "doctor",
  apiVersion: API_VERSION,
  description: "Deterministic quest health detection and bounded recovery assistance",
  configSchema: DoctorConfigSchema,
};
