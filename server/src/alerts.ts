import type pg from "pg";
import { setTimeout as delay } from "node:timers/promises";
import { verifyRecipient } from "./clerk.js";
import { transaction } from "./follows.js";
import {
  ALERT_TAG, FOLLOW_LIMIT, alertsConfigured, smsConfigured, emailDailyCap, SITE_NAME, SUPPORT_EMAIL, publicBaseUrl,
} from "./config.js";
import { twilioDelivery, stopTexts, type Sms } from "./sms.js";
import { getPool } from "./db.js";
import { digestEventLabel, renderViolationEmail } from "./violationEmail.js";
import { sha256Hex, tokenSecret, unsubscribeToken } from "./hash.js";

export { digestEventLabel };

// Only new closure or enforcement flags have a changes list. Reopenings,
// removals and older status events never qualify for the optional email.
export const statusEvent = `e.event_type='license_status_changed' AND e.payload ? 'changes'`;

const DIGEST_SIZE = 80;
const DISPATCH_WINDOW_MS = 7 * 60 * 1000;

export type SendEmail = (msg: {
  idempotencyKey: string;
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers?: Record<string, string>;
}) => Promise<string | void>;

class ResendLimited extends Error {
  constructor(readonly seconds: number) { super("Resend 429"); }
}

