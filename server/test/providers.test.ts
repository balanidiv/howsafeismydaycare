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

test("Plus checkout uses a single card subscription and the designated customer portal", async () => {
  const price = {
    id: "price_monthly", currency: "usd", active: true, unit_amount: 1000, billing_scheme: "per_unit",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
  const stripe = new Stripe("sk_test_mock");
  const { mock } = await import("node:test");
  const lookup = mock.method(stripe.prices, "retrieve", async () => price);
  const checkout = mock.method(stripe.checkout.sessions, "create", async () => ({
    id: "cs_test", url: "https://checkout.example.com/test",
  }));
  const portal = mock.method(stripe.billingPortal.sessions, "create", async () => ({
    url: "https://billing.example.com/test",
  }));
  const api = stripeBilling({
    STRIPE_PRICE_ID: price.id, STRIPE_PORTAL_CONFIGURATION_ID: "bpc_plus",
    PUBLIC_BASE_URL: "https://safedaycares.com",
  }, stripe);
  await api.checkout("cus_demo", null, 1);
  assert.equal(lookup.mock.calls[0].arguments[0], price.id);
  assert.deepEqual(checkout.mock.calls[0].arguments[0], {
    customer: "cus_demo", mode: "subscription", managed_payments: { enabled: false },
    allowed_payment_method_types: ["card"], currency: "usd",
    line_items: [{ price: price.id, quantity: 1 }],
    success_url: "https://safedaycares.com/alerts?notice=returned",
    cancel_url: "https://safedaycares.com/alerts",
  });
  await api.portal("cus_demo");
  assert.deepEqual(portal.mock.calls[0].arguments[0], {
    customer: "cus_demo", configuration: "bpc_plus", return_url: "https://safedaycares.com/alerts",
  });
  price.unit_amount = 1100;
  await assert.rejects(api.checkout("cus_demo", null, 2), /Incorrect Plus price/);
  assert.equal(checkout.mock.callCount(), 1);
});

test("only paid, active Plus periods grant access, including scheduled cancellations", async () => {
  const stripe = new Stripe("sk_test_mock");
  const { mock } = await import("node:test");
  const price = {
    id: "price_plus", currency: "usd", unit_amount: 1000, billing_scheme: "per_unit",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
  const item = { quantity: 1, price, current_period_end: 200 };
  const sub = { status: "active", items: { data: [item] }, cancel_at: null as number | null };
  mock.method(stripe.subscriptions, "list", async () => ({ data: [sub] }));
  const api = stripeBilling({ STRIPE_PRICE_ID: price.id }, stripe);
  assert.equal((await api.current("cus_demo")).until, 200);
  item.current_period_end = 300;
  assert.equal((await api.current("cus_demo")).until, 300);
  sub.cancel_at = 280;
  assert.equal((await api.current("cus_demo")).until, 280);
  for (sub.status of ["incomplete", "past_due", "unpaid", "canceled"]) {
    const state = await api.current("cus_demo");
    assert.equal(state.until, 0);
    assert.equal(state.hasSubscription, sub.status !== "canceled");
  }
});
