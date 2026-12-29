import assert from "node:assert/strict";
import { test } from "node:test";
import Stripe from "stripe";
import { isPlusPrice, stripeBilling } from "../src/billing.js";
import { usNumber } from "../src/sms.js";

test("only the intended fixed US $10 monthly price grants Plus", () => {
  const p = {
    id: "price_1",
    currency: "usd",
    unit_amount: 1000,
    billing_scheme: "per_unit",
    recurring: {
      interval: "month",
      interval_count: 1,
      usage_type: "licensed",
    },
  } as Stripe.Price;
  assert.ok(isPlusPrice(p, p.id));
  for (const override of [
    { currency: "cad" },
    { id: "other" },
    { unit_amount: 100 },
    { recurring: { ...p.recurring, interval: "year" } },
  ]) {
    assert.equal(isPlusPrice({ ...p, ...override } as Stripe.Price, p.id), false);
  }
});

test("Stripe raw signature verification rejects a changed payload", () => {
  const secret = "whsec_example";
  const billing = stripeBilling({ STRIPE_SECRET_KEY: "sk_test_dummy", STRIPE_WEBHOOK_SECRET: secret });
  const payload = JSON.stringify({
    type: "customer.subscription.updated",
    data: { object: { customer: "cus_1" } },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret });
  assert.equal(billing.eventCustomer(Buffer.from(payload), signature), "cus_1");
  assert.throws(() => billing.eventCustomer(Buffer.from(payload + " "), signature));
});

test("phone formatting accepts US-format numbers and rejects incomplete numbers", () => {
  assert.equal(usNumber("1 (512) 555-0123"), "+15125550123");
  assert.equal(usNumber("+15125550123"), "+15125550123");
  assert.equal(usNumber("+44800001234"), null);
  assert.equal(usNumber("555-0123"), null);
});

test("Google connection must be verified and match the primary email", async () => {
  const { hasVerifiedGoogle } = await import("../src/clerk.js");
  const profile = {
    provider: "oauth_google",
    verification: { status: "verified" },
    emailAddress: "person@example.org",
  };
  const ok = (overrides = {}) => hasVerifiedGoogle([{ ...profile, ...overrides }], "Person@example.org");
  assert.ok(ok());
  assert.ok(!ok({ provider: "oauth_github" }));
  assert.ok(!ok({ verification: null }));
  assert.ok(!ok({ emailAddress: "other@example.org" }));
  assert.ok(!hasVerifiedGoogle([], profile.emailAddress));
});
