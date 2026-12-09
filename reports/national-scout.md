# National data scout: How Safe Is My Daycare

Checked 9 December 2026. Scout only. No product code was changed.

## Ten-line summary

Texas already has the best public file in the country: three daily, public-domain open-data tables (licenses, visits, and each deficiency with risk level and correction dates). The live site queries those tables from the browser and grades in JavaScript. It does not keep its own copy, so it cannot send alerts or power an MCP server. Only one other state — Connecticut — publishes the same shape as daily open data (programs, inspections, violations, investigations). New York publishes a daily facility list, but violation rows live on OCFS program pages, and New York City is a separate system whose inspection dump is frozen. The ten biggest child markets after Texas (California, Florida, New York, Illinois, Pennsylvania, Ohio, Georgia, North Carolina, Michigan) are mostly searchable websites, not APIs. First wave should stay on open data: keep Texas, add Connecticut, then New York State, then Pennsylvania (monthly license roster plus COMPASS inspection pages). Grades cannot be copied across states. Each state uses a different severity scale. Do not scrape a portal until legal review of that site’s terms.

## How Texas works today

The site is static GitHub Pages (`index.html`, `facility.html`, `grade.js`). There is no backend and no stored copy of HHSC data.

The browser calls the Texas Open Data Portal (Socrata SODA) live:

| Dataset | Page | SODA API |
| --- | --- | --- |
| Operations (license, capacity, status) | https://data.texas.gov/d/bc5r-88dy | https://data.texas.gov/resource/bc5r-88dy.json |
| Inspections / investigations / assessments | https://data.texas.gov/d/m5q4-3y3d | https://data.texas.gov/resource/m5q4-3y3d.json |
| Non-compliance (deficiencies) | https://data.texas.gov/d/tqgd-mf4x | https://data.texas.gov/resource/tqgd-mf4x.json |

Parent-facing HHSC search: https://childcare.hhs.texas.gov/Public/childcaresearch/

All three SODA URLs returned HTTP 200 on 9 December 2026. Metadata `rowsUpdatedAt` on that morning: operations 10:15 UTC, inspections 10:04 UTC, non-compliance 10:14 UTC. Texas Early Childhood data links say the operations file “is updated daily.” License on the portal: Creative Commons 1.0 Universal (public domain). `robots.txt` on data.texas.gov allows `/resource/` with `Crawl-delay: 1`.

Grades are **not** an HHSC rating. `grade.js` maps HHSC High / Medium High / Medium / Medium Low / Low into parent words (severe / moderate / minor). Letter rules: A = no High in 24 months; F = an open High (both `corrected_date` and `date_correction_verified` missing); B/C = corrected Highs. Recency uses the inspection date joined on `activity_id`. Corrected findings count at one-quarter of an open finding.

That math is Texas-only. Other states do not use this five-level scale, and many do not publish correction dates.

## How this inventory was checked

Each URL below was requested from this environment on 9 December 2026 (HTTP GET, ordinary browser User-Agent). **Verified** means HTTP 200 with a real page or JSON. **403** means the host is up but blocked this bot (WAF). **Could not verify** means timeout, TLS failure, or 5xx. Official names and “what the site shows” also draw on the agency pages themselves, data.gov harvest records, and federal ChildCare.gov state resource pages. Nothing here is a guessed URL.

Difficulty score:

1. Clean open-data API that includes violation-level rows  
2. Open-data or bulk license file; inspections exist but in a second, still-structured feed or a simple extra download  
3. Bulk license list plus a scrape of HTML inspection pages  
4. Searchable website only (HTML and/or PDF reports)  
5. PDF-only, FOIA, dead link, or not public in practice  

## Per-state inventory (50 states + DC)

### Alabama — 4

**Agency:** Alabama Department of Human Resources, Child Care Services Division, Office of Child Care Licensing.  
**URLs:** https://apps.dhr.alabama.gov/daycare/daycare_search — **verified 200**. Statewide Day Care Directory.  
**Published as:** searchable web page. CheckedCare notes findings live in linked scanned reports.  
**Inspection detail:** yes, as linked reports (not a bulk table).  
**Updates:** unknown.  
**Terms:** none found on the search page.  
**Notes:** Directory has no stable per-facility permalink (third-party coverage note).

### Alaska — 4

**Agency:** Alaska Department of Health, Child Care Program Office (Anchorage facilities: Municipality of Anchorage).  
**URLs:** https://akccis.com/ — **verified 200**. Agency explainer: https://health.alaska.gov/en/topics/child-care/child-care-for-alaska-families/choosing-quality-child-care/ — **verified 200**.  
**Published as:** searchable web (AKCCIS). THREAD Alaska is referral, not the licensing file.  
**Inspection detail:** agency page says families can review inspection reports in AKCCIS. Reports before 1 Oct 2024 sit in a legacy system.  
**Updates:** unknown.  
**Terms:** none found.

### Arizona — 4

**Agency:** Arizona Department of Health Services, Bureau of Child Care Licensing.  
**URLs:** https://azcarecheck.azdhs.gov/ — **verified 200** (Salesforce app at `/s/`). DES referral search https://azchildcareprovidersearch.azdes.gov/ returned **403** here.  
**Published as:** searchable web (AZ Care Check). ADHS says it “lists licensing history, which may include deficiencies and/or enforcement actions.” Public file is three years.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** Salesforce portal; no bulk license found.

### Arkansas — 4

**Agency:** Arkansas Department of Education, Office of Early Childhood.  
**URLs:** https://ardhslicensing.my.site.com/elicensing/s/search-provider — **verified 200**.  
**Published as:** Salesforce “Search for Licensed Child Care Providers.”  
**Inspection detail:** violations list (rules cited), not inspector narrative. “Total Visits in Last 3 years.” Serious deficiencies flagged.  
**Updates:** unknown.  
**Terms:** Salesforce; no bulk API found.

### California — 3 for the license CSVs; 4 for inspections

