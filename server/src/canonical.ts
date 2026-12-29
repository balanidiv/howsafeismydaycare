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

export function isCanonicalExempt(path: string, method = "GET"): boolean {
  if (path === "/health" || path === "/mcp" || path.startsWith("/mcp/")) return true;
  if (method === "POST" && path === "/unsubscribe") return true;
  return false;
}

export function canonicalLocation(origin: string, originalUrl: string): string {
  const fallback = `${origin}/`;
  const path = originalUrl || "/";
  if (!path.startsWith("/") || path.startsWith("//")) return fallback;
  try {
    const dest = new URL(path, origin);
    if (dest.origin !== origin) return fallback;
    return dest.href;
  } catch {
    return fallback;
  }
}

export function canonicalRedirect(env: NodeJS.ProcessEnv = process.env) {
  return (req: Request, res: Response, next: NextFunction) => {
    const canon = canonicalFromEnv(env);
    if (!canon) {
      next();
      return;
    }
    if (isCanonicalExempt(req.path, req.method)) {
      next();
      return;
    }
    const host = String(req.hostname || "").toLowerCase();
    if (!host || host === canon.host) {
      next();
      return;
    }
    const status = req.method === "GET" || req.method === "HEAD" ? 301 : 308;
    res.redirect(status, canonicalLocation(canon.origin, req.originalUrl));
  };
}
