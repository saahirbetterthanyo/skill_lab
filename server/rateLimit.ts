import type { NextFunction, Request, Response } from "express";

export function createRateLimiter(limitPerMinute: number) {
  const buckets = new Map<string, number[]>();
  const windowMs = 60_000;

  return (req: Request, res: Response, next: NextFunction): void => {
    const forwarded = req.headers["x-forwarded-for"];
    const ip =
      (typeof forwarded === "string"
        ? forwarded.split(",")[0]?.trim()
        : undefined) ||
      req.ip ||
      "unknown";

    const now = Date.now();
    const cutoff = now - windowMs;
    const timestamps = (buckets.get(ip) ?? []).filter((t) => t > cutoff);

    if (timestamps.length >= limitPerMinute) {
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: `Rate limit exceeded (${limitPerMinute} requests/minute). Retry in ${retryAfterSec}s.`,
      });
      return;
    }

    timestamps.push(now);
    buckets.set(ip, timestamps);
    next();
  };
}
