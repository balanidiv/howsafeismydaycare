# HowSafe

- The Texas website and alert worker live in `server/`. The root HTML files are the older static lookup.
- Run `node test/grade.test.js` from the root. In `server/` run `npm ci`, `npm run build` and `npm test`. Set TEST_DATABASE_URL only to a disposable PostgreSQL database and report any skips.
- Preview fictional records with `cd server && npm run preview -- 3000` on a free port. After UI changes, run `npm run preview:export` in `server/` to refresh the standalone demo.
- Keep the Texas rubric in `server/src/rubric.ts` consistent with the public guide. Alerts are email only. One daycare is free, four additional daycares cost $10 per month.
