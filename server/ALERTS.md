# SafeDaycares alerts

[Search Texas](https://safedaycares.com/) without an account. [My alerts](https://safedaycares.com/alerts) uses Google sign-in through Clerk. The return link preserves the selected daycare. A parent must choose Follow before we send updates. Accounts use a stable Clerk user ID and a verified primary email matching a verified Google connection. Legacy accounts require manual reconciliation. Never link one by its email alone.

## Plans and cancellation

Each account gets one daycare free. Plus adds four more for a total of five at US $10 per month. Search by Texas ZIP, city or name. The site does not track location in the background.

Stripe must confirm payment and an active subscription. Cancellation at period end preserves the paid period. Once access ends, the first saved daycare stays active and the others pause. Removing the first promotes the next one. Resuming Plus may deliver outstanding changes. Unsubscribing clears follows and leaves billing intact. Parents can manage a subscription in My alerts or use the verified-email portal on [Support](https://safedaycares.com/support) if they cannot sign in.

## Production settings

Use the service environment for credentials. Keep all tokens, signing secrets and webhook bodies out of logs and source control. Set `PUBLIC_BASE_URL=https://safedaycares.com`. The apex and www must both have valid certificates. Redirect www to the apex. Both entry points run the database migrations.

| Where | Variables |
| --- | --- |
| Web and worker | `DATABASE_URL`, `PUBLIC_BASE_URL`, `TOKEN_SECRET`, `ALERTS_FROM`, `RESEND_API_KEY`, `CLERK_INSTANCE_ID`, `ENABLE_SMS=false` |
| Web sign-in | `CLERK_PUBLISHABLE_KEY`, `CLERK_SIGN_IN_URL`, `CLERK_WEBHOOK_SIGNING_SECRET` |
| Web billing | `STRIPE_PRICE_ID`, `STRIPE_PAYMENT_LINK_ID`, `STRIPE_PAYMENT_LINK_URL`, `STRIPE_PORTAL_URL`, `STRIPE_WEBHOOK_SECRET` |

Keep `TOKEN_SECRET` stable across services and releases. It protects unsubscribe links and payer matching. The hosted integrations use provider signatures and public sign-in or checkout URLs. Leave the optional API secret keys unset in this mode.

### Google and Clerk

Select Google only in [Clerk sign-in settings](https://clerk.com/docs/guides/configure/auth-strategies/sign-up-sign-in-options). Use the instance's Google callback URL for the OAuth web client. Set the public app as the allowed return origin. Use the exact [account portal sign-in URL](https://clerk.com/docs/guides/account-portal/direct-links). Configure the matching instance's signed endpoint at `/hooks/clerk` with these eight events.

- `user.created`, `user.updated`, `user.deleted`, `user.merged`
- `session.created`, `session.ended`, `session.removed`, `session.revoked`

The server checks the browser token against the Clerk issuer's public keys, the allowed origin, and the active session in the signed event store. The worker checks the latest verified email for the same instance before sending. Logging out leaves follows active. A deletion or loss of Google verification blocks delivery. Handle billing separately if a customer deletes a login.

### Stripe

Configure a single recurring USD 10 monthly price and a fixed quantity of one. Use the matching Payment Link ID and unmodified URL, with `application=safedaycares` in subscription metadata. The post-payment redirect is `https://safedaycares.com/alerts?notice=returned#plan`. Exclude Checkout IDs from the URL. The site supplies an opaque reference and locks the Google email. Keep the [billing portal](https://docs.stripe.com/customer-management/integrate-customer-portal) login in the same mode. Allow payment method updates and cancellation at period end. Disable price and quantity changes. The merchant's one-subscription setting redirects existing subscribers to the portal. Review its account-wide effect before adding other products.

Configure [signed delivery](https://docs.stripe.com/webhooks) to `/hooks/stripe` at the tested event API version `2026-09-30.endive`. Subscribe to these 18 events.

- `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`
- `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`
- `invoice.paid`, `invoice.payment_failed`, `invoice.payment_action_required`, `invoice.voided`, `invoice_payment.paid`
- `charge.refunded`, `charge.dispute.created`, `charge.dispute.closed`, `radar.early_fraud_warning.created`, `radar.early_fraud_warning.updated`

The return URL only requests a status check. Verified events control access. Replaying an event is safe. An unreferenced purchase can be claimed by the matching verified Google email. A referenced purchase with a mismatched payer needs operator review. Use the Stripe dashboard for payment or refund questions and check delivery attempts before retrying a payment. Review tax settings with the merchant before changing totals. The fixed-price integration checks for an exact USD 10 payment.

### Email and scheduled checks

Run `node dist/refresh.js --scheduled` on the separate worker every 15 minutes. Leave city and row limits unset. A changed Texas publication triggers an import. The first check after 11 UTC refreshes daily. The initial successful import creates a baseline. Following starts with future changes. Unchanged polls retry pending sends.

The worker sends from a verified address under `alerts.safedaycares.com`. Cloudflare routes replies sent to `support@safedaycares.com`. Changing that inbox does not require rotating the sending key or changing the Google login. Google maintains its own OAuth support contact. Keep the sending subdomain’s DNS records intact.

The worker saves up to 80 finding IDs per pending email and retries that group before later findings. [Resend deduplicates the same request for 24 hours](https://resend.com/docs/dashboard/emails/idempotency-keys). Check the provider log before replaying an older uncertain send. The app caps transactional email at 100 per UTC day. An unsubscribe clears follows. Opting back in or changing the verified address invalidates older unsubscribe links.

## Verify a release

1. Run `node test/grade.test.js` at the repository root. Run `npm ci`, `npm run build` and `npm test` in `server/`. Set `TEST_DATABASE_URL` only to a **disposable PostgreSQL database**. The tests clear fixture tables.
2. Use a separate sandbox database and provider credentials. Test a decline, successful purchase, fifth and sixth follows, renewal failure, replayed events, cancellation and a refund. Verify the first daycare stays active after access ends. Check unsubscribe and sign-out independently.
3. Verify `/privacy`, `/terms`, `/support`, the Google return, and the amount and email on the live Stripe form. Keep test cards out of live mode.
4. In `server/`, run `npm run check:alerts` for production or `npm run check:alerts -- https://staging.example.org` for a hosted staging site. It only reads public pages and exits nonzero on failure. It checks the database, snapshot, worker, queue, signed-out state and Google return link. It does not sign in or send email.
5. Check the scheduled worker after deployment. `/ready/alerts` reports the most recent check and returns 503 on stale data, a missing poll for 45 minutes, failed sends or queued mail. An idle worker cannot verify credentials. For an authorized provider simulation use [Resend test addresses](https://resend.com/docs/dashboard/emails/send-test-emails) and fictional data. A simulated delivery does not prove inbox placement or support forwarding.

## Other deployments

Existing installations using `CLERK_SECRET_KEY` on both services can use the Clerk backend API for identity checks. With the Payment Link settings omitted, `STRIPE_SECRET_KEY` and optionally `STRIPE_PORTAL_CONFIGURATION_ID` enable server-created Checkout and portal sessions. These modes have separate reconciliation paths. Plan an account and subscription migration before switching a live installation.
