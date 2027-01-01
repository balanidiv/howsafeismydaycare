import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import Stripe from "stripe";
import { hostedClerkProvider } from "../src/clerkEvents.js";
import { sendAlertDigest } from "../src/alerts.js";
import { verifyRecipient } from "../src/clerk.js";
import { billingConfigured, accountsConfigured, clerkFrontend } from "../src/config.js";
import { createApp } from "../src/web.js";

const secret = randomBytes(32);
const env = {
  CLERK_PUBLISHABLE_KEY: "pk_live_" + Buffer.from("clerk.example.org$").toString("base64url"),
  CLERK_INSTANCE_ID: "ins_example", CLERK_SIGN_IN_URL: "https://accounts.example.org/sign-in",
  CLERK_WEBHOOK_SIGNING_SECRET: "whsec_" + secret.toString("base64"),
  RESEND_API_KEY: "test", ALERTS_FROM: "mail@example.org", TOKEN_SECRET: "test",
  PUBLIC_BASE_URL: "https://example.org", STRIPE_PAYMENT_LINK_ID: "plink_safe",
  STRIPE_PRICE_ID: "price_safe", STRIPE_PAYMENT_LINK_URL: "https://buy.stripe.com/test_safe",
  STRIPE_PORTAL_URL: "https://billing.stripe.com/p/login/test_safe", STRIPE_WEBHOOK_SECRET: "whsec_test",
};
const email = "parent@example.org";
const user = {
  id: "user_example", updated_at: Date.now(), primary_email_address_id: "id1",
  email_addresses: [{ id: "id1", email_address: email, verification: { status: "verified" } }],
  external_accounts: [{ provider: "oauth_google", email_address: email, verification: { status: "verified" } }],
};
const session = {
  id: "sess_example", user_id: user.id, status: "active", expire_at: Date.now() + 3600000, user: null,
};

