import type pg from "pg";
import { verifyRecipient } from "./clerk.js";
import { transaction } from "./follows.js";
import { FOLLOW_LIMIT, alertsConfigured, smsConfigured, EMAIL_DAILY_CAP, SITE_NAME, SUPPORT_EMAIL, publicBaseUrl } from "./config.js";
import { twilioDelivery, stopTexts, type Sms } from "./sms.js";
import { getPool } from "./db.js";
import { digestEventLabel, renderViolationEmail } from "./violationEmail.js";
import { sha256Hex, tokenSecret, unsubscribeToken } from "./hash.js";

export { digestEventLabel };

const DIGEST_SIZE = 80;

export type SendEmail = (msg: {
  idempotencyKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}) => Promise<void>;

export function defaultSendEmail(env: NodeJS.ProcessEnv = process.env): SendEmail {
  return async (msg) => {
    const key = env.RESEND_API_KEY;
    if (!key) throw new Error("RESEND_API_KEY missing");
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        "Idempotency-Key": msg.idempotencyKey,
      },
      body: JSON.stringify({
        from: msg.from,
        to: [msg.to],
        reply_to: SUPPORT_EMAIL,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        headers: msg.headers,
      }),
    });
    if (!res.ok) {
      throw new Error(`Resend ${res.status}`);
    }
    // Leave the batch pending for an idempotent retry if acceptance is uncertain.
    const receipt = await res.json().catch(() => null) as { id?: unknown } | null;
    if (typeof receipt?.id !== "string" || !receipt.id.trim()) {
      throw new Error("Resend response missing message ID");
    }
  };
}

export async function emailsSentToday(db: pg.Pool | pg.PoolClient, kind?: string): Promise<number> {
  if (kind) {
    const res = await db.query(
      `SELECT count(*)::int AS n FROM email_log
       WHERE kind = $1 AND sent_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`,
      [kind],
    );
    return res.rows[0].n as number;
  }
  const res = await db.query(
    `SELECT count(*)::int AS n FROM email_log
     WHERE kind <> 'sms' AND sent_at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'`,
  );
  return res.rows[0].n as number;
}

export async function remainingDigestToday(
  db: pg.Pool | pg.PoolClient,
  digestCap = EMAIL_DAILY_CAP,
  totalCap = EMAIL_DAILY_CAP,
): Promise<number> {
  const [digest, all] = await Promise.all([emailsSentToday(db, "digest"), emailsSentToday(db)]);
  return Math.max(0, Math.min(digestCap - digest, totalCap - all));
}

