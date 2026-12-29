# HowSafe Texas

[Try the fictional prototype](https://balanidiv.github.io/howsafeismydaycare/server/demo/) or read the [feature list](FEATURES.md). The demo runs in one browser tab. Reload to start over. No login, card, or email is required.

The [Texas server](server/README.md) contains the public directory, grades, scheduled imports, read-only MCP tools and [optional accounts and email subscriptions](server/ALERTS.md). The root static site is a separate, older lookup with a different grading model.

## Preview in a cloud task

From the checkout, run the following with Node 22. Use a free port if another preview is running.

```sh
cd server
npm ci
npm run preview -- 3000
```

Open port 3000. Select Acorn & Finch Preschool, set up alerts, continue with the demo parent and follow the daycare. Simulate a new violation and open the record from the email. To test billing, upgrade in the demo, search Austin, and follow four more daycares.

Run `npm run preview:export` to regenerate `server/demo/index.html`. It shares the display and grading code with the server. The demo router has no database, real subscriber sessions or third-party integrations. A server build and integration tests are separate checks.
