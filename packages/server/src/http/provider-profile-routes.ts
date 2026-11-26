import { Hono } from "hono";
import { z } from "zod";
import type { ProviderAuthPort } from "@arise/sdk/ports";
import { requiredText, valid } from "./validate.js";

const profileParam = z.object({ id: requiredText("id"), profile: requiredText("profile") });
const settingsBody = z.object({ autoSwitch: z.boolean() });
const renameBody = z.object({ label: z.string().trim().min(1).max(120) });

export function providerProfileRoutes(accounts: ProviderAuthPort) {
  return new Hono()
    .get("/provider-profiles", async (c) => {
      if (!accounts.profiles) return c.json({ error: "Runtime does not support profiles" }, 501);
      return c.json(await accounts.profiles());
    })
    .get("/provider-profiles/settings", async (c) => {
      if (!accounts.profileSettings) return c.json({ error: "Runtime does not support profile settings" }, 501);
      return c.json(await accounts.profileSettings());
    })
    .put("/provider-profiles/settings", valid("json", settingsBody), async (c) => {
      if (!accounts.setProfileSettings) return c.json({ error: "Runtime does not support profile settings" }, 501);
      return c.json(await accounts.setProfileSettings(c.req.valid("json")));
    })
    .post("/providers/:id/profiles/:profile/activate", valid("param", profileParam), async (c) => {
      if (!accounts.activateProfile) return c.json({ error: "Runtime does not support profile activation" }, 501);
      const { id, profile } = c.req.valid("param");
      await accounts.activateProfile(id, profile);
      return c.json({ ok: true });
    })
    .patch("/providers/:id/profiles/:profile", valid("param", profileParam), valid("json", renameBody), async (c) => {
      if (!accounts.renameProfile) return c.json({ error: "Runtime does not support profile labels" }, 501);
      const { id, profile } = c.req.valid("param");
      await accounts.renameProfile(id, profile, c.req.valid("json").label);
      return c.json({ ok: true });
    })
    .delete("/providers/:id/profiles/:profile", valid("param", profileParam), async (c) => {
      if (!accounts.deleteProfile) return c.json({ error: "Runtime does not support profile deletion" }, 501);
      const { id, profile } = c.req.valid("param");
      await accounts.deleteProfile(id, profile);
      return c.json({ ok: true });
    });
}
