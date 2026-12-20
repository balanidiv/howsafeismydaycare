import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import pg from "pg";
import {
  confirmSubscribe,
  lookupPendingConfirm,
  sendAlertDigest,
  startSubscribe,
  unsubscribeByToken,
} from "../src/alerts.js";
import { resetPool } from "../src/db.js";
import { sha256Hex, unsubscribeToken } from "../src/hash.js";
import { migrate } from "../src/migrate.js";
import { REFRESH_LOCK } from "../src/config.js";
import { refreshTexas } from "../src/refresh.js";

const fixtures = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/soda-pages.json"), "utf8")
);

const TEST_URL = process.env.TEST_DATABASE_URL || "";
const skipDb = !TEST_URL;

async function connectDb(): Promise<pg.Pool> {
  return new pg.Pool({ connectionString: TEST_URL, max: 4 });
}

function tokenFromHtml(html: string): string {
  const m = html.match(/token=([0-9a-f]+)/i);
  assert.ok(m, "confirm token missing from email");
  return m[1];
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
    return { ok: true, status: 200, json: async () => body };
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
    [`op-${operationNumber}`, operationNumber, "Seed Care"]
  );
}

dbTest("re-subscribe of an unsubscribed email does not re-enable mail until confirm", async () => {
  await seedFacility();
  await db().query(`DELETE FROM email_log`);
  await db().query(`DELETE FROM pending_subscriptions`);
  await db().query(`DELETE FROM subscriptions`);
  await db().query(`DELETE FROM subscribers`);

  const inserted = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribed_at, unsubscribe_token_hash)
     VALUES ('parent@example.com', now() - interval '7 days', now() - interval '1 day', $1)
     RETURNING id`,
    [sha256Hex("old-token")]
  );
  const subscriberId = inserted.rows[0].id as number;
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number) VALUES ($1, '112236')`,
    [subscriberId]
  );

  const env = {
    RESEND_API_KEY: "re_test",
    ALERTS_FROM: "alerts@example.com",
    PUBLIC_BASE_URL: "https://howsafe.example",
    TOKEN_SECRET: "test-unsub-secret",
    DATABASE_URL: TEST_URL,
  };
  let html = "";
  const started = await startSubscribe({
    email: "parent@example.com",
    operationNumber: "112236",
    env,
    db: db(),
    sendEmail: async (msg) => {
      html = msg.html;
    },
  });
  assert.equal(started.ok, true);

  const afterStart = await db().query(
    `SELECT unsubscribed_at, unsubscribe_token_hash, confirmed_at FROM subscribers WHERE id = $1`,
    [subscriberId]
  );
  assert.ok(afterStart.rows[0].unsubscribed_at, "must stay unsubscribed until confirm");
  assert.equal(afterStart.rows[0].unsubscribe_token_hash, sha256Hex("old-token"));

  const pending = await db().query(
    `SELECT email, operation_number FROM pending_subscriptions WHERE email = 'parent@example.com'`
  );
  assert.equal(pending.rowCount, 1);

  let digestCalls = 0;
  const beforeConfirm = await sendAlertDigest({
    env,
    db: db(),
    sendEmail: async () => {
      digestCalls += 1;
    },
  });
  assert.equal(digestCalls, 0);
  assert.equal(beforeConfirm.sent || 0, 0);

  const token = tokenFromHtml(html);
  const confirmed = await confirmSubscribe(token, db(), env);
  assert.equal(confirmed.ok, true);

  const afterConfirm = await db().query(
    `SELECT unsubscribed_at IS NULL AS active, unsubscribe_token_hash FROM subscribers WHERE id = $1`,
    [subscriberId]
  );
  assert.equal(afterConfirm.rows[0].active, true);
  assert.equal(
    afterConfirm.rows[0].unsubscribe_token_hash,
    sha256Hex(unsubscribeToken(subscriberId, env.TOKEN_SECRET))
  );
});

