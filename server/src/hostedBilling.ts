import type pg from "pg";
import { transaction } from "./follows.js";
import { newToken } from "./hash.js";
import { payerHash, plusStatus, type PlusEvent } from "./plusEvents.js";

// Serializing only webhook writes and first-time claims also covers out-of-order
// invoice, payment and refund events which may initially have no shared key.
const BILLING_LOCK = 592817405;

export async function hostedBillingLink(
  db: pg.Pool, env: NodeJS.ProcessEnv, owner: string, manage: boolean,
) {
  return transaction(db, async (c) => {
    const { rows: [account] } = await c.query(
      `SELECT email,checkout_reference,stripe_customer_id,billing_open,paid_until>now() AS paid
       FROM subscribers WHERE id=$1 AND clerk_user_id IS NOT NULL FOR UPDATE`, [owner],
    );
    if (!account) throw new Error("Sign in first");
    if (manage || account.paid || account.billing_open) {
      if (!account.stripe_customer_id) throw new Error("No billing account");
      const portal = new URL(env.STRIPE_PORTAL_URL!);
      portal.searchParams.set("prefilled_email", account.email);
      return portal.href;
    }
    const reference = account.checkout_reference || newToken();
    if (!account.checkout_reference) {
      await c.query("UPDATE subscribers SET checkout_reference=$2 WHERE id=$1", [owner, reference]);
    }
    const checkout = new URL(env.STRIPE_PAYMENT_LINK_URL!);
    checkout.searchParams.set("client_reference_id", reference);
    checkout.searchParams.set("locked_prefilled_email", account.email);
    return checkout.href;
  });
}

async function project(
  c: pg.PoolClient,
  sub: string,
  env: NodeJS.ProcessEnv,
  unreferencedOwner?: string,
) {
  const { rows } = await c.query<PlusEvent>(
    `WITH invoices AS (
       SELECT DISTINCT invoice_id FROM plus_events WHERE subscription_id=$1 AND invoice_id IS NOT NULL
     ), payments AS (
       SELECT payment_id FROM plus_events JOIN invoices USING (invoice_id) WHERE payment_id IS NOT NULL
     )
     SELECT * FROM plus_events WHERE subscription_id=$1
        OR invoice_id IN (SELECT invoice_id FROM invoices)
        OR payment_id IN (SELECT payment_id FROM payments)
     ORDER BY created,event_id`, [sub],
  );
  const checkout = rows.find((e) => e.subscription_id === sub && e.fact.kind === "checkout")?.fact;
  if (!checkout || checkout.kind !== "checkout") return;
  const prior = await c.query(
    "SELECT subscriber_id,customer_id FROM plus_subscriptions WHERE subscription_id=$1", [sub],
  );
  let owner: string | undefined = prior.rows[0]?.subscriber_id;
  if (owner && prior.rows[0].customer_id !== checkout.customer) throw new Error("Inconsistent customer");
  if (!owner) {
    const match = await c.query(
      `SELECT id,email FROM subscribers WHERE clerk_user_id IS NOT NULL AND
        (checkout_reference=$1 OR ($1::text IS NULL AND id=$2)) FOR UPDATE`,
      [checkout.reference, unreferencedOwner || null],
    );
    if (!match.rowCount || payerHash(match.rows[0].email, env) !== checkout.payer) {
      if (checkout.reference) console.warn("Plus Checkout needs account reconciliation");
      return;
    }
    owner = match.rows[0].id;
  }
  const state = plusStatus(rows, checkout.customer);
  await c.query(
    `INSERT INTO plus_subscriptions
       (subscription_id,subscriber_id,customer_id,paid_until,billing_open,cancelling)
     VALUES ($1,$2,$3,to_timestamp($4),$5,$6)
     ON CONFLICT (subscription_id) DO UPDATE SET paid_until=excluded.paid_until,
       billing_open=excluded.billing_open,cancelling=excluded.cancelling`,
    [sub, owner, checkout.customer, state.until || null, state.open, state.cancelling],
  );
  // A returning customer may have past subscriptions. Cancellation of a
  // previous one must not take away the current paid period.
  await c.query(
    `UPDATE subscribers SET stripe_customer_id=p.customer_id, paid_until=p.paid_until,
       billing_open=p.billing_open, cancelling=p.cancelling
     FROM (SELECT * FROM plus_subscriptions WHERE subscriber_id=$1
       ORDER BY billing_open DESC,paid_until DESC NULLS LAST,subscription_id LIMIT 1) p
     WHERE subscribers.id=$1`, [owner],
  );
}

export async function storePlusEvent(db: pg.Pool, event: PlusEvent, env: NodeJS.ProcessEnv) {
  await transaction(db, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock($1)", [BILLING_LOCK]);
    const { event_id, created, subscription_id, invoice_id, payment_id, fact } = event;
    const stored = await c.query(
      `INSERT INTO plus_events (event_id,created,subscription_id,invoice_id,payment_id,fact)
       VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (event_id) DO NOTHING`,
      [event_id, created, subscription_id, invoice_id, payment_id, fact],
    );
    if (!stored.rowCount) return;
    if (subscription_id) return project(c, subscription_id, env);
    const affected = await c.query(
      `SELECT DISTINCT s.subscription_id FROM plus_events s JOIN plus_events p USING (invoice_id)
       WHERE s.subscription_id IS NOT NULL AND (p.payment_id=$1 OR p.invoice_id=$2)`,
      [payment_id, invoice_id],
    );
    for (const row of affected.rows) await project(c, row.subscription_id, env);
    if (affected.rowCount && fact.kind === "warning" && fact.actionable) {
      console.warn("Stripe Radar flagged a Plus payment for review");
    }
    // Unrelated merchant payment IDs can arrive before we can identify the
    // invoice. Keep a short reconciliation window for late deliveries.
    await c.query(
      `DELETE FROM plus_events e WHERE e.subscription_id IS NULL
       AND e.created<extract(epoch FROM now()-interval '7 days') AND NOT EXISTS (
         SELECT 1 FROM plus_events p JOIN plus_events s USING (invoice_id)
         WHERE s.subscription_id IS NOT NULL AND (p.payment_id=e.payment_id OR s.invoice_id=e.invoice_id)
       )`,
    );
  });
}

// A customer who entered the Payment Link directly has no checkout reference.
// Only the signed-in, verified Google email can claim that unassigned payment.
// Never use a query string, a legacy account, or a browser-provided email.
export async function claimDirectPurchase(
  db: pg.Pool, env: NodeJS.ProcessEnv, account: { id: string; email: string },
) {
  const matches = await db.query(
    `SELECT DISTINCT e.subscription_id FROM plus_events e
     LEFT JOIN plus_subscriptions p USING (subscription_id)
     WHERE e.fact->>'kind'='checkout' AND e.fact->>'reference' IS NULL
       AND e.fact->>'payer'=$1 AND p.subscriber_id IS NULL`,
    [payerHash(account.email, env)],
  );
  if (!matches.rowCount) return false;
  await transaction(db, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock($1)", [BILLING_LOCK]);
    for (const row of matches.rows) await project(c, row.subscription_id, env, account.id);
  });
  return true;
}
