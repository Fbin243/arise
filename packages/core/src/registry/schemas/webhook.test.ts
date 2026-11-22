import { expect, test } from "bun:test";
import { WebhookSchema, lowerWebhook } from "./webhook.js";

test("webhooks accept hmac verify, a parser path and then", () => {
  const doc = WebhookSchema.parse({
    verify: { "hmac-sha256": { secret: "STRIPE_WEBHOOK_SECRET", header: "Stripe-Signature" } },
    parser: "scripts/stripe.py",
    ["then"]: [{ when: "stripe.payment.failed", uses: "pipeline.start", with: { pipeline: "dunning" } }],
  });
  expect(lowerWebhook(doc, "stripe").parser).toBe("scripts/stripe.py");
  expect(WebhookSchema.safeParse({ transform: "t.sh", ["then"]: [] }).success).toBe(false);
});
