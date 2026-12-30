// Miniflare's local rate limiter counts in windows aligned to the wall clock
// (epoch = floor(now / period), in miniflare's ratelimit-object.worker.js), so a count
// that straddles a window boundary starts again from zero. A test that counts requests
// up to a limit first waits for the next window when too little of this one is left.
// The counting tests take under half a second locally; 5 s leaves room for slow runners.
export async function withinOneWindow(periodSeconds: number, neededMs = 5_000): Promise<void> {
  const periodMs = periodSeconds * 1000;
  const leftMs = periodMs - (Date.now() % periodMs);
  if (leftMs < neededMs) await new Promise((resolve) => setTimeout(resolve, leftMs + 50));
}

// Miniflare's limiter keeps its counts until workerd restarts. Prefixing every key the
// Worker asks for with a scope used by no earlier test gives the test the empty counts a
// restart would, from the same limiter with the same limit and window.
export function freshRateLimiter(limiter: RateLimit, scope: string): RateLimit {
  return { limit: (options) => limiter.limit({ ...options, key: `${scope}|${options.key}` }) };
}
