import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import pg from "pg";
import { confirmSubscribe, sendAlertDigest, startSubscribe } from "../src/alerts.js";
import { resetPool } from "../src/db.js";
import { sha256Hex, unsubscribeToken } from "../src/hash.js";
import { migrate } from "../src/migrate.js";
import { refreshTexas } from "../src/refresh.js";

const fixtures = JSON.parse(
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures/soda-pages.json"), "utf8")
);

const TEST_URL = process.env.TEST_DATABASE_URL || "postgres://ubuntu:howsafe@localhost/howsafe_r1";

async function ensureDb(): Promise<pg.Pool> {
  const admin = new pg.Pool({
    connectionString: "postgres://ubuntu:howsafe@localhost/postgres",
    max: 1,
  });
  try {
    await admin.query("SELECT 1 FROM pg_database WHERE datname = 'howsafe_r1'");
    const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", ["howsafe_r1"]);
    if (!exists.rowCount) {
      await admin.query("CREATE DATABASE howsafe_r1");
    }
  } finally {
    await admin.end();
  }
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

let pool: pg.Pool;

before(async () => {
  process.env.DATABASE_URL = TEST_URL;
  process.env.TOKEN_SECRET = "test-unsub-secret";
  await resetPool();
  pool = await ensureDb();
  await migrate();
});

after(async () => {
  await pool.end();
  await resetPool();
});

async function seedFacility(operationNumber = "112236") {
  await pool.query(`DELETE FROM facilities WHERE operation_number = $1`, [operationNumber]);
  await pool.query(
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

test("re-subscribe of an unsubscribed email does not re-enable mail until confirm", async () => {
  await seedFacility();
  await pool.query(`DELETE FROM email_log`);
  await pool.query(`DELETE FROM pending_subscriptions`);
  await pool.query(`DELETE FROM subscriptions`);
  await pool.query(`DELETE FROM subscribers`);

  const inserted = await pool.query(
    `INSERT INTO subscribers (email, confirmed_at, unsubscribed_at, unsubscribe_token_hash, last_event_id)
     VALUES ('parent@example.com', now() - interval '7 days', now() - interval '1 day', $1, 0)
     RETURNING id`,
    [sha256Hex("old-token")]
  );
  const subscriberId = inserted.rows[0].id as number;
  await pool.query(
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
    db: pool,
    sendEmail: async (msg) => {
      html = msg.html;
    },
  });
  assert.equal(started.ok, true);

  const afterStart = await pool.query(
    `SELECT unsubscribed_at, unsubscribe_token_hash, confirmed_at FROM subscribers WHERE id = $1`,
    [subscriberId]
  );
  assert.ok(afterStart.rows[0].unsubscribed_at, "must stay unsubscribed until confirm");
  assert.equal(afterStart.rows[0].unsubscribe_token_hash, sha256Hex("old-token"));

  const pending = await pool.query(
    `SELECT email, operation_number FROM pending_subscriptions WHERE email = 'parent@example.com'`
  );
  assert.equal(pending.rowCount, 1);

  let digestCalls = 0;
  const beforeConfirm = await sendAlertDigest({
    env,
    db: pool,
    sendEmail: async () => {
      digestCalls += 1;
    },
  });
  assert.equal(digestCalls, 0);
  assert.equal(beforeConfirm.sent || 0, 0);

  const token = tokenFromHtml(html);
  const confirmed = await confirmSubscribe(token, pool, env);
  assert.equal(confirmed.ok, true);

  const afterConfirm = await pool.query(
    `SELECT unsubscribed_at IS NULL AS active, unsubscribe_token_hash FROM subscribers WHERE id = $1`,
    [subscriberId]
  );
  assert.equal(afterConfirm.rows[0].active, true);
  assert.equal(
    afterConfirm.rows[0].unsubscribe_token_hash,
    sha256Hex(unsubscribeToken(subscriberId, env.TOKEN_SECRET))
  );
});

test("confirm uses the pending row and rejects expired tokens", async () => {
  await seedFacility("100");
  await pool.query(`DELETE FROM pending_subscriptions`);
  const token = "deadbeef".repeat(8);
  await pool.query(
    `INSERT INTO pending_subscriptions (email, operation_number, confirm_token_hash, expires_at)
     VALUES ('late@example.com', '100', $1, now() - interval '1 hour')`,
    [sha256Hex(token)]
  );
  const result = await confirmSubscribe(token, pool, { TOKEN_SECRET: "test-unsub-secret" });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "bad_token");
});

test("digest continues after a Resend failure and keeps a stable unsubscribe token", async () => {
  await seedFacility("100");
  await pool.query(`DELETE FROM email_log`);
  await pool.query(`DELETE FROM subscriptions`);
  await pool.query(`DELETE FROM subscribers`);
  await pool.query(`DELETE FROM diff_events`);

  const secret = "test-unsub-secret";
  const a = await pool.query(
    `INSERT INTO subscribers (email, confirmed_at, last_event_id, unsubscribe_token_hash)
     VALUES ('a@example.com', now(), 0, $1) RETURNING id`,
    [sha256Hex(unsubscribeToken(1, secret))]
  );
  const b = await pool.query(
    `INSERT INTO subscribers (email, confirmed_at, last_event_id, unsubscribe_token_hash)
     VALUES ('b@example.com', now(), 0, $1) RETURNING id`,
    [sha256Hex(unsubscribeToken(2, secret))]
  );
  const idA = a.rows[0].id as number;
  const idB = b.rows[0].id as number;
  await pool.query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    idA,
    sha256Hex(unsubscribeToken(idA, secret)),
  ]);
  await pool.query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
    idB,
    sha256Hex(unsubscribeToken(idB, secret)),
  ]);
  await pool.query(
    `INSERT INTO subscriptions (subscriber_id, operation_number) VALUES ($1, '100'), ($2, '100')`,
    [idA, idB]
  );
  await pool.query(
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
    db: pool,
    sendEmail: async (msg) => {
      to.push(msg.to);
      unsub.add(msg.headers?.["List-Unsubscribe"] || "");
      if (msg.to === "a@example.com") throw new Error("Resend 500");
    },
  });
  assert.equal(result.failed, 1);
  assert.equal(result.sent, 1);
  assert.deepEqual(to, ["a@example.com", "b@example.com"]);
  assert.equal(unsub.size, 2);

  const watermarks = await pool.query(
    `SELECT email, last_event_id FROM subscribers WHERE id IN ($1, $2) ORDER BY email`,
    [idA, idB]
  );
  assert.equal(Number(watermarks.rows[0].last_event_id), 0);
  assert.ok(Number(watermarks.rows[1].last_event_id) > 0);
});

