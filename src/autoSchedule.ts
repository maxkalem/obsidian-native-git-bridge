/** How close to a periodic sync an automatic status is left out, each way. */
export const SYNC_TICK_GUARD_MS = 5000;

/**
 * Check both adjacent sync ticks before refreshing status. Timers scheduled together may
 * fire in either order.
 */
export function syncTickIsNear(
  now: number,
  nextSyncAt: number | null,
  lastSyncTickAt: number | null,
  guardMs: number = SYNC_TICK_GUARD_MS,
): boolean {
  if (nextSyncAt !== null && nextSyncAt - now <= guardMs && nextSyncAt - now >= -guardMs) return true;
  return lastSyncTickAt !== null && now - lastSyncTickAt >= 0 && now - lastSyncTickAt <= guardMs;
}