dbTest("confirm uses the pending row and rejects expired tokens", async () => {
  await seedFacility("100");
  await db().query(`DELETE FROM pending_subscriptions`);
  const token = "deadbeef".repeat(8);
  await db().query(
    `INSERT INTO pending_subscriptions (email, operation_number, confirm_token_hash, expires_at)
     VALUES ('late@example.com', '100', $1, now() - interval '1 hour')`,
    [sha256Hex(token)]
  );
  const result = await confirmSubscribe(token, db(), { TOKEN_SECRET: "test-unsub-secret" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "bad_token");
});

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
    [sha256Hex(unsubscribeToken(1, secret))]
  );
  const b = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribe_token_hash)
     VALUES ('b@example.com', now(), $1) RETURNING id`,
    [sha256Hex(unsubscribeToken(2, secret))]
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
    [idA, idB]
  );
  await db().query(
    `INSERT INTO diff_events (event_type, operation_number, operation_id, source_key, content_hash, payload, alertable)
     VALUES ('new_violation', '100', '1', 'nc-digest', 'hash-d', '{}'::jsonb, true)`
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
    [idA, idB]
  );
  assert.equal(Number(watermarks.rows[0].last_event_id), 0);
  assert.ok(Number(watermarks.rows[1].last_event_id) > 0);
});

dbTest("first successful refresh is baseline; a failed pull ends as error; digest errors leave status ok", async () => {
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
  const later = await db().query(
    `SELECT alertable FROM diff_events WHERE source_key = 'nc-new'`
  );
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
    /500/
  );
  const errRun = await db().query(
    `SELECT status FROM refresh_runs WHERE status = 'error' ORDER BY id DESC LIMIT 1`
  );
  assert.equal(errRun.rows[0].status, "error");
  delete process.env.RESEND_API_KEY;
  delete process.env.ALERTS_FROM;
});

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
      [`keep-${i}`, `900${i}`, `Keep ${i}`]
    );
  }
  const result = await refreshTexas({
    delayMs: 0,
    retries: 0,
    sendAlerts: false,
    markRemoved: true,
    fetchImpl: sodaFetch({}),
    sleep: async () => undefined,
  });
  assert.equal(result.skipped, undefined);
  const kept = await db().query(
    `SELECT count(*)::int AS n FROM facilities WHERE operation_id LIKE 'keep-%' AND removed_from_source = false`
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
    const running = await db().query(`SELECT count(*)::int AS n FROM refresh_runs WHERE status = 'running'`);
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
    [sha256Hex("placeholder")]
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
    [id]
  );
  const result = await unsubscribeByToken(raw, db());
  assert.equal(result.ok, true);
  const left = await db().query(`SELECT count(*)::int AS n FROM subscriptions WHERE subscriber_id = $1`, [id]);
  assert.equal(left.rows[0].n, 0);
  const row = await db().query(`SELECT unsubscribed_at IS NOT NULL AS gone FROM subscribers WHERE id = $1`, [id]);
  assert.equal(row.rows[0].gone, true);

  await db().query(`DELETE FROM pending_subscriptions`);
  const token = "bb".repeat(32);
  await db().query(
    `INSERT INTO pending_subscriptions (email, operation_number, confirm_token_hash, expires_at)
     VALUES ('gone@example.com', '200', $1, now() + interval '1 hour')`,
    [sha256Hex(token)]
  );
  const confirmed = await confirmSubscribe(token, db(), { TOKEN_SECRET: secret });
  assert.equal(confirmed.ok, true);
  const revived = await db().query(
    `SELECT operation_number FROM subscriptions WHERE subscriber_id = $1 ORDER BY operation_number`,
    [id]
  );
  assert.equal(revived.rowCount, 1);
  assert.equal(revived.rows[0].operation_number, "200");
});

dbTest("startSubscribe rejects facilities removed from Texas records", async () => {
  await seedFacility("112236");
  await db().query(`UPDATE facilities SET removed_from_source = true WHERE operation_number = '112236'`);
  const started = await startSubscribe({
    email: "later@example.com",
    operationNumber: "112236",
    env: {
      RESEND_API_KEY: "re_test",
      ALERTS_FROM: "alerts@example.com",
      TOKEN_SECRET: "test-unsub-secret",
      DATABASE_URL: TEST_URL,
    },
    db: db(),
    sendEmail: async () => {
      throw new Error("should not send");
    },
  });
  assert.equal(started.ok, false);
  assert.equal(started.reason, "removed_facility");
});

dbTest("003 puts last_event_id on subscriptions and drops alert_queue", async () => {
  const onSubs = await db().query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'subscriptions' AND column_name = 'last_event_id'`
  );
  assert.equal(onSubs.rowCount, 1);
  const onSubscribers = await db().query(
    `SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'subscribers' AND column_name = 'last_event_id'`
  );
  assert.equal(onSubscribers.rowCount, 0);
  const queue = await db().query(`SELECT to_regclass('public.alert_queue') AS t`);
  assert.equal(queue.rows[0].t, null);
});