**Agency:** California Department of Social Services, Community Care Licensing Division.  
**URLs:** Parent page https://www.cdss.ca.gov/inforesources/child-care-licensing/resources-for-parents — **verified 200**. Open data https://data.ca.gov/dataset/community-care-licensing-facilities — **verified 200**. Facility search https://www.ccld.dss.ca.gov/carefacilitysearch/ — **could not verify** (connection closed from this environment).  
**Published as:** open-data CSVs of **licenses** (Child Care Centers and Family Child Care Homes, last updated 8 Oct 2026, frequency **Irregular**, CC-BY, “No restrictions on public use”). Inspections/violations are on the CCLD facility search (Type A / Type B citations; site says most recent **60 months**). Small family homes search by exact license number only.  
**Inspection detail:** yes on the facility search, not in the CSVs.  
**Updates:** CSVs irregular. Search update cadence unknown. CDSS says families can subscribe to a facility for updates.  
**Terms:** open-data CSVs are CC-BY. Facility-search TOS/robots **could not verify**.

### Colorado — 2 (licenses only)

**Agency:** Colorado Department of Early Childhood, Division of Early Learning Licensing and Administration.  
**URLs:** https://data.colorado.gov/d/a9rr-k8mu — **verified 200**. SODA https://data.colorado.gov/resource/a9rr-k8mu.json. Family search https://www.coloradoshines.com/search — **verified 200**. Explainer https://cdec.colorado.gov/for-families/find-child-care — **verified 200**. CDEC reports page: https://cdec.colorado.gov/resources/reports-and-data.  
**Published as:** monthly Socrata license roster (ODC-PDDL). Metadata: “updated monthly,” “Manual Upload.” Last rows update 1 Dec 2026. No inspection/violation columns. Inspection reports are on Colorado Shines (“View Details”).  
**Inspection detail:** on Shines pages, not in the open dataset.  
**Updates:** licenses monthly (stated). Inspections unknown.  
**Terms:** open data license ODC-PDDL. Shines is a separate website.

### Connecticut — 1

**Agency:** Connecticut Office of Early Childhood, Division of Licensing.  
**URLs (all verified 200, SODA samples returned JSON):**  
- Programs: https://data.ct.gov/d/h8mr-dn95 · https://data.ct.gov/resource/h8mr-dn95.json  
- Inspections: https://data.ct.gov/d/6rnk-h6iy · https://data.ct.gov/resource/6rnk-h6iy.json  
- Violations: https://data.ct.gov/d/ccit-2ev8 · https://data.ct.gov/resource/ccit-2ev8.json  
- Investigations: https://data.ct.gov/d/tett-bw6q · https://data.ct.gov/resource/tett-bw6q.json  
OEC lookup page: https://www.ctoec.org/licensing/look-up-providers-and-programs/ — **verified 200**. 211 Child Care: https://www.211childcare.org/ — **verified 200**.  
**Published as:** daily Socrata APIs. Metadata on inspections, violations, investigations, and program data all say **Update Frequency: Daily**. License: **Public Domain**. `robots.txt` crawl-delay 1; `/resource/` allowed. Parent search also via eLicense (past three years of substantiated complaint/incident history) and 211. Inspection reports on 211 open as PDFs.  
**Inspection detail:** yes in the violations table (`violationstatute`, `violationstatutelanguage`, `violationdescription`). No HHSC-style risk level column.  
**Updates:** daily (stated). Rows updated 9 Dec 2026.  
**Terms:** public domain. This is the only non-Texas state with a full daily violation API.

### Delaware — 4

**Agency:** Delaware Department of Education, Office of Child Care Licensing.  
**URLs:** https://mychildde.org/ — **verified 200** on first pass, **403** on retry (WAF). https://education.delaware.gov/families/birth-age-5/child_care_search/ — **403**.  
**Published as:** searchable web. OCCL says the site shows non-compliances and complaints for the **past five years**.  
**Inspection detail:** violations list; full file review is by request.  
**Updates:** unknown.  
**Terms:** WAF in front of the search.

### District of Columbia — 4

**Agency:** OSSE, Division of Early Learning, Licensing and Compliance.  
**URLs:** https://mychildcare.dc.gov/ — **verified 200**. Search: https://mychildcare.dc.gov/Home/SearchFacilities — **verified 200**.  
**Published as:** searchable web (My Child Care DC). Profiles include substantiated complaints and inspection reports as PDFs. Site offers email updates if you create a profile.  
**Inspection detail:** yes, PDFs on the profile.  
**Updates:** unknown.  
**Terms:** none found on the home page.

### Florida — 4

**Agency:** Florida Department of Children and Families (Broward, Palm Beach, Pinellas, Sarasota license locally).  
**URLs:** https://caressearch.myflfamilies.com/PublicSearch — **verified 200**.  
**Published as:** CARES public search (Angular app). Three-year inspection history. Since 1 Sept 2026 a red dot means a Class I, II, or III violation. Reports open as PDFs.  
**Inspection detail:** yes, in the PDFs (Class I / II / III).  
**Updates:** unknown.  
**Terms:** `/robots.txt` is not a robots file (the SPA HTML is served instead). No bulk API found.

### Georgia — 4

**Agency:** Bright from the Start, Georgia Department of Early Care and Learning (DECAL).  
**URLs:** https://families.decal.ga.gov/Search — **verified 200**. How to read reports: https://families.decal.ga.gov/program-resources/child-care-services — **verified 200**.  
**Published as:** DECAL FAST searchable web. Reports usually posted within **10 business days**, online **four years**. Compliance at a Glance plus downloadable visit reports. Core rules flagged.  
**Inspection detail:** yes (Met / Not Met per rule; narrative in the scanned report).  
**Updates:** “usually within 10 business days” (stated).  
**Terms:** “© 2026 Bright from the Start… All rights reserved.”

### Hawaii — 4

**Agency:** Hawaii Department of Human Services, Child Care Licensing.  
**URLs:** https://childcareprovidersearch.dhs.hawaii.gov/ — **verified 200**.  
**Published as:** searchable web. Provider pages have Inspections / Deficiencies / Complaints tabs. State has said it is still posting, starting with 2024.  
**Inspection detail:** yes, on the tabs.  
**Updates:** “Please revisit this child care search portal regularly” — no cadence stated.  
**Terms:** “Copyright 2024, State of Hawaiʻi. All rights reserved.”

### Idaho — 4

**Agency:** Idaho Department of Health and Welfare (IdahoSTARS processes applications).  
**URLs:** https://www.idahochildcarecheck.org/search — **verified 200**. https://idahostars.org/ — **verified 200**.  
**Published as:** searchable web. Inspections marked passed/failed. Homes for six or fewer children often unlicensed.  
**Inspection detail:** yes. At least 3 years (agency/consumer sites).  
**Updates:** unknown.  
**Terms:** none found.

