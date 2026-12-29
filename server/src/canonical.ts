import type { NextFunction, Request, Response } from "express";

export function canonicalFromEnv(
  env: NodeJS.ProcessEnv = process.env
): { origin: string; host: string } | null {
  const raw = (env.PUBLIC_BASE_URL || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (!host) return null;
    return { origin: u.origin, host };
  } catch {
    return null;
  }
}

export function isCanonicalExemptPath(path: string): boolean {
  return path === "/health" || path === "/mcp" || path.startsWith("/mcp/");
}

export function canonicalRedirect(env: NodeJS.ProcessEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction) => {
    const canon = canonicalFromEnv(env);
    if (!canon) {
      next();
      return;
    }
    if (isCanonicalExemptPath(req.path)) {
      next();
      return;
    }
    const host = String(req.hostname || "").toLowerCase();
    if (!host || host === canon.host) {
      next();
      return;
    }
    const status = req.method === "GET" || req.method === "HEAD" ? 301 : 308;
    res.redirect(status, `${canon.origin}${req.originalUrl}`);
  };
}
