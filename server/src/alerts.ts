import type pg from "pg";
import { alertsConfigured, EMAIL_DAILY_CAP, hhscRecordUrl, publicBaseUrl } from "./config.js";
import { getPool } from "./db.js";
import { newToken, sha256Hex } from "./hash.js";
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

export async function emailsSentToday(db: pg.Pool | pg.PoolClient): Promise<number> {
  const res = await db.query(
    `SELECT count(*)::int AS n FROM email_log WHERE sent_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`
  );
  return res.rows[0].n as number;
}

export async function remainingToday(db: pg.Pool | pg.PoolClient, cap = EMAIL_DAILY_CAP): Promise<number> {
  return Math.max(0, cap - (await emailsSentToday(db)));
}

function unsubscribeHeaders(base: string, rawToken: string): Record<string, string> {
  const url = `${base}/unsubscribe?token=${encodeURIComponent(rawToken)}`;
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export async function startSubscribe(
  opts: {
    email: string;
    operationNumber: string;
    env?: NodeJS.ProcessEnv;
    sendEmail?: SendEmail;
    db?: pg.Pool;
  }
): Promise<{ ok: boolean; reason?: string }> {
  const env = opts.env || process.env;
  if (!alertsConfigured(env)) return { ok: false, reason: "alerts_disabled" };
  const email = opts.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: "invalid_email" };
  const db = opts.db || getPool();
  const facility = await getFacilityByNumber(db, opts.operationNumber);
  if (!facility) return { ok: false, reason: "unknown_facility" };

  const confirm = newToken();
  const unsub = newToken();
  const existing = await db.query(`SELECT id FROM subscribers WHERE email = $1`, [email]);
  let subscriberId: number;
  if (existing.rowCount) {
    subscriberId = existing.rows[0].id;
    await db.query(
      `UPDATE subscribers
       SET confirm_token_hash = $2, unsubscribe_token_hash = $3, unsubscribed_at = NULL
       WHERE id = $1`,
      [subscriberId, sha256Hex(confirm), sha256Hex(unsub)]
    );
  } else {
    const ins = await db.query(
      `INSERT INTO subscribers (email, confirm_token_hash, unsubscribe_token_hash)
       VALUES ($1,$2,$3) RETURNING id`,
      [email, sha256Hex(confirm), sha256Hex(unsub)]
    );
    subscriberId = ins.rows[0].id;
  }
  const rawUnsub = unsub;

  const remaining = await remainingToday(db);
  if (remaining <= 0) return { ok: false, reason: "daily_cap" };

  const base = publicBaseUrl(env);
  const from = env.ALERTS_FROM as string;
  const send = opts.sendEmail || defaultSendEmail(env);
  const confirmUrl = `${base}/confirm?token=${encodeURIComponent(confirm)}&op=${encodeURIComponent(opts.operationNumber)}`;
  await send({
    from,
    to: email,
    subject: `Confirm alerts for ${facility.operation_name || "a Texas daycare"}`,
    html: `<p>Confirm email alerts for <strong>${escapeHtml(facility.operation_name || opts.operationNumber)}</strong>.</p>
<p><a href="${confirmUrl}">Confirm subscription</a></p>
<p>If you did not request this, ignore this email.</p>`,
    headers: unsubscribeHeaders(base, rawUnsub),
  });
  await db.query(`INSERT INTO email_log (kind, subscriber_id) VALUES ('confirm', $1)`, [subscriberId]);
  return { ok: true };
}