### Illinois — 4

**Agency:** Illinois Department of Early Childhood (IDEC); Sunshine still hosted on DCFS.  
**URLs:** Provider lookup https://sunshine.dcfs.illinois.gov/content/licensing/daycare/providerlookup.aspx — **verified 200**. Compliance https://sunshine.dcfs.illinois.gov/Content/Licensing/Daycare/MonitoringReports.aspx — **verified 200**. Lookup page showed **7,961** currently licensed items.  
**Published as:** searchable web with an Export on the lookup. **“New licensing compliance information may take between 48 to 72 hours to be uploaded.”** As of 1 Aug 2026, completed monitoring/inspection reports from the **past 3 years**. License-exempt CCAP reports moved to Illinois Cares for Kids.  
**Inspection detail:** yes (coded status on monitoring reports).  
**Updates:** 48–72 hours after a visit (stated).  
**Terms:** `robots.txt` 404s to a Sunshine error page.

### Indiana — 4

**Agency:** Indiana FSSA, Office of Early Childhood and Out-of-School Learning.  
**URLs:** https://www.in.gov/fssa/childcarefinder/ — **verified 200**. https://secure.in.gov/apps/fssa/providersearch/home/category/ch — **verified 200**.  
**Published as:** searchable web. Inspection reports at the bottom of Provider Details. Critical violations flagged.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

### Iowa — 4

**Agency:** Iowa Department of Health and Human Services.  
**URLs:** Provider search https://ccmis.dhs.state.ia.us/clientportal/providersearch.aspx — **verified 200**. Compliance reports https://secureapp.dhs.state.ia.us/dhs_titan_public/ChildCare/ComplianceReport — **verified 200**.  
**Published as:** searchable web. Compliances / Complaints / CheckLists as PDFs.  
**Inspection detail:** yes, PDFs.  
**Updates:** unknown.  
**Terms:** none found.

### Kansas — 4 (search not verified this run)

**Agency:** Kansas Office of Early Childhood / KDHE Child Care Licensing.  
**URLs:** Explainer cited at https://www.kdhe.ks.gov/386/Facility-Inspection-Results/ — **403** here. OIDS search https://khap2.kdhe.state.ks.us/OIDS/ and https://khap.kdhe.ks.gov/OIDS/ — **500** here. **Could not verify a working search.** KDHE text (from search index) says the tool shows inspection results, violations, and **three years** of violation history.  
**Published as:** searchable web (when up).  
**Inspection detail:** violations list with inspector text, per KDHE.  
**Updates:** unknown.  
**Terms:** unknown.

### Kentucky — 4

**Agency:** Cabinet for Health and Family Services, Office of Inspector General, Division of Regulated Child Care.  
**URLs:** https://kynect.ky.gov/benefits/s/child-care-provider?language=en_US — **verified 200**.  
**Published as:** kynect searchable web. Provider Details lists inspections and corrective action plans.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** Salesforce/kynect portal.

### Louisiana — 4 (licensing URL thin)

**Agency:** Louisiana Department of Education, Division of Licensing.  
**URLs:** https://www.louisianabelieves.com/early-childhood — **verified 200**. https://louisianaschools.com/ — **verified 200** (school finder, not clearly the licensing file). DCFS page **403**. A dedicated LDOE inspection-search URL was **not independently verified**. ChildCare.gov still lists “Louisiana Child Care Search (Inspection Reports Available in Search Results).”  
**Published as:** searchable web (per LDOE/ChildCare.gov). Inspections tab on a center page.  
**Inspection detail:** claimed yes; not re-opened here.  
**Updates:** unknown.  
**Terms:** unknown.

### Maine — 4

**Agency:** Maine DHHS, Children’s Licensing and Investigation Services.  
**URLs:** https://search.childcarechoices.me/ — **verified 200**.  
**Published as:** searchable web. Licensing Details/Reports; history back to **2014** (consumer sites).  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

### Maryland — 4

**Agency:** Maryland State Department of Education, Division of Early Childhood, Office of Child Care.  
**URLs:** https://www.checkccmd.org/ — **verified 200**. Informal care reports: https://earlychildhood.marylandpublicschools.org/informal-child-care-monitoring-inspections.  
**Published as:** Check Child Care Maryland searchable web. License status, verified complaints, inspection results.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** © 2023 MSDE on the home page.

### Massachusetts — 3

**Agency:** Department of Early Education and Care.  
**URLs:** https://childcare.mass.gov/findchildcare — **verified 200**. Salesforce app https://eeclead.my.site.com/findchildcare — **verified 200**. Monthly lists: https://www.mass.gov/lists/data-on-massachusetts-child-care-programs — **verified 200**.  
**Published as:** geographic search of licensed programs (visit reports on/after 1 Oct 2019). **Monthly** licensed/funded program lists on the E2C Research and Data Hub (location, type, capacity — not violation rows).  
**Inspection detail:** yes on the search (statement of non-compliance and corrective action). Five years online (EEC).  
**Updates:** licenses monthly (stated). Visit posts after the visit is closed.  
**Terms:** mass.gov / Salesforce. Data requests via GovQA for anything not posted.

### Michigan — 3 for locations; 4 for inspections

**Agency:** MiLEAP, Child Care Licensing Bureau.  
**URLs:** Public portal https://cclb.michigan.gov/s/ — **verified 200**. Statewide facility search https://cclb.michigan.gov/s/statewide-facility-search — **verified 200**. Location open data https://gis-michigan.opendata.arcgis.com/datasets/child-care/explore — **verified 200** (license, address, capacity — no inspections). CCHIRP explainer: https://www.michigan.gov/mileap/early-childhood-education/cclb/cchirp.  
**Published as:** CCHIRP public search (inspection PDFs). ArcGIS license map. Statute MCL 722.121b requires **3 years** of inspection results and substantiated special investigations online. Reports on or after 1 July 2002.  
**Inspection detail:** yes, in downloadable reports.  
**Updates:** unknown.  
**Terms:** public portal; ArcGIS “Private Member” dataset in the UI.

### Minnesota — 4

