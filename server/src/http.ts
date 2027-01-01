import type { ErrorRequestHandler, RequestHandler } from "express";
import { renderSimple } from "./pages.js";

export function asyncHandler(fn: RequestHandler): RequestHandler {
  return (req, res, next) => {
    try {
      Promise.resolve(fn(req, res, next)).catch(next);
    } catch (err) {
      next(err);
    }
  };
}

export const errorMiddleware: ErrorRequestHandler = (err, req, res, next) => {
  if (res.headersSent) {
    next(err);
    return;
  }
  // Body-parser errors may include an address or a private report in the body.
  if (req.path === "/nearby/address" || req.path.startsWith("/report/")) {
    const status = err?.status === 413 ? 413 : err?.status === 400 ? 400 : 503;
    res.status(status).set("Cache-Control", "no-store").json({ error: "Please try again." });
    return;
  }
  // Do not log request bodies, URLs, tokens or provider exception details.
  const area = req.path.startsWith("/hooks/") ? "webhook" :
    req.path.startsWith("/alerts") || req.path === "/unsubscribe" ? "alerts" : "public";
  console.error("Request failed", area,
    typeof err?.code === "string" && /^[A-Z0-9_]{1,40}$/.test(err.code) ? err.code : "request_error");
  const mcp = req.path === "/mcp" || req.path.startsWith("/mcp/");
  if (mcp || req.path === "/health") {
    res.status(500).json({
      jsonrpc: "2.0",
      error: { code: -32603, message: "Internal server error" },
      id: null,
    });
    return;
  }
  res
    .status(500)
    .type("html")
    .send(renderSimple("Something went wrong", "Please try again in a moment."));
};
