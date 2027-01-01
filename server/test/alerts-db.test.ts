import { once } from "node:events";
import { hostedFlows, setupHosted } from "./hostedFlows.js";
import { resendFlows } from "./resendFlows.js";
import { accountFor } from "../src/clerk.js";
import type { AddressInfo } from "node:net";
import { createApp } from "../src/web.js";
import { notifyReports } from "../src/recordReports.js";
import { follow, transaction } from "../src/follows.js";
import { reconcile, type Billing } from "../src/billing.js";
import twilio from "twilio";

import { searchFacilities } from "../src/queries.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import pg from "pg";
import { sendAlertDigest, unsubscribeByToken } from "../src/alerts.js";
import { resetPool } from "../src/db.js";
import { sha256Hex, unsubscribeToken } from "../src/hash.js";
import { migrate } from "../src/migrate.js";
import { REFRESH_LOCK, SUPPORT_EMAIL } from "../src/config.js";
import { refreshTexas } from "../src/refresh.js";

const fixtures = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/soda-pages.json"), "utf8"),
);

const TEST_URL = process.env.TEST_DATABASE_URL || "";
const skipDb = !TEST_URL;

async function connectDb(): Promise<pg.Pool> {
  return new pg.Pool({ connectionString: TEST_URL, max: 4 });
}

function sodaFetch(payload: {
  operations?: Record<string, unknown>[];
  activities?: Record<string, unknown>[];
  deficiencies?: Record<string, unknown>[];
}) {
  return async (url: string) => {
    const u = new URL(url);
    const ds = u.pathname.split("/").pop()?.replace(".json", "");
    let body: unknown[] = [];
    if (ds === "bc5r-88dy") body = payload.operations || fixtures.page1;
    else if (ds === "m5q4-3y3d") body = payload.activities || fixtures.inspections;
    else if (ds === "tqgd-mf4x") body = payload.deficiencies || fixtures.violations;
    const result = u.searchParams.has("$select") ? [{ n: String(body.length) }] : body;
    return { ok: true, status: 200, json: async () => result };
  };
}

let pool: pg.Pool | undefined;

before(async () => {
  if (skipDb) return;
  process.env.DATABASE_URL = TEST_URL;
  process.env.TOKEN_SECRET = "test-unsub-secret";
  await resetPool();
  pool = await connectDb();
  await migrate();
});

after(async () => {
  if (pool) await pool.end();
  await resetPool();
});

function dbTest(name: string, fn: () => Promise<void>) {
  test(name, { skip: skipDb }, fn);
}

function db(): pg.Pool {
  if (!pool) throw new Error("TEST_DATABASE_URL is required");
  return pool;
}

async function seedFacility(operationNumber = "112236") {
  if (!pool) throw new Error("TEST_DATABASE_URL is required");
  await db().query(`DELETE FROM facilities WHERE operation_number = $1`, [operationNumber]);
  await db().query(
    `INSERT INTO facilities (
      operation_id, operation_number, operation_name, operation_type, operation_status,
      raw, content_hash
    ) VALUES ($1, $2, $3, 'Licensed Center', 'Y', '{}'::jsonb, 'seed')
    ON CONFLICT (state, operation_id) DO UPDATE SET
      operation_number = EXCLUDED.operation_number,
      operation_name = EXCLUDED.operation_name`,
    [`op-${operationNumber}`, operationNumber, "Seed Care"],
  );
}

