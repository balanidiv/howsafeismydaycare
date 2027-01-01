# Safe Daycares

- Cut taglines, helper text and secondary labels. If a screen needs them to make sense, fix the layout.
- Choose changes that improve the user, developer and agent experiences together (UX, DX and AX). Preserve working flows and test them before shipping.
- The Texas website and alert worker live in `server/`. The root HTML files are the older static lookup.
- Run `node test/grade.test.js` from the root. In `server/` run `npm ci`, `npm run build` and `npm test`. Set TEST_DATABASE_URL only to a disposable PostgreSQL database and report any skips.
- Preview fictional records with `cd server && npm run preview -- 3000` on a free port. After UI changes, run `npm run preview:export` in `server/` to refresh the standalone demo.
- Keep the Texas rubric in `server/src/rubric.ts` consistent with the public guide. Alerts are email only. Each verified account can follow up to five daycares for free. Use the same FOLLOW_LIMIT for signup, updates and delivery.
- For sign-in and delivery checks, see `server/ALERTS.md`. Run `npm run check:alerts` in `server/` for a read-only production check.
