import { alertHealth } from "./alertHealth.js";
import { checkOperations } from "./operations.js";
import { registerResend } from "./resendEvents.js";
import { policyPaths, renderPolicy } from "./policies.js";
import { directoryPins } from "./mapData.js";
import { fileURLToPath } from "node:url";
import {
  registerAlerts,
  registerHooks,
  type AlertDeps,
} from "./alertRoutes.js";
import express from "express";
import type pg from "pg";
import { canonicalRedirect } from "./canonical.js";
import {
  assertAlertSecrets,
  MCP_RATE_MAX,
  MCP_RATE_WINDOW_MS,
  port,
} from "./config.js";
import { closePool, getPool } from "./db.js";
import { migrate } from "./migrate.js";
import { asyncHandler, errorMiddleware } from "./http.js";
import { handleMcpPost } from "./mcp.js";
import { escapeHtml, layout, llmsTxt, robotsTxt } from "./html.js";
import {
  renderAbout,
  renderFacilityPage,
  renderHome,
  renderSimple,
} from "./pages.js";
import { registerDaycareAssets } from "./daycareAssets.js";
import { registerNearby } from "./nearby.js";
import { registerReports } from "./recordReports.js";
import { comparisonIds, renderCompare } from "./parentTools.js";
import { googleRatings } from "./googleRatings.js";
import { directoryQuery, directorySuffix } from "./directoryQuery.js";
import { directorySearch } from "./directorySearch.js";
import { applicationStyles } from "./paths.js";
import {
  getFacilityById,
  getFacilityByNumber,
  resolveFacilityNumber,
  listFacilityNumbers,
  listInspections,
  listInspectionsForOps,
  listViolations,
  listViolationsForOps,
} from "./queries.js";
import { clientIp, createRateLimiter } from "./rateLimit.js";
import { buildSitemapIndex } from "./sitemap.js";
import {
  unsubscribeByToken,
} from "./alerts.js";

