import Stripe from "stripe";
import { createHmac } from "node:crypto";
import { isPlusPrice } from "./billing.js";

type Checkout = {
  kind: "checkout";
  customer: string;
  reference: string | null;
  payer: string;
  paid: boolean;
  failed: boolean;
};
type Subscription = {
  kind: "subscription";
  customer: string;
  valid: boolean;
  state: string;
  start: number;
  end: number;
  cancelling: boolean;
  initial: boolean;
};
type Invoice = { kind: "invoice"; customer: string; paid: boolean; voided: boolean; end: number };
type Fact = Checkout | Subscription | Invoice |
  { kind: "payment" } | { kind: "refund" } |
  { kind: "dispute"; id: string; closed: boolean; blocked: boolean } |
  { kind: "warning"; actionable: boolean };

export type PlusEvent = {
  event_id: string;
  created: number;
  subscription_id: string | null;
  invoice_id: string | null;
  payment_id: string | null;
  fact: Fact;
};

export function payerHash(email: string, env: NodeJS.ProcessEnv) {
  return createHmac("sha256", env.TOKEN_SECRET!)
    .update("plus-payer:" + email.trim().toLowerCase()).digest("hex");
}

function id(value: string | { id: string } | undefined | null) {
  return typeof value === "string" ? value : value?.id ?? null;
}

export function verifyStripe(raw: Buffer, signature: string, env: NodeJS.ProcessEnv) {
  const event = Stripe.webhooks.constructEvent(raw, signature, env.STRIPE_WEBHOOK_SECRET!);
  const live = !env.STRIPE_PAYMENT_LINK_URL!.startsWith("https://buy.stripe.com/test_");
  if (event.livemode !== live) throw new Error("Wrong Stripe mode");
  return event;
}

// Extract a small, immutable fact from a verified Stripe event. Do not persist
// webhook payloads, Checkout Session IDs, card details, or payer addresses.
export function plusEvent(event: Stripe.Event, env: NodeJS.ProcessEnv): PlusEvent | null {
  function result(
    fact: Fact,
    sub: string | null,
    invoice: string | null = null,
    payment: string | null = null,
  ): PlusEvent {
    return {
      event_id: event.id, created: event.created, subscription_id: sub,
      invoice_id: invoice, payment_id: payment, fact,
    };
  }
  const price = env.STRIPE_PRICE_ID!;
  switch (event.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
    case "checkout.session.async_payment_failed": {
      const s = event.data.object;
      const sub = id(s.subscription);
      const customer = id(s.customer);
      const email = s.customer_details?.email || s.customer_email;
      if (id(s.payment_link) !== env.STRIPE_PAYMENT_LINK_ID || s.mode !== "subscription") return null;
      if (!sub || !customer || !email || s.currency !== "usd" || s.amount_total !== 1000) {
        throw new Error("Unexpected Plus Checkout details");
      }
      return result({
        kind: "checkout", customer,
        reference: s.client_reference_id || null,
        payer: payerHash(email, env),
        paid: s.payment_status === "paid",
        failed: event.type === "checkout.session.async_payment_failed",
      }, sub, id(s.invoice));
    }
    case "customer.subscription.created":
    case "customer.subscription.deleted":
    case "customer.subscription.updated":
    case "customer.subscription.paused":
    case "customer.subscription.resumed": {
      const s = event.data.object;
      const item = s.items.data[0];
      const customer = id(s.customer);
      if (!customer || (!s.items.data.some((i) => i.price?.id === price) &&
          s.metadata?.application !== "safedaycares")) return null;
      const valid = Boolean(
        s.items.data.length === 1 && !s.items.has_more && !s.pause_collection &&
        item.quantity === 1 && item.price && isPlusPrice(item.price, price) &&
        item.current_period_end > item.current_period_start,
      );
      return result({
        kind: "subscription", customer, valid,
        state: event.type === "customer.subscription.deleted" ? "canceled" : s.status,
        start: item?.current_period_start || 0,
        end: Math.min(item?.current_period_end || 0, s.cancel_at ?? Infinity),
        cancelling: Boolean(s.cancel_at_period_end || s.cancel_at),
        initial: event.type === "customer.subscription.created",
      }, s.id);
    }
    case "invoice.paid":
    case "invoice.payment_failed":
    case "invoice.payment_action_required":
    case "invoice.voided": {
      const i = event.data.object;
      const sub = id(i.parent?.subscription_details?.subscription);
      const customer = id(i.customer);
      const lines = i.lines.data;
      if (!sub || !customer || !lines.some((l) => id(l.pricing?.price_details?.price) === price)) return null;
      const line = lines[0];
      const paid = event.type === "invoice.paid" && i.status === "paid" &&
        i.amount_paid === 1000 && i.currency === "usd" && lines.length === 1 &&
        !i.lines.has_more && line.quantity === 1 && line.amount === 1000;
      return result({
        kind: "invoice", customer, paid, voided: event.type === "invoice.voided",
        end: line.period.end,
      }, sub, i.id);
    }
    case "invoice_payment.paid": {
      const p = event.data.object;
      const invoice = id(p.invoice);
      const payment = id(p.payment.payment_intent) || id(p.payment.charge);
      return invoice && payment ? result({ kind: "payment" }, null, invoice, payment) : null;
    }
    case "charge.refunded": {
      const c = event.data.object;
      return c.refunded ? result({ kind: "refund" }, null, null, id(c.payment_intent) || c.id) : null;
    }
    case "charge.dispute.created":
    case "charge.dispute.closed": {
      const d = event.data.object;
      return result({
        kind: "dispute", id: d.id, closed: event.type === "charge.dispute.closed",
        blocked: !["won", "warning_closed"].includes(d.status),
      }, null, null, id(d.payment_intent) || id(d.charge));
    }
    case "radar.early_fraud_warning.created":
    case "radar.early_fraud_warning.updated": {
      const w = event.data.object;
      return result({ kind: "warning", actionable: w.actionable }, null, null, id(w.payment_intent) || id(w.charge));
    }
    default:
      return null;
  }
}

