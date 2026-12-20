/**
 * An update or a pull can replace main.js while Obsidian keeps the old module
 * loaded. Compare the fixed-width build stamps to detect a newer build.
 */

export function readBuildStamp(mainJs: string): string | null {
  const stamp = /^var BUILD_STAMP = (?:true \? )?"(\d{6}\.\d{7})"/m.exec(mainJs);
  if (stamp) return stamp[1] ?? null;
  // Older releases stored the stamp in the opening comment.
  return /^Build: (\d{6}\.\d{7})\r?$/m.exec(mainJs.slice(0, 400))?.[1] ?? null;
}

export type SelfUpdateVerdict =
  /** The file on disk is the running build, or nothing could be read. */
  | { kind: "same" }
  | { kind: "unknown" }
  /** Another build is on disk: newer (an update) or older (a pull of an older commit). */
  | { kind: "differs"; running: string; onDisk: string; newer: boolean };

export function compareBuilds(running: string, onDisk: string | null): SelfUpdateVerdict {
  // A development build ("dev") has no stamp to compare with.
  if (onDisk === null || !/^\d{6}\.\d{7}$/.test(running)) return { kind: "unknown" };
  if (onDisk === running) return { kind: "same" };
  return { kind: "differs", running, onDisk, newer: onDisk > running };
}

/** Defer reload until outstanding Git requests have received their results. */
export function mayReloadNow(state: { requestsInFlight: number; operationActive: boolean }): boolean {
  return state.requestsInFlight === 0 && !state.operationActive;
}