**Agency:** Minnesota Department of Children, Youth, and Families (counties license family child care).  
**URLs:** https://licensinglookup.dhs.state.mn.us/ — **verified 200** but fronted by Akamai bot manager (`validate.perfdrive.com`) on retry.  
**Published as:** Licensing Information Lookup. Four years of licensing information, licensing actions, and maltreatment documents. Violation one-liners behind “See Violation(s).”  
**Inspection detail:** short violation text, not a full narrative dump.  
**Updates:** unknown.  
**Terms:** bot challenge in front of the lookup.

### Mississippi — 4

**Agency:** Mississippi State Department of Health, Child Care Licensure (MDHS also hosts a copy of provider search).  
**URLs:** https://www.mdhs.provider.webapps.ms.gov/ccsearch.aspx — **verified 200**. https://msdh.ms.gov/page/30,0,183.html — **verified 200**.  
**Published as:** searchable web. Recent inspection results, violations, monetary penalties. Past complaints via public records.  
**Inspection detail:** yes for recent MSDH results.  
**Updates:** unknown.  
**Terms:** none found.

### Missouri — 4

**Agency:** Missouri Department of Elementary and Secondary Education, Office of Childhood.  
**URLs:** https://healthapps.dhss.mo.gov/childcaresearch/ — **verified 200**. Show Me Child Care Provider Search (same family of tools).  
**Published as:** searchable web. Inspections / investigations / monitoring within **three years**.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

### Montana — 4

**Agency:** Montana DPHHS, Early Childhood and Family Support Division, Child Care Licensing.  
**URLs:** https://dphhs.mt.gov/ecfsd/childcare/childcarelicensing/providersearch — **verified 200**.  
**Published as:** searchable web. “Inspections/Monitoring Visit Reports” with View File.  
**Inspection detail:** yes, files.  
**Updates:** unknown.  
**Terms:** none found.

### Nebraska — 3 for the roster; 4 for inspections

**Agency:** Nebraska DHHS, Division of Public Health, Children’s Services Licensing.  
**URLs:** Instructions https://dhhs.ne.gov/Pages/Search-for-Child-Care-Providers.aspx — **verified 200**. License Information System https://www.nebraska.gov/LISSearch/search.cgi — **verified 200** (reCAPTCHA). Weekly roster PDF by ZIP. NebraskaMAP open data for licensed facilities.  
**Published as:** LIS search (inspections after **October 2018**). reCAPTCHA on the search.  
**Inspection detail:** yes in LIS, not in the weekly roster.  
**Updates:** negative-action index posted the 5th of each month for the prior month (stated). LIS cadence unknown.  
**Terms:** reCAPTCHA is an anti-bot control.

### Nevada — 4

**Agency:** Nevada DHHS, Division of Social Services, Child Care Licensing.  
**URLs:** https://www.dss.nv.gov/programs/child-care-licensing-ccl/find-a-child-care-facility/ — **verified 200**. Page tells you to open the Licensee Search Tool, Business Unit “Child Care Program,” Entity Type “Agency.”  
**Published as:** searchable web. Inspection reports on the facility page.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** “Copyright © 2026 State of Nevada - All Rights Reserved” on the DSS page.

### New Hampshire — 4

**Agency:** New Hampshire DHHS, Child Care Licensing Unit.  
**URLs:** https://new-hampshire.my.site.com/ — **verified 200** (Salesforce; NH Child Care Search).  
**Published as:** searchable web. Compliance reviews for the **previous 3 years**. “Greater risk” rules flagged.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** Salesforce.

### New Jersey — 4

**Agency:** New Jersey DCF, Office of Licensing.  
**URLs:** Licensed Child Care Center Explorer https://childcareexplorer.njccis.com/portal/ — **verified 200**. https://www.childcarenj.gov/ProviderSearch — **403** here.  
**Published as:** searchable web. Explorer is licensed **centers**. Family homes are monitored by county CCR&Rs.  
**Inspection detail:** yes for licensed centers.  
**Updates:** childcarenj.gov says “real-time results.”  
**Terms:** WAF on childcarenj.gov from this environment.

### New Mexico — 4

**Agency:** New Mexico Early Childhood Education and Care Department.  
**URLs:** https://childcare.ececd.nm.gov/search — **verified 200**. Inspection surveys are a separate ECECD survey page (3 years); older surveys need a public-records request.  
**Published as:** searchable web (finder) plus a separate survey search.  
**Inspection detail:** yes on the survey page.  
**Updates:** unknown.  
**Terms:** none found.

### New York (state) — 2

**Agency:** NYS Office of Children and Family Services, Division of Child Care Services.  
**URLs:** Open data https://data.ny.gov/d/cb42-qumz — **verified 200**. SODA https://data.ny.gov/resource/cb42-qumz.json — **verified 200**. Metadata **Posting Frequency: Daily**. Time period: “Current and violation history for the prior 2 years.” OCFS search https://ocfs.ny.gov/programs/childcare/looking/ccfs-search.php — **could not verify** (connection closed).  
**Published as:** daily Socrata **facility list**. The “Program Profile” column is a URL (`https://hs.ocfs.ny.gov/DCFS/Search/GetProgramInfo/{facility_id}`), described as “Overview information of the program and violation history.” There is **no** deficiency table like Texas `tqgd-mf4x`. Disclaimers: **no NYC day care centers**; inspection rows in the public file “reflect only inspections … where violations were cited.”  
**Inspection detail:** on the OCFS profile, not as SODA rows. OCFS also says a four-year compliance history is on its website.  
**Updates:** daily (stated). Rows updated 9 Dec 2026 05:12 UTC.  
**Terms:** data.ny.gov `robots.txt` crawl-delay 1. No license object on the view JSON (unlike Texas CC0). ocfs.ny.gov robots disallows `/search/` and `/preview/`.

### New York City (needed for a complete NY) — 2 for the program list; 4 for live inspections

**Agency:** NYC Department of Health and Mental Hygiene.  
**URLs:** Child Care Connect https://a816-healthpsi.nyc.gov/ChildCare/search.action.do — **could not verify** (TLS/EOF). DOHMH page https://www.nyc.gov/site/doh/services/child-care.page — **verified 200**. Active programs https://data.cityofnewyork.us/d/gy3q-4tzp — **verified 200**, public domain, metadata **Update Frequency: Daily** (rows 9 Dec 2026). Historical inspections https://data.cityofnewyork.us/d/dsg6-ifza — **verified 200**, last rows **26 Apr 2023**. Agency reply on NYC Open Data (closed 16 Nov 2026): the inspections dataset is historical because of an upgrade “that will be completed by 2028”; use Child Care Connect for current inspections.  
**Published as:** daily program list; live inspections only on Child Care Connect.  
**Inspection detail:** Connect yes; open-data inspections stale.  
**Updates:** programs daily; inspections dump not current.  
**Terms:** Open Data FAQ says no restrictions on Open Data. nyc.gov pages reserve rights. Do not scrape Connect without written permission.

