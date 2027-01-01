# Texas snapshot server (SAFE-7)

Daily HHSC ingest, server-rendered facility pages, a public MCP endpoint, and optional email alerts for new violations. See [Alerts setup](ALERTS.md) for accounts and free delivery.

GitHub Pages forwards old search and facility links to https://safedaycares.com. The standalone fictional demo under server/demo remains separate.

Coverage is **Texas only**. The server publishes mandatory Texas v1 grades and component weights at /about.

## What it is

| Piece | How |
| --- | --- |
| Web | `GET /`, `GET /tx/{operation_number}`, `/about`, `/sitemap.xml`, `/robots.txt`, `/llms.txt` |
| MCP | Streamable HTTP at `POST /mcp` (official TypeScript SDK, stateless). Tools: `search_facilities`, `get_facility_record`, `list_recent_violations`. Anonymous, read-only, 60 calls / 5 min / IP → 429. No tool sends email. |
| Cron | One-shot `node dist/refresh.js --scheduled` — paginates the three SODA datasets, upserts, diffs, then exits |
| Alerts | See ALERTS.md for Google sign-in and free violation alerts for up to five providers. |

No ads, no daycare ads, no tracking scripts.

## Data

Texas Open Data Portal, CC0, `Crawl-delay: 1`:

| Table | Dataset |
| --- | --- |
| Operations | `bc5r-88dy` |
| Activities | `m5q4-3y3d` |
| Non-compliance | `tqgd-mf4x` |

Join keys: `operation_id` / `operation_number`, `activity_id`, `non_compliance_id`.

Official parent record: `https://childcare.hhs.texas.gov/Public/InspectionAndComplianceHistory?operationId={operation_id}`

Included types (same as the Pages site): Licensed Center, Licensed Child-Care Home, Registered Child-Care Home, Listed Family Home.

## Local

Postgres 16+ and Node 20+.

```bash
cd server
cp .env.example .env   # or export vars
npm ci
npm run build
# Use a separate, disposable database for the tests. The fixtures clear tables.
TEST_DATABASE_URL=postgres://localhost/howsafe_test npm test
DATABASE_URL=postgres://localhost/howsafe npm run migrate
DATABASE_URL=postgres://localhost/howsafe npm run refresh -- --city=AUSTIN --limit=25 --no-alerts
DATABASE_URL=postgres://localhost/howsafe npm start
```

Smoke (capped live pull, needs network + Postgres):

```bash
DATABASE_URL=postgres://localhost/howsafe SMOKE_CITY=AUSTIN SMOKE_LIMIT=25 npm run smoke
```

## Railway

Production uses two services with the same repository, Dockerfile, and PostgreSQL database. Both services have explicit Railway build and deploy settings. The legacy JSON files are examples. Neither service relies on reading them at launch.

For a release, deploy the same tested commit to both `web` and `refresh-cron`. Check the actual commit in each deployment. Verify the web health and statewide data at `/health` and `/ready`. Check `/ready/alerts` and the next scheduled worker log for delivery failures or a stale import. See [accounts and alerts](ALERTS.md) for the production integration settings.

**Web service**

- Root directory: repository root (Dockerfile copies `server/`, `grade.js` and the Google profile helpers)
- Set the Dockerfile, start command and health check directly on the web service. Route the apex and www hosts to this service.
- Builder: Dockerfile at `server/Dockerfile`
- Start: `node dist/web.js` (image workdir `/app/server`)
- Healthcheck: `/health`

**Cron service** (separate Railway service, same image/repo)

- Set the command and schedule directly on the worker service. See `server/railway.cron.json` for the equivalent settings.
- Start: `node dist/refresh.js --scheduled` (no healthcheck)
- Cron schedule `*/15 * * * *` checks publication dates for both Texas operations and violations every 15 minutes. Refresh on change and at the first run after 11:00 UTC every day. Unchanged polls retry pending delivery. A metadata outage falls back to the daily import.
- One-shot: the process exits when the refresh (and optional digest) finishes

### Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Railway Postgres plugin URL |
| `PUBLIC_BASE_URL` | yes in prod | Set to https://safedaycares.com for canonical URLs, sign-in and email. Alternate hosts redirect here. Health, MCP, signed hooks and one-click unsubscribe POSTs stay on the requested host. |
| `GOOGLE_SITE_VERIFICATION` | no | On the production web service, set the public `content` value from the Google Search Console HTML tag. Keep it set so Google can recheck the homepage. |
| `SODA_APP_TOKEN` | no | Socrata app token; polite `$limit`/`$offset` still applies |
| `RESEND_API_KEY` | no | If unset (or `ALERTS_FROM` unset), alerts stay dark |
| `ALERTS_FROM` | no | Verified Resend from, e.g. `Alerts <alerts@yourdomain>` |
| `RESEND_WEBHOOK_SECRET` | production web | Endpoint signing secret for `/hooks/resend`. See [receipt checks](ALERTS.md#email-and-scheduled-checks). |
| `EMAIL_DAILY_CAP` | no | Daily sending budget in UTC. Defaults to 100. Allow for other apps using the same Resend account. |
| `DATABASE_ALERT_MB` | no | Production web checks database bytes plus PostgreSQL write-ahead logs against this decimal MB threshold. See [release checks](ALERTS.md#verify-a-release). |
| `PORT` | no | Default `3000` |
| `SODA_DELAY_MS` | no | Default `1000` (robots crawl-delay) |
| `TOKEN_SECRET` | required if alerts are on | HMAC secret for unsubscribe links scoped to the current enrollment. Required at startup when `RESEND_API_KEY` and `ALERTS_FROM` are set; no `DATABASE_URL` fallback |

Optional refresh filters (cron or CLI): `REFRESH_CITY`, `REFRESH_LIMIT`, or argv `--city=AUSTIN --limit=25 --no-alerts`.

### Free violation alerts

- Per-facility sign-in link on `/tx/{operation_number}` (hidden when the facility is no longer in Texas records)
- [Clerk](ALERTS.md) authenticates alert accounts. Parents choose Follow after signing in. All five spots are free.
- The email link displays a confirmation page. An unsubscribe POST stops alerts and clears the list.
- A successful statewide refresh immediately checks new violations. Each followed daycare tracks its last emailed event independently.
- The first successful statewide import creates a baseline without sending notifications.
- Resend delivers up to 100 digest emails per day. Clerk handles Google sign-in separately.
- See [setup and staged verification](ALERTS.md) for email delivery.

## Schema

History is kept. Rows are never deleted; `removed_from_source` is set when a key disappears from SODA.

The directory uses `facilities`, `inspections`, `violations` (each with `raw` JSONB, `content_hash`, `first_seen`, `last_seen`), `refresh_runs`, `diff_events` (`alertable`), `subscribers` (stable hashed unsubscribe token), `subscriptions` (`last_event_id` per facility), `sms_attempts`, plus `email_log` for the digest cap. The signed integrations use `clerk_identities`, `clerk_sessions`, `plus_events` and `plus_subscriptions`. The latest scheduled check is in `alert_health`.

Diff events (`new_violation`, `violation_corrected`, `license_status_changed`, `new_inspection`, `facility_removed`) are keyed by `(event_type, source_key, content_hash)` so a SODA rewrite of the same business fields is a no-op.

## MCP

`POST /mcp` with `Accept: application/json, text/event-stream`. Stateless Streamable HTTP. Rate limit is per `req.ip` with `trust proxy` (Railway).

## Texas launch checks

Use the Dockerized server for the statewide directory. The old Pages entry points redirect to the live directory.

Remote Postgres connections now verify certificates and hostnames. Use a hostname matching the certificate. For private trust roots set `PG_SSL_CA` to the issuer PEM on both web and refresh services. Test the existing Railway connection on staging before switching traffic. URL SSL options cannot turn verification off. See [node-postgres TLS settings](https://node-postgres.com/features/ssl).

Use a separate database for scoped samples. The first unfiltered refresh after migration creates a new non-alerting baseline. It checks source totals and key uniqueness and rejects drops below 80% of the prior active count in any of the three tables. Writes and the successful run marker commit together. Keep the previous deployment available while verifying the first full run. Check capacity for input data, PostgreSQL transaction logs and rollback.

Use `/health` for process boot and `/ready` for monitoring. Readiness requires a successful, nonempty statewide publication within 36 hours. This measures **import time**. Check the state's update times separately. Before inviting testers, verify the next scheduled run too.

## Community evidence

Google reviews use a location’s **overall rating and count**. Texas activities and public Reddit comments use a 730-day window. These are separate inputs to the [Texas rubric](src/rubric.ts).

### Google Places rating

[Place Details (New)](https://developers.google.com/maps/documentation/places/web-service/place-details) returns `rating` and `userRatingCount`. The count includes ratings with or without written feedback. No date filter applies to the overall average. The app requests no individual reviews or author names and infers no distribution of stars.

With at least three ratings on a matched profile, the review score is `25 × (rating − 1)` out of 100. One star yields a valid zero. Additional ratings never increase the usual 15% weight. Missing scores are excluded from the denominator. Grade limits still apply. The [fictional example](scripts/previewData.ts) has 4.7 stars from 38 ratings, worth 92.5/100 for reviews. With no Reddit score, reviews account for 15 ÷ 95 of the grade. This changes a provisional 89 (B) to a provisional 90 (A).

[Business Profile](https://developers.google.com/my-business/content/policies) covers listings you own or are authorized to manage. For public listings, review the [Maps terms, section 3.2.3](https://cloud.google.com/maps-platform/terms) and [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) for directory, derived content, retention and attribution restrictions. Confirm permission for the intended use and set provider quotas before activation. The rating fields trigger the Place Details Enterprise SKU.

The default is a [Maps search link](../google-profile.js) with no Places requests. The web process reads these settings at startup. Keep the key out of browser code and offline exports.

| Web setting | Purpose |
| --- | --- |
| `GOOGLE_PLACES_API_KEY` | Restricted server credential for Places API (New). |
| `GOOGLE_PLACES_BY_OPERATION` | JSON object with exact Texas operation numbers as keys and reviewed, bare Place IDs as values. Verify the campus independently before mapping. |
| `GOOGLE_PLACES_USE_FOR_GRADE` | Leave unset for display only. Set to `true` only if permission includes combining ratings with the Safe Daycares grade. |

With a key and mapping, opening a current daycare record may make one billable request. [The lookup](src/googleRatings.ts) checks ID, name, street, city and ZIP. A mismatch, a permanently closed or future Google profile, unsupported attribution, a failed response or a timeout leaves the Maps search link. Each process limits attempts to 20 per IP per minute. Set provider quotas to limit total costs.

Searches, HEAD, recognized prefetches and link previews, the worker, MCP and offline previews make no Places requests. For locations with dynamic grades, open the record from search to see the grade. MCP identifies its grade as based on stored records. Responses with ratings use `private, no-store`. The application excludes the Places response from storage and structured data. Removing a mapping disables the lookup after a restart.

### Stored community submissions

Run `node dist/community.js approved.json` from server after migrations. A file replaces one location’s approved evidence. To withdraw it, submit an empty `items` array. Verify the name, address, operation ID and number. Document reuse rights separately. The [importer](src/community.ts) accepts string `operationId` and `operationNumber`, `locationChecked: true`, `reuseApproved: true` and the items.

For public Reddit comments, use `kind: "reddit"` and `sentiment` of `positive`, `mixed` or `negative`. Each item needs a distinct `sourceId`, pseudonymous `contributorKey`, `published` in UTC ISO format and an HTTPS permalink in `url`. Include one direct experience per contributor. The minimum is three contributors in the last 730 days. Exclude private communications, speculation about children and raw usernames. Legacy `kind: "review"` entries are accepted for compatibility and carry no Google weight. The importer cannot be used to set a Google average.

### Directory and daycare pages

Search defaults to Austin. Adding filters without a city searches statewide. Exact city matches appear above names containing the city. Grade filtering uses stored Texas evidence before paging. Concurrent requests can share one calculation per batch. The cache expires on the next UTC day or when an import changes the record revision.

The browser rounds a GPS reading to two decimal places. Address lookup sends an explicit POST through the server to the Census geocoder and returns only a rounded Texas match. Keep addresses out of request logs. Shared profile and comparison URLs contain only public operation numbers. The comparison list stays in the current browser tab. Print and share controls work without accounts.

Reports accept a fixed category and operation number. Duplicates for a provider and category on the same UTC day collapse into one report. A worker emails support the oldest closed day in batches of up to 100, once per day. It deletes notified reports after 30 days. Check the state source before acting on a report.

The homepage, search results and records use `src/ink.css`, `siteHeader` and `siteFooter`. The two stylesheet routes include this shared base. Keep search and records usable without JavaScript. The directory adds `src/directory.css` and `src/map.css`, and records add `src/daycare.css`. Run `npm run preview:export` after changing either page to update the standalone demo.

Run `npm run preview -- 4173` with an available port. Open `/tx/900001?q=Austin` for the fictional Ink record, `/tx/900003` for a high-risk finding, `/tx/900004` for a record with no score and `/tx/900006` for a temporary closure. The keyboard controls for the timeline are Left, Right, Home and End. A server-rendered list and both supporting sections work with JavaScript disabled. Regenerate the offline demo with `npm run preview:export`.

The site uses a Latin subset of [Allo Variable 1.2.5](https://github.com/joshpuckett/allo) by Josh Puckett. The axes for weight, roundness and optical sizing are preserved. Serve `src/fonts/OFL.txt` with the font and retain the license in offline exports.

### Homepage map

The map bundles [U.S. Census boundaries via us-atlas](https://github.com/topojson/us-atlas) with D3. Run `node map/shapes.mjs` after changing the boundary package. No external map service, API key, geolocation or visitor address is required. The fictional preview uses only sample pins.

The web service caches `/map.json` for five minutes. It includes the same four current Texas provider types as the directory across all cities, independent of search pagination. The app uses available [Texas HHSC](https://data.texas.gov/d/bc5r-88dy) coordinates for licensed centers first. It then checks a rounded [December 2025 provider layer](https://www.arcgis.com/home/item.html?id=857480d5c9c84880885d7bb85b984e1d) against the current license number, normalized street and ZIP. Treat all positions as approximate. Missing or implausible matches and home-based care use [Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) ZIP area or city points. Unlocated records remain linked without a pin.

Run `python3 scripts/mapIndex.py` from this folder to rebuild the checked-in geographic lookup. Review the upstream release, usage terms and match coverage before publishing a new index. This step is independent of the daily provider import. The build copies the index to the server only. Never add actual provider records to the standalone demo.
