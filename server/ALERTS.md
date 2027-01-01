# Safe Daycares alerts

[Search Texas](https://safedaycares.com/) without an account. [My alerts](https://safedaycares.com/alerts) uses Google sign-in through Clerk. The return link preserves the selected daycare. A parent must choose Follow before we send updates. Accounts use a stable Clerk user ID and a verified primary email matching a verified Google connection. Legacy accounts require manual reconciliation. Never link one by its email alone.

## Free violation alerts

Each verified account can follow up to five Texas daycares. From a record, select **Get free violation alerts**, continue with Google and select **Follow**. My alerts also supports search by ZIP, city, name or operation number. Removing a daycare immediately frees a spot. Unsubscribe clears the list. Following again starts with future changes.

The application, dashboard and worker use the same `FOLLOW_LIMIT`. Follow requests take a lock on the parent account before checking the limit. A duplicate never consumes a second spot. Payment status has no effect on any follow, delivery or alert history. Email is the only enabled channel.

Parents can opt in to licensing updates for their whole list. Only new changes after both follow and opt-in qualify. A temporary closure, inactive status or new corrective or adverse action can trigger an email. A missing record, a cleared flag or reopening cannot. Use “suspension” only when the state identifies it explicitly.

## Production settings

Use the service environment for credentials. Keep all tokens, signing secrets and webhook bodies out of logs and source control. Set `PUBLIC_BASE_URL=https://safedaycares.com`. The apex and www must both have valid certificates. Redirect www to the apex. Both entry points run the database migrations.

| Where | Variables |
| --- | --- |
| Web and worker | `DATABASE_URL`, `PUBLIC_BASE_URL`, `TOKEN_SECRET`, `ALERTS_FROM`, `RESEND_API_KEY`, `CLERK_INSTANCE_ID`, `ENABLE_SMS=false` |
| Web sign-in | `CLERK_PUBLISHABLE_KEY`, `CLERK_SIGN_IN_URL`, `CLERK_WEBHOOK_SIGNING_SECRET` |
| Web delivery receipts and storage | `RESEND_WEBHOOK_SECRET`, `DATABASE_ALERT_MB` |
| Email budget | `EMAIL_DAILY_CAP` defaults to 100 per UTC day |
| Optional legacy webhook and receipts, web only | `STRIPE_PRICE_ID`, `STRIPE_PAYMENT_LINK_ID`, `STRIPE_PAYMENT_LINK_URL`, `STRIPE_PORTAL_URL`, `STRIPE_WEBHOOK_SECRET` |

Keep `TOKEN_SECRET` stable across services and releases. It protects unsubscribe links and payer matching. The hosted integrations use provider signatures and a public sign-in URL. Stripe credentials are unnecessary for free alerts.

### Google and Clerk

Select Google only in [Clerk sign-in settings](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options). Use the instance's Google callback URL for the OAuth web client. Set the public app as the allowed return origin. Use the exact [account portal sign-in URL](https://clerk.com/docs/guides/account-portal/direct-links). Configure the matching instance's signed endpoint at `/hooks/clerk` with these eight events.

- `user.created`, `user.updated`, `user.deleted`, `user.merged`
- `session.created`, `session.ended`, `session.removed`, `session.revoked`

The server checks the browser token against the Clerk issuer's public keys, the allowed origin, and the active session in the signed event store. The worker checks the latest verified email for the same instance before sending. Logging out leaves follows active. A deletion or loss of Google verification blocks delivery. Handle billing separately if a customer deletes a login.

### Retired billing

The application no longer creates customers, payment links or checkout sessions. Requests from an old Upgrade form return to `/alerts`. Keep the old Payment Link inactive. If an earlier installation had subscriptions, verify the cancellation of renewals separately in Stripe. Turning off a link alone does not cancel existing subscriptions.

Existing installations may retain the signed Stripe endpoint at `/hooks/stripe` for late events and reconciliation. Keep `TOKEN_SECRET` stable for historic payer matching and unsubscribe links. Only an authenticated account already linked to a Stripe customer can open the portal for old invoices or cancellation. Never grant follows based on a checkout return URL or webhook. For installations with no billing history, leave all Stripe settings unset.

### Email and scheduled checks

Run `node dist/refresh.js --scheduled` on the separate worker every 15 minutes. Leave city and row limits unset. A changed Texas publication triggers an import. The first check after 11 UTC refreshes daily. The initial successful import creates a baseline. Following starts with future changes. Unchanged polls retry pending sends.

Texas can renumber inspections and findings between publications. Before creating alerts, the worker matches records within each license and keeps old identifiers tied to their original operation. For otherwise identical same-day visits it uses unchanged standards to resolve the order when both snapshots agree. A large unexplained loss of matches stops the import for review.

The worker sends from a verified address under `alerts.safedaycares.com`. Cloudflare routes replies sent to `support@safedaycares.com`. Changing that inbox does not require rotating the sending key or changing the Google login. Google maintains its own OAuth support contact. Keep the sending subdomain’s DNS records intact.

The worker saves up to 80 event IDs per pending email and retries that group before later findings. [Resend deduplicates the same request for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys). An uncertain send is held after six attempts or 23 hours. Reconcile with the provider log before replaying it. An unsubscribe clears follows. Opting back in or changing the verified address invalidates older unsubscribe links.

Set the daily budget to fit the actual account limits. Leave room for other mail. For a dedicated 50,000 per month plan with paid overages off, 1,500 per UTC day allows 46,500 in a 31-day month. Overflow remains in PostgreSQL and is retried on subsequent checks. The worker serves parents before correction reports.

In Resend, add `https://safedaycares.com/hooks/resend` and select `email.delivered`, `email.bounced`, `email.complained`, `email.suppressed` and `email.failed`. Store that endpoint’s signing secret on the web service. The worker records acceptance only when Resend returns a message ID. Signed events confirm the subsequent outcome. Bounces, complaints and suppressions stop delivery to the affected address. Repeated webhook events do not create more sends. Verify inbox placement separately.

## Verify a release

1. Run `node test/grade.test.js` at the repository root. Run `npm ci`, `npm run build` and `npm test` in `server/`. Set `TEST_DATABASE_URL` only to a **disposable PostgreSQL database**. The tests clear fixture tables.
2. Use the disposable database to test all five follows, duplicate and concurrent requests, the sixth-follow limit, replacement, signed identity events, retry behavior and unsubscribe. Exercise legacy webhooks and verify they never change free access.
3. Verify `/privacy`, `/terms`, `/support`, the daycare button and the Google return. Confirm that no pricing, upgrade or checkout links are offered.
4. In `server/`, run `npm run check:alerts` for production or `npm run check:alerts -- https://staging.example.org` for a hosted staging site. It only reads public pages and exits nonzero on failure. It checks the database, snapshot, worker, queue, signed-out state and Google return link. It does not sign in or send email.
5. Check the scheduled worker after deployment. `/ready/alerts` reports the most recent check and returns 503 on stale data, a missing poll for 45 minutes, failed sends or queued mail. An idle worker cannot verify credentials. For an authorized provider simulation use [Resend test addresses](https://resend.com/docs/dashboard/emails/send-test-emails) and fictional data. A simulated delivery does not prove inbox placement or support forwarding.

`/ready/alerts` also checks overdue reports, the production webhook configuration, recent failures and missing delivery receipts after 45 minutes. A suppressed recipient is flagged separately. The public response only contains aggregate flags.

On the 5 GB production volume, `DATABASE_ALERT_MB=4100` warns as the database and write-ahead logs approach capacity. Check actual filesystem usage in Railway before resizing. Temporary files and other databases can also consume disk. An invalid threshold or a missing database monitoring permission makes the check fail without interrupting imports.

In Railway production the scheduled worker checks the public HTTPS status after every poll. The web service checks for a missing worker every ten minutes. Each can send one warning to support per UTC day within the shared budget. Keep Railway failure notifications enabled. These checks share the app's database and email provider. An outage affecting both services, a full email budget or a mail provider failure can prevent a warning.

## Other deployments

Existing installations using `CLERK_SECRET_KEY` on both services can use the Clerk backend API for identity checks.
