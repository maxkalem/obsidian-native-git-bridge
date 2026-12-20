/**
 * Combine git submodule status with the porcelain v2 S<c><m><u> flags to track checkout
 * state, commit changes and local edits by repository-relative path.
 */

export type SubmoduleState =
  /** Checked out at the commit this repository records. */
  | "current"
  /** Named in `.gitmodules` but not checked out on this device. */
  | "not-checked-out"
  /** Checked out at a different commit from the recorded one. */
  | "other-commit"
  /** The link itself is in a merge conflict. */
  | "conflict";

export interface SubmoduleInfo {
  path: string;
  state: SubmoduleState;
  /** The commit git reported for it (checked-out HEAD, or the recorded one when not checked out). */
  commit: string;
  /** Files inside it were changed (tracked content). */
  changedInside: boolean;
  /** Files inside it are new to it (untracked). */
  newInside: boolean;
}

/** `git submodule status` lines: `[ -+U]<sha> <path>[ (<describe>)]`. */
export function parseSubmoduleStatus(text: string | undefined): SubmoduleInfo[] {
  if (text === undefined || text.trim() === "") return [];
  const out: SubmoduleInfo[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.length < 3) continue;
    const flag = raw[0];
    const rest = raw.slice(1);
    const sp = rest.indexOf(" ");
    if (sp <= 0) continue;
    const commit = rest.slice(0, sp);
    if (!/^[0-9a-f]{7,64}$/.test(commit)) continue;
    // The describe part git appends in parentheses; a path never ends in one
    // that git added, so only a trailing " (...)" is cut.
    let path = rest.slice(sp + 1).replace(/ \([^()]*\)$/, "");
    if (path === "") continue;
    path = path.replace(/\/+$/, "");
    const state: SubmoduleState =
      flag === "-" ? "not-checked-out" : flag === "+" ? "other-commit" : flag === "U" ? "conflict" : "current";
    out.push({ path, state, commit, changedInside: false, newInside: false });
  }
  return out;
}

/**
 * The porcelain v2 `sub` field: `N...` for an ordinary file, `S<c><m><u>`
 * for a submodule (commit changed, tracked changes, untracked files).
 */
export interface SubmoduleFlags {
  commitChanged: boolean;
  changedInside: boolean;
  newInside: boolean;
}

export function parseSubField(sub: string | undefined): SubmoduleFlags | undefined {
  if (sub === undefined || sub.length !== 4 || sub[0] !== "S") return undefined;
  return { commitChanged: sub[1] === "C", changedInside: sub[2] === "M", newInside: sub[3] === "U" };
}

/** Fold the per-entry flags of a status into the submodule list. */
export function withEntryFlags(
  subs: SubmoduleInfo[],
  entries: { path: string; submodule?: SubmoduleFlags }[]
): SubmoduleInfo[] {
  const flags = new Map<string, SubmoduleFlags>();
  for (const e of entries) if (e.submodule) flags.set(e.path.replace(/\/+$/, ""), e.submodule);
  return subs.map((s) => {
    const f = flags.get(s.path);
    return f ? { ...s, changedInside: f.changedInside, newInside: f.newInside } : s;
  });
}

/** Whether `path` (a row, or a folder with or without its slash) is one of the submodules. */
export function submoduleAt(subs: SubmoduleInfo[] | undefined, path: string): SubmoduleInfo | undefined {
  if (!subs || subs.length === 0) return undefined;
  const p = path.replace(/\/+$/, "");
  return subs.find((s) => s.path === p);
}

/** The submodule a path lies inside, if any (the path itself excluded). */
export function submoduleContaining(subs: SubmoduleInfo[] | undefined, path: string): SubmoduleInfo | undefined {
  if (!subs || subs.length === 0) return undefined;
  return subs.find((s) => path.startsWith(s.path + "/"));
}

/** One short line for the panel row and the menu: what state it is in, in plain language. */
export function describeSubmodule(s: SubmoduleInfo): string {
  const parts: string[] = [];
  if (s.state === "not-checked-out") parts.push("not downloaded yet");
  else if (s.state === "other-commit") parts.push("at a different version than the vault records");
  else if (s.state === "conflict") parts.push("in a merge conflict");
  if (s.changedInside) parts.push("notes changed inside");
  if (s.newInside) parts.push("new notes inside");
  return parts.length === 0 ? "up to date" : parts.join(", ");
}

/** Whether "Update submodules" has something to do for this one. */
export function needsUpdate(s: SubmoduleInfo): boolean {
  return s.state === "not-checked-out" || s.state === "other-commit";
}
