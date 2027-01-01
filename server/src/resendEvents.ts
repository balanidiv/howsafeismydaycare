import express from "express";
import type pg from "pg";
import { Webhook } from "standardwebhooks";
import { ALERT_TAG } from "./config.js";
import { asyncHandler } from "./http.js";

const events = new Set(["email.delivered", "email.bounced", "email.complained", "email.suppressed", "email.failed"]);
const identifier = /^[a-zA-Z0-9_-]{1,128}$/;

type EmailEvent = {
  type?: string;
  data?: { email_id?: string; from?: string; tags?: Record<string, string> };
};

function mailbox(from?: string) {
  if (typeof from !== "string") return "";
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
}

export function registerResend(
  app: express.Express, env: NodeJS.ProcessEnv, db: () => pg.Pool,
) {
  const secret = env.RESEND_WEBHOOK_SECRET;
  if (!secret) return;
  const sender = mailbox(env.ALERTS_FROM);
  app.post("/hooks/resend", express.raw({ type: "application/json", limit: "128kb" }),
    asyncHandler(async (req, res) => {
      const id = req.get("svix-id") ?? "";
      if (!Buffer.isBuffer(req.body) || !identifier.test(id)) {
        res.sendStatus(400);
        return;
      }
      let event: EmailEvent;
      try {
        event = new Webhook(secret).verify(req.body, {
          "webhook-id": id,
          "webhook-timestamp": req.get("svix-timestamp") ?? "",
          "webhook-signature": req.get("svix-signature") ?? "",
        }) as EmailEvent;
      } catch {
        res.sendStatus(400);
        return;
      }
      if (!event?.type || !events.has(event.type)) {
        res.sendStatus(200);
        return;
      }
      const receipt = event.data?.email_id;
      if (typeof receipt !== "string" || !identifier.test(receipt)) {
        res.sendStatus(400);
        return;
      }
      // Scope team-wide webhooks to our own receipts. The tag and sender allow
      // a fast webhook to be saved even if the send transaction is still open.
      const tagged = Boolean(sender && sender === mailbox(event.data?.from)
        && event.data?.tags?.[ALERT_TAG.name] === ALERT_TAG.value);
      const kind = event.type.slice("email.".length);
      const result = await db().query(
        `INSERT INTO resend_events (event_id, resend_id, kind)
         SELECT $1, $2, $3
         WHERE $4::boolean OR EXISTS (SELECT 1 FROM email_log WHERE resend_id=$2 AND kind='digest')
         ON CONFLICT DO NOTHING`, [id, receipt, kind, tagged],
      );
      if (result.rowCount) console.info("Resend alert event", kind);
      res.sendStatus(200);
    }));
}
