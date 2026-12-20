/**
 * An update or a pull can replace main.js while Obsidian keeps the old module
 * loaded. Compare the fixed-width build stamps to detect a newer build.
 */

/** How far into main.js the banner may be: it is the file's first comment. */
const BANNER_CHARS = 400;

/** The build stamp from the head of a main.js, or null when there is none. */
export function readBuildStamp(mainJs: string): string | null {
  const m = /\bBuild: (\d{6}\.\d{7})\b/.exec(mainJs.slice(0, BANNER_CHARS));
  return m ? m[1]! : null;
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
