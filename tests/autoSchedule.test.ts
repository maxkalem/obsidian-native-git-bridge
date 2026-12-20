import { describe, expect, it } from "vitest";
import { SYNC_TICK_GUARD_MS, syncTickIsNear } from "../src/autoSchedule";

describe("an automatic status beside the periodic sync", () => {
  const now = 1_000_000;

  it("goes ahead when no periodic sync is set", () => {
    expect(syncTickIsNear(now, null, null)).toBe(false);
  });

  it("is left out when the sync is due within the guard", () => {
    expect(syncTickIsNear(now, now, null)).toBe(true);
    expect(syncTickIsNear(now, now + SYNC_TICK_GUARD_MS, null)).toBe(true);
    expect(syncTickIsNear(now, now + SYNC_TICK_GUARD_MS + 1, null)).toBe(false);
  });

  it("is left out when the sync was due a moment ago and its timer has not fired yet", () => {
    expect(syncTickIsNear(now, now - 200, null)).toBe(true);
    expect(syncTickIsNear(now, now - SYNC_TICK_GUARD_MS - 1, null)).toBe(false);
  });

  it("is left out right after the sync timer fired, and goes ahead once the guard has passed", () => {
    expect(syncTickIsNear(now, now + 60_000, now - 100)).toBe(true);
    expect(syncTickIsNear(now, now + 60_000, now - SYNC_TICK_GUARD_MS)).toBe(true);
    expect(syncTickIsNear(now, now + 60_000, now - SYNC_TICK_GUARD_MS - 1)).toBe(false);
  });
});