dbTest("GET confirm lookup does not consume the pending row", async () => {
  await seedFacility();
  await db().query(`DELETE FROM pending_subscriptions`);
  const token = "aa".repeat(32);
  await db().query(
    `INSERT INTO pending_subscriptions (email, operation_number, confirm_token_hash, expires_at)
     VALUES ('peek@example.com', '112236', $1, now() + interval '1 hour')`,
    [sha256Hex(token)]
  );
  const peeked = await lookupPendingConfirm(token, db());
  assert.equal(peeked.ok, true);
  const still = await db().query(
    `SELECT count(*)::int AS n FROM pending_subscriptions WHERE confirm_token_hash = $1`,
    [sha256Hex(token)]
  );
  assert.equal(still.rows[0].n, 1);
  const confirmed = await confirmSubscribe(token, db(), { TOKEN_SECRET: "test-unsub-secret" });
  assert.equal(confirmed.ok, true);
  const gone = await db().query(
    `SELECT count(*)::int AS n FROM pending_subscriptions WHERE confirm_token_hash = $1`,
    [sha256Hex(token)]
  );
  assert.equal(gone.rows[0].n, 0);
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
     RETURNING id`
  );
  const firstId = Number(ev100.rows[0].id);
  const secret = "test-unsub-secret";
  const sub = await db().query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribe_token_hash)
     VALUES ('two@example.com', now(), $1) RETURNING id`,
    [sha256Hex("x")]
  );
  const id = sub.rows[0].id as number;
  await db().query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    id,
    sha256Hex(unsubscribeToken(id, secret)),
  ]);
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number, last_event_id) VALUES ($1, '100', 0)`,
    [id]
  );
  const ev200 = await db().query(
    `INSERT INTO diff_events (event_type, operation_number, operation_id, source_key, content_hash, payload, alertable)
     VALUES ('new_inspection', '200', '2', 'act-b', 'h-b', '{}'::jsonb, true)
     RETURNING id`
  );
  const secondId = Number(ev200.rows[0].id);
  await db().query(
    `INSERT INTO subscriptions (subscriber_id, operation_number, last_event_id) VALUES ($1, '200', $2)`,
    [id, secondId]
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
    sendEmail: async (msg) => {
      seen.push(msg.html);
    },
  });
  assert.equal(seen.length, 1);
  assert.match(seen[0], /New severe finding/);
  assert.equal(seen[0].includes("New inspection"), false);
  const marks = await db().query(
    `SELECT operation_number, last_event_id FROM subscriptions WHERE subscriber_id = $1 ORDER BY operation_number`,
    [id]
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
    fetchImpl: sodaFetch({ operations: allOps, activities: [], deficiencies: [] }),
    sleep: async () => undefined,
  });
  const second = await refreshTexas({
    delayMs: 0,
    retries: 0,
    sendAlerts: false,
    markRemoved: true,
    fetchImpl: sodaFetch({ operations: allOps.slice(0, 4), activities: [], deficiencies: [] }),
    sleep: async () => undefined,
  });
  assert.ok(second.events >= 1);
  const removed = await db().query(
    `SELECT event_type, alertable, operation_number FROM diff_events WHERE event_type = 'facility_removed'`
  );
  assert.equal(removed.rowCount, 1);
  assert.equal(removed.rows[0].alertable, true);
  assert.equal(removed.rows[0].operation_number, "105");
  const flag = await db().query(
    `SELECT removed_from_source FROM facilities WHERE operation_number = '105'`
  );
  assert.equal(flag.rows[0].removed_from_source, true);
});