dbTest("digest continues after a Resend failure and keeps a stable unsubscribe token", async () => {
  await seedFacility("100");
  await db().query(`DELETE FROM email_log`);
  await db().query(`DELETE FROM subscriptions`);
  await db().query(`DELETE FROM subscribers`);
  await db().query(`DELETE FROM diff_events`);

  const secret = "test-unsub-secret";
  const a = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribe_token_hash)
     VALUES ('a@example.com', now(), $1) RETURNING id`,
    [sha256Hex(unsubscribeToken(1, secret))],
  );
  const b = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribe_token_hash)
     VALUES ('b@example.com', now(), $1) RETURNING id`,
    [sha256Hex(unsubscribeToken(2, secret))],
  );
  const idA = a.rows[0].id as number;
  const idB = b.rows[0].id as number;
  await db().query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    idA,
    sha256Hex(unsubscribeToken(idA, secret)),
  ]);
  await db().query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    idB,
    sha256Hex(unsubscribeToken(idB, secret)),
  ]);
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number) VALUES ($1, '100'), ($2, '100')`,
    [idA, idB],
  );
  await db().query(
    `INSERT INTO diff_events (event_type, operation_number, operation_id, source_key, content_hash, payload, alertable)
     VALUES ('new_violation', '100', '1', 'nc-digest', 'hash-d', '{}'::jsonb, true)`,
  );

  const env = {
    RESEND_API_KEY: "re_test",
    ALERTS_FROM: "alerts@example.com",
    PUBLIC_BASE_URL: "https://howsafe.example",
    TOKEN_SECRET: secret,
    DATABASE_URL: TEST_URL,
  };
  const to: string[] = [];
  const unsub = new Set<string>();
  const result = await sendAlertDigest({
    env,
    db: db(),
    verify: async () => true,
    sendEmail: async (msg) => {
      to.push(msg.to);
      unsub.add(msg.headers?.["List-Unsubscribe"] || "");
      assert.equal(msg.html.includes("new_violation"), false);
      assert.match(msg.html, /New finding|New severe finding|New moderate finding/);
      if (msg.to === "a@example.com") throw new Error("Resend 500");
    },
  });
  assert.equal(result.failed, 1);
  assert.equal(result.sent, 1);
  assert.deepEqual(to, ["a@example.com", "b@example.com"]);
  assert.equal(unsub.size, 2);

  const watermarks = await db().query(
    `SELECT s.email, ss.last_event_id
     FROM subscribers s JOIN subscriptions ss ON ss.subscriber_id = s.id
     WHERE s.id IN ($1, $2) ORDER BY s.email`,
    [idA, idB],
  );
  assert.equal(Number(watermarks.rows[0].last_event_id), 0);
  assert.ok(Number(watermarks.rows[1].last_event_id) > 0);
});

dbTest(
  "first successful refresh is baseline; a failed pull ends as error; digest errors leave status ok",
  async () => {
    await db().query(`DELETE FROM email_log`);
    await db().query(`DELETE FROM subscriptions`);
    await db().query(`DELETE FROM subscribers`);
    await db().query(`DELETE FROM pending_subscriptions`);
    await db().query(`DELETE FROM violations`);
    await db().query(`DELETE FROM inspections`);
    await db().query(`DELETE FROM facilities`);
    await db().query(`DELETE FROM diff_events`);
    await db().query(`DELETE FROM refresh_runs`);

    const first = await refreshTexas({
      delayMs: 0,
      retries: 0,
      sendAlerts: false,
      markRemoved: true,
      fetchImpl: sodaFetch({}),
      sleep: async () => undefined,
    });
    assert.ok(first.events > 0);
    const baseline = await db().query(`SELECT alertable FROM diff_events`);
    assert.ok(baseline.rows.every((r) => r.alertable === false));
    const okRun = await db().query(`SELECT status FROM refresh_runs WHERE id = $1`, [first.runId]);
    assert.equal(okRun.rows[0].status, "ok");

    const extra = {
      non_compliance_id: "nc-new",
      activity_id: "act-1",
      operation_id: "1",
      standard_risk_level: "High",
      standard_number_description: "new finding",
      narrative: "later",
      corrected_at_inspection: "N",
      corrected_date: null,
      date_correction_verified: null,
    };
    const second = await refreshTexas({
      delayMs: 0,
      retries: 0,
      sendAlerts: false,
      fetchImpl: sodaFetch({ deficiencies: [...fixtures.violations, extra] }),
      sleep: async () => undefined,
    });
    const later = await db().query(`SELECT alertable FROM diff_events WHERE source_key = 'nc-new'`);
    assert.equal(later.rows[0].alertable, true);
    assert.ok(second.events >= 1);

    process.env.RESEND_API_KEY = "re_test";
    process.env.ALERTS_FROM = "alerts@example.com";
    const withAlerts = await refreshTexas({
      delayMs: 0,
      retries: 0,
      sendAlerts: true,
      fetchImpl: sodaFetch({ deficiencies: [...fixtures.violations, extra] }),
      sleep: async () => undefined,
    });
    const stillOk = await db().query(`SELECT status FROM refresh_runs WHERE id = $1`, [withAlerts.runId]);
    assert.equal(stillOk.rows[0].status, "ok");

    await assert.rejects(
      () =>
        refreshTexas({
          delayMs: 0,
          retries: 0,
          sendAlerts: false,
          fetchImpl: async () => ({ ok: false, status: 500, json: async () => [] }),
          sleep: async () => undefined,
        }),
      /500/,
    );
    const errRun = await db().query(
      `SELECT status FROM refresh_runs WHERE status = 'error' ORDER BY id DESC LIMIT 1`,
    );
    assert.equal(errRun.rows[0].status, "error");
    delete process.env.RESEND_API_KEY;
    delete process.env.ALERTS_FROM;
  },
);

dbTest("a truncated full pull does not mark missing facilities removed", async () => {
  await db().query(`DELETE FROM violations`);
  await db().query(`DELETE FROM inspections`);
  await db().query(`DELETE FROM facilities`);
  await db().query(`DELETE FROM diff_events`);
  await db().query(`DELETE FROM refresh_runs`);
  for (let i = 0; i < 10; i++) {
    await db().query(
      `INSERT INTO facilities (operation_id, operation_number, operation_name, operation_type, operation_status, raw, content_hash)
       VALUES ($1, $2, $3, 'Licensed Center', 'Y', '{}'::jsonb, 'seed')`,
      [`keep-${i}`, `900${i}`, `Keep ${i}`],
    );
  }
  await assert.rejects(
    refreshTexas({
      delayMs: 0,
      retries: 0,
      sendAlerts: false,
      markRemoved: true,
      fetchImpl: sodaFetch({}),
    }),
    /count drop/,
  );
  const kept = await db().query(
    `SELECT count(*)::int AS n FROM facilities WHERE operation_id LIKE 'keep-%' AND removed_from_source = false`,
  );
  assert.equal(kept.rows[0].n, 10);
});

dbTest("overlapping refresh exits cleanly without a running row", async () => {
  const holder = await db().connect();
  await holder.query("SELECT pg_advisory_lock($1)", [REFRESH_LOCK]);
  try {
    const result = await refreshTexas({
      delayMs: 0,
      retries: 0,
      sendAlerts: false,
      fetchImpl: sodaFetch({}),
      sleep: async () => undefined,
    });
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "locked");
    assert.equal(result.runId, 0);
    const running = await db().query(
      `SELECT count(*)::int AS n FROM refresh_runs WHERE status = 'running'`,
    );
    assert.equal(running.rows[0].n, 0);
  } finally {
    await holder.query("SELECT pg_advisory_unlock($1)", [REFRESH_LOCK]);
    holder.release();
  }
});

dbTest("unsubscribe deletes all subscriptions so they are not revived", async () => {
  await seedFacility("112236");
  await seedFacility("100");
  await db().query(`DELETE FROM subscriptions`);
  await db().query(`DELETE FROM subscribers`);
  const secret = "test-unsub-secret";
  const sub = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribe_token_hash)
     VALUES ('gone@example.com', now(), $1) RETURNING id`,
    [sha256Hex("placeholder")],
  );
  const id = sub.rows[0].id as number;
  const raw = unsubscribeToken(id, secret);
  await db().query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    id,
    sha256Hex(raw),
  ]);
  await seedFacility("200");
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number) VALUES ($1, '112236'), ($1, '100')`,
    [id],
  );
  const result = await unsubscribeByToken(raw, db());
  assert.equal(result.ok, true);
  const left = await db().query(`SELECT count(*)::int AS n FROM subscriptions WHERE subscriber_id = $1`, [
    id,
  ]);
  assert.equal(left.rows[0].n, 0);
  const row = await db().query(
    `SELECT unsubscribed_at IS NOT NULL AS gone FROM subscribers WHERE id = $1`,
    [id],
  );
  assert.equal(row.rows[0].gone, true);

  await db().query(`DELETE FROM pending_subscriptions`);
  await seedFacility("200");
  assert.equal(await transaction(db(), (c) => follow(c, String(id), "200")), "added");
  const revived = await db().query(
    `SELECT operation_number FROM subscriptions WHERE subscriber_id = $1 ORDER BY operation_number`,
    [id],
  );
  assert.equal(revived.rowCount, 1);
  assert.equal(revived.rows[0].operation_number, "200");
});

dbTest("a removed facility cannot be followed", async () => {
  await seedFacility();
  await db().query("UPDATE facilities SET removed_from_source=true WHERE operation_number='112236'");
  const owner = await accountFor(db(), { userId: "user_removed", email: "removed@example.com" });
  assert.equal(await transaction(db(), (c) => follow(c, owner!.id, "112236")), "unavailable");
});

dbTest("003 puts last_event_id on subscriptions and drops alert_queue", async () => {
  const onSubs = await db().query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'last_event_id'`,
  );
  assert.equal(onSubs.rowCount, 1);
  const onSubscribers = await db().query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'subscribers' AND column_name = 'last_event_id'`,
  );
  assert.equal(onSubscribers.rowCount, 0);
  const queue = await db().query(`SELECT to_regclass('public.alert_queue') AS t`);
  assert.equal(queue.rows[0].t, null);
});

dbTest("a Clerk identity cannot inherit another account by email", async () => {
  const first = await accountFor(db(), { userId: "user_first", email: "unique@example.com" });
  assert.ok(first);
  assert.equal(await accountFor(db(), { userId: "user_other", email: "unique@example.com" }), undefined);
  const changed = await accountFor(db(), { userId: "user_first", email: "changed@example.com" });
  assert.equal(first.id, changed?.id);
  assert.equal(changed?.email, "changed@example.com");
});

dbTest("per-subscription watermark does not skip unsent events on the first facility", async () => {
  await seedFacility("100");
  await seedFacility("200");
  await db().query(`DELETE FROM email_log`);
  await db().query(`DELETE FROM subscriptions`);
  await db().query(`DELETE FROM subscribers`);
  await db().query(`DELETE FROM diff_events`);
  const ev100 = await db().query(
    `INSERT INTO diff_events (event_type, operation_number, operation_id, source_key, content_hash, payload, alertable)
     VALUES ('new_violation', '100', '1', 'nc-a', 'h-a', '{"standard_risk_level":"High"}'::jsonb, true)
     RETURNING id`,
  );
  const firstId = Number(ev100.rows[0].id);
  const secret = "test-unsub-secret";
  const sub = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribe_token_hash, paid_until)
     VALUES ('two@example.com', now(), $1, now()+interval '1 month') RETURNING id`,
    [sha256Hex("x")],
  );
  const id = sub.rows[0].id as number;
  await db().query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    id,
    sha256Hex(unsubscribeToken(id, secret)),
  ]);
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number, last_event_id) VALUES ($1, '100', 0)`,
    [id],
  );
  const ev200 = await db().query(
    `INSERT INTO diff_events (event_type, operation_number, operation_id, source_key, content_hash, payload, alertable)
     VALUES ('new_inspection', '200', '2', 'act-b', 'h-b', '{}'::jsonb, true)
     RETURNING id`,
  );
  const secondId = Number(ev200.rows[0].id);
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number, last_event_id) VALUES ($1, '200', $2)`,
    [id, secondId],
  );
  const seen: string[] = [];
  await sendAlertDigest({
    env: {
      RESEND_API_KEY: "re_test",
      ALERTS_FROM: "alerts@example.com",
      PUBLIC_BASE_URL: "https://howsafe.example",
      TOKEN_SECRET: secret,
      DATABASE_URL: TEST_URL,
    },
    db: db(),
    verify: async () => true,
    sendEmail: async (msg) => {
      seen.push(msg.html);
    },
  });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /New severe finding/);
  assert.equal(seen[0].includes("New inspection"), false);
  const marks = await db().query(
    `SELECT operation_number, last_event_id FROM subscriptions WHERE subscriber_id = $1 ORDER BY operation_number`,
    [id],
  );
  assert.ok(Number(marks.rows[0].last_event_id) >= firstId);
  assert.equal(Number(marks.rows[1].last_event_id), secondId);
});

dbTest("non-baseline refresh emits facility_removed when a facility drops out", async () => {
  await db().query(`DELETE FROM violations`);
  await db().query(`DELETE FROM inspections`);
  await db().query(`DELETE FROM facilities`);
  await db().query(`DELETE FROM diff_events`);
  await db().query(`DELETE FROM refresh_runs`);
  const allOps = [1, 2, 3, 4, 5].map((i) => ({
    operation_id: String(i),
    operation_number: String(100 + i),
    operation_name: `Care ${i}`,
    city: "AUSTIN",
    operation_status: "Y",
    temporarily_closed: "NO",
    operation_type: "Licensed Center",
  }));
  await refreshTexas({
    delayMs: 0,
    retries: 0,
    sendAlerts: false,
    markRemoved: true,
    fetchImpl: sodaFetch({ operations: allOps }),
    sleep: async () => undefined,
  });
  const second = await refreshTexas({
    delayMs: 0,
    retries: 0,
    sendAlerts: false,
    markRemoved: true,
    fetchImpl: sodaFetch({ operations: allOps.slice(0, 4) }),
    sleep: async () => undefined,
  });
  assert.ok(second.events >= 1);
  const removed = await db().query(
    `SELECT event_type, alertable, operation_number FROM diff_events WHERE event_type = 'facility_removed'`,
  );
  assert.equal(removed.rowCount, 1);
  assert.equal(removed.rows[0].alertable, true);
  assert.equal(removed.rows[0].operation_number, "105");
  const flag = await db().query(
    `SELECT removed_from_source FROM facilities WHERE operation_number = '105'`,
  );
  assert.equal(flag.rows[0].removed_from_source, true);
});