export async function setupHosted(db: pg.Pool) {
  await db.query("TRUNCATE plus_events,clerk_sessions,clerk_identities");
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = createLocalJWKSet({ keys: [{ ...await exportJWK(publicKey), kid: "local", alg: "RS256" }] });
  const auth = hostedClerkProvider(env, () => db, keys);
  const server = createApp(env, { db, auth }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const now = Math.floor(Date.now() / 1000);
  const cookie = async (claims = {}) => "__session=" + await new SignJWT({
    sid: session.id, sub: user.id, azp: env.PUBLIC_BASE_URL, iss: clerkFrontend(env),
    iat: now, nbf: now - 5, exp: now + 60, sts: "active", ...claims,
  }).setProtectedHeader({ alg: "RS256", kid: "local" }).sign(privateKey);
  const signed = await cookie();
  const get = (path: string, c = signed) => fetch(base + path, { redirect: "manual", headers: { cookie: c } });
  const post = (path: string, fields = {}, origin = env.PUBLIC_BASE_URL) => fetch(base + path, {
    method: "POST", redirect: "manual", body: new URLSearchParams(fields), headers: { cookie: signed, origin },
  });
  async function clerk(type: string, data: unknown, instance = env.CLERK_INSTANCE_ID, age = 0, tamper = false) {
    const body = JSON.stringify({ object: "event", type, data, instance_id: instance, timestamp: Date.now() });
    const stamp = String(now - age);
    const id = "msg_test";
    const signature = createHmac("sha256", secret).update([id, stamp, body].join(".")).digest("base64");
    return (await fetch(base + "/hooks/clerk", {
      method: "POST", headers: {
        "content-type": "application/json", "svix-id": id, "svix-timestamp": stamp, "svix-signature": "v1," + signature,
      }, body: tamper ? body + " " : body,
    })).status;
  }
  let count = 0;
  async function stripe(type: string, obj: unknown, opts: {
    time?: number; id?: string; live?: boolean; tamper?: boolean;
  } = {}) {
    const payload = JSON.stringify({
      type, id: opts.id || "evt_" + ++count, livemode: opts.live || false,
      created: now + (opts.time || 0), data: { object: obj },
    });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
    return (await fetch(base + "/hooks/stripe", {
      method: "POST", headers: { "content-type": "application/json", "stripe-signature": signature },
      body: opts.tamper ? payload + " " : payload,
    })).status;
  }
  async function login() {
    assert.equal(await clerk("user.created", user), 200);
    assert.equal(await clerk("session.created", session), 200);
    assert.equal((await get("/alerts/session")).status, 200);
  }
  async function status(c = signed) { return (await (await get("/alerts/session", c)).json()); }
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { cookie, get, post, clerk, stripe, login, status, close, now, env, email };
}

function payment(now: number) {
  const customer = "cus_safe";
  const id = "sub_safe";
  const end = now + 30 * 86400;
  const price = {
    id: env.STRIPE_PRICE_ID, unit_amount: 1000, currency: "usd", billing_scheme: "per_unit",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" },
  };
  const item = { quantity: 1, price, current_period_start: now - 1, current_period_end: end };
  const sub = { id, customer, status: "active", items: { data: [item] }, metadata: { application: "safedaycares" } };
  const checkout = {
    customer, customer_details: { email }, subscription: id, currency: "usd", mode: "subscription",
    payment_status: "paid", amount_total: 1000, payment_link: env.STRIPE_PAYMENT_LINK_ID, invoice: "in_safe",
  };
  const invoice = {
    customer, id: "in_safe", status: "paid", currency: "usd", amount_paid: 1000,
    parent: { subscription_details: { subscription: id } },
    lines: { data: [{ amount: 1000, quantity: 1, period: { end }, pricing: { price_details: { price: price.id } } }] },
  };
  return { sub, checkout, invoice, item, end };
}

// Run serially with the other PostgreSQL tests so fixture resets cannot overlap.
export function hostedFlows(
  dbTest: (name: string, f: () => Promise<void>) => void, pool: () => pg.Pool, reset: () => Promise<void>,
) {
  function run(name: string, fn: (app: Awaited<ReturnType<typeof setupHosted>>) => Promise<void>) {
    dbTest(name, async () => {
      await reset();
      const app = await setupHosted(pool());
      try { await fn(app); } finally { await app.close(); }
    });
  }

  run("directory city shortcuts match the campus city and preserve ordinary name searches", async (a) => {
    await pool().query(`UPDATE facilities SET city='AUSTIN', operation_name='Pine School' WHERE operation_number='810001'`);
    await pool().query(`UPDATE facilities SET city='LEANDER', operation_name='Austin Academy' WHERE operation_number='810002'`);

    const city = await (await a.get("/?city=Austin")).text();
    assert.match(city, /<h2>Austin daycares<\/h2>/);
    assert.match(city, /Pine School/);
    assert.doesNotMatch(city, /Austin Academy|directory-map.js/);
    assert.match(city, /href="\/tx\/810001\?city=Austin"/);
    const record = await (await a.get("/tx/810001?city=Austin")).text();
    assert.match(record, /href="\/\?city=Austin">Austin daycares/);

    const typed = await (await a.get("/?q=Austin")).text();
    assert.match(typed, /Pine School/);
    assert.match(typed, /Austin Academy/);
    const changed = await (await a.get("/?city=Austin&q=Leander")).text();
    assert.match(changed, /Austin Academy/);
    assert.doesNotMatch(changed, /Pine School/);
  });

  run("HHSC short numbers and compact pairs resolve to the same daycare without changing follow IDs", async (a) => {
    await a.login();
    await pool().query(`UPDATE facilities SET operation_number='76543- 21', operation_name='Pine School'
      WHERE operation_number='810001'`);
    // Numeric searches can also match a ZIP or a different provider's database ID.
    await pool().query(`UPDATE facilities SET operation_id='76543', operation_name='Acorn Center', zipcode='76543'
      WHERE operation_number='810002'`);
    try {
      for (const query of ["76543", "76543-21", "76543- 21", "76543 – 21"]) {
        const encoded = encodeURIComponent(query);
        for (const route of ["/", "/alerts"]) {
          const page = await a.get(route + "?q=" + encoded);
          assert.equal(page.status, 200);
          const html = await page.text();
          assert.ok(html.includes("Pine School") && html.includes("Operation #76543- 21"));
          if (query === "76543") assert.ok(html.indexOf("Pine School") < html.indexOf("Acorn Center"));
          else assert.ok(!html.includes("Acorn Center"));
        }
        const direct = await a.get("/tx/" + encoded + "?q=Austin&page=2");
        if (query === "76543- 21") {
          assert.equal(direct.status, 200);
          assert.match(await direct.text(), /HHSC may show this as operation #76543/);
        } else {
          assert.equal(direct.status, 302);
          assert.equal(direct.headers.get("location"), "/tx/76543-%2021?q=Austin&page=2");
        }
      }
      assert.equal((await a.get("/tx/7654")).status, 404);
      assert.equal((await a.get("/tx/76543-22")).status, 404);
      // A forged or stale form using just the prefix cannot attach to a new location.
      assert.equal((await a.post("/alerts/add", { number: "76543" })).headers.get("location"), "/alerts?notice=unavailable");
      assert.equal((await a.post("/alerts/add", { number: "76543- 21" })).headers.get("location"), "/alerts?notice=added");
      assert.equal((await pool().query("SELECT operation_number FROM subscriptions")).rows[0].operation_number, "76543- 21");
      await pool().query(`UPDATE facilities SET operation_number='76543- 22' WHERE operation_number='810003'`);
      assert.equal((await a.get("/tx/76543")).status, 404);
      assert.equal((await a.get("/tx/76543-21")).status, 302);
      await pool().query(`UPDATE facilities SET operation_number='76543' WHERE operation_number='810004'`);
      assert.equal((await a.get("/tx/76543")).status, 200);
    } finally {
      // Restore numbers used by the surrounding test fixtures.
      await pool().query(`DELETE FROM subscriptions;
        DELETE FROM facilities WHERE operation_number IN ('76543', '76543- 21', '76543- 22', '810002')`);
    }
  });

  run("hosted Google login requires a signed active session plus current verified primary Google email", async (a) => {
    assert.ok(accountsConfigured(env) && billingConfigured(env));
    assert.ok(!accountsConfigured({ ...env, PUBLIC_BASE_URL: "https://other.org" }));
    assert.ok(!billingConfigured({ ...env, RAILWAY_ENVIRONMENT: "production" }));
    assert.ok(!billingConfigured({ ...env, STRIPE_PAYMENT_LINK_URL: "https://buy.stripe.com.example.org/test_safe" }));
    const guest = await a.get("/alerts?q=810001");
    const html = await guest.text();
    assert.equal(html.match(/>Continue with Google<\/a>/g)?.length, 1);
    assert.doesNotMatch(html, /data-plan-href|checkout|\$10|renew|upgrade|%23plan/i);
    assert.match(html, /class="chosen-daycare"/);
    assert.match(html, /Free violation alerts/);
    assert.match(html, /Follow up to 5 daycares/);
    assert.match(html, /clerk\.example\.org\/npm/);
    assert.match(html, /%3Fq%3D810001/);
    assert.ok(!html.includes("buy.stripe.com"));
    assert.equal((await a.get("/alerts/client.js")).status, 200);
    assert.ok(!(await a.status()).signedIn);
    assert.equal(await a.clerk("session.created", session, "ins_other"), 400);
    assert.equal(await a.clerk("session.created", session, undefined, 601), 400);
    assert.equal(await a.clerk("session.created", session, undefined, 0, true), 400);
    assert.equal(await a.clerk("session.created", session), 200);
    assert.ok(!(await a.status()).signedIn);
    assert.equal(await a.clerk("user.created", user), 200);
    assert.deepEqual(await a.status(), { signedIn: true, paid: false });
    for (const override of [
      { azp: "https://wrong.example.org" }, { sid: "other" }, { sub: "other" }, { exp: a.now - 60 },
      { iss: "https://other.example.org" }, { sts: "pending" }, { act: { sub: user.id } },
    ]) assert.ok(!(await a.status(await a.cookie(override))).signedIn);
    assert.ok(!(await a.status("__session=invalid")).signedIn);
    const verify = verifyRecipient(env, pool());
    assert.ok(await verify(user.id, email));
    assert.ok(!await verify(user.id, "other@example.org"));
    assert.equal(await a.clerk("user.updated", { ...user, updated_at: user.updated_at + 100, external_accounts: [] }), 200);
    assert.equal(await a.clerk("user.created", user), 200);
    assert.ok(!(await a.status()).signedIn);
    assert.ok(!await verify(user.id, email));
    assert.equal(await a.clerk("user.updated", { ...user, updated_at: user.updated_at + 200 }), 200);
    assert.ok((await a.status()).signedIn);
    assert.equal((await a.post("/alerts/logout")).status, 200);
    assert.equal(await a.clerk("session.created", session), 200);
    assert.ok(!(await a.status()).signedIn);
    assert.ok(await verify(user.id, email));
    assert.equal(await a.clerk("user.deleted", { id: user.id }), 200);
    assert.equal(await a.clerk("user.created", user), 200);
    assert.ok(!await verify(user.id, email));
  });

  run("Google revocation blocks sessions and disabled identities hold delivery without losing pending mail", async (a) => {
    await a.login();
    assert.equal((await a.post("/alerts/add", { number: "810001" })).headers.get("location"), "/alerts?notice=added");
    const event = async (key: string) => pool().query(
      `INSERT INTO diff_events (event_type,operation_number,source_key,content_hash,payload,alertable)
       VALUES ('new_violation','810001',$1,'test','{}',true)`, [key],
    );
    const recipients: string[] = [];
    const send = (instance = env.CLERK_INSTANCE_ID) => sendAlertDigest({
      env: { ...env, CLERK_INSTANCE_ID: instance }, db: pool(),
      sendEmail: async (msg) => { recipients.push(msg.to); },
    });
    assert.equal(await a.clerk("session.revoked", { ...session, status: "revoked" }), 200);
    assert.equal(await a.clerk("session.created", session), 200);
    assert.ok(!(await a.status()).signedIn);
    await event("held");
    assert.equal((await send("ins_wrong")).failed, 1);
    await a.clerk("user.updated", { ...user, updated_at: user.updated_at + 1, locked: true });
    assert.deepEqual(await send(), { sent: 0, failed: 0, queued: 0 });
    await a.clerk("user.updated", { ...user, updated_at: user.updated_at + 2 });
    assert.equal((await send()).sent, 1);
    assert.equal((await send()).sent, 0);
    await a.clerk("user.deleted", { id: user.id });
    await event("deleted");
    assert.deepEqual(await send(), { sent: 0, failed: 0, queued: 0 });
    assert.deepEqual(recipients, [email]);
  });

  run("five free follows reach the dashboard and email without creating a Stripe customer", async (a) => {
    await a.login();
    const follow = async (n: number) =>
      (await a.post("/alerts/add", { number: String(810000 + n) })).headers.get("location");
    for (let n = 1; n <= 5; n++) assert.equal(await follow(n), "/alerts?notice=added");
    assert.equal(await follow(6), "/alerts?notice=full");
    assert.equal(await follow(5), "/alerts?notice=already");
    assert.deepEqual(await a.status(), { signedIn: true, paid: false });
    const record = await (await a.get("/tx/810001")).text();
    assert.match(record, /Get free violation alerts/);
    assert.match(record, /href="\/alerts\?q=810001"/);
    const addEvents = async (key: string) => pool().query(
      `INSERT INTO diff_events (event_type,operation_number,source_key,content_hash,payload,alertable)
       SELECT 'new_violation',n::text, $1 || n::text, 'test', '{}', true
       FROM generate_series(810001,810006) n`, [key]);
    await addEvents("batch");
    const page = await (await a.get("/alerts?q=810006")).text();
    assert.match(page, /5 of 5 followed/);
    assert.doesNotMatch(page, /Upgrade|Stripe|\$10|Paused|\/alerts\/add|\/alerts\/billing|checkout/i);
    const recent = page.slice(page.indexOf("Recent violations"));
    const messages: string[] = [];
    // Production worker has no Stripe configuration at all.
    const workerEnv = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith("STRIPE_")));
    const send = () => sendAlertDigest({ env: workerEnv, db: pool(), sendEmail: async msg => { messages.push(msg.html); } });
    assert.equal((await send()).sent, 1);
    assert.equal((await send()).sent, 0);
    for (const source of [recent, messages[0]]) {
      for (let n = 1; n <= 5; n++) assert.ok(source.includes("/tx/81000" + n));
      assert.ok(!source.includes("/tx/810006"));
    }
    assert.doesNotMatch(messages[0], /Plus|upgrade|billing|checkout/i);
    await a.post("/alerts/remove", { number: "810001" });
    assert.equal(await follow(6), "/alerts?notice=added");
    assert.equal((await send()).sent, 0, "no backfill after replacing a follow");
    await addEvents("next");
    assert.equal((await send()).sent, 1);
    assert.ok(messages[1].includes("/tx/810006") && !messages[1].includes("/tx/810001"));
    const { rows: [state] } = await pool().query(
      "SELECT stripe_customer_id, paid_until, checkout_reference FROM subscribers WHERE clerk_user_id=$1", [user.id]);
    assert.deepEqual(state, { stripe_customer_id: null, paid_until: null, checkout_reference: null });
  });

  run("old upgrade forms cannot start checkout and legacy events do not change free follows", async (a) => {
    await a.login();
    assert.equal((await a.post("/alerts/upgrade", {}, "https://other.example.org")).status, 403);
    const redirect = await a.get("/alerts?notice=returned&session_id=untrusted");
    assert.equal(redirect.status, 303);
    assert.equal(redirect.headers.get("location"), "/alerts");
    assert.doesNotMatch(await (await a.get("/alerts?notice=returned")).text(), /payment|checkout|billing/i);
    const upgrade = async () => (await a.post("/alerts/upgrade")).headers.get("location");
    assert.deepEqual(await Promise.all([upgrade(), upgrade()]), ["/alerts", "/alerts"]);
    assert.equal((await a.post("/alerts/billing")).status, 404);
    const reference = randomBytes(32).toString("hex");
    await pool().query("UPDATE subscribers SET checkout_reference=$1 WHERE clerk_user_id=$2", [reference, user.id]);
    const { sub, checkout, invoice, end } = payment(a.now);
    const completed = { ...checkout, client_reference_id: reference };
    const kind = "checkout.session.completed";
    assert.equal(await a.stripe(kind, completed, { live: true }), 400);
    assert.equal(await a.stripe(kind, completed, { tamper: true }), 400);
    assert.equal(await a.stripe(kind, { ...completed, payment_link: "plink_other" }), 200);
    assert.equal(await a.stripe("invoice.paid", invoice), 200);
    assert.equal(await a.stripe("customer.subscription.created", sub), 200);
    assert.ok(!(await a.status()).paid);
    assert.equal(await a.stripe(kind, completed, { id: "evt_checkout" }), 200);
    assert.equal(await a.stripe(kind, completed, { id: "evt_checkout" }), 200);
    assert.ok((await a.status()).paid);
    assert.equal((await pool().query("SELECT 1 FROM plus_events")).rowCount, 3);
    assert.equal(await upgrade(), "/alerts");
    assert.equal(new URL((await a.post("/alerts/billing")).headers.get("location")!).origin, "https://billing.stripe.com");
    assert.match(await (await a.get("/alerts?notice=returned")).text(), /Manage billing/);
    for (let n = 1; n <= 6; n++) {
      const r = await a.post("/alerts/add", { number: "81000" + n });
      assert.equal(r.headers.get("location"), "/alerts?notice=" + (n <= 5 ? "added" : "full"));
    }
    assert.equal(await a.stripe("customer.subscription.updated", { ...sub, cancel_at: end, cancel_at_period_end: true }, { time: 4 }), 200);
    assert.match(await (await a.get("/alerts")).text(), /5 of 5 followed/);
    assert.ok((await a.status()).paid);
    await a.stripe("customer.subscription.deleted", sub, { time: 8 });
    await a.stripe("customer.subscription.updated", sub, { time: 6 });
    await a.stripe("invoice.paid", invoice, { time: 10 });
    assert.ok(!(await a.status()).paid);
    assert.doesNotMatch(await (await a.get("/alerts")).text(), /Paused/);
  });

  run("hosted purchases cannot be claimed with another payer or the wrong checkout reference", async (a) => {
    await a.login();
    const { sub, checkout, invoice } = payment(a.now);
    const reference = randomBytes(32).toString("hex");
    await pool().query("UPDATE subscribers SET checkout_reference=$1 WHERE clerk_user_id=$2", [reference, user.id]);
    for (const [n, data] of [
      { customer_details: { email: "other@example.org" }, client_reference_id: reference },
      { customer_details: { email: "other@example.org" } },
      { client_reference_id: "unknown" },
    ].entries()) {
      const id = "sub_test" + n;
      await a.stripe("customer.subscription.created", { ...sub, id });
      await a.stripe("invoice.paid", { ...invoice, id: "in_test" + n, parent: { subscription_details: { subscription: id } } });
      await a.stripe("checkout.session.completed", { ...checkout, ...data, subscription: id, invoice: "in_test" + n });
      assert.ok(!(await a.status()).paid);
    }
    assert.equal((await pool().query("SELECT 1 FROM plus_subscriptions")).rowCount, 0);
    assert.equal((await a.post("/alerts/upgrade")).headers.get("location"), "/alerts");
  });

  run("a pending payment and an invalid quantity cannot activate Plus", async (a) => {
    await a.login();
    const { sub, item, checkout } = payment(a.now);
    const invalid = { ...sub, items: { data: [{ ...item, quantity: 2 }] } };
    await a.stripe("customer.subscription.created", invalid);
    await a.stripe("checkout.session.completed", { ...checkout, payment_status: "unpaid" });
    assert.ok(!(await a.status()).paid);
    assert.doesNotMatch(await (await a.get("/alerts?notice=returned")).text(), /Check payment again|upgrade/i);
    await a.stripe("checkout.session.async_payment_failed", { ...checkout, payment_status: "unpaid" }, { time: 1 });
    assert.ok(!(await a.status()).paid);
    await a.stripe("checkout.session.async_payment_succeeded", checkout, { time: 2 });
    assert.ok(!(await a.status()).paid);
    await a.stripe("customer.subscription.updated", sub, { time: 3 });
    assert.ok((await a.status()).paid);
    await a.stripe("customer.subscription.paused", { ...sub, status: "paused" }, { time: 4 });
    assert.ok(!(await a.status()).paid);
    await a.stripe("customer.subscription.resumed", sub, { time: 5 });
    assert.ok((await a.status()).paid);
  });

  run("subscription updates alone cannot renew Plus and dispute or full refund stops the affected payment", async (a) => {
    await a.login();
    const { sub, item, invoice, end, checkout } = payment(a.now);
    await a.stripe("customer.subscription.created", sub);
    await a.stripe("checkout.session.completed", checkout);
    assert.ok((await a.status()).paid); // Claim a direct, unreferenced link via the verified Google email.
    await a.stripe("invoice.paid", invoice);
    const next = end + 30 * 86400;
    const renewed = { ...sub, items: { data: [{ ...item, current_period_start: end, current_period_end: next }] } };
    await a.stripe("customer.subscription.updated", renewed, { time: 1 });
    const until = async () => (await pool().query("SELECT extract(epoch FROM paid_until)::int AS stop FROM subscribers")).rows[0].stop;
    assert.equal(await until(), end);
    const nextInvoice = { ...invoice, id: "in_second", lines: { data: [{ ...invoice.lines.data[0], period: { end: next } }] } };
    await a.stripe("invoice.payment_failed", { ...nextInvoice, amount_paid: 0, status: "open" });
    assert.equal(await until(), end);
    await a.stripe("invoice.paid", nextInvoice);
    assert.equal(await until(), next);
    const intent = { payment_intent: "pi_second" };
    await a.stripe("charge.dispute.created", { ...intent, id: "dp_one", status: "needs_response" });
    await a.stripe("invoice_payment.paid", { invoice: "in_second", payment: intent });
    assert.equal(await until(), end);
    await a.stripe("charge.dispute.closed", { ...intent, id: "dp_one", status: "won" });
    assert.equal(await until(), next);
    await a.stripe("charge.refunded", { ...intent, refunded: true });
    assert.equal(await until(), end);
    await a.stripe("charge.refunded", { payment_intent: "pi_first", refunded: true });
    await a.stripe("invoice_payment.paid", { invoice: "in_safe", payment: { payment_intent: "pi_first" } });
    assert.ok(!(await a.status()).paid);
    assert.match(await (await a.get("/alerts")).text(), /Follow up to 5 daycares for free/);
  });
}