function unsubscribeHeaders(base: string, rawToken: string): Record<string, string> {
  const url = `${base}/unsubscribe?token=${encodeURIComponent(rawToken)}`;
  return {
    "List-Unsubscribe": `<${url}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

export async function unsubscribeByToken(token: string, db: pg.Pool = getPool()): Promise<{ ok: boolean }> {
  const hash = sha256Hex(token);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const res = await client.query(
      `UPDATE subscribers SET unsubscribed_at = now(), pending_email_ids=NULL, delivery='email', verification_sid=NULL,
        pending_phone=NULL,verify_until=NULL WHERE unsubscribe_token_hash = $1 RETURNING id`,
      [hash],
    );
    if (!res.rowCount) {
      await client.query("ROLLBACK");
      return { ok: false };
    }
    await client.query(`DELETE FROM subscriptions WHERE subscriber_id = $1`, [res.rows[0].id]);
    await client.query("COMMIT");
    return { ok: true };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function sendAlertDigest(opts: {
  runId?: number;
  verify?: ReturnType<typeof verifyRecipient>;
  sendSms?: Sms["send"];
  env?: NodeJS.ProcessEnv;
  sendEmail?: SendEmail;
  db?: pg.Pool;
}): Promise<{
  skipped?: boolean;
  reason?: string;
  sent?: number;
  queued?: number;
  failed?: number;
}> {
  const env = opts.env || process.env;
  if (!alertsConfigured(env)) return { skipped: true, reason: "alerts_disabled" };
  const db = opts.db || getPool();
  const verify = opts.verify ?? verifyRecipient(env, db);
  const textsEnabled = smsConfigured(env);
  const remaining = await remainingDigestToday(db);
  // A signed user deletion or loss of verification deliberately holds delivery.
  // Missing identity data still goes through verification and raises a failure.
  const instance = !opts.verify && !env.CLERK_SECRET_KEY ? env.CLERK_INSTANCE_ID : null;
  const pending = await db.query(
    `SELECT s.id, channel
     FROM subscribers s
     CROSS JOIN (VALUES ('email'),('sms')) AS channels(channel)
     WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL AND s.delivery IN (channel, 'both')
       AND (channel='email' OR $1::boolean)
       AND NOT EXISTS (
         SELECT 1 FROM clerk_identities i WHERE i.instance_id=$2 AND i.user_id=s.clerk_user_id
           AND (i.deleted OR i.verified_email IS DISTINCT FROM s.email)
       )
       AND EXISTS (
         SELECT 1 FROM subscriptions ss JOIN diff_events e ON e.operation_number=ss.operation_number
         WHERE ss.subscriber_id=s.id AND e.alertable AND e.event_type='new_violation'
           AND e.id > CASE WHEN channel='sms' THEN ss.sms_last_event_id ELSE ss.last_event_id END
       )
     ORDER BY s.id,channel`,
    [textsEnabled, instance ?? null],
  );

  const send = opts.sendEmail || defaultSendEmail(env);
  const from = env.ALERTS_FROM as string;
  const base = publicBaseUrl(env);
  let sent = 0;
  let failed = 0;
  let queued = 0;
  let slots = remaining;
  const sms = textsEnabled ? (opts.sendSms ?? twilioDelivery(env).send) : null;
  let textSlots = !textsEnabled
    ? 0
    : Math.max(
        0,
        100 -
          Number(
            (
              await db.query(
                "SELECT count(*) AS n FROM email_log WHERE kind='sms' AND sent_at>now()-interval '1 day'",
              )
            ).rows[0].n,
          ),
      );

  for (const owner of pending.rows) {
    // Recheck delivery preferences close to dispatch in case a parent opted out mid-run.
    const sub = (
      await db.query(
        `SELECT id,clerk_user_id,email,delivery,phone,unsubscribe_version,pending_email_ids
      FROM subscribers WHERE id=$1 AND unsubscribed_at IS NULL AND delivery<>'paused'`,
        [owner.id],
      )
    ).rows[0];
    if (!sub || (sub.delivery !== "both" && sub.delivery !== owner.channel)) continue;
    const byText = owner.channel === "sms";
    const watermark = byText ? "sms_last_event_id" : "last_event_id";
    const { rows } = await db.query(
      `SELECT e.id, e.event_type, e.operation_number, e.operation_id, e.payload, ss.id AS subscription_id, f.operation_name,
              e.id = ANY($3::bigint[]) AS retry
       FROM (SELECT * FROM subscriptions WHERE subscriber_id=$1 ORDER BY id LIMIT $2) ss
       JOIN diff_events e ON e.operation_number = ss.operation_number
       LEFT JOIN facilities f ON f.operation_number=ss.operation_number
       WHERE e.alertable = true AND e.event_type='new_violation' AND e.id > ss.${watermark}
       ORDER BY retry DESC, e.id
       LIMIT $4`,
      [sub.id, FOLLOW_LIMIT, byText ? [] : (sub.pending_email_ids ?? []), DIGEST_SIZE + 1],
    );
    if (!rows.length) continue;
    // Finish the previous batch before including later publications. An old
    // batch can never restore a removed follow.
    const events = rows[0].retry ? rows.filter((row) => row.retry) : rows.slice(0, DIGEST_SIZE);

    if (byText ? !sms || textSlots <= 0 : slots <= 0) {
      queued += 1;
      continue;
    }
    try {
      if (!(await verify(sub.clerk_user_id, sub.email))) {
        failed++;
        continue;
      }
    } catch {
      console.error("Recipient verification unavailable");
      failed++;
      continue;
    }
    try {
      if (byText) {
        const first = events[0];
        const name = String(first.operation_name || "#" + first.operation_number).slice(0, 42);
        const more = events.length > 1 ? ` (+${events.length - 1} more)` : "";
        const label = digestEventLabel(first.event_type, first.payload);
        await sms!(
          sub.phone,
          `${SITE_NAME}: ${name} - ${label}${more}. ${base}/alerts Reply STOP to stop, HELP for help.`,
        );
        textSlots--;
      } else {
        // Reuse the same request key if Resend accepted the email before our database commit failed.
        const eventIds = events.map((e) => String(e.id));
        const rawUnsub = unsubscribeToken(sub.id, tokenSecret(env), sub.unsubscribe_version);
        const unsubUrl = `${base}/unsubscribe?token=${encodeURIComponent(rawUnsub)}`;
        // Verification can involve a network request. Recheck opt-in, address
        // and the current watchlist before saving the attempt. Never hold a lock over HTTP.
        const prepared = await db.query(
          `UPDATE subscribers SET unsubscribe_token_hash=$2, pending_email_ids=$3
           WHERE id=$1 AND email=$4 AND unsubscribe_version=$5
             AND unsubscribed_at IS NULL AND delivery IN ('email','both')
             AND $6::bigint[] <@ ARRAY(
               SELECT id FROM subscriptions WHERE subscriber_id=$1 ORDER BY id
               LIMIT $7::int
             )`,
          [sub.id, sha256Hex(rawUnsub), eventIds, sub.email, sub.unsubscribe_version,
            events.map((e) => e.subscription_id), FOLLOW_LIMIT],
        );
        if (!prepared.rowCount) continue;
        await send({
          idempotencyKey: "tx-violations/" + sha256Hex(JSON.stringify([sub.id, sub.email, eventIds])),
          from,
          to: sub.email,
          ...renderViolationEmail(events, {
            recordHref: (number) => `${base}/tx/${encodeURIComponent(number)}`,
            manageHref: `${base}/alerts`,
            unsubscribeHref: unsubUrl,
          }),
          headers: unsubscribeHeaders(base, rawUnsub),
        });
        slots--;
      }
      const maxBySub = new Map<number, number>();
      for (const ev of events) {
        const sid = Number(ev.subscription_id);
        const id = Number(ev.id);
        maxBySub.set(sid, Math.max(maxBySub.get(sid) || 0, id));
      }
      await transaction(db, async (client) => {
        if (!byText) {
          await client.query("UPDATE subscribers SET pending_email_ids=NULL WHERE id=$1 AND unsubscribe_version=$2",
            [sub.id, sub.unsubscribe_version]);
        }
        for (const [sid, maxId] of maxBySub) {
          await client.query(
            `UPDATE subscriptions SET
            last_event_id = CASE WHEN $3 THEN greatest(last_event_id,$2) ELSE last_event_id END,
            sms_last_event_id = CASE WHEN $4 THEN greatest(sms_last_event_id,$2) ELSE sms_last_event_id END
          WHERE id = $1`,
            [
              sid,
              maxId,
              !byText || !textsEnabled || sub.delivery !== "both",
              byText || !textsEnabled || sub.delivery !== "both",
            ],
          );
        }
        await client.query(`INSERT INTO email_log (kind, subscriber_id) VALUES ($2, $1)`, [
          sub.id,
          byText ? "sms" : "digest",
        ]);
      });
      sent += 1;
      if (rows.length > events.length) queued += 1;
    } catch (err) {
      if (byText && (err as { code?: number })?.code === 21610) await stopTexts(db, sub.phone);
      console.error("digest send failed", byText ? "sms" : "email");
      failed += 1;
    }
  }
  return { sent, queued, failed };
}
