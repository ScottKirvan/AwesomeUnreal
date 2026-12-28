// Miniflare's local rate limiter counts in windows aligned to the wall clock
// (epoch = floor(now / period), in miniflare's ratelimit-object.worker.js), so a count
// that straddles a window boundary starts again from zero. A test that counts requests
// up to a limit first waits for the next window when too little of this one is left.
export async function withinOneWindow(periodSeconds: number, neededMs = 15_000): Promise<void> {
  const periodMs = periodSeconds * 1000;
  const leftMs = periodMs - (Date.now() % periodMs);
  if (leftMs < neededMs) await new Promise((resolve) => setTimeout(resolve, leftMs + 50));
}
