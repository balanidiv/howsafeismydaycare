# Safe Daycares features

## Public directory

- Search from the homepage or choose Austin, Dallas, Houston or San Antonio. The directory and daycare records share the Ink design, Allo typeface and grade seals. A record with too little evidence shows a dash in place of a grade.
- Select the Safe Daycares house on the U.S. map to explore Texas. Use the zoom buttons, scroll wheel or pinch gesture to zoom. Swipe past the overview on a phone, then drag to pan once zoomed in. Select a cluster to see nearby providers. Select a daycare to see its record. Home-based care and centers without reliable site matches use ZIP or city areas. Providers without a published location remain accessible in a separate list.
- Browse Texas providers without signing in. Search by daycare name, city, ZIP, operation number or ID. For two-part Texas operation numbers, enter the first number or both parts with a hyphen. Return to the same search and page. Austin is the default.
- View licensed centers, licensed and registered homes and listed family homes. See operating status, temporary closures, location, capacity, ages, schedule, corrective and adverse actions and the link to Texas HHSC. Archived records retain the last known information.
- The daycare page uses Allo and a clickable grade stamp. Select a date or switch to a list to see the last 730 days. Reports and assessments are labeled separately from inspections. Full history includes older activities and findings without a valid date.
- Open Google Maps by daycare name and address. When enabled, the record shows fractional stars and the overall count for a matched Google Place. The same average can supply the Google reviews portion of the grade. The fictional demo lets you change the rating and count.
- See risk levels, standards and findings. Correction at inspection, correction dates and state verification are separate. The record flags missing evidence, pending results, severe findings and inconsistent dates.
- Browse on mobile or desktop with keyboard navigation, a skip link for the map, visible focus indicators and reduced motion support.

## Grades

- Every record has a letter. The public guide and expandable score table explain the last 730 days, grade thresholds, limits and adjusted weights. Grades are independent of HHSC and cannot predict safety.
- The usual weights are inspections 25%, violation frequency 20%, severity 35%, Google reviews 15% and public Reddit comments 5%. Missing sources are excluded. A C with no score is a placeholder.
- Google reviews use the location’s overall rating once at least three ratings are available. This includes ratings without written feedback. Texas records and approved public Reddit comments use the last 730 days. See [data and scoring](server/README.md#community-evidence) for access, cost controls and matching. No live ratings or Reddit feed is enabled by default.

## Accounts and free alerts

- Browse publicly. Sign in through Google with Clerk for alerts. The verified primary email must match the verified Google address.
- Follow up to five daycares for free. Select **Get free violation alerts**, continue with Google, then choose **Follow**. No payment is needed.
- Follow and remove providers, search inside the dashboard, view recent violations and unsubscribe from all email alerts. Unsubscribing removes the whole list.
- The worker checks for published changes every 15 minutes with a daily full refresh. Email covers newly recorded violations after following. The first import is silent. Publication delays, retries and email quotas can affect timing.
- Support, privacy and terms pages explain Google sign-in, email delivery, removal and how to request help.
- The demo simulates sign-in and email with 16 fictional providers. Simulate a finding to see a recalculated grade and the shared email template. Try all five follows, replace one or unsubscribe.

## Server operations

- PostgreSQL stores the three Texas feeds. Imports check counts and IDs, guard against sudden drops, track changes and publish in a transaction. The worker checks identity and subscriptions before sending and uses retry keys.
- Health, statewide freshness and scheduled email checks, sitemaps, structured data and read-only MCP tools support lookup, facility details and recent violations.
- Production uses Google sign-in through Clerk, Resend emails and a scheduled worker. See [setup and verification](server/ALERTS.md). Text alerts, other states, PDF extraction and GPS radius search are outside this release.