export function createApp(
  env: NodeJS.ProcessEnv = process.env,
  deps: AlertDeps & { db?: pg.Pool; placesFetch?: typeof fetch; addressFetch?: typeof fetch } = {}
) {
  assertAlertSecrets(env);
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  const db = () => deps.db || getPool(env);
  const ratingFor = googleRatings(env, deps.placesFetch);
  app.use(canonicalRedirect(env));
  registerHooks(app, { env, db, deps });
  registerResend(app, env, db);
  app.use(["/nearby/address", "/report"], express.json({ limit: "2kb" }));
  app.use("/report", express.urlencoded({ extended: false, limit: "2kb", parameterLimit: 4 }));
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));

  const limiter = createRateLimiter({ windowMs: MCP_RATE_WINDOW_MS, max: MCP_RATE_MAX });
  registerAlerts(app, { env, db, deps });
  app.get(
    "/health",
    asyncHandler(async (_req, res) => {
      try {
        await db().query("SELECT 1");
        res.json({ ok: true, db: true });
      } catch {
        res.status(503).json({ ok: false, db: false });
      }
    })
  );

  app.get("/ready/alerts", asyncHandler(async (_req, res) => {
    const status = await alertHealth(db(), env);
    res.status(status.ready ? 200 : 503).set("Cache-Control", "no-store").json(status);
  }));

  // Keep /health for container boot. /ready measures actual statewide data freshness.
  app.get("/ready", asyncHandler(async (_req, res) => {
    const result = await db().query(`SELECT finished_at, facilities_seen, inspections_seen, violations_seen,
      finished_at > now() - interval '36 hours' AS fresh
      FROM refresh_runs WHERE full_snapshot AND status='ok' ORDER BY finished_at DESC LIMIT 1`);
    const snapshot = result.rows[0];
    const ready = Boolean(snapshot?.fresh && snapshot.facilities_seen && snapshot.inspections_seen && snapshot.violations_seen);
    res.status(ready ? 200 : 503).set("Cache-Control", "no-store").json({ ready, snapshot: snapshot ?? null });
  }));

  registerDaycareAssets(app);
  registerNearby(app, env, deps.addressFetch);
  registerReports(app, env, db);
  app.get("/demo", (_req, res) => {
    res.set("X-Robots-Tag", "noindex, nofollow").sendFile(fileURLToPath(new URL("../demo/index.html", import.meta.url)));
  });
  app.get("/compare", asyncHandler(async (req, res) => {
    const ids = comparisonIds(req.query.ids);
    const records = await Promise.all(ids.map(async id => {
      const facility = await getFacilityByNumber(db(), id);
      if (!facility || facility.removed_from_source) return null;
      const [inspections, violations] = await Promise.all([
        listInspections(db(), facility.operation_id),
        listViolations(db(), facility.operation_id),
      ]);
      return { facility, inspections, violations };
    }));
    const rows = records.filter((r): r is NonNullable<typeof r> => r !== null);
    const missing = rows.length !== ids.length || (req.query.ids !== undefined && !ids.length);
    res.set("Cache-Control", "private, no-store")
      .status(missing && !rows.length ? 404 : 200).type("html").send(renderCompare(rows, env, missing));
  }));
  const stylesheet = applicationStyles();
  app.get("/styles.css", (_req, res) => {
    res.type("text/css");
    res.send(stylesheet);
  });

  app.get("/robots.txt", (_req, res) => {
    res.type("text/plain").send(robotsTxt(env));
  });

  app.get("/llms.txt", (_req, res) => {
    res.type("text/plain").send(llmsTxt(env));
  });

  app.get(
    "/sitemap.xml",
    asyncHandler(async (_req, res) => {
      const numbers = await listFacilityNumbers(db());
      const built = buildSitemapIndex(numbers, env);
      res.type("application/xml").send(built.index);
    })
  );

  app.get(
    "/sitemaps/tx-:n.xml",
    asyncHandler(async (req, res) => {
      const n = Number(req.params.n);
      if (!Number.isInteger(n) || n < 0) {
        res.status(404).send("not found");
        return;
      }
      const numbers = await listFacilityNumbers(db());
      const built = buildSitemapIndex(numbers, env);
      if (n >= built.chunks.length) {
        res.status(404).send("not found");
        return;
      }
      res.type("application/xml").send(built.chunks[n]);
    })
  );

  app.get("/directory-map.js", (_req, res) => {
    res.sendFile(fileURLToPath(new URL("../dist/directory-map.js", import.meta.url)));
  });
  let cached: { until: number; json: string } | undefined;
  app.get("/map.json", asyncHandler(async (_req, res) => {
    if (!cached || cached.until <= Date.now()) {
      cached = { until: Date.now() + 300_000, json: JSON.stringify(await directoryPins(db())) };
    }
    res.set("Cache-Control", "public, max-age=300").type("json").send(cached.json);
  }));

  for (const path of policyPaths) {
    app.get(path, (_req, res) => res.type("html").send(renderPolicy(path, env)));
  }

  app.get("/about", (_req, res) => {
    res.type("html").send(renderAbout(env));
  });

  const searchDirectory = directorySearch();
  app.get(
    "/",
    asyncHandler(async (req, res) => {
      const query = directoryQuery(req.query);
      if (query.near || query.q) res.set("Cache-Control", "private, no-store");
      const pageSize = 40;
      const offset = (query.page - 1) * pageSize;
      // Fetch one extra result without loading its inspection history.
      const { matches, error } = await searchDirectory(db(), query, offset, pageSize + 1);
      const rows = matches.slice(0, pageSize);
      const ids = rows.map((r) => r.facility.operation_id);
      const [inspections, violations] = await Promise.all([
        listInspectionsForOps(db(), ids),
        listViolationsForOps(db(), ids),
      ]);
      const inspBy = groupByOp(inspections);
      const violBy = groupByOp(violations);
      res.type("html").send(
        renderHome({
          ...query,
          nearbyLookup: true,
          error,
          offset,
          hasNext: matches.length > pageSize,
          env,
          rows: rows.map(({ facility, miles, precision }) => ({
            facility,
            miles,
            precision,
            gradeOnOpen: ratingFor.canScore(facility),
            inspections: inspBy.get(facility.operation_id) || [],
            violations: violBy.get(facility.operation_id) || [],
          })),
        })
      );
    })
  );

  app.get(
    "/tx/id/:id",
    asyncHandler(async (req, res) => {
      const facility = await getFacilityById(db(), req.params.id);
      if (!facility) {
        res
          .status(404)
          .type("html")
          .send(renderSimple("Not found", "That operation id is not in the Texas snapshot."));
        return;
      }
      res.redirect(301, `/tx/${encodeURIComponent(facility.operation_number)}`);
    })
  );

  app.get(
    "/tx/:operation_number",
    asyncHandler(async (req, res) => {
      const facility = await resolveFacilityNumber(db(), req.params.operation_number);
      if (!facility) {
        res
          .status(404)
          .type("html")
          .send(renderSimple("Not found", "That operation number is not in the Texas snapshot."));
        return;
      }
      if (facility.operation_number !== req.params.operation_number) {
        const suffix = directorySuffix(directoryQuery(req.query));
        res.redirect(302, `/tx/${encodeURIComponent(facility.operation_number)}${suffix}`);
        return;
      }
      // Do not spend Places quota on speculative navigations or link previews.
      const purpose = [req.get("purpose"), req.get("sec-purpose"), req.get("x-moz")].join(" ");
      const isPageView = req.method === "GET" &&
        !/prefetch|prerender/i.test(purpose) &&
        !/bot\b|crawler|spider|facebookexternalhit|preview|slackbot/i.test(req.get("user-agent") || "") &&
        (!req.get("sec-fetch-dest") || req.get("sec-fetch-dest") === "document");
      const [inspections, violations, googleListing] = await Promise.all([
        listInspections(db(), facility.operation_id),
        listViolations(db(), facility.operation_id),
        isPageView ? ratingFor(facility, clientIp(req)) : undefined,
      ]);
      res
        .set("Cache-Control", "private, no-store")
        .type("html")
        .send(
          renderFacilityPage({
            ...directoryQuery(req.query),
            googleListing,
            facility,
            inspections,
            violations,
            env,
          })
        );
    })
  );

  const unsub = asyncHandler(async (req, res) => {
    const token = String(req.query.token || req.body?.token || "");
    const result = await unsubscribeByToken(token, db());
    res
      .type("html")
      .send(
        renderSimple(
          result.ok ? "Unsubscribed" : "Unsubscribe link not found",
          result.ok
            ? "You’re unsubscribed. All daycares were removed from your list."
            : "That unsubscribe token was not recognized."
        )
      );
  });
  app.get("/unsubscribe", (req, res) => {
    res.send(
      layout({
        title: "Stop daycare alerts",
        env,
        body: `<main class="wrap alert-hub">
      <h1>Stop all daycare alerts?</h1><p>This removes every daycare you follow. You can follow a daycare again at any time.</p>
      <form method="post" action="/unsubscribe"><input type="hidden" name="token" value="${escapeHtml(req.query.token)}"><button>Unsubscribe</button></form></main>`,
      })
    );
  });
  app.post("/unsubscribe", unsub);

  app.post(
    "/mcp",
    asyncHandler(async (req, res) => {
      const ip = clientIp(req);
      const limited = limiter.check(ip);
      if (!limited.ok) {
        res.setHeader("Retry-After", String(limited.retryAfterSec));
        res.status(429).json({
          jsonrpc: "2.0",
          error: { code: -32000, message: "Rate limit exceeded" },
          id: null,
        });
        return;
      }
      await handleMcpPost(req, res, db());
    })
  );

  app.get("/mcp", (_req, res) => {
    res
      .status(405)
      .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });
  app.delete("/mcp", (_req, res) => {
    res
      .status(405)
      .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });

  app.use(errorMiddleware);
  return app;
}

function groupByOp<T extends { operation_id: string }>(rows: T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.operation_id) || [];
    list.push(row);
    map.set(row.operation_id, list);
  }
  return map;
}

const invoked = process.argv[1] && /web\.(js|ts)$/.test(process.argv[1].replaceAll("\\", "/"));
if (invoked) {
  migrate()
    .then(() => {
      const app = createApp();
      const p = port();
      const server = app.listen(p, "0.0.0.0", () => {
        console.log(`listening on ${p}`);
      });
      const watchdog = setInterval(() => {
        checkOperations(getPool(), "web", process.env)
          .catch(() => console.error("Could not check scheduled worker status"));
      }, 10 * 60_000).unref();
      const shutdown = () => {
        clearInterval(watchdog);
        server.close(() => {
          closePool().finally(() => process.exit(0));
        });
      };
      process.on("SIGTERM", shutdown);
      process.on("SIGINT", shutdown);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
