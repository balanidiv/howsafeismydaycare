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
  console.error(err);
  if (res.headersSent) {
    next(err);
    return;
  }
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