export async function confirmSubscribe(
  token: string,
  operationNumber: string,
  db: pg.Pool = getPool()
): Promise<{ ok: boolean; reason?: string }> {
  const hash = sha256Hex(token);
  const res = await db.query(
    `SELECT id FROM subscribers WHERE confirm_token_hash = $1`,
    [hash]
  );
  if (!res.rowCount) return { ok: false, reason: "bad_token" };
  const id = res.rows[0].id as number;
  await db.query(
    `UPDATE subscribers SET confirmed_at = COALESCE(confirmed_at, now()), confirm_token_hash = NULL, unsubscribed_at = NULL WHERE id = $1`,
    [id]
  );
  await db.query(
    `INSERT INTO subscriptions (subscriber_id, operation_number) VALUES ($1,$2)
     ON CONFLICT (subscriber_id, operation_number) DO NOTHING`,
    [id, operationNumber]
  );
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
  now?: Date;
}): Promise<{ skipped?: boolean; reason?: string; sent?: number; queued?: number }> {
  const env = opts.env || process.env;
  if (!alertsConfigured(env)) return { skipped: true, reason: "alerts_disabled" };
  const db = opts.db || getPool();
  const day = (opts.now || new Date()).toISOString().slice(0, 10);

  await db.query(
    `INSERT INTO alert_queue (subscriber_id, digest_date, payload)
     SELECT s.id, $1::date,
       jsonb_build_object(
         'events', COALESCE(jsonb_agg(jsonb_build_object(
           'event_type', e.event_type,
           'operation_number', e.operation_number,
           'operation_id', e.operation_id,
           'payload', e.payload
         ) ORDER BY e.created_at), '[]'::jsonb)
       )
     FROM subscribers s
     JOIN subscriptions sub ON sub.subscriber_id = s.id
     JOIN diff_events e ON e.operation_number = sub.operation_number
       AND e.created_at >= $1::date
       AND e.created_at < ($1::date + interval '1 day')
     WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL
     GROUP BY s.id
     HAVING count(*) > 0
     ON CONFLICT (subscriber_id, digest_date) DO NOTHING`,
    [day]
  );

  const remaining = await remainingToday(db);
  const pending = await db.query(
    `SELECT q.id, q.payload, s.email, s.id AS subscriber_id
     FROM alert_queue q
     JOIN subscribers s ON s.id = q.subscriber_id
     WHERE q.sent_at IS NULL AND s.unsubscribed_at IS NULL
     ORDER BY q.id
     LIMIT $1`,
    [remaining]
  );

  const send = opts.sendEmail || defaultSendEmail(env);
  const from = env.ALERTS_FROM as string;
  const base = publicBaseUrl(env);
  let sent = 0;
  for (const row of pending.rows) {
    const events = (row.payload?.events || []) as Array<Record<string, unknown>>;
    const items = events
      .map((ev) => {
        const num = String(ev.operation_number || "");
        const oid = String(ev.operation_id || "");
        return `<li><strong>${escapeHtml(String(ev.event_type))}</strong> ·
          <a href="${base}/tx/${encodeURIComponent(num)}">${escapeHtml(num)}</a>
          · <a href="${hhscRecordUrl(oid)}">official HHSC record</a></li>`;
      })
      .join("");
    const unsub = newToken();
    await db.query(`UPDATE subscribers SET unsubscribe_token_hash = $2 WHERE id = $1`, [
      row.subscriber_id,
      sha256Hex(unsub),
    ]);
    const unsubUrl = `${base}/unsubscribe?token=${encodeURIComponent(unsub)}`;
    await send({
      from,
      to: row.email,
      subject: "Daycare file updates (Texas HHSC)",
      html: `<p>Updates for daycares you follow. This is a digest, not a state rating.</p>
<ul>${items}</ul>
<p><a href="${unsubUrl}">Unsubscribe</a></p>
<p>Grade is ours, not the state's.</p>`,
      headers: unsubscribeHeaders(base, unsub),
    });
    await db.query(`UPDATE alert_queue SET sent_at = now() WHERE id = $1`, [row.id]);
    await db.query(`INSERT INTO email_log (kind, subscriber_id) VALUES ('digest', $1)`, [row.subscriber_id]);
    sent += 1;
  }

  const leftover = await db.query(
    `SELECT count(*)::int AS n FROM alert_queue WHERE sent_at IS NULL AND digest_date = $1::date`,
    [day]
  );
  return { sent, queued: leftover.rows[0].n };
}

function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] || c
  );
}
