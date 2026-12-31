# Texas snapshot server (SAFE-7)

Daily HHSC ingest, server-rendered facility pages, a public MCP endpoint, and optional email alerts for new violations. See [Alerts setup](ALERTS.md) for accounts, delivery, and Plus billing.

GitHub Pages forwards old search and facility links to https://safedaycares.com. The standalone fictional demo under server/demo remains separate.

Coverage is **Texas only**. The server publishes mandatory Texas v1 grades and component weights at /about.

## What it is

| Piece | How |
| --- | --- |
| Web | `GET /`, `GET /tx/{operation_number}`, `/about`, `/sitemap.xml`, `/robots.txt`, `/llms.txt` |
| MCP | Streamable HTTP at `POST /mcp` (official TypeScript SDK, stateless). Tools: `search_facilities`, `get_facility_record`, `list_recent_violations`. Anonymous, read-only, 60 calls / 5 min / IP → 429. No tool sends email. |
| Cron | One-shot `node dist/refresh.js --scheduled` — paginates the three SODA datasets, upserts, diffs, then exits |
| Alerts | See ALERTS.md for Google-only Clerk, verified sends and Stripe configuration. |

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

For a release, deploy the same tested commit to both `web` and `refresh-cron`. Check the actual commit in each deployment. Verify the web health and statewide data at `/health` and `/ready`. Check `/ready/alerts` and the next scheduled worker log for delivery failures or a stale import. See [accounts and billing](ALERTS.md) for the production integration settings.

**Web service**

- Root directory: repository root (Dockerfile copies `server/`, `grade.js`, `styles.css`)
- Set the Dockerfile, start command and health check directly on the web service. Route the apex and www hosts to this service.
- Builder: Dockerfile at `server/Dockerfile`
- Start: `node dist/web.js` (image workdir `/app/server`)
- Healthcheck: `/health`

**Cron service** (separate Railway service, same image/repo)

- Set the command and schedule directly on the worker service. See `server/railway.cron.json` for the equivalent settings.
- Start: `node dist/refresh.js --scheduled` (no healthcheck)
- Cron schedule `*/15 * * * *` checks Texas violation publication metadata every 15 minutes. Refresh on change and at the first run after 11:00 UTC every day. Unchanged polls retry pending delivery. A metadata outage falls back to the daily import.
- One-shot: the process exits when the refresh (and optional digest) finishes

### Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Railway Postgres plugin URL |
| `PUBLIC_BASE_URL` | yes in prod | Set to https://safedaycares.com for canonical URLs, sign-in, billing returns and email. Alternate hosts redirect here. Health, MCP, signed hooks and one-click unsubscribe POSTs stay on the requested host. |
| `SODA_APP_TOKEN` | no | Socrata app token; polite `$limit`/`$offset` still applies |
| `RESEND_API_KEY` | no | If unset (or `ALERTS_FROM` unset), alerts stay dark |
| `ALERTS_FROM` | no | Verified Resend from, e.g. `Alerts <alerts@yourdomain>` |
| `PORT` | no | Default `3000` |
| `SODA_DELAY_MS` | no | Default `1000` (robots crawl-delay) |
| `TOKEN_SECRET` | required if alerts are on | HMAC secret for unsubscribe links scoped to the current enrollment. Required at startup when `RESEND_API_KEY` and `ALERTS_FROM` are set; no `DATABASE_URL` fallback |

Optional refresh filters (cron or CLI): `REFRESH_CITY`, `REFRESH_LIMIT`, or argv `--city=AUSTIN --limit=25 --no-alerts`.

### Email alerts and Plus

- Per-facility sign-in link on `/tx/{operation_number}` (hidden when the facility is no longer in Texas records)
- [Clerk](ALERTS.md) authenticates alert accounts. Parents choose Follow after signing in.
- The email link displays a confirmation page. An unsubscribe POST stops alerts and clears the list.
- A successful statewide refresh immediately checks new violations. Each followed daycare tracks its last emailed event independently.
- The first successful statewide import creates a baseline without sending notifications.
- Resend delivers up to 100 digest emails per day. Clerk handles Google sign-in separately.
- See [setup and staged verification](ALERTS.md) for email delivery and billing.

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

Run `node dist/community.js approved.json` from server after migrations. Only import licensed, reviewed material. Each file replaces a single TX location’s evidence. Validate the location against name, address and operation IDs. Use an empty items array to remove all evidence. Reconcile removals and corrections before each publication. Never ingest private communications, speculation about children or raw usernames. No external collection is enabled.

