import type pg from "pg";
import { defaultSendEmail, emailsSentToday, remainingDigestToday, type SendEmail } from "./alerts.js";
import { alertsConfigured, emailDailyCap, publicBaseUrl, SUPPORT_EMAIL } from "./config.js";

const origin = "https://safedaycares.com";
const statusUrl = origin + "/ready/alerts";

// The worker checks the public HTTPS endpoint, including the web app, disk and
// delivery checks. The web app can still notice when the worker stops running.
export async function checkOperations(
  db: pg.Pool, source: "web" | "worker", env: NodeJS.ProcessEnv,
  send: SendEmail = defaultSendEmail(env), request: typeof fetch = fetch,
) {
  if (env.RAILWAY_ENVIRONMENT_NAME !== "production" || publicBaseUrl(env) !== origin) return;
  let problem: string;
  if (source === "web") {
    const { rowCount } = await db.query(
      "SELECT 1 FROM alert_health WHERE checked_at > now() - interval '45 minutes'",
    );
    if (rowCount) return;
    problem = "The Texas worker has missed three scheduled checks.";
  } else {
    // Never forward response content or request headers to the support inbox.
    const response = await request(statusUrl, { redirect: "error", signal: AbortSignal.timeout(10_000) })
      .catch(() => null);
    const result = await response?.json().catch(() => null);
    if (response?.ok && result?.ready === true) return;
    const failed = ["accounts", "worker", "imports", "delivery", "reports", "storage"]
      .filter(name => result?.checks?.[name] === false);
    if (result?.provider?.failed || result?.provider?.unconfirmed || result?.provider?.configured === false)
      failed.push("email receipts");
    problem = response?.status === 503 && result?.ready === false && failed.length
      ? `The following checks failed — ${failed.join(", ")}.`
      : "The public HTTPS status page did not respond as expected.";
  }

  console.error(problem);
  const kind = source === "web" ? "worker-stale" : "site-health";
  if (!alertsConfigured(env) || await emailsSentToday(db, kind)
      || !await remainingDigestToday(db, emailDailyCap(env))) return;
  const day = new Date().toISOString().slice(0, 10);
  const receipt = await send({
    from: env.ALERTS_FROM!, to: SUPPORT_EMAIL, subject: "Safe Daycares needs attention",
    idempotencyKey: `${kind}/${day}`,
    text: `${problem}\n\nCheck ${statusUrl} and the Railway logs.`,
    html: `<p>${problem}</p><p>Check <a href="${statusUrl}">site status</a> and the Railway logs.</p>`,
  });
  await db.query("INSERT INTO email_log(kind, resend_id) VALUES ($1,$2)", [kind, receipt || null]);
}
