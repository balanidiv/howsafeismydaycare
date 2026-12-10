import type pg from "pg";
import {
  alertsConfigured,
  CONFIRM_DAILY_CAP,
  EMAIL_DAILY_CAP,
  hhscRecordUrl,
  PENDING_TTL_HOURS,
  publicBaseUrl,
  SUBSCRIBE_EMAIL_MAX_PER_DAY,
} from "./config.js";
import { getPool } from "./db.js";
import { newToken, sha256Hex, tokenSecret, unsubscribeToken } from "./hash.js";
import { getFacilityByNumber } from "./queries.js";

export type SendEmail = (msg: {
  from: string;
  to: string;
  subject: string;
  html: string;
  headers?: Record<string, string>;
}) => Promise<void>;

export function defaultSendEmail(env: NodeJS.ProcessEnv = process.env): SendEmail {
  return async (msg) => {
    const key = env.RESEND_API_KEY;
    if (!key) throw new Error("RESEND_API_KEY missing");
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: msg.from,
        to: [msg.to],
        subject: msg.subject,
        html: msg.html,
        headers: msg.headers,
      }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Resend ${res.status}: ${text}`);
    }
  };
}

export async function emailsSentToday(
  db: pg.Pool | pg.PoolClient,
  kind?: string
): Promise<number> {
  if (kind) {
    const res = await db.query(
      `SELECT count(*)::int AS n FROM email_log
       WHERE kind = $1 AND sent_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`,
      [kind]
    );
    return res.rows[0].n as number;
  }
  const res = await db.query(
    `SELECT count(*)::int AS n FROM email_log
     WHERE sent_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`
  );
  return res.rows[0].n as number;
}

export async function remainingConfirmToday(
  db: pg.Pool | pg.PoolClient,
  confirmCap = CONFIRM_DAILY_CAP,
  totalCap = EMAIL_DAILY_CAP
): Promise<number> {
  const [confirm, all] = await Promise.all([emailsSentToday(db, "confirm"), emailsSentToday(db)]);
  return Math.max(0, Math.min(confirmCap - confirm, totalCap - all));
}

export async function remainingDigestToday(
  db: pg.Pool | pg.PoolClient,
  digestCap = EMAIL_DAILY_CAP,
  totalCap = EMAIL_DAILY_CAP
): Promise<number> {
  const [digest, all] = await Promise.all([emailsSentToday(db, "digest"), emailsSentToday(db)]);
  return Math.max(0, Math.min(digestCap - digest, totalCap - all));
}

async function ensureUnsubscribeHash(
  db: pg.Pool | pg.PoolClient,
  subscriberId: number,
  env: NodeJS.ProcessEnv
): Promise<string> {
  const raw = unsubscribeToken(subscriberId, tokenSecret(env));
  const hash = sha256Hex(raw);
  await db.query(
    `UPDATE subscribers SET unsubscribe_token_hash = $2
     WHERE id = $1 AND (unsubscribe_token_hash IS NULL OR unsubscribe_token_hash <> $2)`,
    [subscriberId, hash]
  );
  return raw;
}

function unsubscribeHeaders(base: string, rawToken: string): Record<string, string> {
  const url = `${base}/unsubscribe?token=${encodeURIComponent(rawToken)}`;
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export async function startSubscribe(opts: {
  email: string;
  operationNumber: string;
  env?: NodeJS.ProcessEnv;
  sendEmail?: SendEmail;
  db?: pg.Pool;
}): Promise<{ ok: boolean; reason?: string }> {
  const env = opts.env || process.env;
  if (!alertsConfigured(env)) return { ok: false, reason: "alerts_disabled" };
  const email = opts.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: "invalid_email" };
  const db = opts.db || getPool();
  const facility = await getFacilityByNumber(db, opts.operationNumber);
  if (!facility) return { ok: false, reason: "unknown_facility" };

  const recent = await db.query(
    `SELECT count(*)::int AS n FROM pending_subscriptions
     WHERE email = $1 AND created_at > now() - interval '1 day'`,
    [email]
  );
  if ((recent.rows[0].n as number) >= SUBSCRIBE_EMAIL_MAX_PER_DAY) {
    return { ok: false, reason: "email_limited" };
  }

  if ((await remainingConfirmToday(db)) <= 0) return { ok: false, reason: "daily_cap" };

  const confirm = newToken();
  await db.query(
    `INSERT INTO pending_subscriptions (email, operation_number, confirm_token_hash, expires_at)
     VALUES ($1, $2, $3, now() + ($4 || ' hours')::interval)`,
    [email, opts.operationNumber, sha256Hex(confirm), String(PENDING_TTL_HOURS)]
  );

  const base = publicBaseUrl(env);
  const from = env.ALERTS_FROM as string;
  const send = opts.sendEmail || defaultSendEmail(env);
  const confirmUrl = `${base}/confirm?token=${encodeURIComponent(confirm)}`;
  try {
    await send({
      from,
      to: email,
      subject: `Confirm alerts for ${facility.operation_name || "a Texas daycare"}`,
      html: `<p>Confirm email alerts for <strong>${escapeHtml(facility.operation_name || opts.operationNumber)}</strong>.</p>
<p><a href="${confirmUrl}">Confirm subscription</a></p>
<p>This link expires in ${PENDING_TTL_HOURS} hours. If you did not request this, ignore this email.</p>`,
    });
  } catch (err) {
    await db.query(`DELETE FROM pending_subscriptions WHERE confirm_token_hash = $1`, [
      sha256Hex(confirm),
    ]);
    throw err;
  }
  await db.query(`INSERT INTO email_log (kind) VALUES ('confirm')`);
  return { ok: true };
}

export async function confirmSubscribe(
  token: string,
  db: pg.Pool = getPool(),
  env: NodeJS.ProcessEnv = process.env
): Promise<{ ok: boolean; reason?: string }> {
  const hash = sha256Hex(token);
  const pending = await db.query(
    `SELECT id, email, operation_number FROM pending_subscriptions
     WHERE confirm_token_hash = $1 AND expires_at > now()`,
    [hash]
  );
  if (!pending.rowCount) return { ok: false, reason: "bad_token" };
  const row = pending.rows[0] as { id: number; email: string; operation_number: string };
  const facility = await getFacilityByNumber(db, row.operation_number);
  if (!facility) return { ok: false, reason: "unknown_facility" };

  const maxEvent = await db.query(`SELECT COALESCE(max(id), 0)::bigint AS n FROM diff_events`);
  const watermark = maxEvent.rows[0].n;
  const upsert = await db.query(
    `INSERT INTO subscribers (email, confirmed_at, last_event_id)
     VALUES ($1, now(), $2)
     ON CONFLICT (email) DO UPDATE SET
       confirmed_at = COALESCE(subscribers.confirmed_at, now()),
       unsubscribed_at = NULL,
       last_event_id = GREATEST(subscribers.last_event_id, EXCLUDED.last_event_id)
     RETURNING id`,
    [row.email, watermark]
  );
  const subscriberId = upsert.rows[0].id as number;
  await ensureUnsubscribeHash(db, subscriberId, env);
  await db.query(
    `INSERT INTO subscriptions (subscriber_id, operation_number) VALUES ($1, $2)
     ON CONFLICT (subscriber_id, operation_number) DO NOTHING`,
    [subscriberId, row.operation_number]
  );
  await db.query(`DELETE FROM pending_subscriptions WHERE id = $1`, [row.id]);
  return { ok: true };
}

export async function unsubscribeByToken(
  token: string,
  db: pg.Pool = getPool()
): Promise<{ ok: boolean }> {
  const hash = sha256Hex(token);
  const res = await db.query(
    `UPDATE subscribers SET unsubscribed_at = now() WHERE unsubscribe_token_hash = $1 RETURNING id`,
    [hash]
  );
  return { ok: Boolean(res.rowCount) };
}

export async function sendAlertDigest(opts: {
  runId?: number;
  env?: NodeJS.ProcessEnv;
  sendEmail?: SendEmail;
  db?: pg.Pool;
}): Promise<{ skipped?: boolean; reason?: string; sent?: number; queued?: number; failed?: number }> {
  const env = opts.env || process.env;
  if (!alertsConfigured(env)) return { skipped: true, reason: "alerts_disabled" };
  const db = opts.db || getPool();
  const remaining = await remainingDigestToday(db);
  const pending = await db.query(
    `SELECT s.id, s.email, s.last_event_id
     FROM subscribers s
     WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
     ORDER BY s.id`
  );

  const send = opts.sendEmail || defaultSendEmail(env);
  const from = env.ALERTS_FROM as string;
  const base = publicBaseUrl(env);
  let sent = 0;
  let failed = 0;
  let queued = 0;
  let slots = remaining;

  for (const sub of pending.rows) {
    const events = await db.query(
      `SELECT e.id, e.event_type, e.operation_number, e.operation_id, e.payload
       FROM diff_events e
       JOIN subscriptions sub ON sub.operation_number = e.operation_number AND sub.subscriber_id = $1
       WHERE e.alertable = true AND e.id > $2
       ORDER BY e.id
       LIMIT 80`,
      [sub.id, sub.last_event_id]
    );
    if (!events.rowCount) continue;
    if (slots <= 0) {
      queued += 1;
      continue;
    }
    const items = events.rows
      .map((ev: Record<string, unknown>) => {
        const num = String(ev.operation_number || "");
        const oid = String(ev.operation_id || "");
        return `<li><strong>${escapeHtml(String(ev.event_type))}</strong> ·
          <a href="${base}/tx/${encodeURIComponent(num)}">${escapeHtml(num)}</a>
          · <a href="${hhscRecordUrl(oid)}">official HHSC record</a></li>`;
      })
      .join("");
    const rawUnsub = await ensureUnsubscribeHash(db, sub.id, env);
    const unsubUrl = `${base}/unsubscribe?token=${encodeURIComponent(rawUnsub)}`;
    try {
      await send({
        from,
        to: sub.email,
        subject: "Daycare file updates (Texas HHSC)",
        html: `<p>Updates for daycares you follow. This is a digest, not a state rating.</p>
<ul>${items}</ul>
<p><a href="${unsubUrl}">Unsubscribe</a></p>
<p>Grade is ours, not the state's.</p>`,
        headers: unsubscribeHeaders(base, rawUnsub),
      });
      const maxId = events.rows[events.rows.length - 1].id;
      await db.query(`UPDATE subscribers SET last_event_id = $2 WHERE id = $1`, [sub.id, maxId]);
      await db.query(`INSERT INTO email_log (kind, subscriber_id) VALUES ('digest', $1)`, [sub.id]);
      sent += 1;
      slots -= 1;
    } catch (err) {
      console.error("digest send failed", err);
      failed += 1;
    }
  }
  return { sent, queued, failed };
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c
  );
}
