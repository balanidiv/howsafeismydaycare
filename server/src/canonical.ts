import type { NextFunction, Request, Response } from "express";

export function canonicalFromEnv(
  env: NodeJS.ProcessEnv = process.env
): { origin: string; host: string } | null {
  const raw = (env.PUBLIC_BASE_URL || "").trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (!host || !["https:", "http:"].includes(u.protocol) || u.username || u.password) return null;
    return { origin: u.origin, host };
  } catch {
    return null;
  }
}

export function isCanonicalExempt(path: string, method = "GET"): boolean {
  if (path === "/ready" || path.startsWith("/ready/") || path.startsWith("/hooks/")) return true;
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
  const canon = canonicalFromEnv(env);
  const https = canon?.origin.startsWith("https://");
  return (req: Request, res: Response, next: NextFunction) => {
    if (https) res.set("Strict-Transport-Security", "max-age=31536000");
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "X-Frame-Options": "DENY",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
    if (!canon || isCanonicalExempt(req.path, req.method)) return next();
    const host = req.hostname?.toLowerCase();
    // Support local development and tests running with a production-like base URL.
    if (!env.RAILWAY_ENVIRONMENT && ["127.0.0.1", "[::1]", "localhost"].includes(host)) return next();
    const insecure = https && req.get("x-forwarded-proto") && !req.secure;
    if (host === canon.host && !insecure) return next();
    res.redirect(308, canonicalLocation(canon.origin, req.originalUrl));
  };
}