// The scheduled worker sends both subscriber digests and internal reports.
// Share the provider's request budget across both senders in this process.
let nextResendRequest = 0;
export function defaultSendEmail(env: NodeJS.ProcessEnv = process.env): SendEmail {
  return async (msg) => {
    const key = env.RESEND_API_KEY;
    if (!key) throw new Error("RESEND_API_KEY missing");
    while (nextResendRequest > Date.now()) await delay(nextResendRequest - Date.now());
    nextResendRequest = Date.now() + 500;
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
        tags: [ALERT_TAG],
      }),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 429) {
        const seconds = Number(res.headers.get("retry-after"));
        throw new ResendLimited(Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60);
      }
      throw new Error(`Resend ${res.status}`);
    }
    if (res.headers.get("ratelimit-remaining") === "0") nextResendRequest = Date.now() + 1000;
    // Leave the batch pending for an idempotent retry if acceptance is uncertain.
    const receipt = await res.json().catch(() => null) as { id?: unknown } | null;
    if (typeof receipt?.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(receipt.id)) {
      throw new Error("Resend response missing message ID");
    }
    return receipt.id;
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
  digestCap = emailDailyCap(),
  totalCap = digestCap,
): Promise<number> {
  const wait = await db.query("SELECT 1 FROM alert_health WHERE resend_retry_at>now()");
  if (wait.rowCount) return 0;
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
        pending_email_started_at=NULL, pending_email_attempts=0,
        pending_phone=NULL,verify_until=NULL,status_alerts_since=NULL WHERE unsubscribe_token_hash = $1 RETURNING id`,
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
  const deadline = Date.now() + DISPATCH_WINDOW_MS;
  const textsEnabled = smsConfigured(env);
  const remaining = await remainingDigestToday(db, emailDailyCap(env));
  // A signed user deletion or loss of verification deliberately holds delivery.
  // Missing identity data still goes through verification and raises a failure.
  const instance = !opts.verify && !env.CLERK_SECRET_KEY ? env.CLERK_INSTANCE_ID : null;
  const pending = await db.query(
    `SELECT s.id, channel
     FROM subscribers s
     CROSS JOIN (VALUES ('email'),('sms')) AS channels(channel)
     WHERE s.confirmed_at IS NOT NULL AND s.unsubscribed_at IS NULL AND s.delivery IN (channel, 'both')
       AND (channel='email' OR $1::boolean)
       AND (channel<>'email' OR NOT email_blocked(s.email))
       AND NOT EXISTS (
         SELECT 1 FROM clerk_identities i WHERE i.instance_id=$2 AND i.user_id=s.clerk_user_id
           AND (i.deleted OR i.verified_email IS DISTINCT FROM s.email)
       )
       AND EXISTS (
         SELECT 1 FROM subscriptions ss JOIN diff_events e ON e.operation_number=ss.operation_number
         WHERE ss.subscriber_id=s.id AND e.alertable
           AND (e.event_type='new_violation' OR (channel='email' AND e.id>s.status_alerts_since AND ${statusEvent}))
           AND e.id > CASE WHEN channel='sms' THEN ss.sms_last_event_id ELSE ss.last_event_id END
       )
     ORDER BY (SELECT max(sent_at) FROM email_log WHERE subscriber_id=s.id AND kind='digest') NULLS FIRST,
       s.id,channel`,
    [textsEnabled, instance ?? null],
  );

  const send = opts.sendEmail || defaultSendEmail(env);
  const from = env.ALERTS_FROM as string;
  const base = publicBaseUrl(env);
  let sent = 0;
  let failed = 0;
  let queued = 0;
  let slots = remaining;
  let consecutiveFailures = 0;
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
    // Defer untouched work once quota runs out. Oldest recipients go first on
    // the next pass even if another publication has since added new work.
    const byText = owner.channel === "sms";
    if (Date.now() >= deadline || (byText ? !sms || textSlots <= 0 : slots <= 0)) {
      queued++;
      continue;
    }
    // Recheck delivery preferences close to dispatch in case a parent opted out mid-run.
    const sub = (
      await db.query(
        `SELECT id,clerk_user_id,email,delivery,phone,unsubscribe_version,pending_email_ids,status_alerts_since,
        pending_email_attempts>=6 OR pending_email_started_at<=now()-interval '23 hours' AS retry_held
      FROM subscribers WHERE id=$1 AND unsubscribed_at IS NULL AND delivery<>'paused'`,
        [owner.id],
      )
    ).rows[0];
    if (!sub || (sub.delivery !== "both" && sub.delivery !== owner.channel)) continue;
    const watermark = byText ? "sms_last_event_id" : "last_event_id";
    const { rows } = await db.query(
      `SELECT e.id, e.event_type, e.operation_number, e.operation_id, e.payload, ss.id AS subscription_id, f.operation_name,
              e.id = ANY($3::bigint[]) AS retry
       FROM (SELECT * FROM subscriptions WHERE subscriber_id=$1 ORDER BY id LIMIT $2) ss
       JOIN diff_events e ON e.operation_number = ss.operation_number
       LEFT JOIN facilities f ON f.operation_number=ss.operation_number
       WHERE e.alertable AND e.id > ss.${watermark}
         AND (e.event_type='new_violation' OR (e.id>$5::bigint AND ${statusEvent}))
       ORDER BY retry DESC, e.id
       LIMIT $4`,
      [sub.id, FOLLOW_LIMIT, byText ? [] : (sub.pending_email_ids ?? []), DIGEST_SIZE + 1,
        byText ? null : sub.status_alerts_since],
    );
    if (!rows.length) continue;
    // Finish the previous batch before including later publications. An old
    // batch can never restore a removed follow.
    const events = rows[0].retry ? rows.filter((row) => row.retry) : rows.slice(0, DIGEST_SIZE);
    // A timed-out request may have succeeded. Hold it for operator review before
    // Resend's 24-hour deduplication expires, without advancing any watermark.
    if (!byText && rows[0].retry && sub.retry_held) {
      failed++;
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
      let receipt: string | null = null;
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
          `UPDATE subscribers SET unsubscribe_token_hash=$2, pending_email_ids=$3,
             pending_email_attempts=CASE WHEN pending_email_ids=$3 THEN pending_email_attempts+1 ELSE 1 END,
             pending_email_started_at=CASE WHEN pending_email_ids=$3
               THEN COALESCE(pending_email_started_at, now()) ELSE now() END
           WHERE id=$1 AND email=$4 AND unsubscribe_version=$5
             AND unsubscribed_at IS NULL AND delivery IN ('email','both')
             AND NOT email_blocked(email)
             AND ($8::bigint IS NULL OR status_alerts_since < $8)
             AND $6::bigint[] <@ ARRAY(
               SELECT id FROM subscriptions WHERE subscriber_id=$1 ORDER BY id
               LIMIT $7::int
             )`,
          [sub.id, sha256Hex(rawUnsub), eventIds, sub.email, sub.unsubscribe_version,
            events.map((e) => e.subscription_id), FOLLOW_LIMIT,
            events.find((e) => e.event_type === "license_status_changed")?.id ?? null],
        );
        if (!prepared.rowCount) continue;
        const accepted = await send({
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
        if (typeof accepted === "string") receipt = accepted;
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
          await client.query(`UPDATE subscribers SET pending_email_ids=NULL,
            pending_email_started_at=NULL, pending_email_attempts=0 WHERE id=$1 AND unsubscribe_version=$2`,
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
        await client.query(
          `INSERT INTO email_log (kind, subscriber_id, resend_id, recipient_hash)
           VALUES ($1,$2,$3,$4)`,
          [byText ? "sms" : "digest", sub.id, receipt,
            receipt ? Buffer.from(sha256Hex(sub.email.trim().toLowerCase()), "hex") : null],
        );
      });
      if (!byText) consecutiveFailures = 0;
      sent += 1;
      if (rows.length > events.length) queued += 1;
    } catch (err) {
      if (err instanceof ResendLimited) {
        // Explicit rate limits are not uncertain sends. Retry this exact batch
        // at the next eligible poll, without using the network failure budget.
        slots = 0;
        await db.query(`UPDATE subscribers SET
          pending_email_started_at=CASE WHEN pending_email_attempts>1 THEN pending_email_started_at END,
          pending_email_attempts=pending_email_attempts-1
          WHERE id=$1 AND unsubscribe_version=$2 AND pending_email_attempts>0`, [sub.id, sub.unsubscribe_version]);
        await db.query(
          `INSERT INTO alert_health(worker_configured, import_ok, delivery_ok, resend_retry_at)
           VALUES(false,false,false,now()+($1 * interval '1 second'))
           ON CONFLICT (singleton) DO UPDATE SET resend_retry_at=EXCLUDED.resend_retry_at`, [err.seconds],
        );
        queued++;
        continue;
      }
      if (!byText && ++consecutiveFailures >= 3) slots = 0;
      if (byText && (err as { code?: number })?.code === 21610) await stopTexts(db, sub.phone);
      console.error("digest send failed", byText ? "sms" : "email");
      failed += 1;
    }
  }
  return { sent, queued, failed };
}
