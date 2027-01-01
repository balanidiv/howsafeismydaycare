import type { Express } from "express";
import type pg from "pg";
import { alertsConfigured, emailDailyCap, publicBaseUrl, SUPPORT_EMAIL } from "./config.js";
import { asyncHandler } from "./http.js";
import { clientIp, createRateLimiter } from "./rateLimit.js";
import { topics } from "./parentTools.js";
import { renderSimple } from "./pages.js";
import { defaultSendEmail, remainingDigestToday, type SendEmail } from "./alerts.js";
import { escapeHtml } from "./html.js";
import { transaction } from "./follows.js";

export function registerReports(app: Express, env: NodeJS.ProcessEnv, db: () => pg.Pool) {
  const limiter = createRateLimiter({ max: 8, windowMs: 15 * 60_000 });
  app.post("/report/:number", asyncHandler(async (req, res) => {
    res.set("Cache-Control", "no-store");
    if (req.get("origin") !== publicBaseUrl(env)) return res.sendStatus(403);
    const limit = limiter.check(clientIp(req));
    if (!limit.ok) return res.set("Retry-After", String(limit.retryAfterSec)).sendStatus(429);
    const { number } = req.params;
    const topic = req.body?.topic;
    if (typeof topic !== "string" || !Object.hasOwn(topics, topic) || number.length > 30)
      return res.sendStatus(400);
    const exists = await db().query("SELECT 1 FROM facilities WHERE state='TX' AND operation_number=$1", [number]);
    if (!exists.rowCount) return res.sendStatus(404);
    await db().query(
      "INSERT INTO record_reports(operation_number,topic) VALUES ($1,$2) ON CONFLICT DO NOTHING", [number, topic],
    );
    if (req.is("application/json")) return res.json({ ok: true });
    return res.type("html").send(renderSimple("Report received", "We’ll check the record against the Texas source."));
  }));
}

// Called under the existing worker lock, after parent alerts. One internal
// message per UTC day at most. A retry uses the same closed day and item IDs.
export async function notifyReports(db: pg.Pool, env: NodeJS.ProcessEnv, send: SendEmail = defaultSendEmail(env)) {
  if (!alertsConfigured(env)) return;
  await db.query("DELETE FROM record_reports WHERE notified_at < now() - interval '30 days'");
  const { rows } = await db.query<{ id: string; operation_number: string; topic: keyof typeof topics }>(`
    SELECT id,operation_number,topic FROM record_reports
    WHERE notified_at IS NULL AND reported_on < (now() AT TIME ZONE 'UTC')::date
      AND reported_on=(SELECT min(reported_on) FROM record_reports WHERE notified_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM email_log WHERE kind='reports'
        AND sent_at >= date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    ORDER BY id LIMIT 100`);
  if (!rows.length || !(await remainingDigestToday(db, emailDailyCap(env)))) return;
  const lines = rows.map(r => `${topics[r.topic]} — ${publicBaseUrl(env)}/tx/${encodeURIComponent(r.operation_number)}`);
  const text = ["Check these reports against Texas HHSC before making any corrections.", ...lines].join("\n\n");
  const receipt = await send({
    from: env.ALERTS_FROM!, to: SUPPORT_EMAIL, subject: "Safe Daycares record reports",
    idempotencyKey: `record-reports/${rows[0].id}-${rows.at(-1)!.id}`,
    text, html: text.split("\n\n").map(line => `<p>${escapeHtml(line)}</p>`).join(""),
  });
  await transaction(db, async client => {
    await client.query("UPDATE record_reports SET notified_at=now() WHERE id=ANY($1::bigint[])", [rows.map(r => r.id)]);
    await client.query("INSERT INTO email_log(kind, resend_id) VALUES ('reports',$1)", [receipt || null]);
  });
}