### North Carolina — 4

**Agency:** NCDHHS, Division of Child Development and Early Education.  
**URLs:** https://ncchildcare.ncdhhs.gov/childcaresearch — **verified 200**.  
**Published as:** searchable web. Visit history for the **last three years**. Visit Summary from the search.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

### North Dakota — 4

**Agency:** North Dakota Health and Human Services, Early Childhood Licensing.  
**URLs:** https://search.ec.hhs.nd.gov/ — **verified 200**.  
**Published as:** searchable web. Childcare Licensing Report: monitoring visits and correction orders from the **past 3 years**. Specialists visit at least twice a year (agency).  
**Inspection detail:** yes, on the report.  
**Updates:** unknown.  
**Terms:** none found.

### Ohio — 3

**Agency:** Ohio Department of Children and Youth.  
**URLs:** https://childcaresearch.ohio.gov/ — **verified 200**. Legacy https://www.odjfs.state.oh.us/cdc/query.asp redirected here (**200**). That page still advertises “A comma-delimited (CSV) file listing all current programs.”  
**Published as:** searchable web plus a current-programs CSV (license status, Step Up To Quality, inspection results as PDFs). Risk level (serious / moderate / low) is inside the PDF, not the listing.  
**Inspection detail:** yes, PDFs.  
**Updates:** unknown for inspections. CSV is a point-in-time dump of current programs.  
**Terms:** none found. Exact CSV file URL was not captured (page offers it).

### Oklahoma — 4

**Agency:** Oklahoma Human Services, Child Care Services.  
**URLs:** https://ccl.dhs.ok.gov/ — **verified 200**. https://childcarefind.okdhs.org/providers — **verified 200**.  
**Published as:** Child Care Locator. Monitoring visits in the **past 3 years**. Only substantiated complaints. “Numerous, repeated or serious noncompliance” flagged.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

### Oregon — 4

**Agency:** Oregon Department of Early Learning and Care, Child Care Licensing Division.  
**URLs:** Safety explainer https://www.oregon.gov/delc/families/pages/child-care-safety.aspx — **verified 200**. Finder https://findchildcareoregon.org/ — **verified 200**.  
**Published as:** Child Care Safety Portal inside Find Child Care Oregon. **“Updates are now made daily”** (DELC, as of Feb 2024). Valid findings **five years**; unable-to-substantiate **two years**.  
**Inspection detail:** yes (valid findings, enforcement, injuries/deaths).  
**Updates:** daily (stated).  
**Terms:** none found on the safety page.

### Pennsylvania — 2 for the monthly roster; 3 if you need inspection text

**Agency:** Pennsylvania Department of Human Services, OCDEL, Bureau of Certification Services.  
**URLs:** Monthly roster https://data.pa.gov/d/ajn5-kaxt — **verified 200**. CSV download works. Family search https://www.findchildcare.pa.gov/ — **verified via page fetch** (Python TLS failed; WebFetch 200). COMPASS home https://www.compass.dhs.pa.gov/ — **verified 200**. Old host https://www.compass.state.pa.us/compass.web/providersearch/Home — **200** but is a **redirect interstitial** to compass.dhs.pa.gov.  
**Published as:** Socrata monthly list of open certified facilities (license, capacity, STAR, **Negative Sanctions** flag — not violation rows). Metadata **Update Frequency: Monthly**. Disclaimer: “not representing that this information is current or accurate beyond the day it was posted.” Last rows 19 Nov 2026. Inspection history, verified complaints, and correction plans are on findchildcare.pa.gov / COMPASS. License on the open dataset: Public Domain U.S. Government.  
**Inspection detail:** on COMPASS, not in the CSV.  
**Updates:** roster monthly (stated). COMPASS cadence unknown.  
**Terms:** open data is public domain. COMPASS is a logged government app; treat scraping as restricted until counsel reads the terms.

### Rhode Island — 4 (not verified this run)

**Agency:** Rhode Island DHS, Child Care Licensing Unit.  
**URLs:** https://earlylearningprograms.dhs.ri.gov/ — **could not verify** (TLS). dhs.ri.gov pages **403**. AmeriCorps (May 2026) and ChildCare.gov still list that search. DHS says each licensed provider’s annual monitoring report is posted there.  
**Published as:** searchable web (unverified today).  
**Inspection detail:** claimed yes.  
**Updates:** unknown.  
**Terms:** unknown.

### South Carolina — 4

**Agency:** South Carolina DSS, Division of Early Care and Education.  
**URLs:** https://scchildcare.org/search/ — **verified 200**.  
**Published as:** searchable web. Deficiencies online **36 months**, High / Medium / Low. Full reports are scanned PDF checklists.  
**Inspection detail:** category + severity; inspector words in the PDF.  
**Updates:** unknown.  
**Terms:** none found.

### South Dakota — 4

**Agency:** South Dakota DSS, Office of Licensing and Accreditation.  
**URLs:** https://olapublic.sd.gov/ — **verified 200**.  
**Published as:** searchable web. **Three years** of inspections, compliance plans, corrective action plans. PDFs.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

### Tennessee — 4

**Agency:** Tennessee DHS, Child Care Services (TDOE licenses school-run programs).  
**URLs:** https://www.tn.gov/humanservices/for-families/child-care-services/find-child-care.html — **verified 200**. https://onedhs.tn.gov/ — **verified 200**. Locator Map is linked from the DHS page.  
**Published as:** Child Care Locator Map. Visits with cited rules. Continuous licenses get four monitoring visits a year (DHS).  
**Inspection detail:** yes on visit pages.  
**Updates:** unknown. DHS also publishes a provider Excel list (not opened here).  
**Terms:** none found.

### Texas — 1