dbTest("search ranks exact cities above name matches while preserving operation number priority", async () => {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO facilities
      (operation_id, operation_number, operation_name, operation_type, city, zipcode, raw, content_hash) VALUES
      ('921001','921001','AAA Cedar Hill School','Licensed Center','Dallas','75201','{}','test'),
      ('921002','921002','Zebra Preschool','Licensed Center','CEDAR HILL','75104','{}','test'),
      ('921003','75104','West Center','Licensed Center','Dallas','75201','{}','test')`);
    const first = await searchFacilities(client, { query: "Cedar Hill", limit: 1 });
    const next = await searchFacilities(client, { query: "cedar hill", offset: 1 });
    assert.equal(first[0].operation_id, "921002");
    assert.equal(next[0].operation_id, "921001");
    assert.equal((await searchFacilities(client, { query: "75104" }))[0].operation_id, "921003");
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

dbTest("search breaks name ties consistently across pages", async () => {
  const client = await db().connect();
  try {
    await client.query("BEGIN");
    await client.query(`INSERT INTO facilities
      (operation_id, operation_number, operation_name, operation_type, raw, content_hash)
      SELECT n::text, n::text, 'Paging Fixture', 'Licensed Center', '{}', 'test'
      FROM generate_series(910041, 910001, -1) AS n`);
    const opts = { query: "Paging Fixture", limit: 40 };
    const first = await searchFacilities(client, opts);
    const last = await searchFacilities(client, { ...opts, offset: 40 });
    assert.equal(first.length, 40);
    assert.equal(first[39].operation_id, "910040");
    assert.deepEqual(
      last.map((op) => op.operation_id),
      ["910041"],
    );
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
});

const alertEnv = {
  ENABLE_SMS: "true",
  CLERK_SECRET_KEY: "sk_test_mock",
  CLERK_PUBLISHABLE_KEY: "pk_test_mock",
  CLERK_SIGN_IN_URL: "https://accounts.example.com/sign-in",
  PUBLIC_BASE_URL: "https://test.example.com",
  RESEND_API_KEY: "test",
  ALERTS_FROM: "sender@example.com",
  TOKEN_SECRET: "test-token",
  STRIPE_SECRET_KEY: "sk_test_dummy",
  STRIPE_WEBHOOK_SECRET: "whsec_dummy",
  STRIPE_PRICE_ID: "price_test",
  TWILIO_ACCOUNT_SID: "ACdemo",
  TWILIO_MESSAGING_SERVICE_SID: "MGdemo",
  TWILIO_AUTH_TOKEN: "demo",
  TWILIO_VERIFY_SERVICE_SID: "VAdemo",
};
async function resetAlertData() {
  await db().query(`DELETE FROM email_log; DELETE FROM subscriptions; DELETE FROM subscribers;
    DELETE FROM pending_subscriptions; DELETE FROM diff_events`);
  for (let n = 1; n <= 7; n++) await seedFacility(String(810000 + n));
}

const event = async (number: string, key: string) =>
  db().query(
    `INSERT INTO diff_events
  (event_type,operation_number,source_key,content_hash,payload)
  VALUES ('new_violation',$1,$2,'test','{}')`,
    [number, key],
  );

dbTest("operations-only publications detect repeated closures without replaying the same closure", async () => {
  await resetAlertData();
  await db().query("DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities");
  let revision = 100;
  const operations = fixtures.page1.map((row: object) => ({
    ...row, operation_type: "Licensed Center", corrective_action: "NO", adverse_action: "NO",
  }));
  const tick = () => refreshTexas({
    scheduled: true, delayMs: 0, retries: 0, sendAlerts: false,
    readRevision: async (dataset) => dataset === "bc5r-88dy" ? revision : 500,
    fetchImpl: sodaFetch({ operations }),
  });
  await tick();
  assert.equal((await tick()).reason, "unchanged");
  for (const closed of ["YES", "YES", "NO", "YES"]) {
    operations[0].temporarily_closed = closed;
    revision++;
    assert.ok((await tick()).runId);
  }
  operations[0].adverse_action = "YES";
  revision++;
  await tick();
  const { rows } = await db().query(`SELECT payload FROM diff_events WHERE alertable
    AND event_type='license_status_changed' AND payload ? 'changes' ORDER BY id`);
  assert.deepEqual(rows.map((r) => r.payload.changes), [
    ["temporarily_closed"], ["temporarily_closed"], ["adverse_action"],
  ]);
});

dbTest("licensing emails require consent, start with future updates, and stop on opt-out or unsubscribe", async () => {
  await resetAlertData();
  const env = { ...alertEnv, ENABLE_SMS: "false" };
  const parent = { userId: "user_status", email: "status@example.org" };
  const standard = { userId: "user_standard", email: "standard@example.org" };
  let signedIn = false;
  for (const identity of [parent, standard]) {
    const account = (await accountFor(db(), identity))!;
    assert.equal(account.statusAlerts, false);
    await transaction(db(), (c) => follow(c, account.id, "810001"));
  }
  const app = createApp(env, {
    db: db(),
    auth: {
      middleware: (_req, _res, next) => next(),
      identity: async () => signedIn ? parent : null,
      logout: async () => {},
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const post = (enabled: string, origin = env.PUBLIC_BASE_URL) => fetch(base + "/alerts/status", {
      method: "POST", headers: { origin }, redirect: "manual", body: new URLSearchParams({ enabled }),
    });
    const dashboard = async () => (await fetch(base + "/alerts")).text();
    const status = (key: string, changes: string[] | null) => db().query(
      `INSERT INTO diff_events (event_type,operation_number,source_key,content_hash,payload)
       VALUES ('license_status_changed','810001',$1,'test',$2)`,
      [key, changes ? { changes } : { to: "Y|NO" }],
    );
    const messages: Array<{ to: string; text: string; unsubscribe: string }> = [];
    const send = (verify = async () => true) => sendAlertDigest({
      env, db: db(), verify,
      sendEmail: async (msg) => {
        messages.push({ to: msg.to, text: msg.text, unsubscribe: msg.headers!["List-Unsubscribe"] });
      },
    });
    assert.equal((await post("1")).headers.get("location"), "/alerts");
    signedIn = true;
    assert.equal((await post("1", "https://other.example")).status, 403);
    assert.equal((await post("yes")).status, 400);
    assert.match(await dashboard(), /Turn on licensing emails/);
    await db().query("UPDATE subscribers SET delivery='paused' WHERE clerk_user_id=$1", [parent.userId]);
    assert.match((await post("1")).headers.get("location")!, /failed/);
    assert.equal((await accountFor(db(), parent))?.statusAlerts, false);
    await db().query("UPDATE subscribers SET delivery='email' WHERE clerk_user_id=$1", [parent.userId]);
    await status("before", ["inactive"]);
    assert.equal((await send()).sent, 0);
    await event("810001", "pending-violation");
    assert.match((await post("1")).headers.get("location")!, /statusOn/);
    assert.equal((await send()).sent, 2);
    assert.ok(messages.every((m) => !m.text.includes("inactive")), "old licensing events stay silent");
    await status("closing", ["temporarily_closed", "corrective_action"]);
    await post("1"); // Double submission must keep the original start point.
    assert.equal((await send()).sent, 1);
    assert.equal(messages[2].to, parent.email);
    assert.match(messages[2].text, /Temporarily closed · New corrective action/);
    const page = await dashboard();
    assert.match(page, /Turn off licensing emails/);
    assert.match(page, /Recent updates/);
    assert.match(page, /New corrective action/);
    assert.doesNotMatch(page, /Listed as inactive/);
    await status("reopen", null);
    assert.equal((await send()).sent, 0);
    await status("adverse", ["adverse_action"]);
    assert.equal((await send(async () => {
      await post("0");
      return true;
    })).sent, 0, "a late opt-out prevents sending");
    await post("1");
    assert.equal((await send()).sent, 0, "turning back on never revives an old alert");
    await status("new", ["inactive"]);
    await event("810001", "mixed-mail");
    assert.equal((await send()).sent, 2);
    const mixed = messages.slice(-2).find((m) => m.to === parent.email)!;
    assert.match(mixed.text, /Listed as inactive/);
    assert.match(mixed.text, /New finding/);
    assert.doesNotMatch(messages.slice(-2).find((m) => m.to === standard.email)!.text, /inactive/);
    const token = new URL(mixed.unsubscribe.slice(1, -1)).searchParams.get("token")!;
    const change = (action: string, number: string) => fetch(base + "/alerts/" + action, {
      method: "POST", headers: { origin: env.PUBLIC_BASE_URL }, redirect: "manual",
      body: new URLSearchParams({ number }),
    });
    await change("add", "810002");
    await change("remove", "810001");
    assert.equal((await accountFor(db(), parent))?.statusAlerts, true, "still following another daycare");
    await change("remove", "810002");
    await post("1"); // An older tab can still have the opt-in form.
    await change("add", "810001");
    assert.equal((await accountFor(db(), parent))?.statusAlerts, false);
    await post("1");
    await status("resumed", ["temporarily_closed"]);
    assert.equal((await send()).sent, 1);
    assert.equal((await unsubscribeByToken(token, db())).ok, false, "an old link cannot clear a new list");
    const latestToken = new URL(messages.at(-1)!.unsubscribe.slice(1, -1)).searchParams.get("token")!;
    assert.ok((await unsubscribeByToken(latestToken, db())).ok);
    assert.equal((await accountFor(db(), parent))?.statusAlerts, false);
    await status("after", ["corrective_action"]);
    assert.equal((await send()).sent, 0);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

dbTest("concurrent free follows serialize at five and never add a sixth daycare", async () => {
  await resetAlertData();
  const { id } = (await accountFor(db(), { userId: "user_parent", email: "parent@example.com" }))!;
  const attempts = await Promise.all(
    ["810001", "810002"].map((num) => transaction(db(), (c) => follow(c, id, num))),
  );
  assert.deepEqual(attempts.sort(), ["added", "added"]);
  assert.equal((await db().query("SELECT * FROM subscriptions")).rowCount, 2);
  const add = (num: string) => transaction(db(), (c) => follow(c, id, num));
  const outcomes = await Promise.all(Array.from({ length: 7 }, (_, i) => add(String(810001 + i))));
  assert.equal(outcomes.filter((o) => o === "added").length, 3);
  assert.equal(outcomes.filter((o) => o === "already").length, 2);
  assert.equal(outcomes.filter((o) => o === "full").length, 2);
  assert.equal((await db().query("SELECT * FROM subscriptions")).rowCount, 5);
});

dbTest("expired billing never pauses the second follow and failed texts still retry", async () => {
  await resetAlertData();
  const id = (
    await db().query(`INSERT INTO subscribers (email,confirmed_at,paid_until,delivery,phone,sms_consent_at)
    VALUES ('demo@example.com',now(),now()+interval '1 day','sms','+15125550123',now()) RETURNING id`)
  ).rows[0].id;
  for (const num of ["810001", "810002"]) await transaction(db(), (c) => follow(c, id, num));
  await db().query("UPDATE subscribers SET paid_until=now()-interval '1 hour'");
  await db().query("UPDATE facilities SET operation_name='Second Center' WHERE operation_number='810002'");
  await event("810002", "extra");
  const sent: string[] = [];
  const opts = {
    db: db(),
    env: alertEnv,
    sendSms: async (to: string, body: string) => {
      sent.push(body);
    },
    verify: async () => true,
    sendEmail: async () => {
      assert.fail("wrong channel");
    },
  };
  assert.equal((await sendAlertDigest(opts)).sent, 1);
  assert.match(sent[0], /Second Center/);
  await event("810001", "free");
  assert.equal(
    (
      await sendAlertDigest({
        ...opts,
        sendSms: async () => {
          throw Error("temporary");
        },
      })
    ).failed,
    1,
  );
  assert.equal((await sendAlertDigest(opts)).sent, 1);
  assert.match(sent[0], /New finding/);
  assert.match(sent[0], /STOP/);
  assert.equal((await sendAlertDigest(opts)).sent, 0);
  await db().query("UPDATE subscribers SET paid_until=now()+interval '1 month'");
  assert.equal((await sendAlertDigest(opts)).sent, 0);
});

dbTest("Google-linked dashboard, verified SMS, opt-out and legacy billing independence", async () => {
  await resetAlertData();
  await db().query("UPDATE facilities SET city='AUSTIN',zipcode='78704' WHERE operation_number='810001'");
  let signedIn = false;
  let requests = 0;
  let paid = false;
  const billing: Billing = {
    current: async () => ({
      until: paid ? Math.floor(Date.now() / 1000) + 3000 : 0,
      hasSubscription: paid,
    }),
    portal: async () => "https://billing.example.com/",
    eventCustomer: (raw, sig) => {
      if (!Buffer.isBuffer(raw) || sig !== "test-signed") throw Error("signature");
      return "cus_demo";
    },
  };
  const sms = {
    request: async () => {
      requests++;
      return "VEtest";
    },
    check: async (sid: string, code: string) =>
      sid === "VEtest" && code === "123456" ? "+15125550123" : null,
    send: async () => {
      throw Error("no sends");
    },
  };
  const app = createApp(alertEnv, {
    db: db(),
    billing,
    sms,
    auth: {
      middleware: (_req, _res, next) => next(),
      identity: async () => (signedIn ? { userId: "user_demo", email: "demo@example.com" } : null),
      logout: async () => {
        signedIn = false;
      },
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
    const cookie = "hs_session=" + "a".repeat(64);
    const post = (path: string, fields: Record<string, string> = {}, origin = alertEnv.PUBLIC_BASE_URL) =>
      fetch(base + path, {
        method: "POST",
        headers: { origin, cookie },
        redirect: "manual",
        body: new URLSearchParams(fields),
      });
    assert.equal((await post("/alerts/upgrade")).headers.get("location"), "/alerts");
    assert.equal((await post("/alerts/login", { email: "demo@example.com" })).status, 404);
    assert.equal((await post("/confirm", { token: "abc" })).status, 404);
    signedIn = true;
    const home = async () => (await fetch(base + "/alerts?q=78704", { headers: { cookie } })).text();
    assert.match(await home(), /Seed Care/);
    assert.equal(
      (await post("/alerts/add", { number: "810001" }, "https://elsewhere.example")).status,
      403,
    );
    assert.match((await post("/alerts/add", { number: "810001" })).headers.get("location")!, /added/);
    assert.match((await post("/alerts/add", { number: "810002" })).headers.get("location")!, /added/);
    const phone = "(512) 555-0123";
    await post("/alerts/phone", { phone });
    assert.equal(requests, 0);
    await post("/alerts/phone", { phone, consent: "yes" });
    assert.equal(requests, 1);
    await post("/alerts/verify", { code: "111111" });
    assert.match(await home(), /Email to demo/);
    await post("/alerts/verify", { code: "123456" });
    assert.match(await home(), /Text messages to ••• 0123/);
    await post("/alerts/both");
    assert.match(await home(), /Email to demo@example.com and texts to/);
    await post("/alerts/texts");
    const params = {
      AccountSid: "ACdemo",
      MessagingServiceSid: "MGdemo",
      From: "+15125550123",
      OptOutType: "STOP",
    };
    const stop = (sig: string) =>
      fetch(base + "/hooks/twilio", {
        method: "POST",
        headers: { "x-twilio-signature": sig },
        body: new URLSearchParams(params),
      });
    assert.equal((await stop("bad")).status, 403);
    const sig = twilio.getExpectedTwilioSignature(
      "demo",
      alertEnv.PUBLIC_BASE_URL + "/hooks/twilio",
      params,
    );
    assert.equal((await stop(sig)).status, 200);
    assert.match(await home(), /Alerts are paused/);
    await post("/alerts/email");
    assert.match(await home(), /Email to demo/);
    for (const response of await Promise.all([post("/alerts/upgrade"), post("/alerts/upgrade")]))
      assert.equal(response.headers.get("location"), "/alerts");
    assert.equal((await post("/alerts/billing")).status, 404);
    assert.equal((await db().query("SELECT 1 FROM subscribers WHERE stripe_customer_id IS NOT NULL")).rowCount, 0);
    await db().query("UPDATE subscribers SET stripe_customer_id='cus_demo'");
    const hook = (signature: string) =>
      fetch(base + "/hooks/stripe", {
        method: "POST",
        headers: {
          "stripe-signature": signature,
          "content-type": "application/json",
        },
        body: "{}",
      });
    assert.equal((await hook("bad")).status, 400);
    assert.match(await home(), /2 of 5 followed/);
    paid = true;
    assert.equal((await hook("test-signed")).status, 200);
    assert.equal((await hook("test-signed")).status, 200);
    assert.match(await home(), /2 of 5 followed/);
    assert.equal((await post("/alerts/upgrade")).headers.get("location"), "/alerts");
    assert.equal((await post("/alerts/billing")).headers.get("location"), "https://billing.example.com/");
    assert.match((await post("/alerts/add", { number: "810002" })).headers.get("location")!, /already/);
    paid = false;
    await reconcile(db(), billing, "cus_demo");
    assert.doesNotMatch(await home(), /Paused/);
    await post("/alerts/remove", { number: "810001" });
    assert.doesNotMatch(await home(), /Paused/);
    await post("/alerts/logout");
    assert.match(await home(), /Continue with Google/);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
dbTest("rejects incomplete related feeds and rolls back writes when a later table fails", async () => {
  await db().query(
    "DELETE FROM diff_events; DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities",
  );
  const run = (fetchImpl: ReturnType<typeof sodaFetch>) =>
    refreshTexas({ fetchImpl, delayMs: 0, retries: 0, sendAlerts: false });
  await run(sodaFetch({}));
  const snapshot = async () =>
    (
      await db().query(`SELECT operation_name, last_seen,
    (SELECT count(*) FROM diff_events) AS events FROM facilities ORDER BY operation_id`)
    ).rows;
  const original = await snapshot();
  const changed = fixtures.page1.map((op: Record<string, unknown>) => ({
    ...op,
    operation_name: "Changed",
  }));
  const incomplete = sodaFetch({ operations: changed, deficiencies: fixtures.violations.slice(1) });
  await assert.rejects(
    run(async (url) =>
      url.includes("tqgd-mf4x") && new URL(url).searchParams.has("$select")
        ? sodaFetch({})(url)
        : incomplete(url),
    ),
    /Incomplete/,
  );
  assert.deepEqual(await snapshot(), original);
  await assert.rejects(run(incomplete), /count drop/);
  const bad = { ...fixtures.violations[0], narrative: "invalid\u0000data" };
  await assert.rejects(
    run(sodaFetch({ operations: changed, deficiencies: [bad, fixtures.violations[1]] })),
    /invalid|encoding|unsupported/i,
  );
  assert.deepEqual(await snapshot(), original);
  await assert.rejects(refreshTexas({ city: "Austin", fetchImpl: sodaFetch({}), delayMs: 0 }), /isolated/);
  await assert.rejects(run(sodaFetch({ operations: [fixtures.page1[0], fixtures.page1[0]] })), /duplicate/);
  assert.deepEqual(await snapshot(), original);
});

dbTest("approved evidence replaces a single matching location and can be withdrawn", async () => {
  const { replaceEvidence } = await import("../src/community.js");
  await seedFacility("fixture-community");
  const items = [1, 2, 3].map((n) => ({
    sourceId: String(n),
    contributorKey: String(n),
    kind: "review",
    stars: 4,
    url: "https://example.org/reviews/" + n,
    published: new Date(Date.now() - 86400000).toISOString(),
  }));
  const input = {
    operationNumber: "fixture-community",
    operationId: "op-fixture-community",
    reuseApproved: true,
    locationChecked: true,
    items,
  };
  await assert.rejects(replaceEvidence(db(), { ...input, operationId: "elsewhere" }));
  await assert.rejects(replaceEvidence(db(), { ...input, items: [...items, items[0]] }));
  await assert.rejects(replaceEvidence(db(), { ...input, reuseApproved: false }));
  await replaceEvidence(db(), input);
  const count = async () =>
    (
      await db().query(
        "SELECT jsonb_array_length(community) AS n FROM facilities WHERE operation_number='fixture-community'",
      )
    ).rows[0].n;
  assert.equal(await count(), 3);
  await replaceEvidence(db(), { ...input, items: [] });
  assert.equal(await count(), 0);
});

dbTest(
  "Place Details affects the current request only and follows the current Texas record",
  async () => {
    const { applyFacilityWrites } = await import("../src/upsert.js");
    const number = "fixture-google-score";
    await seedFacility(number);
    const address = "100 Main St, Austin, TX 78704";
    const refresh = (location: string, capacity: string) =>
      transaction(db(), (client) =>
        applyFacilityWrites(client, [
          {
            kind: "facility",
            key: "op-" + number,
            row: {
              operation_id: "op-" + number,
              operation_number: number,
              operation_name: "Seed Care",
              operation_type: "Licensed Center",
              operation_status: "Y",
              city: "Austin",
              zipcode: "78704",
              location_address: location,
              total_capacity: capacity,
            },
            content_hash: "refresh-" + capacity,
            isNew: false,
            hashChanged: true,
          },
        ]),
      );
    await refresh(address, "30");
    await db().query(
      "INSERT INTO inspections (activity_id, operation_id, activity_date, activity_type, violation_found, raw, content_hash) VALUES ($1,$2,$3,'Inspection','No','{}'::jsonb,'clean')",
      ["clean-" + number, "op-" + number, new Date(Date.now() - 86400000).toISOString()],
    );
    const id = "demo_place_001";
    const location = { id, displayName: { text: "Seed Care" }, formattedAddress: address + ", USA", rating: 4, userRatingCount: 15 };
    let calls = 0;
    const app = createApp(
      { GOOGLE_PLACES_API_KEY: "fake", GOOGLE_PLACES_BY_OPERATION: JSON.stringify({ [number]: id }), GOOGLE_PLACES_USE_FOR_GRADE: "true" },
      { db: db(), placesFetch: async () => { calls++; return Response.json(location); } },
    );
    const server = app.listen(0, "127.0.0.1");
    try {
      await once(server, "listening");
      const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/tx/" + number;
      const page = async () => {
        const r = await fetch(url);
        assert.equal(r.status, 200);
        return r.text();
      };
      const stored = async () => (await db().query("SELECT * FROM facilities WHERE operation_number=$1", [number])).rows[0];
      const before = await stored();
      const first = await page();
      assert.match(first, /96 \/ 100/);
      assert.match(first, /15 reviews on/);
      assert.deepEqual(await stored(), before);
      await refresh(address, "35");
      assert.match(await page(), /96 \/ 100/);
      await refresh("102 Main St, Austin, TX 78704", "40");
      const moved = await page();
      assert.match(moved, /100 \/ 100/);
      assert.doesNotMatch(moved, /class="stars"|query_place_id=/);
      await refresh(address, "45");
      assert.match(await page(), /96 \/ 100/);
      await db().query("UPDATE facilities SET removed_from_source=true WHERE operation_number=$1", [number]);
      const archived = await page();
      assert.doesNotMatch(archived, /class="stars"|query_place_id=/);
      assert.equal(calls, 4, "an archived record must not request a rating");
      assert.doesNotMatch(JSON.stringify(await stored()), /demo_place_001|userRatingCount|formattedAddress/);
    } finally {
      server.close();
      await once(server, "close");
    }
  },
);

dbTest(
  "email plus text only deliver fresh violations and retry the failed channel independently",
  async () => {
    await resetAlertData();
    const { id } = (await accountFor(db(), { userId: "user_both", email: "both@example.com" }))!;
    await db().query("UPDATE subscribers SET phone='+15125550123',sms_consent_at=now(),delivery='both'");
    await event("810001", "historical");
    await transaction(db(), (c) => follow(c, id, "810001"));
    await db().query(`INSERT INTO diff_events (event_type,operation_number,source_key,content_hash,payload)
    VALUES ('new_inspection','810001','other','test','{}')`);
    let emails = 0,
      texts = 0;
    const options = {
      verify: async () => true,
      env: alertEnv,
      db: db(),
      sendEmail: async () => {
        emails++;
      },
      sendSms: async () => {
        if (!texts++) throw Error("retry");
      },
    };
    assert.equal((await sendAlertDigest(options)).sent, 0);
    await event("810001", "fresh");
    assert.equal((await sendAlertDigest({ ...options, verify: async () => false })).sent, 0);
    assert.deepEqual([emails, texts], [0, 0]);
    const first = await sendAlertDigest(options);
    assert.equal(first.sent, 1);
    assert.equal(first.failed, 1);
    assert.equal((await sendAlertDigest(options)).sent, 1);
    assert.equal((await sendAlertDigest(options)).sent, 0);
    assert.deepEqual([emails, texts], [1, 2]);
    const { stopTexts } = await import("../src/sms.js");
    await stopTexts(db(), "+15125550123");
    await event("810001", "after-stop");
    assert.equal((await sendAlertDigest(options)).sent, 1);
    assert.deepEqual([emails, texts], [2, 2]);
  },
);

dbTest(
  "scheduled imports skip unchanged publications, retry failed revisions and refresh at the daily boundary",
  async () => {
    await db().query(
      "DELETE FROM diff_events; DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities",
    );
    const { dueForImport } = await import("../src/refresh.js");
    const last = new Date("2026-12-26T11:05:00Z");
    assert.equal(dueForImport(last, 1, null, new Date("2026-12-27T10:59:59Z")), false);
    assert.equal(dueForImport(last, 1, null, new Date("2026-12-27T11:00:01Z")), true);
    let version = 200;
    const run = (fetchImpl = sodaFetch({})) =>
      refreshTexas({
        scheduled: true,
        fetchImpl,
        readRevision: async () => version,
        delayMs: 0,
        sendAlerts: false,
        retries: 0,
      });
    assert.ok((await run()).runId);
    assert.equal((await run()).reason, "unchanged");
    version++;
    await assert.rejects(
      run(async () => {
        throw Error("fixture offline");
      }),
    );
    assert.ok((await run()).runId);
    assert.equal((await run()).reason, "unchanged");
  },
);

dbTest(
  "email-only launch hides phone setup, blocks phone actions and respects existing preferences",
  async () => {
    await resetAlertData();
    const { ENABLE_SMS, ...env } = alertEnv; // Even stray provider credentials can't enable texts.
    const identity = { userId: "user_email", email: "email-only@example.org" };
    const account = (await accountFor(db(), identity))!;
    const app = createApp(env, {
      db: db(),
      auth: {
        middleware: (_req, _res, next) => next(),
        identity: async () => identity,
        logout: async () => {},
      },
    });
    const server = app.listen(0, "127.0.0.1");
    await new Promise((resolve) => server.once("listening", resolve));
    try {
      const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
      const forbidden = /verification code|phone|use text messages|text alerts|texts only|also send email/i;
      for (const path of ["/alerts?notice=sms", "/alerts?notice=both", "/tx/810001"]) {
        const res = await fetch(base + path);
        assert.equal(res.status, 200);
        assert.doesNotMatch(await res.text(), forbidden);
      }
      const post = (path: string) =>
        fetch(base + path, {
          method: "POST",
          headers: { origin: env.PUBLIC_BASE_URL },
          redirect: "manual",
        });
      for (const path of [
        "/alerts/phone",
        "/alerts/verify",
        "/alerts/both",
        "/alerts/texts",
        "/hooks/twilio",
      ]) {
        assert.equal((await post(path)).status, 404);
      }
      await transaction(db(), (c) => follow(c, account.id, "810001"));
      await event("810001", "new-mail");
      let emails = 0,
        texts = 0;
      const send = () =>
        sendAlertDigest({
          env,
          db: db(),
          verify: async () => true,
          sendEmail: async (msg) => {
            assert.equal(msg.to, identity.email);
            emails++;
          },
          sendSms: async () => {
            texts++;
          },
        });
      await db().query("UPDATE subscribers SET phone='+15125550123',sms_consent_at=now(),delivery='sms'");
      assert.equal((await send()).sent, 0);
      assert.match(await (await fetch(base + "/alerts")).text(), /Enable email alerts/);
      await db().query("UPDATE subscribers SET delivery='paused'");
      assert.equal((await send()).sent, 0);
      await db().query("UPDATE subscribers SET delivery='both'");
      assert.equal((await send()).sent, 1);
      assert.equal((await send()).queued, 0);
      assert.equal((await post("/alerts/email")).status, 303);
      await event("810001", "new-mail-next");
      assert.equal((await send()).sent, 1);
      assert.deepEqual([emails, texts], [2, 0]);
      const { signInPage } = await import("../src/alertPages.js");
      const html = signInPage({ ...env, ENABLE_SMS: "false" }, "810001");
      assert.match(html, /Free violation alerts/);
      assert.match(html, /Follow up to 5 daycares/);
      assert.doesNotMatch(html, /stripe|renew|checkout|upgrade|\$10/i);
      assert.doesNotMatch(html, forbidden);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  },
);

dbTest(
  "an uncertain email retry reuses the event key and escapes state-supplied descriptions",
  async () => {
    await resetAlertData();
    const account = (await accountFor(db(), { userId: "user_retry", email: "retry@example.org" }))!;
    await transaction(db(), (c) => follow(c, account.id, "810001"));
    await event("810001", "send-1");
    await db().query("UPDATE diff_events SET payload=$1", [
      JSON.stringify({ standard_number_description: "<example>" }),
    ]);
    const keys: string[] = [];
    const send = () =>
      sendAlertDigest({
        db: db(),
        env: { ...alertEnv, ENABLE_SMS: "false" },
        verify: async () => true,
        sendEmail: async (msg) => {
          keys.push(msg.idempotencyKey);
          if (keys.length === 1) throw Error("timeout");
          if (keys.length === 2) assert.match(msg.html, /&lt;example&gt;/);
        },
      });
    assert.equal((await send()).failed, 1);
    // A second publication can arrive before the next attempt.
    await event("810001", "send-2");
    assert.deepEqual(await send(), { sent: 1, queued: 1, failed: 0 });
    assert.deepEqual(await send(), { sent: 1, queued: 0, failed: 0 });
    assert.equal(keys[0], keys[1]);
    assert.notEqual(keys[0], keys[2]);
  },
);

dbTest("removing a follow during verification prevents the prepared email", async () => {
  await resetAlertData();
  const { id } = (await accountFor(db(), { userId: "user_remove", email: "remove@example.org" }))!;
  await transaction(db(), (c) => follow(c, id, "810001"));
  await event("810001", "pending-removal");
  let attempts = 0;
  const result = await sendAlertDigest({
    db: db(), env: alertEnv,
    verify: async () => {
      await db().query("DELETE FROM subscriptions WHERE subscriber_id=$1", [id]);
      return true;
    },
    sendEmail: async () => { attempts++; },
  });
  assert.equal(attempts, 0);
  assert.deepEqual(result, { sent: 0, queued: 0, failed: 0 });
});

dbTest("an old unsubscribe link cannot clear new follows or a different verified mailbox", async () => {
  await resetAlertData();
  const userId = "user_rejoin";
  const account = (await accountFor(db(), { userId, email: "before@example.org" }))!;
  const join = () => transaction(db(), (c) => follow(c, account.id, "810001"));
  async function link(key: string) {
    await event("810001", key);
    let token = "";
    const result = await sendAlertDigest({
      db: db(), env: alertEnv, verify: async () => true,
      sendEmail: async (message) => {
        token = new URL(message.headers!["List-Unsubscribe"].slice(1, -1)).searchParams.get("token")!;
      },
    });
    assert.equal(result.sent, 1);
    assert.ok(token);
    return token;
  }
  await join();
  const first = await link("first");
  assert.ok((await unsubscribeByToken(first, db())).ok);
  await join();
  assert.equal((await unsubscribeByToken(first, db())).ok, false);
  const second = await link("second");
  assert.notEqual(second, first);
  assert.equal(await link("same-enrollment"), second);
  await accountFor(db(), { userId, email: "after@example.org" });
  assert.equal((await unsubscribeByToken(second, db())).ok, false);
  const latest = await link("new-mailbox");
  assert.notEqual(latest, second);
  assert.ok((await unsubscribeByToken(latest, db())).ok);
});

dbTest("renumbered Texas snapshots preserve links and only new findings trigger alerts", async () => {
  await db().query(
    "DELETE FROM diff_events; DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities",
  );
  const refresh = (a: string, v: string, extra = false) => {
    const activity = { operation_id:"1", activity_id:a, activity_date:"2026-12-01T12:00:00",activity_type:"INSPECTION",violation_found:"Y" };
    const violation = { operation_id:"1", activity_id:a, non_compliance_id:v, standard_number_description:"Playground gate",standard_risk_level:"High" };
    const deficiencies = extra ? [violation, {...violation, non_compliance_id:v+"-second",standard_number_description:"First aid"}] : [violation];
    return refreshTexas({ delayMs:0, retries:0, sendAlerts:false, fetchImpl:sodaFetch({activities:[activity],deficiencies}) });
  };
  await refresh("a1","v1");
  assert.equal((await refresh("a2","v2")).events,0);
  assert.equal((await refresh("a3","v3",true)).events,1);
  const counts = await db().query("SELECT count(*) FROM violations v JOIN inspections i USING (activity_id, operation_id) WHERE NOT i.removed_from_source AND NOT v.removed_from_source");
  assert.equal(counts.rows[0].count,"2");
  const alerts = await db().query("SELECT source_key FROM diff_events WHERE alertable AND event_type='new_violation'");
  assert.deepEqual(alerts.rows,[{source_key:"v3-second"}]);
});

dbTest("when Texas reuses both IDs, only the new daycare's follower receives an alert", async () => {
  await resetAlertData();
  await db().query("DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities");
  const refresh = (pairs: [string, string][]) => {
    const activities = pairs.map(([operation_id, key]) => ({
      operation_id, activity_id: "a" + key, activity_type: "INSPECTION",
      activity_date: "2026-12-01T12:00:00", violation_found: "Y",
    }));
    const deficiencies = activities.map(({ operation_id, activity_id }, index) => ({
      operation_id, activity_id, non_compliance_id: "v" + pairs[index][1],
      standard_number_description: "First aid", standard_risk_level: "Medium",
    }));
    return refreshTexas({ delayMs: 0, retries: 0, sendAlerts: false, fetchImpl: sodaFetch({ activities, deficiencies }) });
  };
  await refresh([["1", "1"]]);
  for (const op of ["1", "2"]) {
    const owner = await accountFor(db(), { userId: "user_" + op, email: op + "@example.org" });
    assert.equal(await transaction(db(), c => follow(c, owner!.id, op + "00")), "added");
  }
  const recipients: string[] = [];
  const send = () => sendAlertDigest({
    db: db(), env: alertEnv, verify: async () => true, sendEmail: async message => { recipients.push(message.to); },
  });
  await refresh([["1", "2"], ["2", "1"]]);
  assert.equal((await send()).sent, 1);
  assert.deepEqual(recipients, ["2@example.org"]);
  assert.equal((await refresh([["2", "1"], ["1", "2"]])).events, 0);
  assert.equal((await send()).sent, 0);
  const linked = await db().query(`SELECT v.operation_id, v.non_compliance_id, v.raw->>'source_non_compliance_id' AS source,
    i.raw->>'source_activity_id' AS activity_source FROM violations v JOIN inspections i USING (state, operation_id, activity_id)
    WHERE NOT v.removed_from_source AND NOT i.removed_from_source ORDER BY v.operation_id`);
  assert.equal(linked.rowCount, 2);
  assert.equal(linked.rows[0].non_compliance_id, "v1");
  assert.equal(linked.rows[1].source, "v1");
  assert.equal(linked.rows[1].activity_source, "a1");
});

dbTest("a new finding during a same-day visit reorder alerts only for the added standard", async () => {
  await resetAlertData();
  await db().query("DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities");
  const refresh = (visits: [string, string[]][]) => {
    const activities = visits.map(([activity_id]) => ({
      operation_id: "1", activity_id, activity_type: "INSPECTION",
      activity_date: "2026-12-01T12:00:00", violation_found: "Y",
    }));
    const deficiencies = visits.flatMap(([activity_id, standards]) => standards.map((standard, index) => ({
      operation_id: "1", activity_id, non_compliance_id: activity_id + "-" + index,
      standard_number_description: standard, standard_risk_level: "Medium",
    })));
    return refreshTexas({ delayMs: 0, retries: 0, sendAlerts: false, fetchImpl: sodaFetch({ activities, deficiencies }) });
  };
  await refresh([["a1", ["Gate"]], ["a2", ["Drill"]]]);
  const { id } = (await accountFor(db(), { userId: "user_a", email: "a@example.org" }))!;
  assert.equal(await transaction(db(), c => follow(c, id, "100")), "added");
  assert.equal((await refresh([["a3", ["Drill", "First aid"]], ["a4", ["Gate"]]])).events, 1);
  const messages: string[] = [];
  const send = () => sendAlertDigest({
    db: db(), env: alertEnv, verify: async () => true, sendEmail: async message => { messages.push(message.text); },
  });
  assert.equal((await send()).sent, 1);
  assert.match(messages[0], /First aid/);
  assert.doesNotMatch(messages[0], /Drill|Gate/);
  assert.equal((await refresh([["a5", ["Gate"]], ["a6", ["Drill", "First aid"]]])).events, 0);
  assert.equal((await send()).sent, 0);
});

dbTest("production services check each other and alert only support, within the email budget", async () => {
  const { checkOperations } = await import("../src/operations.js");
  const pool = db();
  const env = { ...alertEnv, PUBLIC_BASE_URL: "https://safedaycares.com", RAILWAY_ENVIRONMENT_NAME: "production" };
  await pool.query("DELETE FROM alert_health; DELETE FROM email_log");
  const messages: { to: string; text: string; idempotencyKey: string }[] = [];
  const send = async (msg: typeof messages[number]) => {
    messages.push(msg);
    return "stub" + messages.length;
  };
  let requests = 0;
  let healthy = true;
  const read: typeof fetch = async (url, options) => {
    assert.equal(url, "https://safedaycares.com/ready/alerts");
    assert.equal(options?.redirect, "error");
    requests++;
    return Response.json({ ready: healthy, checks: { storage: healthy, privateData: false } },
      { status: healthy ? 200 : 503 });
  };
  try {
    await checkOperations(pool, "worker", { ...env, RAILWAY_ENVIRONMENT_NAME: "preview" }, send, read);
    await checkOperations(pool, "worker", alertEnv, send, read);
    assert.equal(requests, 0);
    await pool.query("INSERT INTO alert_health(worker_configured, import_ok, delivery_ok) VALUES (true,true,true)");
    await checkOperations(pool, "worker", env, send, read);
    await checkOperations(pool, "web", env, send, read);
    assert.equal(messages.length, 0);
    assert.equal(requests, 1);
    healthy = false;
    await checkOperations(pool, "worker", { ...env, EMAIL_DAILY_CAP: "0" }, send, read);
    assert.equal(messages.length, 0);
    await checkOperations(pool, "worker", env, send, read);
    await checkOperations(pool, "worker", env, send, read);
    assert.equal(messages.length, 1);
    assert.match(messages[0].text, /storage/);
    assert.doesNotMatch(messages[0].text, /privateData/);
    await pool.query("UPDATE alert_health SET checked_at=now()-interval '46 minutes'");
    await checkOperations(pool, "web", env, send, read);
    await checkOperations(pool, "web", env, send, read);
    assert.equal(messages.length, 2);
    assert.match(messages[1].text, /missed/);
    assert.ok(messages.every(msg => msg.to === SUPPORT_EMAIL));
    assert.notEqual(messages[0].idempotencyKey, messages[1].idempotencyKey);
    await pool.query("DELETE FROM email_log");
    await checkOperations(pool, "worker", env, send, async () => { throw Error("private error"); });
    assert.match(messages[2].text, /HTTPS/);
    assert.doesNotMatch(messages[2].text, /private error/);
  } finally {
    await pool.query("DELETE FROM alert_health; DELETE FROM email_log");
  }
});

dbTest("alert monitoring distinguishes failed, queued, disabled and stale checks from completed polls", async () => {
  const { recordCheck } = await import("../src/alertHealth.js");
  const env = { ...alertEnv, ENABLE_SMS: "false" };
  const client = await db().connect();
  const app = createApp(env, {
    db: db(),
    auth: { middleware: (_req, _res, next) => next(), identity: async () => null, logout: async () => {} },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const url = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/ready/alerts";
  const check = async (expected: number) => {
    const response = await fetch(url);
    assert.equal(response.status, expected);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return (await response.json()).checks;
  };
  try {
    await client.query("DELETE FROM alert_health");
    await client.query(`INSERT INTO refresh_runs
      (status,finished_at,full_snapshot,facilities_seen,inspections_seen,violations_seen)
      VALUES ('ok',now(),true,1,1,1)`);
    assert.equal((await check(503)).worker, false);
    const success = { runId: 0, facilities: 0, inspections: 0, violations: 0, events: 0,
      skipped: true, reason: "unchanged", alerts: { failed: 0, queued: 0, sent: 0 } };
    await recordCheck(client, success, { ...env, CLERK_SECRET_KEY: "" });
    assert.equal((await check(503)).worker, false);
    await recordCheck(client, null, env);
    assert.equal((await check(503)).imports, false);
    for (const alerts of [{ failed: 1, queued: 0 }, { failed: 0, queued: 1 }, { skipped: true }]) {
      await recordCheck(client, { ...success, alerts }, env);
      assert.equal((await check(503)).delivery, false);
    }
    await recordCheck(client, success, env);
    await check(200);
    const { alertHealth } = await import("../src/alertHealth.js");
    assert.equal((await alertHealth(db(), { ...env, DATABASE_ALERT_MB:"1" })).checks.storage, false);
    assert.equal((await alertHealth(db(), { ...env, DATABASE_ALERT_MB:"4100" })).checks.storage, true);
    assert.equal((await alertHealth(db(), { ...env, DATABASE_ALERT_MB:"invalid" })).ready, false);
    assert.equal((await alertHealth(db(), { ...env, RAILWAY_ENVIRONMENT_NAME:"production", RESEND_WEBHOOK_SECRET:"" })).ready, false);
    await client.query("INSERT INTO record_reports(operation_number, topic, reported_on) VALUES ('1','grade',CURRENT_DATE - 3)");
    assert.equal((await check(503)).reports, false);
    await client.query("DELETE FROM record_reports WHERE operation_number='1'");
    await check(200);
    await client.query("UPDATE alert_health SET checked_at=now()-interval '46 minutes'");
    assert.equal((await check(503)).worker, false);
  } finally {
    client.release();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

dbTest("email-only Plus follows signed Stripe state, retries verification and unsubscribes without canceling", async () => {
  const Stripe = (await import("stripe")).default;
  const { stripeBilling } = await import("../src/billing.js");
  const { mock } = await import("node:test");
  const env = { ...alertEnv, ENABLE_SMS: "false" };
  const identity = { userId: "user_paid", email: "test@example.org" };
  await resetAlertData();
  const account = (await accountFor(db(), identity))!;
  await db().query("UPDATE subscribers SET stripe_customer_id='cus_plus' WHERE id=$1", [account.id]);
  const stripe = new Stripe("sk_test_dummy");
  const price = { id: env.STRIPE_PRICE_ID, currency: "usd", unit_amount: 1000, billing_scheme: "per_unit",
    recurring: { interval: "month", interval_count: 1, usage_type: "licensed" } };
  const item = { price, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 3600 };
  const subscription = { status: "incomplete", items: { data: [item] } };
  mock.method(stripe.subscriptions, "list", async () => ({ data: [subscription] }));
  const app = createApp(env, {
    db: db(), billing: stripeBilling(env, stripe),
    auth: { middleware: (_req, _res, next) => next(), identity: async () => identity, logout: async () => {} },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise(resolve => server.once("listening", resolve));
  const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  const webhook = async (type: string) => {
    const payload = JSON.stringify({ type, data: { object: { customer: "cus_plus" } } });
    const signature = Stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
    const result = await fetch(base + "/hooks/stripe", { method: "POST", body: payload,
      headers: { "content-type": "application/json", "stripe-signature": signature } });
    assert.equal(result.status, 200);
  };
  const add = (number: string) => transaction(db(), c => follow(c, account.id, number));
  const home = async () => (await fetch(base + "/alerts?notice=returned")).text();
  try {
    assert.equal(await add("810001"), "added");
    await webhook("checkout.session.completed");
    assert.match(await home(), /1 of 5 followed/);
    subscription.status = "active";
    await webhook("invoice.paid");
    assert.equal(await add("810002"), "added");
    item.current_period_end += 3600;
    await webhook("invoice.paid");
    const { rows } = await db().query("SELECT extract(epoch from paid_until)::bigint AS expiry FROM subscribers WHERE id=$1", [account.id]);
    assert.equal(Number(rows[0].expiry), item.current_period_end);
    subscription.status = "past_due";
    await webhook("invoice.payment_failed");
    await webhook("invoice.paid"); // A late event cannot restore expired access.
    assert.doesNotMatch(await home(), /Paused/);
    subscription.status = "active";
    await webhook("customer.subscription.updated");
    await event("810002", "paid-test");
    const sent: string[] = [];
    const deliver = (verified: boolean) => sendAlertDigest({
      env, db: db(), verify: async () => verified,
      sendEmail: async msg => { sent.push(msg.headers!["List-Unsubscribe"].slice(1, -1)); },
    });
    assert.equal((await deliver(false)).failed, 1);
    assert.equal((await deliver(true)).sent, 1);
    assert.equal((await deliver(true)).sent, 0);
    assert.equal(sent.length, 1);
    const url = base + "/unsubscribe" + new URL(sent[0]).search;
    await fetch(url);
    assert.match(await home(), /2 of 5 followed/);
    await fetch(url, { method: "POST", body: new URLSearchParams({ "List-Unsubscribe": "One-Click" }) });
    assert.doesNotMatch(await home(), /Daycares you follow/);
    assert.match(await home(), /Manage billing/);
    await event("810002", "after-unsubscribe");
    assert.equal((await deliver(true)).sent, 0);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

// These share this suite’s disposable database and run serially.
hostedFlows(dbTest, db, resetAlertData);
resendFlows(dbTest, db, resetAlertData);

dbTest("a signed Google follow gets only new Texas violations, including a retry after sign-out", async () => {
  await resetAlertData();
  await db().query(`DELETE FROM refresh_runs; DELETE FROM violations; DELETE FROM inspections; DELETE FROM facilities`);
  const app = await setupHosted(db());
  const originalEnv = process.env;
  const originalFetch = globalThis.fetch;
  const attempts: { key: string; body: { to: string[]; reply_to: string; html: string; headers: Record<string,string> } }[] = [];
  const operations = fixtures.page1.map((row: object) => ({
    ...row, operation_type: "Licensed Center", address_line: "51 Test Street",
  }));
  const violations = [...fixtures.violations];
  const tick = () => refreshTexas({
    scheduled: true, delayMs: 0, retries: 0, readRevision: async () => violations.length,
    fetchImpl: sodaFetch({ operations, deficiencies: violations }),
  });
  const count = async () => (await db().query("SELECT * FROM subscriptions")).rowCount;
  const health = async () => (await app.get("/ready/alerts")).json();
  try {
    // Exercise the shipped HTTP adapter and worker. Only the local server is reachable.
    process.env = { ...app.env, DATABASE_URL: TEST_URL };
    globalThis.fetch = async (url, opts) => {
      if (String(url).startsWith("http://127.0.0.1:")) return originalFetch(url, opts);
      assert.equal(String(url), "https://api.resend.com/emails");
      assert.equal(opts?.method, "POST");
      const headers = new Headers(opts.headers);
      attempts.push({ key: headers.get("Idempotency-Key")!, body: JSON.parse(String(opts.body)) });
      if (attempts.length === 1) return new Response("{}", { status: 503 });
      if (attempts.length === 2) return Response.json({});
      return Response.json({ id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794" });
    };
    assert.equal((await tick()).alerts?.sent, 0);
    const guest = await app.post("/alerts/add", { number: "100" });
    assert.equal(guest.headers.get("location"), "/alerts?q=100");
    assert.match(await (await app.get("/alerts?q=100")).text(), /Alpha Care/);
    await app.login();
    assert.deepEqual(await app.status(), { signedIn: true, paid: false });
    const selection = await (await app.get("/alerts?q=100")).text();
    assert.match(selection, /51 Test Street/);
    assert.match(selection, /action="\/alerts\/add"/);
    assert.equal(await count(), 0, "sign-in alone must never follow a daycare");
    const follow = await app.post("/alerts/add", { number: "100", q: "100" });
    const dashboard = await (await app.get(follow.headers.get("location")!)).text();
    assert.equal(dashboard.match(/>Alpha Care<\/a>/g)?.length, 1);
    assert.match(dashboard, /51 Test Street/);
    assert.equal(await count(), 1);
    await app.post("/alerts/logout");
    assert.equal((await app.status()).signedIn, false);
    assert.equal((await tick()).alerts?.sent, 0, "no historical alerts");
    violations.push({ ...violations[0], non_compliance_id: "new-after-follow",
      standard_number_description: "Published standard", narrative: "Private narrative" });
    assert.equal((await tick()).alerts?.failed, 1);
    assert.equal((await health()).checks.delivery, false);
    const missingReceipt = await tick();
    assert.equal(missingReceipt.alerts?.failed, 1);
    assert.equal(missingReceipt.alerts?.sent, 0);
    assert.equal((await health()).checks.delivery, false);
    assert.equal((await db().query("SELECT 1 FROM email_log WHERE kind='digest'")).rowCount, 0);
    const retry = await tick();
    assert.equal(retry.reason, "unchanged");
    assert.equal(retry.alerts?.sent, 1);
    assert.equal((await health()).ready, true);
    assert.equal((await tick()).alerts?.sent, 0);
    assert.equal(attempts.length, 3);
    assert.ok(attempts[0].key);
    assert.deepEqual(attempts[1], attempts[0]);
    assert.deepEqual(attempts[2], attempts[0]);
    assert.equal((await db().query("SELECT 1 FROM email_log WHERE kind='digest'")).rowCount, 1);
    const { body } = attempts[2];
    assert.deepEqual(body.to, [app.email]);
    assert.equal(body.reply_to, SUPPORT_EMAIL);
    assert.match(body.html, /Published standard/);
    assert.doesNotMatch(body.html, /Private narrative|746\.3707|746\.4505/);
    assert.ok(body.html.includes(app.env.PUBLIC_BASE_URL + "/tx/100"));
    assert.equal(body.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
    const url = new URL(body.headers["List-Unsubscribe"].slice(1, -1));
    assert.equal(url.origin, app.env.PUBLIC_BASE_URL);
    assert.equal(url.pathname, "/unsubscribe");
    assert.ok(url.searchParams.get("token") && body.html.includes(url.href));
    const path = url.pathname + url.search;
    await app.get(path);
    assert.equal(await count(), 1, "link previews must not unsubscribe");
    const stop = await app.post(path, { "List-Unsubscribe": "One-Click" });
    assert.match(await stop.text(), /Unsubscribed/);
    assert.equal(await count(), 0);
    violations.push({ ...violations[0], non_compliance_id: "new-after-unsubscribe" });
    assert.equal((await tick()).alerts?.sent, 0);
    assert.equal(attempts.length, 3);
  } finally {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    await app.close();
  }
});

dbTest("comparison links use the public numbers, preserve order and distinguish unavailable records", async () => {
  await seedFacility("20001");
  await seedFacility("20002- 17");
  const app = createApp({}, { db: db() }).listen(0,"127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + (app.address() as AddressInfo).port;
  try {
    const response = await fetch(base + "/compare?ids=20002-%2017,20001,20001");
    const page = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") || "", /no-store/);
    assert.match(page, /data-comparing="20002- 17,20001"/);
    assert.match(page, /noindex/);
    await db().query("UPDATE facilities SET removed_from_source=true WHERE operation_number='20001'");
    assert.match(await (await fetch(base + "/compare?ids=20002-%2017,20001")).text(), /couldn’t be found/);
    assert.equal((await fetch(base + "/compare?ids=20001")).status, 404);
    assert.equal((await fetch(base + "/compare?ids=1,2,3,4")).status, 404);
    assert.equal((await fetch(base + "/compare")).status, 200);
  } finally { app.close(); }
});

dbTest("private correction requests are deduplicated and batched only after the day closes", async () => {
  await seedFacility("20003");
  const pool = db();
  await pool.query("DELETE FROM email_log");
  await pool.query("DELETE FROM record_reports");
  await pool.query("UPDATE alert_health SET resend_retry_at=NULL");
  const env = {
    PUBLIC_BASE_URL: "https://example.org", RESEND_API_KEY: "test", ALERTS_FROM: "test@example.org",
    TOKEN_SECRET: "test", EMAIL_DAILY_CAP: "0",
  };
  const app = createApp(env, { db: pool }).listen(0, "127.0.0.1");
  await once(app, "listening");
  const base = "http://127.0.0.1:" + (app.address() as AddressInfo).port;
  const post = (topic: string, number = "20003", origin = env.PUBLIC_BASE_URL) =>
    fetch(base + "/report/" + number, {
      method: "POST", headers: { "Content-Type": "application/json", origin },
      body: JSON.stringify({ topic, email: "private@example.org", name: "Private Name" }),
    });
  try {
    assert.equal((await post("grade","20003","https://elsewhere.test")).status, 403);
    assert.equal((await post("unknown")).status, 400);
    assert.equal((await post("toString")).status, 400);
    assert.equal((await post("grade","5555555556")).status, 404);
    for (const topic of ["grade", "details", "details"]) {
      const response = await post(topic);
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    }
    const data = await pool.query("SELECT * FROM record_reports");
    assert.equal(data.rowCount, 2);
    assert.doesNotMatch(JSON.stringify(data.rows), /private/i);
    let sent = 0;
    const notify = () => notifyReports(pool, env, async msg => {
      assert.equal(msg.to, SUPPORT_EMAIL);
      assert.match(msg.text, /https:\/\/example.org\/tx\/20003/);
      assert.match(msg.text, /Hours, ages or capacity/);
      assert.match(msg.text, /Grade calculation/);
      assert.doesNotMatch(msg.html + msg.text, /private/i);
      sent++;
      return "reports-receipt";
    });
    await notify();
    assert.equal(sent,0);
    await pool.query("UPDATE record_reports SET reported_on = reported_on - 1");
    await notify();
    assert.equal(sent,0,"the configured send cap also applies to operator messages");
    env.EMAIL_DAILY_CAP = "10";
    await notify();
    await notify();
    assert.equal(sent,1);
    assert.equal((await pool.query("SELECT * FROM record_reports WHERE notified_at IS NULL")).rowCount,0);
    await pool.query("UPDATE record_reports SET notified_at=now()-interval '31 days'");
    await notify();
    assert.equal((await pool.query("SELECT * FROM record_reports")).rowCount,0);
  } finally { app.close(); }
});
