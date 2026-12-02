import { HttpError } from './booking.mjs';

export function createLimiter() {
  const buckets = new Map();
  return (key, max, windowMs = 60000) => {
    const now = Date.now();
    if (buckets.size > 10000)
      for (const [k, value] of buckets) if (value.until <= now) buckets.delete(k);
    let bucket = buckets.get(key);
    if (!bucket || bucket.until <= now) {
      bucket = { count: 0, until: now + windowMs };
      buckets.set(key, bucket);
    }
    if (++bucket.count > max) throw new HttpError(429, 'RATE_LIMITED');
  };
}