**Agency:** Texas Health and Human Services Commission, Child Care Regulation.  
**URLs:** see “How Texas works today.” Search portal **verified 200**. All three SODA datasets **verified 200**.  
**Published as:** daily Socrata (CC0) plus HHSC search.  
**Inspection detail:** yes, with `standard_risk_level`, narrative, `corrected_date`, `date_correction_verified`.  
**Updates:** daily (stated; timestamps 9 Dec 2026).  
**Terms:** CC0. Crawl-delay 1.

### Utah — 4

**Agency:** Utah DHHS, Division of Licensing and Background Checks, Office of Licensing.  
**URLs:** Care About Childcare https://jobs.utah.gov/occ/cac/search — **verified 200** (links to the licensing record). dlbc.utah.gov pages **403** here. Citations, substantiated complaints, and penalties posted **at least 36 months** (Utah rule, quoted by consumer sites). Severity: Extreme / High / Moderate / Low.  
**Published as:** searchable web + referral search.  
**Inspection detail:** yes on the licensing record.  
**Updates:** unknown.  
**Terms:** WAF on dlbc.utah.gov.

### Vermont — 4

**Agency:** Vermont DCF, Child Development Division.  
**URLs:** https://dcf.vermont.gov/cdd/families/find-care — **verified 200**. Bright Futures https://www.brightfutures.dcf.state.vt.us/ — **verified 200**.  
**Published as:** Bright Futures searchable directory with regulatory history. Help page: all currently licensed providers, contact info, regulatory history.  
**Inspection detail:** yes (site-visit dates and observations).  
**Updates:** “up-to-date” — no cadence.  
**Terms:** none found.

### Virginia — 4

**Agency:** Virginia Department of Education, Office of Child Care Health and Safety.  
**URLs:** https://www.dss.virginia.gov/facility/child_care.cgi — **verified 200**. Search https://www.dss.virginia.gov/facility/search/cc.cgi — **could not verify** (TLS). https://www.childcare.virginia.gov/find-care — **403**. VDOE says the tool covers licensed and religiously exempt centers, homes, certified pre-schools; inspection dates, reports, and plans of correction. Online compliance history after **1 July 2003**. Inspects licensed programs twice a year unannounced (VDOE).  
**Published as:** searchable web. data.virginia.gov “Inspections and Citations” JSON (updated 25 July 2026) was **not confirmed** as child-care (could be a broader DSS extract).  
**Inspection detail:** yes on the official search.  
**Updates:** unknown.  
**Terms:** WAF on childcare.virginia.gov.

### Washington — 2 for licenses; 4 for inspections

**Agency:** Washington State Department of Children, Youth, and Families.  
**URLs:** Explainer https://dcyf.wa.gov/services/earlylearning-childcare/child-care-check — **verified 200**. Open data https://data.wa.gov/d/was8-3ni8 — **verified 200**. CSV download works. Child Care Check https://www.findchildcarewa.org/ — **could not verify** (TLS).  
**Published as:** monthly Socrata of **active** center and school-age licenses (no violation columns). Metadata **Posting Frequency: Monthly**. Rows 7 Dec 2026. No license object on the view JSON. Inspections and valid complaints for **the last three years** are on Child Care Check. DCYF says it makes “no warranties… as to the accuracy or completeness.”  
**Inspection detail:** on Child Care Check (rules, risk level, observation) — not in the CSV. Family homes may be thinner on republished sites.  
**Updates:** licenses monthly (stated). Check cadence unknown.  
**Terms:** open dataset unlabeled. Check is a DCYF service page.

### West Virginia — 4 (old URL dead)

**Agency:** West Virginia Department of Human Services, Bureau for Family Assistance, Early Care and Education.  
**URLs:** https://bfa.wv.gov/ — **verified 200**. https://dhhr.wv.gov/bfa/ece/pages/providersearch.aspx — **404**.  
**Published as:** provider search (current path not confirmed). Consumer writeups say only corrective action plans are online.  
**Inspection detail:** limited.  
**Updates:** unknown.  
**Terms:** unknown.

### Wisconsin — 4 (home URL 500 this run)

**Agency:** Wisconsin DCF, Bureau of Early Care Regulation.  
**URLs:** https://childcarefinder.wisconsin.gov/ — **500** this run. SearchResults also **500**. Indexed content of `/SearchResults` describes regulation history and recent violations, **Violations in Last 2 Years**, plus YoungStar.  
**Published as:** Child Care Finder searchable web. Closed/revoked programs are omitted.  
**Inspection detail:** yes when the site is up.  
**Updates:** unknown.  
**Terms:** unknown. Treat as fragile until a 200 is confirmed.

### Wyoming — 4

**Agency:** Wyoming Department of Family Services, Child Care Licensing.  
**URLs:** https://findchildcarewy.org/maps/ — **verified 200**.  
**Published as:** map/search. Listings expose Violations / Visits / External inspections.  
**Inspection detail:** yes.  
**Updates:** unknown.  
**Terms:** none found.

---

## Ranked easiest-first

Only states where this run actually opened an API or a bulk file sit in 1–2. Everything else is a website.

| Rank | State | Score | Why |
| --- | --- | --- | --- |
| 1 | Texas | 1 | Daily CC0 SODA: operations + visits + deficiency rows with risk and correction dates. Already in production. |
| 2 | Connecticut | 1 | Daily public-domain SODA: programs, inspections, violations, investigations. |
| 3 | New York (state) | 2 | Daily facility SODA. Violations are on OCFS profiles, not a second table. No NYC centers. |
| 4 | Colorado | 2 | Monthly license SODA (ODC-PDDL). Inspections stay on Colorado Shines. |
| 5 | Washington | 2 | Monthly license SODA. Inspections on Child Care Check. |
| 6 | Pennsylvania | 2 | Monthly public-domain roster (sanctions flag only). Inspection text on COMPASS / findchildcare.pa.gov. |
| 7 | New York City | 2 | Daily public-domain program list. Live inspections not in open data (dump frozen Apr 2023). |
| 8 | California (CSVs) | 3 | CC-BY license CSVs, irregular. Inspections only on CCLD search. |
| 9 | Massachusetts | 3 | Monthly licensed-program lists. Visit reports on the EEC search. |
| 10 | Ohio | 3 | Current-programs CSV + PDF inspections. |
| 11 | Michigan | 3 | ArcGIS locations + CCHIRP PDFs. |
| 12 | Nebraska | 3 | Weekly roster / NebraskaMAP + reCAPTCHA LIS for inspections. |
| 13–49 | Most other states | 4 | Official parent search with HTML and/or PDF reports. Doable, fragile, legal review required. Oregon is the one scrape-class portal that **says** it updates daily. Illinois states a 48–72 hour posting lag. |
| 50 | Kansas | 4–5 | Official OIDS URLs 500/403 this run. |
| 51 | West Virginia | 4–5 | Old search 404; current inspection URL not confirmed. |
| 52 | Wisconsin | 4 | Finder 500 this run; documented when healthy. |
| 53 | Rhode Island | 4 | TLS/403; not verified today. |