test("first successful refresh is baseline; a failed pull ends as error; digest errors leave status ok", async () => {
  await pool.query(`DELETE FROM email_log`);
  await pool.query(`DELETE FROM subscriptions`);
  await pool.query(`DELETE FROM subscribers`);
  await pool.query(`DELETE FROM pending_subscriptions`);
  await pool.query(`DELETE FROM violations`);
  await pool.query(`DELETE FROM inspections`);
  await pool.query(`DELETE FROM facilities`);
  await pool.query(`DELETE FROM diff_events`);
  await pool.query(`DELETE FROM refresh_runs`);

  const first = await refreshTexas({
    delayMs: 0,
    retries: 0,
    sendAlerts: false,
    markRemoved: true,
    fetchImpl: sodaFetch({}),
    sleep: async () => undefined,
  });
  assert.ok(first.events > 0);
  const baseline = await pool.query(`SELECT alertable FROM diff_events`);
  assert.ok(baseline.rows.every((r) => r.alertable === false));
  const okRun = await pool.query(`SELECT status FROM refresh_runs WHERE id = $1`, [first.runId]);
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
  const later = await pool.query(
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
  const stillOk = await pool.query(`SELECT status FROM refresh_runs WHERE id = $1`, [withAlerts.runId]);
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
  const errRun = await pool.query(
    `SELECT status FROM refresh_runs WHERE status = 'error' ORDER BY id DESC LIMIT 1`
  );
  assert.equal(errRun.rows[0].status, "error");
  delete process.env.RESEND_API_KEY;
  delete process.env.ALERTS_FROM;
});
