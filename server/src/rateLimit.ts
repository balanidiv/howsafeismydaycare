export type RateLimiter = {
  check: (ip: string) => { ok: true } | { ok: false; retryAfterSec: number };
};

export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  now?: () => number;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    check(ip: string) {
      const t = (opts.now || Date.now)();
      const arr = (hits.get(ip) || []).filter((x) => t - x < opts.windowMs);
      if (arr.length >= opts.max) {
        const oldest = arr[0] ?? t;
        const retryAfterSec = Math.max(1, Math.ceil((opts.windowMs - (t - oldest)) / 1000));
        hits.set(ip, arr);
        return { ok: false, retryAfterSec };
      }
      arr.push(t);
      hits.set(ip, arr);
      return { ok: true };
    },
  };
}

export function clientIp(req: { headers: Record<string, unknown>; socket?: { remoteAddress?: string } }): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) return fwd.split(",")[0].trim();
  if (Array.isArray(fwd) && fwd[0]) return String(fwd[0]).split(",")[0].trim();
  return req.socket?.remoteAddress || "unknown";
}
