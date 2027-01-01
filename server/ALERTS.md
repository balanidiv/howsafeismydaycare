# Safe Daycares alerts

[Search Texas](https://safedaycares.com/) without an account. [My alerts](https://safedaycares.com/alerts) uses Google sign-in through Clerk. The return link preserves the selected daycare. A parent must choose Follow before we send updates. Accounts use a stable Clerk user ID and a verified primary email matching a verified Google connection. Legacy accounts require manual reconciliation. Never link one by its email alone.

## Free violation alerts

Each verified account can follow up to five Texas daycares. From a record, select **Get free violation alerts**, continue with Google and select **Follow**. My alerts also supports search by ZIP, city, name or operation number. Removing a daycare immediately frees a spot. Unsubscribe clears the list. Following again starts with future changes.

The application, dashboard and worker use the same `FOLLOW_LIMIT`. Follow requests take a lock on the parent account before checking the limit. A duplicate never consumes a second spot. Payment status has no effect on any follow, delivery or alert history. Email is the only enabled channel.

## Production settings

Use the service environment for credentials. Keep all tokens, signing secrets and webhook bodies out of logs and source control. Set `PUBLIC_BASE_URL=https://safedaycares.com`. The apex and www must both have valid certificates. Redirect www to the apex. Both entry points run the database migrations.

| Where | Variables |
| --- | --- |
| Web and worker | `DATABASE_URL`, `PUBLIC_BASE_URL`, `TOKEN_SECRET`, `ALERTS_FROM`, `RESEND_API_KEY`, `CLERK_INSTANCE_ID`, `ENABLE_SMS=false` |
| Web sign-in | `CLERK_PUBLISHABLE_KEY`, `CLERK_SIGN_IN_URL`, `CLERK_WEBHOOK_SIGNING_SECRET` |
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

The worker saves up to 80 finding IDs per pending email and retries that group before later findings. [Resend deduplicates the same request for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys). Check the provider log before replaying an older uncertain send. The app caps transactional email at 100 per UTC day. An unsubscribe clears follows. Opting back in or changing the verified address invalidates older unsubscribe links.

The worker counts an email as sent when Resend returns a successful response with a message ID. A missing receipt leaves that batch pending for the next check. This confirms acceptance by Resend. Verify delivery separately in the provider log and the intended inbox.

## Verify a release

1. Run `node test/grade.test.js` at the repository root. Run `npm ci`, `npm run build` and `npm test` in `server/`. Set `TEST_DATABASE_URL` only to a **disposable PostgreSQL database**. The tests clear fixture tables.
2. Use the disposable database to test all five follows, duplicate and concurrent requests, the sixth-follow limit, replacement, signed identity events, retry behavior and unsubscribe. Exercise legacy webhooks and verify they never change free access.
3. Verify `/privacy`, `/terms`, `/support`, the daycare button and the Google return. Confirm that no pricing, upgrade or checkout links are offered.
4. In `server/`, run `npm run check:alerts` for production or `npm run check:alerts -- https://staging.example.org` for a hosted staging site. It only reads public pages and exits nonzero on failure. It checks the database, snapshot, worker, queue, signed-out state and Google return link. It does not sign in or send email.
5. Check the scheduled worker after deployment. `/ready/alerts` reports the most recent check and returns 503 on stale data, a missing poll for 45 minutes, failed sends or queued mail. An idle worker cannot verify credentials. For an authorized provider simulation use [Resend test addresses](https://resend.com/docs/dashboard/emails/send-test-emails) and fictional data. A simulated delivery does not prove inbox placement or support forwarding.

## Other deployments

Existing installations using `CLERK_SECRET_KEY` on both services can use the Clerk backend API for identity checks.
