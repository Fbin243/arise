import { surfaceOperation as op } from "./surface-contract.js";

export const definitionSurface = {
  definition_list: op("GET", "/api/definitions/:kind", "R"),
  definition_get: op("GET", "/api/definitions/:kind/:id", "R"),
  definition_save: op("PUT", "/api/definitions/:kind/:id", "W"),
  definition_delete: op("DELETE", "/api/definitions/:kind/:id", "D"),
  script_file_list: op("GET", "/api/script-files", "R"),
  script_file_get: op("GET", "/api/script-files/:id", "R"),
  script_file_save: op("PUT", "/api/script-files/:id", "D"),
  script_file_delete: op("DELETE", "/api/script-files/:id", "D"),
} as const;
