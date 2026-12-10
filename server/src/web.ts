import fs from "node:fs";
import express from "express";
import { alertsConfigured, MCP_RATE_MAX, MCP_RATE_WINDOW_MS, port } from "./config.js";
import { closePool, getPool } from "./db.js";
import { migrate } from "./migrate.js";
import { handleMcpPost } from "./mcp.js";
import { llmsTxt, robotsTxt } from "./html.js";
import { renderAbout, renderFacilityPage, renderHome, renderSimple } from "./pages.js";
import { stylesCssPath } from "./paths.js";
import {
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
import { confirmSubscribe, startSubscribe, unsubscribeByToken } from "./alerts.js";

export function createApp(env: NodeJS.ProcessEnv = process.env) {
  const app = express();
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));

  const limiter = createRateLimiter({ windowMs: MCP_RATE_WINDOW_MS, max: MCP_RATE_MAX });

  app.get("/health", async (_req, res) => {
    try {
      await getPool(env).query("SELECT 1");
      res.json({ ok: true, db: true });
    } catch {
      res.status(503).json({ ok: false, db: false });
    }
  });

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

  app.get("/sitemap.xml", async (_req, res) => {
    const numbers = await listFacilityNumbers(getPool(env));
    const built = buildSitemapIndex(numbers, env);
    res.type("application/xml").send(built.index);
  });

  app.get("/sitemaps/tx-:n.xml", async (req, res) => {
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 0) {
      res.status(404).send("not found");
      return;
    }
    const numbers = await listFacilityNumbers(getPool(env));
    const built = buildSitemapIndex(numbers, env);
    if (n >= built.chunks.length) {
      res.status(404).send("not found");
      return;
    }
    res.type("application/xml").send(built.chunks[n]);
  });

  app.get("/about", (_req, res) => {
    res.type("html").send(renderAbout());
  });

  app.get("/", async (req, res) => {
    const q = String(req.query.q || "");
    try {
      const rows = await searchFacilities(getPool(env), { query: q, limit: 40 });
      const ids = rows.map((r) => r.operation_id);
      const [inspections, violations] = await Promise.all([
        listInspectionsForOps(getPool(env), ids),
        listViolationsForOps(getPool(env), ids),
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
    } catch (err) {
      res.status(500).type("html").send(
        renderHome({
          q,
          env,
          rows: [],
          error: err instanceof Error ? err.message : "Search failed",
        })
      );
    }
  });

  app.get("/tx/:operation_number", async (req, res) => {
    const facility = await getFacilityByNumber(getPool(env), req.params.operation_number);
    if (!facility) {
      res.status(404).type("html").send(renderSimple("Not found", "That operation number is not in the Texas snapshot."));
      return;
    }
    const [inspections, violations] = await Promise.all([
      listInspections(getPool(env), facility.operation_id),
      listViolations(getPool(env), facility.operation_id),
    ]);
    const notice = String(req.query.notice || "");
    res.type("html").send(renderFacilityPage({ facility, inspections, violations, notice, env }));
  });

  app.post("/tx/:operation_number/subscribe", async (req, res) => {
    if (!alertsConfigured(env)) {
      res.status(404).type("html").send(renderSimple("Alerts coming soon", "Email alerts are not enabled on this instance."));
      return;
    }
    const result = await startSubscribe({
      email: String(req.body.email || ""),
      operationNumber: req.params.operation_number,
      env,
    });
    const notice = result.ok
      ? "Check your email to confirm alerts."
      : result.reason === "daily_cap"
        ? "Daily email cap reached. Try again tomorrow."
        : result.reason === "invalid_email"
          ? "That email address does not look valid."
          : "Could not start a subscription.";
    res.redirect(`/tx/${encodeURIComponent(req.params.operation_number)}?notice=${encodeURIComponent(notice)}`);
  });

  app.get("/confirm", async (req, res) => {
    const token = String(req.query.token || "");
    const op = String(req.query.op || "");
    const result = await confirmSubscribe(token, op);
    res.type("html").send(
      renderSimple(
        result.ok ? "Subscription confirmed" : "Could not confirm",
        result.ok
          ? "You will get a digest when this file changes. Grade is ours, not the state's."
          : "That confirmation link is invalid or expired."
      )
    );
  });

  const unsub = async (req: express.Request, res: express.Response) => {
    const token = String(req.query.token || req.body?.token || "");
    const result = await unsubscribeByToken(token);
    res.type("html").send(
      renderSimple(
        result.ok ? "Unsubscribed" : "Unsubscribe link not found",
        result.ok ? "You will not get further alert emails." : "That unsubscribe token was not recognized."
      )
    );
  };
  app.get("/unsubscribe", unsub);
  app.post("/unsubscribe", unsub);

  app.post("/mcp", async (req, res) => {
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
    try {
      await handleMcpPost(req, res, getPool(env));
    } catch (err) {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: "2.0",
          error: { code: -32603, message: err instanceof Error ? err.message : "Internal server error" },
          id: null,
        });
      }
    }
  });

  app.get("/mcp", (_req, res) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });
  app.delete("/mcp", (_req, res) => {
    res.status(405).json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed." }, id: null });
  });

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
