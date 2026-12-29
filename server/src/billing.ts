import Stripe from "stripe";
import type pg from "pg";
import { publicBaseUrl } from "./config.js";
import { transaction } from "./follows.js";

export function isPlusPrice(price: Stripe.Price, expected: string): boolean {
  return (
    price.id === expected &&
    price.currency === "usd" &&
    price.unit_amount === 1000 &&
    price.billing_scheme === "per_unit" &&
    !price.transform_quantity &&
    price.recurring?.interval === "month" &&
    price.recurring.interval_count === 1 &&
    price.recurring.usage_type === "licensed"
  );
}

export function stripeBilling(
  env: NodeJS.ProcessEnv,
  stripe = new Stripe(env.STRIPE_SECRET_KEY!, { timeout: 10000, maxNetworkRetries: 1 }),
) {
  const priceId = env.STRIPE_PRICE_ID!;
  const base = publicBaseUrl(env) + "/alerts";
  return {
    eventCustomer(raw: Buffer, signature: string): string | null {
      const event = stripe.webhooks.constructEvent(raw, signature, env.STRIPE_WEBHOOK_SECRET!);
      if (
        ![
          "customer.subscription.created",
          "customer.subscription.updated",
          "customer.subscription.deleted",
          "checkout.session.completed",
          "invoice.paid",
          "invoice.payment_failed",
        ].includes(event.type)
      )
        return null;
      const obj = event.data.object as { customer?: string };
      return typeof obj.customer === "string" ? obj.customer : null;
    },
    async createCustomer(id: string, email: string) {
      return (
        await stripe.customers.create(
          { email, metadata: { howsafe_id: id } },
          { idempotencyKey: "howsafe-customer-" + id },
        )
      ).id;
    },
    async current(customer: string) {
      const subs = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
      const existing = subs.data.filter((s) => !["canceled", "incomplete_expired"].includes(s.status));
      let until = 0;
      for (const sub of existing) {
        const [item] = sub.items.data;
        if (
          sub.status === "active" &&
          !sub.pause_collection &&
          sub.items.data.length === 1 &&
          item?.quantity === 1 &&
          isPlusPrice(item.price, priceId)
        ) {
          until = Math.max(until, Math.min(item.current_period_end, sub.cancel_at ?? Infinity));
        }
      }
      return { until, hasSubscription: existing.length > 0 };
    },
    async checkout(customer: string, previous: string | null, generation: number) {
      if (previous) {
        const old = await stripe.checkout.sessions.retrieve(previous);
        if (old.customer !== customer) throw new Error("Wrong customer");
        if (old.status === "open" && old.url) return { id: old.id, url: old.url };
        if (old.status === "complete") throw new Error("Checkout awaiting reconciliation");
      }
      const price = await stripe.prices.retrieve(priceId);
      if (!price.active || !isPlusPrice(price, priceId)) throw new Error("Incorrect Plus price");
      const session = await stripe.checkout.sessions.create(
        {
          customer,
          mode: "subscription",
          // Managed Payments rejects explicit payment methods on accounts where it defaults on.
          managed_payments: { enabled: false },
          allowed_payment_method_types: ["card"],
          currency: "usd",
          line_items: [{ price: priceId, quantity: 1 }],
          success_url: base + "?notice=returned",
          cancel_url: base,
        },
        { idempotencyKey: "howsafe-plus-" + customer + "-" + (previous || "initial-" + generation) },
      );
      if (!session.url) throw new Error("Missing checkout URL");
      return { id: session.id, url: session.url };
    },
    async portal(customer: string) {
      const session = await stripe.billingPortal.sessions.create({
        customer,
        return_url: base,
        configuration: env.STRIPE_PORTAL_CONFIGURATION_ID || undefined,
      });
      return session.url;
    },
  };
}
export type Billing = ReturnType<typeof stripeBilling>;

// Re-read the current state after taking the customer lock. Repeated and delayed
// webhooks therefore cannot restore expired access from an old event payload.
export async function reconcile(pool: pg.Pool, api: Billing, customer: string) {
  await transaction(pool, async (c) => {
    const owner = await c.query("SELECT id FROM subscribers WHERE stripe_customer_id=$1 FOR UPDATE", [
      customer,
    ]);
    if (!owner.rowCount) return;
    const { until, hasSubscription } = await api.current(customer);
    await c.query(
      `UPDATE subscribers SET paid_until=to_timestamp($2),
      checkout_generation=checkout_generation+CASE WHEN $3 AND checkout_session_id IS NOT NULL THEN 1 ELSE 0 END,
      checkout_session_id=CASE WHEN $3 THEN NULL ELSE checkout_session_id END WHERE stripe_customer_id=$1`,
      [customer, until || null, hasSubscription],
    );
  });
}

export async function billingLink(pool: pg.Pool, api: Billing, id: string, portal: boolean) {
  return transaction(pool, async (c) => {
    const owner = (
      await c.query(
        `SELECT stripe_customer_id,checkout_session_id,checkout_generation,email
      FROM subscribers WHERE id=$1 FOR UPDATE`,
        [id],
      )
    ).rows[0];
    let customer = owner.stripe_customer_id;
    if (portal) {
      if (!customer) throw new Error("No billing account");
      return api.portal(customer);
    }
    if (!customer) {
      customer = await api.createCustomer(id, owner.email);
      await c.query("UPDATE subscribers SET stripe_customer_id=$2 WHERE id=$1", [id, customer]);
    }
    const state = await api.current(customer);
    if (state.hasSubscription) return api.portal(customer);
    const session = await api.checkout(customer, owner.checkout_session_id, owner.checkout_generation);
    await c.query("UPDATE subscribers SET checkout_session_id=$2 WHERE id=$1", [id, session.id]);
    return session.url;
  });
}