“Easiest” is not “biggest.” Connecticut is easy and small. California is huge and a scrape.

## The 10 biggest states (children under 5)

Counts are ACS 2020–2024 five-year estimates (Census B01001), from americanpublicdata.com, fetched 9 Dec 2026.

| Rank | State | Children under 5 | Data difficulty | Fit for an early national launch |
| --- | --- | --- | --- | --- |
| 1 | California | 2,165,923 | 3/4 | Largest market. License CSVs exist. Inspection/Type A–B history is the CCLD search (this run could not open that host). |
| 2 | Texas | 1,935,208 | 1 | Already shipped. Keep as the reference adapter. |
| 3 | Florida | 1,126,349 | 4 | CARES search + Class I/II/III PDFs. No API. Four counties license locally. |
| 4 | New York | 1,079,954 | 2 + NYC 4 | State SODA is real. NYC centers are a second regulator with a stale inspection dump. |
| 5 | Illinois | 691,211 | 4 | Sunshine works. 48–72 hour lag stated. No bulk violation API. |
| 6 | Pennsylvania | 677,846 | 2/3 | Monthly roster is easy. Inspection narratives need COMPASS. |
| 7 | Ohio | 669,543 | 3 | CSV of current programs. Risk levels live in PDFs. |
| 8 | Georgia | 636,230 | 4 | DECAL FAST. Reports in 10 business days, four years online. |
| 9 | North Carolina | 602,983 | 4 | DCDEE facility search, three-year visits. |
| 10 | Michigan | 541,326 | 3/4 | CCHIRP + ArcGIS. Inspections are PDFs. Statute requires 3 years online. |

New Jersey (527,188) is next. Skip it until the Explorer’s terms are reviewed.

## Recommended first wave

**Texas + Connecticut + New York State + Pennsylvania.** Four states, not five. Stretch only if the NY adapter is cheap: **Washington** as a fifth, for the monthly license file and DCYF’s three-year Check portal.

**Why these, and not California or Florida.**

1. **Texas.** Already live. Daily CC0 API with the fields the grade needs (risk, dates, correction). Proves the schema. Do not rebuild it; wrap it as the first adapter and **start storing a daily snapshot** (the site does not do that today).
2. **Connecticut.** Only other daily open-data stack with programs + inspections + violations. Public domain. Small enough to finish the national schema without a scrape. Good MCP demo: an assistant can query a second state with the same tools. Population is small (~182k under 5); that is the point — low political and engineering risk.
3. **New York State.** Fourth-largest child population. Daily facility API. Honest product limits: no NYC centers until DOHMH’s inspection feed is current or they allow a polite read of Child Care Connect; violation text is on OCFS profiles, not SODA rows; only cited inspections appear in the public history.
4. **Pennsylvania.** Sixth-largest child population. Monthly public-domain roster for search/map. COMPASS / findchildcare.pa.gov has the inspection and complaint text parents actually read. This is the first **scrape-class** adapter, chosen because the license file is clean and the parent tool is the official one DHS names.

**Not in wave one:** California (host closed from here; inspections not in the CSVs), Florida (PDF CARES, local counties), Illinois (Sunshine scrape), Ohio (PDF risk levels). They are wave two after legal review and one working scrape pipeline.

**Product rule for wave one:** show **state-native** words (HHSC High, CT statute text, NY cited-violation, PA COMPASS finding). Do not stamp a Texas A–F on Connecticut or New York.

---

## Architecture sketch

### What has to leave GitHub Pages

Today every search hits Texas SODA from the user’s browser. That cannot support:

- a daily **diff** (new deficiency, newly closed finding, license status change)
- email alerts
- an MCP server with a stable schema
- 50 adapters and retries
- hiding a Google key (it is currently in `google-place.js`)

Keep GitHub Pages (or Cloudflare Pages) as the **front end**. Move data, jobs, MCP, and mail to a small backend.

### Per-state adapter → one schema

One folder per state, one function: `pull(state) -> NormalizedBatch`.

```
Facility     id, state, source_id, name, type, address, city, zip, lat, lng,
             status, capacity, ages, source_url, pulled_at
License      facility_id, number, issued, expires, conditions
Inspection   id, facility_id, date, type, violation_found, source_url, raw
Violation    id, inspection_id, facility_id, date, severity_native,
             severity_normalized (nullable), rule, narrative,
             corrected, corrected_date, verified_date, source_url, raw
```

`severity_normalized` is optional and **state-tagged**. Never mix TX High with FL Class I in one letter grade. Store `raw` JSON so a parser bug is recoverable.

Texas adapter: SODA `$limit` pages of the three datasets, join on `operation_id` / `activity_id` (the site already does this).  
Connecticut adapter: four SODA views, join on `licensenumber` / `caseidnt` / `caseactionidnt`.  
New York adapter: SODA facilities + fetch OCFS profile if counsel allows; until then, ship license search only and link out.  
Pennsylvania adapter: monthly CSV for the directory; COMPASS only after TOS review.

### Daily refresh, diff, new violations

**Where it runs:** a scheduled job (Cloudflare Cron, GitHub Actions, or Railway cron). Nightly is enough. Texas and Connecticut already update daily; hitting them once after 12:00 UTC is fine (TX rows landed ~10:00 UTC on 9 Dec 2026).

**What it does:**

1. Pull each adapter.  
2. Write a dated dump (R2 or S3).  
3. Upsert into the live DB.  
4. Diff on stable keys (`state + source_id + violation_id`).  
5. Emit events: `new_violation`, `violation_corrected`, `license_status_changed`, `new_inspection`.  
6. Those events fan out to email and, later, MCP/bot subscribers.

**Cost:** Texas + CT + NY facility tables are small (TX operations ~15k rows; CT and NY are similar order). Bandwidth is pennies. The bill is compute + DB, not the APIs. SODA is free; respect crawl-delay 1. Do not parallel-hammer search portals.

