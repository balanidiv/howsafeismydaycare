export type RateLimiter = {
  check: (ip: string) => { ok: true } | { ok: false; retryAfterSec: number };
  size: () => number;
};

export function createRateLimiter(opts: {
  windowMs: number;
  max: number;
  now?: () => number;
}): RateLimiter {
  const hits = new Map<string, number[]>();
  let lastSweep = 0;
  const now = () => (opts.now || Date.now)();

  function sweep(t: number) {
    if (t - lastSweep < opts.windowMs) return;
    lastSweep = t;
    for (const [key, arr] of hits) {
      const kept = arr.filter((x) => t - x < opts.windowMs);
      if (!kept.length) hits.delete(key);
      else hits.set(key, kept);
    }
  }

  return {
    check(ip: string) {
      const t = now();
      sweep(t);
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
    size() {
      return hits.size;
    },
  };
}

export function clientIp(req: { ip?: string; socket?: { remoteAddress?: string } }): string {
  return req.ip || req.socket?.remoteAddress || "unknown";
}
