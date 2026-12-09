# Wave-1 scout: CA, TX, FL, NYS, NYC, PA, IL

Checked 9 December 2026. Scout only. No product code was changed. Care.com index: https://www.care.com/c/child-care-center-licensing-by-state/ (article “Updated on: January 5, 2026”; it says links were last checked at that publication date). This run re-requested every Care.com licensing href.

Owner decisions used here: free side project; ads later, never daycare ads; MCP for reach plus AEO; email via Resend; host on Railway; first states by child population: California, Texas, Florida, New York State, New York City (DOHMH), Pennsylvania, Illinois.

Nothing below invents an endpoint or a count. **Unverified** means this environment did not get a 200 body, or a number comes only from a third party.

## Ten-line summary

Texas is still the only source with daily public-domain JSON for licenses, visits, and each deficiency (risk, narrative, two correction dates). Persist those three SODA tables on Railway; the live GitHub Pages site cannot do alerts or MCP. New York State is next: daily facility JSON plus HTML inspection checklists keyed by `facility_id` / `inspectionId` (not PDF). Pennsylvania is a monthly public-domain roster; inspection text is COMPASS/findchildcare HTML. Florida is better than the first scout: a JSON search API sits behind the CARES Angular app (200-row cap, SPA bearer token); inspection *detail* is a text-based PDF (Class 1/2/3, due date, narrative) that `pdftotext` reads without OCR. California publishes irregular CC-BY license CSVs (~28k licensed CCC+FCCH); citation *counts* live on the CCLD Transparency JSON API (documented in public client code, **this host could not open ccld.dss.ca.gov**). Illinois is WebForms search plus PDF monitoring reports; a blank checklist PDF from the same site is image-only. NYC Open Data still has a daily program list (`gy3q-4tzp`, 2,743 rows) and **no current inspection dataset** — `dsg6-ifza` max inspection date is 24 Apr 2023; DOHMH told Open Data on 16 Nov 2026 to use Child Care Connect until ~2028. Care.com’s January list is a useful lead file, not a source of truth: Hawaii points at a staging host, Maine/Massachusetts/Oklahoma 404, several others redirect or die. Hobby Railway (~$5–20/mo with Postgres) plus Resend free (100/day, 3,000/mo) is enough to start. Build order: Texas persist → New York State → Pennsylvania → Florida PDFs → California API → Illinois PDFs → NYC Connect.

## How this was checked

HTTP GET/POST from this environment on 9 Dec 2026 with an ordinary browser User-Agent. Florida token + search + PDF were called against `caresapi.myflfamilies.com`. Texas / NY / NYC / PA counts are live SODA `$select=count(*)`. California license counts are CKAN `datastore_search` on data.chhs.ca.gov. One Florida inspection PDF was downloaded and run through `pdftotext` / `pdffonts`. One Illinois *blank* monitoring-checklist PDF was downloaded the same way (not a filled facility report). New York inspection history and checklist HTML were fetched for real `facility_id`s. NYC Open Data catalog search via `api.us.socrata.com`. Care.com HTML was parsed for 53 licensing hrefs (50 states + DC + NYC + Washoe County); each was requested. CCLD (`www.ccld.dss.ca.gov`) and NYC Child Care Connect (`a816-healthpsi.nyc.gov`) still drop or TLS-fail from here.

Difficulty (same scale as `reports/national-scout.md`): 1 = clean open-data violations; 2 = open-data licenses plus a second structured or simple HTML feed; 3 = bulk list + HTML/JSON scrape or text PDFs; 4 = search portal / WebForms / PDF-heavy; 5 = FOIA, frozen, or not public in practice.

---

## 1. Texas — difficulty 1

**Agency:** Texas Health and Human Services Commission, Child Care Regulation.

**Care.com (Jan 2026):** https://childcare.hhs.texas.gov/Public/childcaresearch — **200**, same URL (parent search, not the SODA files).

### Pull path

Parent search (human): https://childcare.hhs.texas.gov/Public/childcaresearch — **200**.

SODA (what to ingest). Default page size 1,000; `$limit` up to 50,000 (Socrata). Paginate with `$limit` + `$offset`, or `$order` + `$where` on a unique id. `Crawl-delay: 1` on data.texas.gov.

| What | Portal | Endpoint | ID join |
| --- | --- | --- | --- |
| Facilities / licenses | https://data.texas.gov/d/bc5r-88dy | `GET https://data.texas.gov/resource/bc5r-88dy.json?$limit=50000&$offset=0` | `operation_id`, `operation_number` |
| Visits | https://data.texas.gov/d/m5q4-3y3d | `GET https://data.texas.gov/resource/m5q4-3y3d.json` | `activity_id`, `operation_id` |
| Deficiencies | https://data.texas.gov/d/tqgd-mf4x | `GET https://data.texas.gov/resource/tqgd-mf4x.json` | `non_compliance_id`, `activity_id`, `operation_id` |

Counts this run: **14,947** operations (14,270 of those are Licensed Center / Licensed Child-Care Home / Registered Child-Care Home / Listed Family Home); **205,060** activities; **131,336** non-compliance rows.

Activity types: INSPECTION 147,902; REPORT 52,324; ASSESSMENT 4,834. Inspections by calendar year of `activity_date`: 2024 = 40,384; 2025 = 46,028 (year-trunc) / 45,960 (between filter); 2026 YTD = **48,908**.

Sample operation keys: `operation_id`, `operation_type`, `operation_number`, `operation_name`, address, `county`, `type_of_issuance`, `issuance_date`, `total_capacity`, `corrective_action`, `adverse_action`, `deficiency_high` / `_medium_high` / etc.

Sample activity keys: `operation_id`, `activity_id`, `activity_date`, `activity_type`, `violation_found`.

### Inspection detail format

**Structured JSON.** Not PDF.

### Severity and fields

HHSC five-level `standard_risk_level`: High (32,245 rows), Medium High (53,739), Medium (38,153), Medium Low (5,082), Low (2,117).

Verified deficiency fields: `standard_number_description` (rule), `standard_risk_level`, `narrative`, `corrected_at_inspection` (Y/N), `corrected_date`, `date_correction_verified`, `technical_assistance_given`. Sample narrative is inspector prose, not a scan.

