// Pre-recording countdown rules. Pure: callers own the timer and the clock.
export function countdownState(startedAt, now, seconds = 3) {
  const left = Math.min(seconds, Math.max(0, Math.ceil((startedAt + seconds * 1000 - now) / 1000)));
  return { left, done: now - startedAt >= seconds * 1000 };
}
