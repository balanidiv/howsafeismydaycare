import fs from "node:fs";
import express from "express";
import type pg from "pg";
import { canonicalRedirect } from "./canonical.js";
import {
  alertsConfigured,
  assertAlertSecrets,
  MCP_RATE_MAX,
  MCP_RATE_WINDOW_MS,
  port,
  SUBSCRIBE_IP_MAX,
  SUBSCRIBE_IP_WINDOW_MS,
} from "./config.js";
import { closePool, getPool } from "./db.js";
import { migrate } from "./migrate.js";
import { asyncHandler, errorMiddleware } from "./http.js";
import { handleMcpPost } from "./mcp.js";
import { llmsTxt, robotsTxt } from "./html.js";
import { subscribeNoticeCode } from "./notices.js";
import { renderAbout, renderConfirmPage, renderFacilityPage, renderHome, renderSimple } from "./pages.js";
import { stylesCssPath } from "./paths.js";
import {
  getFacilityById,
  getFacilityByNumber,
  listFacilityNumbers,
  listInspections,
  listInspectionsForOps,
  listViolations,
  listViolationsForOps,
  searchFacilities,
} from "./queries.js";
import { clientIp, createRateLimiter } from "./rateLimit.js";
import { buildSitemapIndex } from "./sitemap.js";
import { confirmSubscribe, lookupPendingConfirm, startSubscribe, unsubscribeByToken } from "./alerts.js";

export function createApp(
  env: NodeJS.ProcessEnv = process.env,
  deps: { db?: pg.Pool } = {}
) {
  assertAlertSecrets(env);
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use(canonicalRedirect(env));

  const db = () => deps.db || getPool(env);
  const limiter = createRateLimiter({ windowMs: MCP_RATE_WINDOW_MS, max: MCP_RATE_MAX });
  const subscribeIp = createRateLimiter({
    windowMs: SUBSCRIBE_IP_WINDOW_MS,
    max: SUBSCRIBE_IP_MAX,
  });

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

  app.get("/styles.css", (_req, res) => {
    res.type("text/css");
    res.send(fs.readFileSync(stylesCssPath(), "utf8"));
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

  app.get("/about", (_req, res) => {
    res.type("html").send(renderAbout());
  });

  app.get(
    "/",
    asyncHandler(async (req, res) => {
      const q = String(req.query.q || "");
      const rows = await searchFacilities(db(), { query: q, limit: 40 });
      const ids = rows.map((r) => r.operation_id);
      const [inspections, violations] = await Promise.all([
        listInspectionsForOps(db(), ids),
        listViolationsForOps(db(), ids),
      ]);
      const inspBy = groupByOp(inspections);
      const violBy = groupByOp(violations);
      res.type("html").send(
        renderHome({
          q,
          env,
          rows: rows.map((facility) => ({
            facility,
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
      const facility = await getFacilityByNumber(db(), req.params.operation_number);
      if (!facility) {
        res
          .status(404)
          .type("html")
          .send(renderSimple("Not found", "That operation number is not in the Texas snapshot."));
        return;
      }
      const [inspections, violations] = await Promise.all([
        listInspections(db(), facility.operation_id),
        listViolations(db(), facility.operation_id),
      ]);
      res.type("html").send(
        renderFacilityPage({
          facility,
          inspections,
          violations,
          notice: String(req.query.notice || ""),
          env,
        })
      );
    })
  );

  app.post(
    "/tx/:operation_number/subscribe",
    asyncHandler(async (req, res) => {
      if (!alertsConfigured(env)) {
        res
          .status(404)
          .type("html")
          .send(renderSimple("Alerts coming soon", "Email alerts are not enabled on this instance."));
        return;
      }
      const ip = clientIp(req);
      const limited = subscribeIp.check(ip);
      if (!limited.ok) {
        res.redirect(
          `/tx/${encodeURIComponent(req.params.operation_number)}?notice=rate_limited`
        );
        return;
      }
      const result = await startSubscribe({
        email: String(req.body.email || ""),
        operationNumber: req.params.operation_number,
        env,
        db: db(),
      });
      const code = result.ok ? "confirm_sent" : subscribeNoticeCode(result.reason);
      res.redirect(`/tx/${encodeURIComponent(req.params.operation_number)}?notice=${encodeURIComponent(code)}`);
    })
  );

  app.get(
    "/confirm",
    asyncHandler(async (req, res) => {
      const token = String(req.query.token || "");
      const pending = await lookupPendingConfirm(token, db());
      res.type("html").send(
        renderConfirmPage({
          token,
          valid: pending.ok,
          operationNumber: pending.operationNumber,
        })
      );
    })
  );

  app.post(
    "/confirm",
    asyncHandler(async (req, res) => {
      const token = String(req.body?.token || req.query.token || "");
      const result = await confirmSubscribe(token, db(), env);
      res.type("html").send(
        renderSimple(
          result.ok ? "Subscription confirmed" : "Could not confirm",
          result.ok
            ? "You will get a digest when this file changes. Grade is ours, not the state's."
            : "That confirmation link is invalid or expired."
        )
      );
    })
  );

  const unsub = asyncHandler(async (req, res) => {
    const token = String(req.query.token || req.body?.token || "");
    const result = await unsubscribeByToken(token, db());
    res.type("html").send(
      renderSimple(
        result.ok ? "Unsubscribed" : "Unsubscribe link not found",
        result.ok ? "You will not get further alert emails." : "That unsubscribe token was not recognized."
      )
    );
  });
  app.get("/unsubscribe", unsub);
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
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });
  app.delete("/mcp", (_req, res) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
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
      const shutdown = () => {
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