Today’s `grade.js` maps this scale only. Do not reuse the letter grades in other states.

### Volume and nightly budget

Full refresh: operations in one 50k page; activities ~5 pages; deficiencies ~3 pages. **~10 requests**, plus 1 s crawl-delay → a few minutes. Nightly: pull all three, upsert on the three IDs, diff `non_compliance_id` (and open Highs whose correction dates flipped).

### Terms / robots

data.texas.gov `robots.txt`: `User-agent: *` then `Crawl-delay: 1`. `/resource/` is **not** disallowed (browse querystrings are). Portal license on these views: Creative Commons 1.0 Universal (public domain), from the first scout, still the datasets in use.

### Build notes

Small: persist what the GitHub Pages site already queries. This is the alerts + MCP foundation.

---

## 2. New York State (OCFS) — difficulty 2

**Agency:** NYS Office of Children and Family Services, Division of Child Care Services. **Does not license NYC Health Code centers** (those are DOHMH). The SODA file *does* include OCFS-regulated homes and some programs in NYC boroughs (Bronx 3,788; Brooklyn 2,097; Queens 1,600; Manhattan 963; Staten Island 283 this run).

**Care.com:** https://ocfs.ny.gov/main/childcare/ccfs_template.asp — **dead from this host** (connection closed). Current search is https://ocfs.ny.gov/programs/childcare/looking/ccfs-search.php (first scout; connection closed here too) and profiles on https://hs.ocfs.ny.gov/DCFS/Search/GetProgramInfo/{facility_id} (**200** this run).

### Pull path

Facility list (daily SODA, **16,873** rows):

`GET https://data.ny.gov/resource/cb42-qumz.json?$limit=1000&$offset=0`

Portal: https://data.ny.gov/d/cb42-qumz. Metadata posting frequency: Daily.

Program types this run: GFDC 9,784; SACC 2,852; FDC 2,169; DCC 2,066; SDCC 2.

Keys include `facility_id`, `program_type`, `facility_status`, `facility_name`, dates, capacity, and `additional_information.url` = `https://hs.ocfs.ny.gov/DCFS/Search/GetProgramInfo/{facility_id}`.

Inspection / complaint HTML (not SODA):

| Page | Pattern | Query |
| --- | --- | --- |
| Profile shell | `https://hs.ocfs.ny.gov/DCFS/Search/GetProgramInfo/{facility_id}` | path id |
| Inspection history (HTML fragment) | `GET https://hs.ocfs.ny.gov/DCFS/Search/GetInspectionHistory?id={facility_id}` | optional `year=` (UI years 2024–2026) |
| Complaint history | `GET https://hs.ocfs.ny.gov/DCFS/Search/GetComplaintHistory?id={facility_id}` | `year=` |
| Checklist | `GET https://hs.ocfs.ny.gov/DCFS/search/InspectionCheckList?inspectionId={n}&facilityId={facility_id}` | numeric `inspectionId` from history hrefs |

`programInfo.js` loads tabs with `$.get(baseURL + tab, { id })` where `baseURL` is `/DCFS` and tabs are `GetProgramInfo`, `GetScheduleAndRates`, `GetCapacityOpenSlots`, `GetInspectionHistory`, `GetComplaintHistory`. History hrefs look like `/DCFS/search/InspectionCheckList?inspectionId=194610641&facilityId=36509`. Public inspection id display is like `2026-I-SRO-116710` (separate from the numeric `inspectionId`).

Fetched: facility 36509 history **200** (last inspection 11/12/2026, four 2026 visits, all “Violations found: No”). Facility 40377 **200**, “Violations found: Yes”. Checklist for 40377 / inspectionId 189910004 **200 HTML**.

### Inspection detail format

**HTML, not PDF.** Checklist is a table of regulation citations with compliance status. Header on the sample: “This Checklist reflects a partial list of the regulatory requirements based on the inspection performed. Additional violations may have been cited that are not included in the inspection checklist.” Status legend: **Y-Compliant, N-Noncompliant, N/O-Not Observed, N/A-Not Applicable, P/V-Prior Violation**. Columns include **Corrected on-Site?** Sample also had the word “Corrected” on several rows. No HHSC-style narrative field and no High/Medium/Low column on the checklist we opened.

OCFS SODA disclaimer (first scout, still the dataset): public inspection rows in *other* OCFS materials “reflect only inspections … where violations were cited”; this SODA table itself is the facility list, not those rows.

### Severity and fields

No numeric severity scale in the HTML we opened. Fields available: inspection date, inspection type (Monitoring, Annual Unannounced), inspection id, violations found Y/N, per-rule code (e.g. `418-1.3(o)`), compliance status, corrected on-site. Complaint tab is a separate HTML year filter.

### Volume and nightly budget

