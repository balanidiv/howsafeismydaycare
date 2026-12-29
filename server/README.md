# Texas snapshot server (SAFE-7)

Nightly HHSC ingest, server-rendered facility pages, a public MCP endpoint, and optional Resend alerts.

The live GitHub Pages demo (`index.html`, `facility.html`, `grade.js`) is unchanged. This service is the stored copy those pages cannot keep.

Coverage is **Texas only**. Letter grades reuse `grade.js` and are **ours, not the state's**.

## What it is

| Piece | How |
| --- | --- |
| Web | `GET /`, `GET /tx/{operation_number}`, `/about`, `/sitemap.xml`, `/robots.txt`, `/llms.txt` |
| MCP | Streamable HTTP at `POST /mcp` (official TypeScript SDK, stateless). Tools: `search_facilities`, `get_facility_record`, `list_recent_violations`. Anonymous, read-only, 60 calls / 5 min / IP → 429. No tool sends email. |
| Cron | One-shot `node dist/refresh.js` — paginates the three SODA datasets, upserts, diffs, then exits |
| Alerts | Off unless `RESEND_API_KEY` **and** `ALERTS_FROM` are set. Otherwise the subscribe UI says “alerts coming soon” and no email code runs. |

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
npm install
npm test
npm run build
DATABASE_URL=postgres://localhost/howsafe npm run migrate
DATABASE_URL=postgres://localhost/howsafe npm run refresh -- --city=AUSTIN --limit=25 --no-alerts
DATABASE_URL=postgres://localhost/howsafe npm start
```

Smoke (capped live pull, needs network + Postgres):

```bash
DATABASE_URL=postgres://localhost/howsafe SMOKE_CITY=AUSTIN SMOKE_LIMIT=25 npm run smoke
```

## Railway

Do not deploy from this repo automatically. Create two Hobby services from the same GitHub repo.

**Web service**

- Root directory: repository root (Dockerfile copies `server/`, `grade.js`, `styles.css`)
- Config-as-code: `railway.json` at the repo root
- Builder: Dockerfile at `server/Dockerfile`
- Start: `node dist/web.js` (image workdir `/app/server`)
- Healthcheck: `/health`

**Cron service** (separate Railway service, same image/repo)

- Config-as-code: `server/railway.cron.json` (do not reuse the root `railway.json` — that file’s `/health` check is for the web process)
- Start: `node dist/refresh.js` (no healthcheck)
- Cron schedule: `0 11 * * *` (11:00 UTC, after Texas SODA’s ~10:00 UTC daily load)
- One-shot: the process exits when the refresh (and optional digest) finishes

### Environment

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Railway Postgres plugin URL |
| `PUBLIC_BASE_URL` | yes in prod | Canonical origin, no trailing slash (e.g. `https://safedaycares.com`). Used for sitemap, emails, JSON-LD, canonical links, confirm/unsubscribe links. When set, non-canonical Hosts 301/308 to this origin (except `/health` and `/mcp`, which stay on the requested host). |
| `SODA_APP_TOKEN` | no | Socrata app token; polite `$limit`/`$offset` still applies |
| `RESEND_API_KEY` | no | If unset (or `ALERTS_FROM` unset), alerts stay dark |
| `ALERTS_FROM` | no | Verified Resend from, e.g. `Alerts <alerts@yourdomain>` |
| `PORT` | no | Default `3000` |
| `SODA_DELAY_MS` | no | Default `1000` (robots crawl-delay) |
| `TOKEN_SECRET` | required if alerts are on | HMAC secret for stable unsubscribe tokens. Required at startup when `RESEND_API_KEY` and `ALERTS_FROM` are set; no `DATABASE_URL` fallback |

Optional refresh filters (cron or CLI): `REFRESH_CITY`, `REFRESH_LIMIT`, or argv `--city=AUSTIN --limit=25 --no-alerts`.

### Alerts (when `RESEND_API_KEY`, `ALERTS_FROM`, and `TOKEN_SECRET` are set)

- Per-facility form on `/tx/{operation_number}` (hidden when the facility is no longer in Texas records)
- Double opt-in: GET `/confirm` is a prefetch-safe page; POST completes confirmation
- One-click unsubscribe (`List-Unsubscribe` + HTTPS link, GET and POST) sets `unsubscribed_at` and deletes all `subscriptions` rows
- After refresh: digest by per-subscription `last_event_id` watermark (plain-English event lines; not calendar-day dedupe)
- First successful refresh is baseline only (events are stored, not alertable)
- A facility dropping out of SODA on a later complete pull emits one `facility_removed` alert
- Confirm mails capped at **30/day**; digests share the remaining **100/day** Resend budget
- Subscribe is rate-limited (5/hour/IP, 3/day/email); pending rows expire in 48h
- Confirm/unsubscribe tokens are SHA-256 hashed; unsubscribe tokens are stable per subscriber

## Schema

History is kept. Rows are never deleted; `removed_from_source` is set when a key disappears from SODA.

Tables: `facilities`, `inspections`, `violations` (each with `raw` JSONB, `content_hash`, `first_seen`, `last_seen`), `refresh_runs`, `diff_events` (`alertable`), `subscribers` (stable hashed unsubscribe token), `subscriptions` (`last_event_id` per facility), `pending_subscriptions`, plus `email_log` for the digest cap.

Diff events (`new_violation`, `violation_corrected`, `license_status_changed`, `new_inspection`, `facility_removed`) are keyed by `(event_type, source_key, content_hash)` so a SODA rewrite of the same business fields is a no-op.

## MCP

`POST /mcp` with `Accept: application/json, text/event-stream`. Stateless Streamable HTTP. Rate limit is per `req.ip` with `trust proxy` (Railway).