**GitHub Actions** can refresh JSON for a static site, but it cannot send mail or host MCP well. Use Actions only as a backup dump.

### Storage and host (cheapest sane)

| Piece | Recommendation | Why |
| --- | --- | --- |
| Live query DB | **Cloudflare D1** or **Supabase Postgres** | D1 is cheapest if the API is Workers. Supabase if you want SQL + auth UI sooner. |
| Raw dumps | Cloudflare R2 or S3 | Replay a bad parse. |
| App / MCP / cron | **Cloudflare Workers** + Cron | No idle VM. Fine for SODA pulls and JSON APIs. |
| If you outgrow Workers | Railway or Fly.io, one small container | Easier long scrapes and PDFs. |

Skip a always-on App Platform box until a scrape state (PA/CA/FL) needs a headless browser.

Rough monthly burn at wave-one scale: **$0–25** on Workers+D1+R2+Resend, or **~$10–30** on Supabase free/pro + a tiny Railway box. Not a hosting problem.

### MCP server

Tools (start with three, as requested):

- `search_facilities` — name / city / ZIP / state  
- `get_facility_record` — license + inspections + violations + official URL  
- `list_recent_violations` — state, since_date, optional severity_native  

Host on the same Worker as the public API (`/mcp`). Auth: a hashed API key per assistant vendor. Rate-limit anonymous. Log tool calls, not child names beyond what the state already posted. Home-based providers: follow NY’s address-omitted rule and do not invent extra privacy.

Bonus later: `subscribe_facility` that writes the same table as email (MCP/bot alerts).

Effort: small if the normalized schema exists. Do not point Claude at live SODA with Texas field names.

### Email alerts (first)

- Subscribe per facility (not per ZIP at first).  
- Double opt-in.  
- One-click unsubscribe (CAN-SPAM / CASL).  
- Provider: **Resend** (simple, cheap, good DX).  
- Trigger: daily diff `new_violation` / `license_status_changed`.  
- Body: date, state-native severity, one-line finding, link to **your** facility page and the **official** record. No new grade in the email until the state math is documented.  
- Do not email on every Texas SODA rewrite of the same row; hash the business fields.

### Rough effort (engineering, not calendar)

| Piece | Size | Notes |
| --- | --- | --- |
| Normalized schema + store + Texas snapshot job | Small | Wrap what `index.html` already queries. |
| Connecticut adapter | Small | Four SODA views, join keys are in the column lists above. |
| New York facility adapter | Small | SODA only. |
| New York violation text | Medium | OCFS profile fetch; robots and TOS first. NYC is a separate project. |
| Pennsylvania roster | Small | Monthly CSV. |
| Pennsylvania COMPASS inspections | Medium–large | Scrape; WAF; legal review. |
| Front end: state picker + “not a Texas grade” copy | Small | |
| MCP three tools + API keys | Small–medium | |
| Email double opt-in + Resend + diff | Medium | |
| California / Florida scrape + PDFs | Large | Wave two. |
| Cross-state letter grade | Do not schedule | Research project, not a sprint. |

Wave one (TX snapshot + CT + NY licenses + PA roster + MCP + email on TX/CT diffs) is a **backend + two clean adapters + one roster**, not a 50-state crawl.

### Open risks

**Data licensing.** Texas is CC0. Connecticut is public domain. Pennsylvania’s roster is public domain; COMPASS is not that dataset. New York’s view JSON has no license object. Washington’s view JSON has no license object. California CSVs are CC-BY. Many parent portals say “all rights reserved” or sit behind Salesforce/WAF. **Do not scrape those in production until someone reads the terms.** Federal CCDBG rules (45 CFR §98.33) require a consumer website; they do not grant a bulk-redistribution license.

**Scraping fragility.** FL CARES, IL Sunshine, CA CCLD, MI CCHIRP, GA DECAL are SPAs or PDFs. WI and KS failed this run. One CSS change breaks an adapter. Budget a canary, not heroics.

**Grade comparability.** Texas High ≠ Florida Class I ≠ California Type A ≠ South Carolina High ≠ Utah Extreme. New York and Connecticut public tables do not even carry a risk level. Illinois uses status codes. Ohio hides risk in the PDF. If you stamp A–F nationwide, parents will think a Connecticut A means the same as a Texas A. It will not. Wave one should show **the state’s own words** and keep the letter on Texas only (or behind a “Texas method” toggle).

**NYC hole.** A “New York” launch that omits city centers will look broken in the densest market. Say it on the NY landing page.

**Home addresses.** NY omits some home addresses by law. Other states still list them. Decide a national privacy rule before MCP goes public.

**Correction dates.** The Texas F-gate depends on two empty correction fields. Connecticut and New York may not have that. Do not force the F rule on them.

**Live vs snapshot.** If the UI keeps hitting Texas SODA live while alerts use yesterday’s snapshot, a parent will see a mismatch. After wave one, the UI should read **your** DB for every state, including Texas, and still link to HHSC.

## Sources (opened or fetched this run)

- This repo: `index.html`, `facility.html`, `about.html`, `grade.js`  
- Texas SODA view JSON and resource APIs (`bc5r-88dy`, `m5q4-3y3d`, `tqgd-mf4x`)  
- data.ct.gov view JSON (`h8mr-dn95`, `6rnk-h6iy`, `ccit-2ev8`, `tett-bw6q`)  
- data.ny.gov view JSON (`cb42-qumz`); NYC Open Data `gy3q-4tzp`, `dsg6-ifza`  
- data.colorado.gov `a9rr-k8mu`; data.wa.gov `was8-3ni8`; data.pa.gov `ajn5-kaxt`  
- data.ca.gov Community Care Licensing Facilities  
- data.texas.gov / data.ny.gov / data.ct.gov `robots.txt`  
- Agency pages listed in the inventory (HTTP status as noted)  
- ACS 2020–2024 under-5 counts: https://americanpublicdata.com/indicators/young-children/  
- 45 CFR §98.33 / §98.42 (federal consumer-website and inspection posting rules)  
- ChildCare.gov state resource pages; AmeriCorps provider-directory PDF (May 2026) for corroborating official search URLs only  

Third-party republishers (CheckedCare, DaycareRecord, DaycareLens) were used as **leads**, not as facts, except where an official page was then opened.