16,873 facilities. SODA: 17 pages of 1,000 at crawl-delay 1 → under a minute. **Do not** hit 17k checklists every night. Polite plan: ingest SODA nightly; for each facility store last-seen inspection date from history; only refetch history when cycling (e.g. 1/7 of facilities, ~2,400 history calls) or when a parent views a page (on-demand). History+checklist for new `inspectionId`s only. Runtime if capped at ~3,000 GETs/night with 1 s delay: about an hour. ocfs.ny.gov `robots.txt` **Disallow: /search/** — the checklist path is `/DCFS/search/InspectionCheckList` on **hs.ocfs.ny.gov**, not ocfs.ny.gov; still treat as sensitive and keep a low rate.

### Terms / robots

data.ny.gov: same Socrata `Crawl-delay: 1`; `/resource/` allowed. ocfs.ny.gov robots (verbatim): `Disallow: /search/` and `Disallow: /preview/`. No license object on the NY view JSON (unlike Texas CC0) — **do not assume public domain**.

### Build notes

Medium: one SODA adapter plus an HTML parser for history + checklist. Needed before NYC if you want “New York” coverage that is not a hole in the five boroughs for OCFS programs.

---

## 3. Pennsylvania — difficulty 2 for the roster, 3 for inspection text

**Agency:** Pennsylvania DHS, OCDEL, Bureau of Certification Services.

**Care.com:** https://www.compass.state.pa.us/Compass.Web/ProviderSearch/Home#/BasicSearch — **200** on the URL without the hash; first scout: that host is a **redirect interstitial** to https://www.compass.dhs.pa.gov/. Family UI this run: https://www.findchildcare.pa.gov/ **200** via page fetch (Python TLS to that host failed).

### Pull path

Monthly certified-provider roster (public domain):

`GET https://data.pa.gov/resource/ajn5-kaxt.json?$limit=50000`

Portal: https://data.pa.gov/d/ajn5-kaxt. **7,513** rows this run. Types: Child Care Center 5,021; Family Child Care Home 969; Other 933; Group Child Care Home 590.

Join keys: `mpi_id`, `mpi_location_id`, `license_number`. Flag only: `negative_sanctions` Yes **42** / No 6,538 / N/A 933. No violation rows in the CSV.

Inspection history, verified complaints, correction plans: findchildcare.pa.gov / COMPASS (HTML). Exact COMPASS inspection URL pattern **not captured as a stable permalink this run** (Angular/hash router). First scout: findchildcare is the parent search; COMPASS is the logged government app.

### Inspection detail format

Roster: JSON/CSV. Inspection **detail: HTML on COMPASS**, not a bulk table. Not PDF-only. No sample COMPASS inspection HTML saved this run (TLS/client app).

### Severity and fields

Roster: license, capacity, STAR, negative-sanctions flag, subsidy flags. Inspection severity scale on COMPASS **unverified this run** (first scout: history + verified complaints + correction plans on the site).

### Volume and nightly budget

Roster: one request when `rowsUpdatedAt` changes (monthly). Inspections: scrape COMPASS only for the 42 “Yes” sanctions nightly, plus a slow rotation of the rest if counsel clears COMPASS terms. COMPASS `robots.txt` **404**. findchildcare robots **TLS fail** here.

### Terms / robots

data.pa.gov: Socrata `Crawl-delay: 1`; dataset license Public Domain U.S. Government (first scout). COMPASS: treat as restricted until counsel reads the terms. Site showed a maintenance banner for 12–13 Dec 2026.

### Build notes

Small for the roster; medium for COMPASS HTML. Useful coverage with a weak inspection feed until COMPASS is approved.

---

## 4. Florida — difficulty 3

**Agency:** Florida DCF, Office of Child Care Regulation (some counties license locally). Rule 65C-22.010, F.A.C. Since **1 Sept 2026** a red dot on CARES means a Class I, II, or III violation (CARES test-site copy).

**Care.com:** https://caressearch.myflfamilies.com/PublicSearch — **200**, same as official.

### Pull path

Public UI is an Angular SPA. `robots.txt` on caressearch is **the SPA HTML**, not a robots file. caresapi `/robots.txt` **404**.

JSON API (verified this run with a bearer token from the SPA’s own token endpoint):

1. `POST https://caresapi.myflfamilies.com/api/user/token`  
   Headers: `Content-Type: application/json`, `Authorization: Basic …` (credentials are **hardcoded in the public bundle** `https://caressearch.myflfamilies.com/main.4206b420ae2bbaa4.js`: `publicSearch@myflfamilies.com` plus a client id `carespwaclient`). Body includes `grant_type: "password client_credentials"` and `scope: "openid userprofile caresapi offline_access"`. Response: `access_token`, `expires_in: 3600`, `refresh_token`. **Do not treat these as a private API key; DCF can rotate them.** Without the token, Search returns **401** `Invalid Authorization Token []`.

2. Facility search:  
   `GET https://caresapi.myflfamilies.com/api/publicSearch/Search?searchText={q}&tag=Providers`  
   Optional `latitude`, `longitude`. Also `GET …/api/publicSearch/SearchTerm?searchText={q}` (typeahead).  
   **Cap: 200 rows** (third-party clients; Miami query this run returned **186**, under the cap). Zip-code queries (`33126`, `32301`, …) returned **0**. City/name queries work. Response is a one-element array: `{ searchText, publicSearches: [ providers ], filters }`.

3. Inspection PDF:  
   `GET https://caresapi.myflfamilies.com/api/PublicSearch/Inspection?id={uuid}`  
   (`/api/publicSearch/Inspection` works too). `responseType` in the SPA is `arraybuffer`. Numeric ids (e.g. 759006) returned **500**. UUID comes from the search payload.  
   Browser report shell (HTML SPA, not the PDF): `https://caressearch.myflfamilies.com/InspectionReport/PublicReport?id={uuid}`.

Provider keys verified: `licenseNumber` (e.g. `C17BO0978`), `alternateProviderNumber`, `providerName`, `providerType`, `licenseStatus`, `providerStatus`, address, `capacity`, hours, VPK/Gold Seal/SR flags, `originationDate`, `licenseExpirationDate`.

Nested `inspection[]`: `{ year, inspectionReport: [{ inspectionDate, inspectionId: null, id: "<uuid>", hasViolation: bool }] }`. Three-year history in the sample. Miami sample: **188** of the listed inspection rows had `hasViolation: true`.

Statewide facility count: **unverified**. A third-party scraper claims ~12,500; not counted here. Search-by-county strings (`Broward`, `Orange`, …) returned 3–45 hits (name match, not a county filter). Coverage needs an enumeration of cities (and maybe license-number prefixes like `C11MD`).

### Inspection detail format

**PDF-only for the finding text.** Sample: `GET …/Inspection?id=94b6885e-25fe-4f81-bf5e-d444adfd100c` → **200 `application/pdf`**, 211,606 bytes, PDF 1.6, 4 pages, Telerik Reporting. **Text-based, not a scan:** `pdffonts` showed embedded Arial/Calibri; `pdftotext` produced **14,435 characters**. Free parsers (`pdftotext`, pdfplumber) are enough. No OCR, no Reducto/Extend required for this sample.

SPA still runs reCAPTCHA v3 (`siteKey` in the bundle) before search/report; the recaptcha token was **not** sent as a header on the GET we made, and the PDF still returned. That may change.

### Severity and fields (from the sample PDF)

Checklist lines: Compliance / Noncompliance / Not Applicable. Noncompliance blocks include **Non-Compliance Description** (handbook cite + inspector comments), **Due Date**, **Violation Level Class 3**. Footer mentions Class I / II / III progressive enforcement. Sample due dates: 5/12/2025, 5/6/2025. No separate “corrected on” date in the text we extracted (due date is the correction deadline). Search JSON has `hasViolation` but not class or narrative.

### Volume and nightly budget

If ~12k providers (unverified) and city enumeration yields ~100 search calls of ≤200 rows: **~100 JSON requests** after one token POST. Then PDFs **only for new UUIDs** (Miami’s 186 providers already carry ~several inspections each; statewide PDF fan-out would be tens of thousands if done naively). Nightly: refresh search for a city rotation + download PDFs where `id` is new. Budget: **a few hundred JSON calls + tens of new PDFs**, 15–30 minutes, 1 request/s. Persist UUIDs so you never re-download a report.

### Terms / robots

No usable robots.txt on the SPA or API. Public search is intended for families; bulk harvest is **not blessed**. Keep the rate polite; expect token rotation.

### Build notes

Medium: token client + city enumerator + pdfplumber/`pdftotext` for Class and due date. JSON search is a real API, not HTML scrape.

---

## 5. California — difficulty 3 for licenses, 4 for citation detail

**Agency:** CDSS Community Care Licensing Division.

**Care.com:** https://www.ccld.dss.ca.gov/carefacilitysearch/ — **could not verify** (connection closed after TLS). Same URL the first scout used. Parent page https://www.cdss.ca.gov/inforesources/child-care-licensing/resources-for-parents **200**.

### Pull path — license CSVs (verified)

CKAN package https://data.ca.gov/dataset/community-care-licensing-facilities (also data.chhs.ca.gov dataset `46ffcbdf-4874-4cc1-92c2-fb715e3ad014`). License **CC-BY**, accrual **irregular**, `metadata_modified` 22 Nov 2026 on the data.ca.gov package; resource `last_modified` **27 May 2025**.

| File | Resource id | Direct CSV | Rows (datastore) | Licensed |
| --- | --- | --- | --- | --- |
| Child Care Centers | `7aed8063-cea7-4367-8651-c81643164ae0` | https://data.chhs.ca.gov/dataset/46ffcbdf-4874-4cc1-92c2-fb715e3ad014/resource/7aed8063-cea7-4367-8651-c81643164ae0/download/tmpwya01y9s.csv | 19,426 | 14,072 |
| Family Child Care Homes | `4b5cc48d-03b1-4f42-a7d1-b9816903eb2b` | https://data.chhs.ca.gov/dataset/46ffcbdf-4874-4cc1-92c2-fb715e3ad014/resource/4b5cc48d-03b1-4f42-a7d1-b9816903eb2b/download/tmpghf_prqt.csv | 19,758 | 13,986 |

CCC status also: CLOSED 4,448; PENDING 481; INACTIVE 401; ON PROBATION 24. FCCH: CLOSED 5,160; INACTIVE 415; PENDING 170; ON PROBATION 27. **~28,058 licensed** CCC+FCCH. CSV fields: `facility_number`, `facility_name`, `licensee`, address, `county_name`, `facility_capacity`, `facility_status`, `license_first_date`, `closed_date`, `file_date`. **No inspection or citation columns.**

data.ca.gov `robots.txt`: `Disallow: /api/`. data.chhs.ca.gov: `Disallow: /api/` and `Disallow: /datastore/*`. The **CSV download URLs** are the intended public files (CC-BY; package notes “No restrictions on public use” from the first scout). Prefer the CSV URLs over the JSON API if you want to honor robots.

### Pull path — Transparency API (not reachable from this host)

TLS to `www.ccld.dss.ca.gov` succeeds; the HTTP response is empty (`curl: (52) Empty reply from server`). Same for `/transparencyapi/api/Group/`, `FacilitySearch`, `FacilityDetail/{n}`, `FacilityReports`, and `/carefacilitysearch/`.

A public client (`diracdeltas/childcare` `fetch_data.py`, fetched from GitHub raw this run) documents:

Base: `https://www.ccld.dss.ca.gov/transparencyapi/api`  
Required header: `DSS-Transparency-Config` JSON (`Version`, `deviceReady`, `GUID`, `DocProtocol`) plus `Referer: https://www.ccld.dss.ca.gov/carefacilitysearch/`.

| Call | Path | Params / notes |
| --- | --- | --- |
| Child-care types | `GET /Group/` | group `id == "ChildCare"`; skip `facility_type.id == 0` (HTTP 400) |
| Counties | `GET /CACounty` | `County` |
| Search | `GET /FacilitySearch` | `facType`, `county`, `city`, `zip`, `facility`, `Street`, `facnum` — **cap 250** (`FACILITYARRAY`) |
| Detail | `GET /FacilityDetail/{facility_number}` | JSON `FacilityDetail` |
| Small FCCH bulk | `GET /DownloadStateData/CHILDCAREHOMEmorethan8` | CSV; type 0 still missing from search |
| Reports (third-party; **not in that script**) | `GET /FacilityReports?facNum={n}&inx=0` | **unverified here** |

Large counties (LA, San Diego, Orange, …) hit the 250 cap and must drill by zip. Type 0 small family homes: search 400; use the FCCH CSV + bulk download; that client also enumerates numeric gaps in facility numbers.

Detail JSON (from that client’s parser, not from a body we fetched): complaint array (`CONTROLNUMBER`, `CMPVISITDATES`, `APPROVEDATE`, allegation counts, `CITTYPEA` / `CITTYPEB`); visit date lists `VSTDATEINSP`, `VSTDATEOTHER`; citation **counts** `NBRINSPTYPA` / `TOTTYPEA` / `TOTTYPEB`; `LASTVISITDATE`. That is **counts and complaint outcomes, not per-rule narratives**. Whether `FacilityReports` returns PDFs is **unverified**.

### Inspection detail format

CSVs: none. Transparency detail: structured JSON counts (**unverified live**). Facility search UI: Type A / Type B citations, 60 months (agency copy from first scout). **No sample CCLD PDF this run** (host closed). Do not assume OCR until a report file is in hand.

### Severity and fields

Type A vs Type B citations (CCLD). Complaints: substantiated / unsubstantiated / inconclusive / pending (derived from allegation counts in the public client). Fields if the API matches that client: dates, complaint control number, type A/B counts. **Per-rule text and correction date: unverified.**

### Volume and nightly budget

License CSVs: **2 downloads**, irregular, cheap. If the Transparency API is reachable from Railway (it may only block this datacenter): one-time discovery is thousands of search calls (58 counties × types, zip drill in 13 large counties) + ~28k details at 0.15 s ≈ **over an hour** once. Nightly: re-download CSVs; call `FacilityDetail` only where `LASTVISITDATE` / CSV `file_date` changed. Polite: ≤1–2 req/s, backoff on empty replies.

### Terms / robots

CSVs: CC-BY. cdss.ca.gov robots disallows `/admin/`, `/App_*`, etc., not a blanket ban. CCLD robots **could not fetch**. Empty replies look like a WAF/bot policy — get counsel before hammering from Railway.

### Build notes

Medium for CSVs (directory only). Hard for inspections until Transparency API is proven from the deploy region. First California ship can be “licensed + last CSV file date” without grades.

---

## 6. Illinois — difficulty 4

**Agency:** Illinois Department of Early Childhood (IDEC); Sunshine still on DCFS. First scout lookup page showed **7,961** currently licensed items (page not re-counted this run; lookup **200**).

**Care.com:** https://sunshine.dcfs.illinois.gov/Content/Licensing/Daycare/MonitoringReports.aspx — **200**, official compliance search (not the provider lookup).

### Pull path

Provider lookup (export button on the page):  
https://sunshine.dcfs.illinois.gov/content/licensing/daycare/providerlookup.aspx — **200**. ASP.NET form; **Export** control present (`autoPostBack`). No public JSON.

Monitoring / violations:  
https://sunshine.dcfs.illinois.gov/Content/Licensing/Daycare/MonitoringReports.aspx — **200**. POST to the same URL. DevExpress fields: `ctl00$ContentPlaceHolderContent$ASPxTextBoxProvider` (name or ID, max 40), `…StreetAddress`, `…City`, `…Zip`, search button `ASPxButtonSearch`. Results grid is a **callback** (`WebForm_DoCallback` on `ASPxGridView1`), not a simple HTML table. PDF icon appears when “Has Violation(s)” is Yes (Sunshine user guide). Exact PDF URL pattern **not captured** (grid callback never executed here).

License-exempt CCAP reports: Illinois Cares for Kids (moved as of 1 Aug 2026, page text). Licensed reports: **past 3 years**. New compliance “may take between 48 to 72 hours”.

Blank checklist PDFs (forms, not a facility’s report):  
https://sunshine.dcfs.illinois.gov/Documents/Checklist/DCC%20Full.pdf (and DCC KI, DCH Full, DCH KI).

### Inspection detail format

**PDF-only for the violation list** (after search). Filled facility PDFs were **not downloaded** (would need the DevExpress postback).

Blank **DCC Full.pdf**: 5 pages, 1.18 MB, **no embedded fonts**, `pdftotext` emitted empty pages. That template is **image/scanned**. Filled monitoring reports might be generated differently — **unverified**. Budget for **OCR** (Reducto, Extend, or Tesseract) until a filled sample proves otherwise. Do not assume pdfplumber is enough.

### Severity and fields

Sunshine copy: violation status **pending, substantiated, corrected, repeat**. Page points at “Licensing Child Care Compliance Status Codes.” No JSON fields. Annual unannounced monitoring; key-indicator abbreviated visits for high-compliance licensees (Monitoring Process page).

### Volume and nightly budget

~8k licensed. WebForms + one PDF per provider with violations. Polite: **≤0.5–1 req/s**, city/zip slices, cache viewstate. Runtime if you only pull PDFs that are new: tens of minutes to a couple of hours. First full scrape is the expensive part.

### Terms / robots

`https://sunshine.dcfs.illinois.gov/robots.txt` returns the Sunshine **HTML 404 page**, not a robots file. No license grant. Scrape only with a low rate and a contact User-Agent.

### Build notes

Large: ASP.NET/DevExpress client + PDF pipeline. Ship Illinois after sources that already give JSON/HTML.

---

## 7. New York City (DOHMH) — difficulty 2 for programs, 4–5 for live inspections

**Agency:** NYC Department of Health and Mental Hygiene. Separate from OCFS.

**Care.com:** https://a816-healthpsi.nyc.gov/ChildCare/search.action — **TLS EOF** from this host (same as first scout’s `search.action.do`).

### Pull path

**Current program list (daily, public domain):**  
`GET https://data.cityofnewyork.us/resource/gy3q-4tzp.json?$limit=5000`  
Portal: https://data.cityofnewyork.us/d/gy3q-4tzp. **2,743** rows. Keys: `dcid`, `permit_number`, `program_name`, `facility_type`, `program_type`, address, `borough`, `capacity`, `age_range`, `latitude`, `longitude`. **No inspection columns.** Rows updated 9 Dec 2026 (catalog).

**Historical inspections (frozen):**  
`GET https://data.cityofnewyork.us/resource/dsg6-ifza.json`  
**27,828** rows. `max(inspectiondate)` = **2023-04-24**. Categories: GENERAL 8,351; CRITICAL 5,642; PUBLIC HEALTH HAZARD 2,210; (blank) 11,625. Fields: `dc_id`, `permitnumber`, `inspectiondate`, `regulationsummary`, `violationcategory`, `healthcodesubsection`, `violationstatus`, `inspectionsummaryresult`, rates. Useful as an archive only.

NYC Open Data catalog search this run (`child care`, `childcare`, `DOHMH`): **no other childcare inspection dataset**. `gy3q-4tzp` is the live program file; `dsg6-ifza` is labeled Historical. Open Data FAQ reply **closed 16 Nov 2026**: upgrade “completed by 2028”; “For most recent inspections for NYC regulated childcare, please visit the Child Care Connect website.”

Child Care Connect (live inspections):  
https://a816-healthpsi.nyc.gov/ChildCare/search.action.do  
https://www.nyc.gov/site/doh/services/child-care.page (**200**). Connect itself **could not be opened** (SSL unexpected EOF). Page URL patterns, query params, and whether reports are HTML or PDF: **unverified this run**.

### Inspection detail format

Open Data archive: JSON (stale). Live: Connect, format **unverified**. Do not parse `dsg6-ifza` as current.

### Severity and fields

Archive: PUBLIC HEALTH HAZARD / CRITICAL / GENERAL, `violationstatus`, `regulationsummary`, `inspectiondate`. Correction date column **not in the sample keys**. Live Connect fields **unverified**.

### Volume and nightly budget

Programs: one 5k SODA pull, crawl-delay 1. Inspections: **cannot** nightly-diff from Open Data. Connect scrape would be ~2,700 program pages if the site ever loads from Railway — only after written permission (see terms). Until then, NYC pages can show license/capacity from `gy3q-4tzp` and a link to Connect.

### Terms / robots

data.cityofnewyork.us: Socrata `Crawl-delay: 1`. nyc.gov robots: `User-agent: *` / `Disallow: /html/misc/` only. nyc.gov Terms of Use (fetched): “All other design, information, text, graphics… are the property of the City of New York. **All rights are reserved.**” Permission: contact the agency. Open Data FAQ still says no restrictions on **Open Data** files. **Do not scrape Connect without DOHMH permission.**

### Build notes

Small for the program list. Live inspections are the hardest item in wave 1 until Connect is readable and cleared, or 2028 Open Data ships.

---

## Recommended build order (these 7)

| Order | Source | Score | Why this position |
| --- | --- | --- | --- |
| 1 | Texas | 1 | Already in the product. Persist SODA, then alerts/MCP work for one state. |
| 2 | New York State | 2 | Daily facility JSON; HTML checklists with rule + Y/N + corrected-on-site. No PDF. |
| 3 | Pennsylvania | 2 then 3 | Monthly PD roster immediately; COMPASS HTML later. |
| 4 | Florida | 3 | Real JSON search + **text PDFs** (no OCR). Token + 200-row cap are the work. |
| 5 | California | 3–4 | CC-BY CSVs now; Transparency API from Railway next; skip grades until Type A/B rows exist. |
| 6 | Illinois | 4 | WebForms + likely OCR PDFs. |
| 7 | NYC DOHMH | 4–5 | Daily programs only; inspections frozen; Connect blocked here and ToS-reserved. |

Connecticut (difficulty 1, daily violation SODA) is still the best *extra* state if population order is relaxed. It is not in this wave.

---

## Railway architecture

Hobby is required. Railway **Free** ($0, $5 usage): services **sleep after 5–10 minutes** idle; **no cron, no custom domain** (docs.railway.com/pricing/free-plan, fetched). **Hobby** is $5/mo and **includes $5 of usage**; always-on; cron allowed. Cron: crontab on a service that **starts, works, exits**; schedules UTC; runs at least 5 minutes apart; overlapping run is skipped (docs.railway.com/cron-jobs).

### Services

1. **Web / API / MCP** (always-on). Public HTML (per-daycare pages, search), JSON API, MCP **Streamable HTTP** at e.g. `POST https://<host>/mcp` (MCP spec transport; Origin header; JSON-RPC). One process is enough at the start.
2. **Nightly worker** (Railway cron, e.g. `15 6 * * *` UTC). One shot: pull adapters → upsert Postgres → write diff events → enqueue Resend. Must close DB connections and exit.
3. **Postgres** (Railway plugin, single-node). Tables: `facilities`, `licenses`, `inspections`, `violations`, `snapshots` (optional hash per source row), `diff_events`, `subscribers`, `unsubscribe_tokens`. Volume for Postgres data.

GitHub Actions is a fine *backup* cron if Railway cron misbehaves; not required.

### Nightly diff (new violations)

Keep a durable key per finding, not a nightly full replace of public pages:

- TX: `non_compliance_id`
- NY: `(facility_id, inspectionId, regulation code)`
- FL: inspection UUID + parsed checklist line
- PA COMPASS / IL PDF / CA: adapter-specific stable hashes if the source has no id

Algorithm: upsert today’s rows; `INSERT INTO diff_events` where the key is new **or** a correction date / status flipped from open → closed. Alerts fire only on **new** keys (and optionally on newly opened High/Class I/Type A). Parents subscribe by `facility_id` after double opt-in. Do not email a full re-parse of old PDFs.

### Public pages, AEO, MCP

- **Per-daycare URL:** `/tx/{operation_number}`, `/ny/{facility_id}`, `/fl/{licenseNumber}`, etc. Server-render the latest snapshot (static-ish: ISR or a nightly HTML dump). Each page: name, address, license status, last inspection, findings in plain language, **link back to the official record**, “not a state grade” disclaimer.
- **`/sitemap.xml`**: every facility URL + home/about. Submit in Search Console when a custom domain exists (Hobby).
- **schema.org:** `ChildCare` / `LocalBusiness` plus `address`, `geo` if present; inspection as `Comment` or a clearly labeled additional property — do not invent a `Review` `ratingValue` from Texas letters. `sameAs` the official profile URL.
- **`/llms.txt`:** short description, coverage list, “data from state sources, grades are ours,” MCP endpoint, sitemap, no-scrape-of-paywalled-nothing (there is none).
- **MCP tools (Streamable HTTP):**
  - `search_facilities` — query, state, city; returns ids + names + last inspection date
  - `get_facility_record` — id → license + inspections + findings + official URL
  - `list_recent_violations` — state, since, severity filter
- **MCP rate limit (ours, not a vendor number):** start at **60 JSON-RPC calls / 5 min / IP** plus a per-token cap when you issue keys; return 429. Anonymous read-only. No tool that sends email.

### Resend alerts

Official free transactional (resend.com/docs/knowledge-base/account-quotas-and-limits and pricing, fetched 9 Dec 2026):

- **100 emails per UTC calendar day** (resets midnight UTC, not rolling)
- **3,000 per month**
- **3 verified domains**, **3 inboxes**
- **10 requests / second** per team
- Sent **and received** count; each To/CC/BCC counts
- Marketing free: 1,000 contacts/mo (broadcasts); use **transactional** for alerts
- 30-day log retention

Implement: double opt-in (confirm link before any alert); `List-Unsubscribe` + HTTPS unsubscribe (required for bulk); one email per new event per facility, digest if a facility has many keys in one night. 100/day is the real cap — queue and spill to the next UTC day. Bounce < 4%, spam < 0.08% (Resend account rules).

### Rough Railway monthly cost

Official rates: RAM **$10/GB/mo**, CPU **$20/vCPU/mo**, egress **$0.05/GB**, volume **$0.15/GB/mo**. Hobby **$5** subscription which **is** the first $5 of usage.

Sketch if always-on web is ~0.5 GB RAM + tiny CPU, Postgres ~0.5 GB RAM + 1 GB volume, cron a few minutes/night:

- Web RAM: ~$5
- DB RAM: ~$5
- CPU + volume + egress: usually **under $2** at this scale
- Usage ≈ $10–12 → bill ≈ **$10–12** (Hobby $5 + overage). If you keep both services under ~0.5 GB combined, usage can stay inside the included $5 and the bill is **$5**.

Free plan cannot run this (sleep + no cron + no custom domain). Do not put the MCP server on Free.

### What stays on GitHub Pages

- The **current Texas live-browser demo** (`index.html` / `facility.html` calling SODA from the client) until Railway is the canonical host — useful as a no-backend fallback.
- This `reports/` folder, README, LICENSE.
- Optional marketing/about mirrors.

Move search, facility pages, sitemap, llms.txt, API, MCP, and cron **off** Pages. Pages cannot hide a Resend API key or hold Postgres.

### Rough effort per piece (relative to “persist Texas SODA”)

| Piece | Size | Notes |
| --- | --- | --- |
| Postgres schema + Texas nightly upsert + diff | **S** | Same three files the frontend already knows |
| Public facility pages + sitemap + schema + llms.txt | **S–M** | Templates; sitemap job |
| MCP Streamable HTTP + 3 tools + rate limit | **S–M** | Thin read API on the same DB |
| Resend double opt-in + unsubscribe + nightly enqueue | **S** | Stay under 100/day |
| NY OCFS HTML history + checklist parser | **M** | Stable query params already in hand |
| PA roster ingest | **S** | One Socrata view |
| PA COMPASS HTML (if allowed) | **M** | Hash router; terms first |
| FL token + city search + `pdftotext` Class/due date | **M** | 200-row cap is the annoying part |
| CA CSV ingest | **S** | Directory only |
| CA Transparency API from Railway | **M–L** | Unproven from this host |
| IL DevExpress + OCR PDFs | **L** | |
| NYC Connect | **L** | Blocked + ToS; programs-only is **S** |
| Ads (later, never daycare ads) | — | Out of scope |

---

## Care.com cross-check (wave-1 seven)

Index: https://www.care.com/c/child-care-center-licensing-by-state/ — **200**. “Updated on: January 5, 2026.” “Links were last checked at the publication date of this article.” Treated as a lead list only.

| Source | Care.com href | This run | vs official we use |
| --- | --- | --- | --- |
| California | `https://www.ccld.dss.ca.gov/carefacilitysearch/` | Connection closed | Same URL; also data.ca.gov CSVs + transparencyapi (below). Care.com omits open data. |
| Texas | `https://childcare.hhs.texas.gov/Public/childcaresearch` | **200** | Same parent search. **Better source:** data.texas.gov `bc5r-88dy` / `m5q4-3y3d` / `tqgd-mf4x`. |
| Florida | `https://caressearch.myflfamilies.com/PublicSearch` | **200** | Same. JSON is `caresapi.myflfamilies.com` (not linked). |
| New York State | `https://ocfs.ny.gov/main/childcare/ccfs_template.asp` | Connection closed | **Stale path.** Use data.ny.gov `cb42-qumz` + `https://hs.ocfs.ny.gov/DCFS/Search/GetProgramInfo/{id}`. |
| New York boroughs (city) | `https://a816-healthpsi.nyc.gov/ChildCare/search.action` | TLS EOF | Same family as `search.action.do`. **Also** `gy3q-4tzp` (programs) and frozen `dsg6-ifza`. |
| Pennsylvania | `https://www.compass.state.pa.us/Compass.Web/ProviderSearch/Home#/BasicSearch` | **200** (hash stripped) | Old host; redirects toward compass.dhs.pa.gov. Also findchildcare.pa.gov and data.pa.gov `ajn5-kaxt`. |
| Illinois | `https://sunshine.dcfs.illinois.gov/Content/Licensing/Daycare/MonitoringReports.aspx` | **200** | Correct **compliance** page. Lookup/export is `/content/licensing/daycare/providerlookup.aspx`. |

---

## Appendix: Care.com vs official, 50 states + DC + NYC + Washoe

Each Care.com href was requested 9 Dec 2026. “Official” is the URL used in `reports/national-scout.md` plus this wave. Status is this run.

| Place | Care.com URL | Status | Official / notes |
| --- | --- | --- | --- |
| AL | apps.dhr.alabama.gov/daycare/daycare_search | 200 same | Same. |
| AK | hhs.muni.org/cac/ | 200 → muni.org health dept | **Anchorage only**, not statewide. Statewide: akccis.com. |
| AZ | hsapps.azdhs.gov/ls/sod/SearchProv.aspx?type=CC | 200 → azdhs.gov/licensing/ | **Redirected off the search.** Official: azcarecheck.azdhs.gov. |
| AR | ardhslicensing.my.site.com/…/find-providers?tab=CC | 200 | Same Salesforce app. |
| CA | ccld.dss.ca.gov/carefacilitysearch/ | closed | See wave-1. |
| CO | colorado.gov/apps/jboss/cdhs/childcare/lookup/index.jsf | 200 → coloradoshines.com/search | **Old JBoss URL still redirects** to Shines. Open data: data.colorado.gov/d/a9rr-k8mu. |
| CT | search.211childcare.org | 200 | 211 is referral. **Better:** data.ct.gov h8mr-dn95 / 6rnk-h6iy / ccit-2ev8 / tett-bw6q. |
| DE | delaware.maps.arcgis.com/…id=106bc5ac91a24fb38533dc029b34bb5b | 200 | Map, not mychildde.org. |
| FL | caressearch.myflfamilies.com/PublicSearch | 200 | Same. |
| GA | families.decal.ga.gov/ChildCare/Search | 200 | Same family as /Search. |
| HI | **stage.worklifesystems.com/parent/39** | 200 | **Staging host.** Official: childcareprovidersearch.dhs.hawaii.gov. |
| ID | idahochildcarecheck.org/search | 200 | Same. |
| IL | sunshine…/MonitoringReports.aspx | 200 | See wave-1. |
| IN | secure.in.gov/apps/fssa/providersearch/map | 200 | Map; also in.gov/fssa/childcarefinder. |
| IA | secureapp.dhs.state.ia.us/…/ComplianceReport | 200 | Compliance PDFs; also ccmis providersearch. |
| KS | khap2.kdhe.state.ks.us/OIDS/ | **500** → khap.kdhe.ks.gov/OIDS/ | Still broken from here. |
| KY | kynect.ky.gov/benefits/s/child-care-provider | 200 | Same. |
| LA | louisianaschools.com | 200 | **School finder, not clearly licensing.** |
| ME | www.childcarechoices.me/SearchForChildcare.aspx | **404** | Official: search.childcarechoices.me. |
| MD | checkccmd.org | **timeout** | Same URL in first scout (200 then). Fragile. |
| MA | eeclead.force.com/EEC_ChildCareSearch | **404** | Official: childcare.mass.gov/findchildcare and eeclead.my.site.com/findchildcare. |
| MI | cclb.my.site.com/micchirp/s/statewide-facility-search | 200 | Also cclb.michigan.gov/s/. |
| MN | licensinglookup.dhs.state.mn.us | 200 → **Akamai bot manager** | Same lookup, challenged. |
| MS | msdh.provider.webapps.ms.gov/ccsearch.aspx | 200 | Same. |
| MO | healthapps.dhss.mo.gov/childcaresearch/searchengine.aspx | 200 | Same. |
| MT | dphhs.mt.gov/ecfsd/…/providersearch | 200 | Same. |
| NE | nebraska.gov/LISSearch/search.cgi | 200 | Same (reCAPTCHA on use). |
| NV (state) | nvdpbh.aithent.com/Protected/LIC/LicenseeSearch.aspx?Program=CCP&PubliSearch=Y… | 200 | Odd “Login” returnURL. DSS explainer: dss.nv.gov/…/find-a-child-care-facility. |
| **NV Washoe County** | washoecounty.gov/hsa/childrens_services/index.php | 200 | **Separate regulator** (Care.com is right that NV is split). Landing page, not a verified facility-search deep link. Statewide Nevada search does not replace Washoe. |
| NH | forms.nh.gov/licenseverification/ | **403** | Official: new-hampshire.my.site.com (NH Child Care Search). |
| NJ | childcareexplorer.njccis.com/portal/ | 200 | Licensed **centers**. Homes via CCR&R. |
| NM | nmececd.org/…/inspection-surveys/ | 200 | Surveys page. Finder: childcare.ececd.nm.gov/search. |
| NY | ocfs.ny.gov/main/childcare/ccfs_template.asp | closed | Stale; see wave-1. |
| **NYC** | a816-healthpsi.nyc.gov/ChildCare/search.action | TLS EOF | See wave-1. |
| NC | ncchildcare.ncdhhs.gov/childcaresearch | 200 | Same. |
| ND | search.ec.hhs.nd.gov | 200 | Same. |
| OH | http://childcaresearch.ohio.gov/ | 200 → https | Same; CSV of current programs advertised on site. |
| OK | http://childcarefind.okdhs.org/childcarefind/ | **404** | Official: childcarefind.okdhs.org/providers and ccl.dhs.ok.gov. |
| OR | findchildcareoregon.org | 200 | Same. |
| PA | compass.state.pa.us/…#/BasicSearch | 200 | See wave-1. |
| RI | earlylearningprograms.dhs.ri.gov | **TLS cert fail** | Same URL first scout could not verify. |
| SC | scchildcare.org | 200 | Search is /search/. |
| SD | olapublic.sd.gov/child-care-provider-search/ | 200 | Same. |
| TN | onedhs.tn.gov/csp?id=tn_cc_prv_maps | 200 | Care.com HTML had a trailing `%20` on the id; stripped here. |
| TX | childcare.hhs.texas.gov/Public/childcaresearch | 200 | See wave-1. |
| UT | ccl.utah.gov/ccl/#/facilities | 200 → /ccl/ | Also jobs.utah.gov/occ/cac/search. |
| VT | brightfutures…/reset.do?**session token** | 200 | **Fragile session URL.** Prefer dcf.vermont.gov/cdd/families/find-care and brightfutures without the token. |
| VA | dss.virginia.gov/facility/search/cc.cgi | **TLS cert fail** | Same search first scout listed. |
| WA | findchildcarewa.org/# | **TLS cert fail** | Open data: data.wa.gov/d/was8-3ni8. |
| WV | bfa.wv.gov/page/find-childcare-provider | 200 → /find-childcare-provider | Path moved; **200**. Old dhhr.wv.gov/…/providersearch.aspx was 404 in the first scout. |
| WI | childcarefinder.wisconsin.gov/Search/Search.aspx | **500** | Same 500 as first scout. |
| WY | findchildcarewy.org/maps/index.cfm | 200 → **childcare.dfs.wyo.gov/home/** | Redirect to DFS. |
| DC | childcareconnections.osse.dc.gov/MyChildCare/ProviderSearch | 200 → **mychildcare.dc.gov** | Redirect to current My Child Care DC. |

**Dead or broken Care.com links this run:** ME 404, MA 404, OK 404, KS 500, WI 500, NH 403, HI staging, NY stale path, AK/AZ/LA wrong product, VT tokenized, several TLS failures (MD timeout, RI, VA, WA, NYC). **Do not rank or ingest from Care.com without this kind of re-check.**

Washoe County stays in the national appendix as a second Nevada regulator even though it is not in the population wave-1 seven.

---

## What not to do

- Do not copy Texas letter grades to any other state.
- Do not treat `dsg6-ifza` as live NYC inspections.
- Do not put Resend keys or the Florida SPA secret in GitHub Pages JS.
- Do not scrape NYC Connect or COMPASS until terms/counsel say so.
- Do not buy Reducto for Florida’s current PDFs; they are text. Illinois is the OCR candidate.
- Do not run production cron on Railway Free.
