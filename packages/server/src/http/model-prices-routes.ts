import { CatalogRatesSchema } from "@arise/adapters";
import { Hono } from "hono";
import type { QuestService } from "../app/quest-service.js";

const source = "https://models.dev/api.json";

export function modelPricesRoutes(catalogs: Pick<QuestService["store"]["catalogs"], "get">) {
  return new Hono().get("/model-prices", (c) => {
    const snapshot = catalogs.get("models.dev");
    if (!snapshot) return c.json({ source, fetchedAt: null, rates: [] });
    const parsed = CatalogRatesSchema.safeParse(snapshot.payload);
    if (snapshot.source !== source || !parsed.success) {
      return c.json({ error: "Saved models.dev catalog is invalid" }, 503);
    }
    return c.json({ source, fetchedAt: snapshot.fetchedAt, rates: parsed.data });
  });
}
