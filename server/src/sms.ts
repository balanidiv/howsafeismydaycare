import twilio from "twilio";
import type pg from "pg";
import { CONSENT_VERSION, publicBaseUrl } from "./config.js";
import { transaction } from "./follows.js";
import { sha256Hex } from "./hash.js";

export function usNumber(value: string): string | null {
  const n = value.replace(/[\s().-]/g, "");
  const digits = n.replace(/^\+?1/, "");
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(digits) ? "+1" + digits : null;
}

export function twilioDelivery(env: NodeJS.ProcessEnv) {
  const api = twilio(env.TWILIO_ACCOUNT_SID, env.TWILIO_AUTH_TOKEN, { timeout: 10000 });
  const verify = api.verify.v2.services(env.TWILIO_VERIFY_SERVICE_SID!);
  return {
    async request(to: string) {
      return (await verify.verifications.create({ to, channel: "sms" })).sid;
    },
    async check(verificationSid: string, code: string) {
      const result = await verify.verificationChecks.create({ verificationSid, code });
      return result.status === "approved" ? result.to : null;
    },
    async send(to: string, body: string) {
      const result = await api.messages.create({
        to,
        body,
        messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID!,
      });
      if (result.errorCode) throw new Error("Messaging service rejected digest");
    },
  };
}
export type Sms = ReturnType<typeof twilioDelivery>;

export async function beginVerification(pool: pg.Pool, id: string, phone: string, api: Sms) {
  const hash = sha256Hex(phone);
  const allowed = await transaction(pool, async (c) => {
    await c.query("SELECT pg_advisory_xact_lock(592817405)");
    await c.query(
      "UPDATE subscribers SET pending_phone=NULL,verification_sid=NULL,verify_until=NULL WHERE verify_until<now()",
    );
    await c.query("DELETE FROM sms_attempts WHERE created_at < now() - interval '1 day'");
    const usage = await c.query(
      `SELECT count(*) AS total,
      count(*) FILTER (WHERE subscriber_id=$1 OR phone_hash=$2) AS target FROM sms_attempts`,
      [id, hash],
    );
    if (Number(usage.rows[0].total) >= 100 || Number(usage.rows[0].target) >= 3) return false;
    await c.query("INSERT INTO sms_attempts (subscriber_id,phone_hash) VALUES ($1,$2)", [id, hash]);
    await c.query(
      `UPDATE subscribers SET pending_phone=$2,verification_sid=NULL,verify_until=now()+interval '10 minutes' WHERE id=$1`,
      [id, phone],
    );
    return true;
  });
  if (!allowed) return "limited";
  const sid = await api.request(phone);
  const saved = await pool.query(
    `UPDATE subscribers SET verification_sid=$3,verify_until=now()+interval '10 minutes'
    WHERE id=$1 AND pending_phone=$2`,
    [id, phone, sid],
  );
  return saved.rowCount ? "code" : "failed";
}

export async function finishVerification(pool: pg.Pool, id: string, code: string, api: Sms) {
  if (!/^\d{4,10}$/.test(code)) return false;
  const row = (
    await pool.query(
      `SELECT pending_phone,verification_sid FROM subscribers
    WHERE id=$1 AND verify_until > now()`,
      [id],
    )
  ).rows[0];
  if (!row?.verification_sid || (await api.check(row.verification_sid, code)) !== row.pending_phone)
    return false;
  const done = await pool.query(
    `UPDATE subscribers SET phone=pending_phone,delivery='sms',
    sms_consent_at=now(),sms_consent_version=$3,sms_stopped_at=NULL,
    pending_phone=NULL,verification_sid=NULL,verify_until=NULL
    WHERE id=$1 AND verification_sid=$2 AND verify_until > now()`,
    [id, row.verification_sid, CONSENT_VERSION],
  );
  return Boolean(done.rowCount);
}

export function validSmsHook(env: NodeJS.ProcessEnv, signature: string, body: Record<string, string>) {
  return Boolean(
    signature &&
      body.MessagingServiceSid === env.TWILIO_MESSAGING_SERVICE_SID &&
      body.AccountSid === env.TWILIO_ACCOUNT_SID &&
      twilio.validateRequest(env.TWILIO_AUTH_TOKEN!, signature, publicBaseUrl(env) + "/hooks/twilio", body),
  );
}

export async function stopTexts(pool: pg.Pool, phone: string) {
  await pool.query(
    `UPDATE subscribers SET
    delivery=CASE WHEN phone=$1 AND delivery='sms' THEN 'paused' WHEN phone=$1 AND delivery='both' THEN 'email' ELSE delivery END,
    sms_stopped_at=CASE WHEN phone=$1 THEN now() ELSE sms_stopped_at END,
    verification_sid=NULL, pending_phone=NULL, verify_until=NULL
    WHERE phone=$1 OR pending_phone=$1`,
    [phone],
  );
}
