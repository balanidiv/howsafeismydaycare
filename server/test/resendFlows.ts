import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import type pg from "pg";
import { Webhook } from "standardwebhooks";
import { sendAlertDigest, type SendEmail } from "../src/alerts.js";
import { accountFor } from "../src/clerk.js";
import { createApp } from "../src/web.js";

const env = {
  RESEND_API_KEY: "fixture",
  ALERTS_FROM: "Safe Daycares <alerts@example.org>",
  RESEND_WEBHOOK_SECRET: "whsec_" + randomBytes(32).toString("base64"),
  PUBLIC_BASE_URL: "https://example.org",
  TOKEN_SECRET: "fixture",
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_PUBLISHABLE_KEY: "pk_test_mock",
  CLERK_SIGN_IN_URL: "https://accounts.example.org/sign-in",
};

// Register in the serial PostgreSQL suite. No provider or production database is used.
export function resendFlows(
  test: (name: string, fn: () => Promise<void>) => void,
  db: () => pg.Pool, reset: () => Promise<void>,
) {
  const event = (key: string) => db().query(
    `INSERT INTO diff_events (event_type,operation_number,source_key,content_hash,payload)
     VALUES ('new_violation','810001',$1,'fixture',jsonb_build_object('standard_number_description',$1::text))`,
    [key],
  );
  const setup = async (n: number) => {
    await reset();
    await db().query("DELETE FROM resend_events");
    await db().query(
      `WITH parents AS (
        INSERT INTO subscribers (clerk_user_id,email,confirmed_at)
        SELECT 'user_'||i, 'parent'||i||'@example.org', now() FROM generate_series(1,$1::int) i
        RETURNING id)
       INSERT INTO subscriptions (subscriber_id,operation_number) SELECT id,'810001' FROM parents`, [n],
    );
    await event("First standard");
  };
  const send = (sendEmail?: SendEmail, cap?: string) => sendAlertDigest({
    db: db(), env: { ...env, EMAIL_DAILY_CAP: cap }, verify: async () => true, sendEmail,
  });

  test("101 recipients clear across the UTC limit exactly once, even as new work arrives", async () => {
    await setup(101);
    const first: string[] = [], second: string[] = [];
    const keys = new Set<string>();
    const capture: SendEmail = async ({ to, text, idempotencyKey }) => {
      assert.ok(!keys.has(idempotencyKey));
      keys.add(idempotencyKey);
      if (text.includes("First standard")) first.push(to);
      if (text.includes("Next standard")) second.push(to);
      return "receipt-" + keys.size;
    };
    assert.deepEqual(await send(capture), { sent: 100, queued: 1, failed: 0 });
    assert.deepEqual(await send(capture), { sent: 0, queued: 1, failed: 0 });
    assert.equal(first.length, 100);
    await db().query("UPDATE email_log SET sent_at=now()-interval '1 day'");
    await event("Next standard");
    assert.deepEqual(await send(capture, "1"), { sent: 1, queued: 100, failed: 0 });
    assert.equal(new Set(first).size, 101, "the previously deferred mailbox is first in line");
    assert.deepEqual(await send(capture, "101"), { sent: 100, queued: 0, failed: 0 });
    assert.deepEqual(await send(capture, "101"), { sent: 0, queued: 0, failed: 0 });
    assert.equal(first.length, 101);
    assert.deepEqual(second.sort(), first.sort());
    assert.equal((await db().query("SELECT 1 FROM email_log WHERE resend_id IS NOT NULL")).rowCount, 201);
  });

  test("1,501 eligible recipients respect a site-wide 1,500 email limit without charging SMS", async () => {
    await setup(1501);
    await db().query("INSERT INTO email_log (kind) VALUES ('sms'),('other')");
    const sent = new Set<string>();
    const capture: SendEmail = async ({ to }) => {
      assert.ok(!sent.has(to));
      sent.add(to);
      return "plan-" + sent.size;
    };
    assert.deepEqual(await send(capture, "1500"), { sent: 1499, queued: 2, failed: 0 });
    assert.deepEqual(await send(capture, "1500"), { sent: 0, queued: 2, failed: 0 });
    await db().query("UPDATE email_log SET sent_at=now()-interval '1 day'");
    assert.deepEqual(await send(capture, "1500"), { sent: 2, queued: 0, failed: 0 });
    assert.equal(sent.size, 1501);
  });

  test("Resend throttling defers all remaining recipients and preserves the exact retry", async () => {
    await setup(2);
    const original = globalThis.fetch;
    const attempts: string[] = [];
    try {
      globalThis.fetch = async (url, init) => {
        assert.equal(String(url), "https://api.resend.com/emails");
        attempts.push(new Headers(init?.headers).get("Idempotency-Key")! + String(init?.body));
        if (attempts.length === 1) return new Response("", { status: 429, headers: { "retry-after": "1000" } });
        return Response.json({ id: "limited-" + attempts.length });
      };
      assert.deepEqual(await send(), { sent: 0, queued: 2, failed: 0 });
      assert.deepEqual(await send(), { sent: 0, queued: 2, failed: 0 }, "respect the provider delay");
      assert.equal(attempts.length, 1);
      assert.equal((await db().query("SELECT 1 FROM subscriptions WHERE last_event_id>0")).rowCount, 0);
      assert.equal((await db().query("SELECT 1 FROM subscribers WHERE pending_email_attempts>0")).rowCount, 0);
      await db().query("UPDATE alert_health SET resend_retry_at=now()-interval '1 minute'");
      assert.deepEqual(await send(), { sent: 2, queued: 0, failed: 0 });
      assert.equal(attempts[1], attempts[0]);
      assert.deepEqual(await send(), { sent: 0, queued: 0, failed: 0 });
      assert.equal(attempts.length, 3);
    } finally {
      globalThis.fetch = original;
    }
  });

  test("an outage stops the batch, uncertain sends stop before the idempotency deadline", async () => {
    await setup(4);
    let attempts = 0;
    const timeout = async () => { attempts++; throw new Error("timeout"); };
    assert.deepEqual(await send(timeout), { sent: 0, queued: 1, failed: 3 });
    assert.equal(attempts, 3);
    await db().query(`UPDATE subscribers SET pending_email_started_at=now()-interval '23 hours'
      WHERE pending_email_attempts=1`);
    assert.deepEqual(await send(async () => "fresh-4"), { sent: 1, queued: 0, failed: 3 });
    assert.equal((await db().query("SELECT 1 FROM subscriptions WHERE last_event_id=0")).rowCount, 3);
    await setup(1);
    attempts = 0;
    for (let n = 0; n < 8; n++) assert.equal((await send(timeout)).failed, 1);
    assert.equal(attempts, 6);
    assert.equal((await db().query("SELECT 1 FROM email_log")).rowCount, 0);
  });

  test("large plans leave time for the next scheduled check and resume without replay", async () => {
    await setup(3);
    const original = Date.now;
    const seen = new Set<string>();
    try {
      const capture: SendEmail = async msg => {
        assert.ok(!seen.has(msg.to));
        seen.add(msg.to);
        if (seen.size === 1) Date.now = () => original() + 8 * 60 * 1000;
        return "large-" + seen.size;
      };
      assert.deepEqual(await send(capture, "1500"), { sent: 1, queued: 2, failed: 0 });
      Date.now = original;
      assert.deepEqual(await send(capture, "1500"), { sent: 2, queued: 0, failed: 0 });
      assert.equal(seen.size, 3);
    } finally {
      Date.now = original;
    }
  });

  test("signed Resend outcomes survive races and replays, hold only affected mailboxes and report failures", async () => {
    await setup(5);
    await db().query(`INSERT INTO refresh_runs
      (status,finished_at,full_snapshot,facilities_seen,inspections_seen,violations_seen)
      VALUES ('ok',now(),true,1,1,1);
      INSERT INTO alert_health (worker_configured,import_ok,delivery_ok) VALUES (true,true,true)
      ON CONFLICT (singleton) DO UPDATE SET checked_at=now(),worker_configured=true,import_ok=true,delivery_ok=true`);
    const identity = (i: number) => ({ userId: "user_" + i, email: "parent" + i + "@example.org" });
    const server = createApp(env, { db: db(), auth: {
      middleware: (_req, _res, next) => next(), identity: async () => identity(1), logout: async () => {},
    } }).listen(0, "127.0.0.1");
    await new Promise(resolve => server.once("listening", resolve));
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const webhooks = new Webhook(env.RESEND_WEBHOOK_SECRET);
    const post = async (kind: string, receipt: string, id: string, options: {
      tamper?: boolean; stale?: boolean; from?: string; tag?: string;
    } = {}) => {
      const at = new Date(Date.now() - (options.stale ? 600000 : 0));
      const data = { email_id: receipt, from: options.from ?? env.ALERTS_FROM,
        tags: { application: options.tag ?? "safe-daycares" }, subject: "Private subject", to: ["private@example.org"] };
      const body = JSON.stringify({ type: "email." + kind, data });
      return (await fetch(base + "/hooks/resend", {
        method: "POST", headers: {
          "Content-Type": "application/json", "svix-id": id,
          "svix-timestamp": String(Math.floor(at.getTime() / 1000)),
          "svix-signature": webhooks.sign(id, at, body),
        }, body: options.tamper ? body + " " : body,
      })).status;
    };
    const health = async (status: number) => {
      const result = await fetch(base + "/ready/alerts");
      assert.equal(result.status, status);
      return (await result.json()).provider;
    };
    try {
      assert.equal(await post("bounced", "mail-1", "bad", { tamper: true }), 400);
      assert.equal(await post("bounced", "mail-1", "old", { stale: true }), 400);
      assert.equal(await post("bounced", "other", "foreign", { from: "staff@example.org" }), 200);
      assert.equal(await post("complained", "other", "different", { tag: "other" }), 200);
      assert.equal(await post("opened", "other", "opened"), 200);
      assert.equal((await db().query("SELECT 1 FROM resend_events")).rowCount, 0);
      // A webhook can arrive before the worker commits the accepted send.
      assert.equal(await post("bounced", "mail-1", "early"), 200);
      assert.equal(await post("failed", "other-isolated-db", "isolated"), 200);
      assert.deepEqual(await health(200), { configured: true, failed: false, suppressed: false, unconfirmed: false });
      assert.equal((await send(async msg => "mail-" + msg.to.match(/\d+/)![0])).sent, 5);
      assert.equal(await post("bounced", "mail-1", "early"), 200);
      assert.equal(await post("bounced", "mail-1", "replay"), 200);
      assert.equal(await post("complained", "mail-2", "complaint"), 200);
      assert.equal(await post("delivered", "mail-2", "late-delivery"), 200);
      assert.equal(await post("suppressed", "mail-3", "suppression"), 200);
      assert.equal(await post("delivered", "mail-4", "ok"), 200);
      const rows = (await db().query("SELECT * FROM resend_events")).rows;
      assert.equal(rows.length, 6);
      assert.doesNotMatch(JSON.stringify(rows), /@|Private subject|user_/);
      assert.equal((await health(200)).suppressed, true);
      await db().query("UPDATE email_log SET sent_at=now()-interval '1 hour' WHERE resend_id='mail-5'");
      assert.equal((await health(503)).unconfirmed, true);
      assert.equal(await post("failed", "mail-5", "failure"), 200);
      assert.deepEqual(await health(503), { configured: true, failed: true, suppressed: true, unconfirmed: false });
      for (let i = 1; i <= 5; i++) assert.equal((await accountFor(db(), identity(i)))?.emailBlocked, i <= 3);
      const alerts = await (await fetch(base + "/alerts")).text();
      assert.match(alerts, /Email delivery to parent1@example\.org is paused/);
      assert.doesNotMatch(alerts, /parent[2-5]@example\.org/);
      await event("Next standard");
      const received: string[] = [];
      assert.equal((await send(async msg => { received.push(msg.to); })).sent, 2);
      assert.deepEqual(received.sort(), [identity(4).email, identity(5).email]);
      const restored = await accountFor(db(), { userId: "user_1", email: "replacement@example.org" });
      assert.equal(restored?.emailBlocked, false);
      assert.equal((await send(async msg => { received.push(msg.to); })).sent, 1);
      assert.equal(received.at(-1), "replacement@example.org");
      await db().query("UPDATE resend_events SET received_at=now()-interval '25 hours'");
      assert.equal((await health(200)).failed, false);
      assert.equal((await accountFor(db(), identity(1)))?.emailBlocked, true);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
}