Use string `operationId` and `operationNumber`, set `locationChecked` and `reuseApproved` to true after review, and provide an `items` array. See [the importer](src/community.ts) for the full schema. Use one direct experience per contributor per channel. Each rating or comment needs a unique `sourceId`, pseudonymous `contributorKey`, `published` in UTC ISO format and an HTTPS permalink in `url`. Document the source agreement and human review separately. The flags record that review and cannot grant permission.

- Include at most one `kind: "google-reviews"` group per location. Its `profile` must contain a verified Google Place `id`, `name` and `address` including city and ZIP. Check the Place ID independently. The importer validates its format and compares the profile with the active Texas location in a transaction. A changed or archived location loses its review contribution when graded.
- Set `scoreUseApproved: true` only for a source that permits retention, display and use to calculate the HowSafe grade. Each entry in `ratings` needs the four fields above and integer `stars` from 1 to 5. Exclude names and review text. Repeated IDs, reviewer keys or links reject the import. Historical `kind: "review"` entries lack Google provenance and do not contribute.
- For `kind: "reddit"` include `sentiment` as `positive`, `mixed` or `negative`. Use mixed for balanced feedback and exclude ambiguous matches. Include any retained Reddit evidence in the same replacement file.

The [Texas rubric](src/rubric.ts) counts ratings from at least three distinct contributors at the same location in the past 730 days. The review score is `25 × (mean stars − 1)` before rounding. It carries the existing 15% weight. Missing components are excluded from the denominator and safety limits still apply. The [fictional sample](scripts/previewData.ts) has 38 ratings totaling 179 stars. Its review score is 92.8/100 and its provisional grade changes from 89 (B) to 90 (A).

### Daycare pages

Run `npm run preview -- 4173` with an available port. Open `/tx/900001?q=Austin` for the fictional Ink record, `/tx/900003` for a high-risk finding, `/tx/900004` for a record with no score and `/tx/900006` for a temporary closure. The keyboard controls for the timeline are Left, Right, Home and End. A server-rendered list and both supporting sections work with JavaScript disabled. Regenerate the offline demo with `npm run preview:export`.

The record uses a Latin subset of [Allo Variable 1.2.5](https://github.com/joshpuckett/allo) by Josh Puckett. The axes for weight, roundness and optical sizing are preserved. Serve `src/fonts/OFL.txt` with the font and retain the license in offline exports.

### Optional Google Maps stars

By default the record links to Google Maps without requesting a rating. The web process accepts a restricted server-side `GOOGLE_PLACES_API_KEY` and `GOOGLE_PLACES_BY_OPERATION`, a JSON object mapping reviewed Texas operation numbers to bare Google Place IDs. Both settings are necessary. Leave them unset until permitted use for this directory is established. The demo uses only fictional data.

A normal page view for an approved location without a review group can make a billable [Place Details request](https://developers.google.com/maps/documentation/places/web-service/place-details). Set provider quotas and review [Google Maps attribution and usage requirements](https://developers.google.com/maps/documentation/places/web-service/policies) and [section 3.2.3 of the Maps terms](https://cloud.google.com/maps-platform/terms) before activation. The web app compares the ID, name and address including ZIP, withholds results that need third-party attribution and falls back to a Maps link on timeouts or missing data. The Places response is excluded from storage, the rubric and structured data. Tests use a stubbed response.

The [Places API review list](https://developers.google.com/maps/documentation/places/web-service/reference/rest/v1/places) contains up to five reviews sorted by relevance. Its all-time rating and count cannot establish the eligible set for a 730-day score. Never submit those responses to the community importer under the standard terms.

### Homepage map

The map bundles [U.S. Census boundaries via us-atlas](https://github.com/topojson/us-atlas) with D3. Run `node map/shapes.mjs` after changing the boundary package. No external map service, API key, geolocation or visitor address is required. The fictional preview uses only sample pins.

The web service caches `/map.json` for five minutes. It includes the same four current Texas provider types as the directory across all cities, independent of search pagination. The app uses available [Texas HHSC](https://data.texas.gov/d/bc5r-88dy) coordinates for licensed centers first. It then checks a rounded [December 2025 provider layer](https://www.arcgis.com/home/item.html?id=857480d5c9c84880885d7bb85b984e1d) against the current license number, normalized street and ZIP. Treat all positions as approximate. Missing or implausible matches and home-based care use [Census Gazetteer](https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.html) ZIP area or city points. Unlocated records remain linked without a pin.

Run `python3 scripts/mapIndex.py` from this folder to rebuild the checked-in geographic lookup. Review the upstream release, usage terms and match coverage before publishing a new index. This step is independent of the daily provider import. The build copies the index to the server only. Never add actual provider records to the standalone demo.