// Stripe does not guarantee delivery order. Derive access from the verified
// payment AND the matching subscription. Never extend a paid month merely
// because Stripe created a new period or the buyer visited the success URL.
export function plusStatus(events: PlusEvent[], customer: string) {
  let current: (Subscription & { created: number }) | undefined;
  let checkout: (Checkout & { created: number; invoice: string | null }) | undefined;
  const invoices = new Map<string, number>();
  const voided = new Set<string>();
  const blocked = new Set<string>();
  const disputes = new Map<string, { payment: string; closed: boolean; blocked: boolean }>();
  const payments = new Map<string, string>();
  let ended = false;
  for (const e of events) {
    const f = e.fact;
    const created = Number(e.created); // pg returns bigint as a string by default.
    if ("customer" in f && f.customer !== customer) continue;
    if (f.kind === "checkout") {
      if (!checkout || created > checkout.created || (created === checkout.created && f.paid)) {
        checkout = { ...f, created, invoice: e.invoice_id };
      }
    } else if (f.kind === "subscription") {
      if (f.state === "canceled" || f.state === "incomplete_expired") ended = true;
      // Initial incomplete and subsequent active snapshots frequently share a second.
      if (!current || created > current.created ||
          (created === current.created && (current.initial && !f.initial ||
            current.state === "incomplete" && f.state === "active" ||
            !f.initial && (!f.valid || f.cancelling)))) current = { ...f, created };
    } else if (f.kind === "invoice" && e.invoice_id) {
      if (f.paid) invoices.set(e.invoice_id, f.end);
      if (f.voided) voided.add(e.invoice_id);
    } else if (f.kind === "payment" && e.invoice_id && e.payment_id) {
      payments.set(e.payment_id, e.invoice_id);
    } else if (f.kind === "refund" && e.payment_id) {
      blocked.add(e.payment_id);
    } else if (f.kind === "dispute" && e.payment_id && !disputes.get(f.id)?.closed) {
      disputes.set(f.id, { payment: e.payment_id, closed: f.closed, blocked: f.blocked });
    }
  }
  for (const d of disputes.values()) if (d.blocked) blocked.add(d.payment);
  for (const payment of blocked) {
    const invoice = payments.get(payment);
    if (invoice) voided.add(invoice);
  }
  const open = Boolean(checkout && !ended && (!checkout.failed || current?.state === "active"));
  let until = 0;
  if (open && current?.valid && current.state === "active" && checkout) {
    // The first paid Checkout can arrive before the paid invoice. This
    // fallback cannot follow the subscription into a subsequent month.
    if (checkout.paid && checkout.created >= current.start && current.end <= checkout.created + 32 * 86400 &&
        (!checkout.invoice || !voided.has(checkout.invoice))) until = current.end;
    for (const [invoice, end] of invoices) {
      if (!voided.has(invoice)) until = Math.max(until, Math.min(current.end, end));
    }
  }
  return { open, until, cancelling: Boolean(open && current?.cancelling) };
}
