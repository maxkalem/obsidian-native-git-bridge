/**
 * Keep repair decisions separate from the runner's fsck output. Missing
 * objects can belong to unpushed commits, so a failed refetch alone cannot
 * justify replacing the repository.
 */

export interface RepairFindings {
  /** Raw fsck lines naming missing objects; "" when nothing is missing. */
  fsckMissing: string;
  /** All raw fsck findings, missing and damaged both. */
  fsckRemaining: string;
}

/** Context established once by `repair-scan` and carried through the job. */
export interface RepairContext {
  /** Commits on this branch that the upstream does not have. */
  ahead: number;
  /** fsck named the index's cache-tree: damage inside device-local state. */
  cacheTreeBroken: boolean;
  hasUpstream: boolean;
  /**
   * A shallow refetch covers only the configured depth. It cannot establish that
   * the remote lacks older objects.
   */
  shallow: boolean;
}

export type RepairStage = "scan" | "fetch-missing" | "refetch";

export type RepairDecision =
  /** Nothing missing, nothing damaged: the store is complete. */
  | { kind: "clean" }
  /** Still missing after a refetch, but the history here is SHORTENED. */
  | { kind: "missing-shallow" }
  /** Nothing missing, but damaged (non-empty) objects remain: left alone by design. */
  | { kind: "damaged" }
  /** Objects are missing; ask the remote for exactly those. */
  | { kind: "fetch-missing"; oids: string[] }
  /** The targeted fetch did not finish it; the full refetch needs the user's yes. */
  | { kind: "ask-refetch" }
  /**
   * The missing objects may exist only in unpushed commits or the local index.
   * Replacing the repository can discard those commits.
   */
  | { kind: "offer-reset" }
  /**
   * A fresh clone requires confirmation even if no local-only changes were
   * detected.
   */
  | { kind: "missing-remote" };

/**
 * The unique full object ids out of fsck's own lines, capped at what one
 * `repair-fetch-missing` request accepts. fsck prints full 40-hex ids;
 * anything shorter in the text (an abbreviated id in prose) is not something
 * the runner could validate, so it is not extracted.
 */
export function missingOids(fsckMissing: string, cap = 64): string[] {
  const seen = new Set<string>();
  for (const m of fsckMissing.matchAll(/\b[0-9a-f]{40}\b/g)) {
    seen.add(m[0]);
    if (seen.size >= cap) break;
  }
  return [...seen];
}

/** The stale-lock facts, from `repair-triage` (runner v16). */
export interface LockFacts {
  lockExists: boolean;
  /** Seconds since the lock file's mtime; null when the runner could not say. */
  lockAgeSeconds: number | null;
  /** A live process whose command name is git. */
  liveGit: boolean;
  /** Every other live process of the uid, "pid comm" per line. */
  liveProcesses: string[];
}

export type LockPlan =
  /** No lock file: nothing to do, and nothing to kill over it. */
  | { kind: "no-lock" }
  /**
   * A live git plus a fresh lock is a RUNNING command, not a corpse: the
   * right choice is to wait, and interrupting a write is how object files
   * end up empty. The kill stays available behind its own confirmation.
   */
  | { kind: "running" }
  /**
   * A lock with no process that could be holding it is a corpse from Android
   * stopping Termux: it is simply removed, no kill needed, nothing closes.
   */
  | { kind: "corpse" }
  /** Something is alive; removing safely needs the kill, and the kill needs a yes. */
  | { kind: "ask-kill" };

/**
 * A recent lock and a live Git process usually mean work is in progress.
 * Stopping Termux also closes open sessions.
 */
export function decideStaleLock(f: LockFacts, freshSeconds = 120): LockPlan {
  if (!f.lockExists) return { kind: "no-lock" };
  if (f.liveGit && f.lockAgeSeconds !== null && f.lockAgeSeconds <= freshSeconds) {
    return { kind: "running" };
  }
  if (f.liveProcesses.length === 0) return { kind: "corpse" };
  return { kind: "ask-kill" };
}

/** What `repair-triage` (v16) reports, digested for the step planner. */
export interface RepairTriageFacts {
  lock: LockFacts;
  identity: {
    /** Both user.name and user.email exist in the LOCAL scope. */
    local: boolean;
    /** Either key exists in the GLOBAL scope. */
    hasGlobalKey: boolean;
    /** Both keys resolve in SOME scope: a commit would succeed. */
    any: boolean;
  };
  /** A credential.helper in the global or system scope (shadows the profile's file). */
  globalCredHelper: boolean;
  /**
   * A credential.helper in the LOCAL scope: this repository has a credential
   * source of its own. Presence, never a value: the scopes are all the
   * triage reports. It gates the removal of the global one and nothing else.
   */
  localCredHelper: boolean;
  sparse: {
    enabled: boolean;
    cone: boolean;
    /** The include-everything base `/*` is present in the pattern list. */
    hasBase: boolean;
    /** git's own emptying default (the `!` + `/*` + `/` line) is present. */
    hasEmptyingDefault: boolean;
    /**
     * Preserve unfamiliar sparse patterns. Rebuilding them from the plugin's
     * simpler model can hide the entire tree.
     */
    foreign: boolean;
  };
  /**
   * A shallow boundary can hide the merge base. Deepen until Git finds the
   * common history.
   */
  historyCut: boolean;
  rescueBranches: string[];
  previousGitDirs: string[];
}

export type RepairPlanItem =
  /** A lock nothing can be holding: removed without killing anything. */
  | { step: "lock"; act: "remove-corpse" }
  /** A live git with a fresh lock: the whole repair waits, by design. */
  | { step: "lock"; act: "wait-running" }
  /** Something is alive; the removal needs the kill and the kill needs a yes. */
  | { step: "lock"; act: "ask-kill" }
  /** No usable identity for a commit, or none local: offer the Termux command. */
  | { step: "identity"; act: "offer-set" }
  /** A local identity exists AND a global one does: offer the value-free removal. */
  | { step: "identity"; act: "offer-drop-global" }
  /** A global helper answers before the profile's file: offer the local reset. */
  | { step: "cred-helper"; act: "offer-reset" }
  /** …and this repository has a helper of its own, so the global one can go. */
  | { step: "cred-helper"; act: "offer-drop-global" }
  /** Non-cone sparse missing its base or carrying the emptying default: fixable. */
  | { step: "sparse"; act: "repair-definition" }
  /** Cone mode is somebody's setup; switching modes requires confirmation. */
  | { step: "sparse"; act: "cone-needs-decision" }
  /** A hand-made pattern set (whitelist): reported, never rewritten. */
  | { step: "sparse"; act: "foreign-needs-decision" }
  /** The shallow cut hid the common commit: deepen until branch and upstream meet. */
  | { step: "history"; act: "deepen" }
  | { step: "leftovers"; act: "rescue-branches" }
  | { step: "leftovers"; act: "previous-git" };

/**
 * The unified repair's step list: blockers first, cheap
 * before expensive. Ownership is handled BEFORE this (a refused repository
 * answers the triage itself with REPO_MISSING), and the object-database steps
 * run AFTER it (they have their own decision table above). Pure, so a unit
 * test can replay a device's triage verbatim.
 */
export function planRepair(f: RepairTriageFacts): RepairPlanItem[] {
  const plan: RepairPlanItem[] = [];
  const lock = decideStaleLock(f.lock);
  if (lock.kind === "corpse") plan.push({ step: "lock", act: "remove-corpse" });
  else if (lock.kind === "running") plan.push({ step: "lock", act: "wait-running" });
  else if (lock.kind === "ask-kill") plan.push({ step: "lock", act: "ask-kill" });
  if (!f.identity.any || !f.identity.local) {
    plan.push({ step: "identity", act: "offer-set" });
  } else if (f.identity.hasGlobalKey) {
    plan.push({ step: "identity", act: "offer-drop-global" });
  }
  if (f.globalCredHelper) {
    plan.push({ step: "cred-helper", act: "offer-reset" });
    // The identity's ordering rule, mirrored: never offer to strip the global
    // helper while this repository has no credential source of its own. The
    // reset above is what creates one, so the two arrive in that order and
    // the removal appears on the next walk.
    if (f.localCredHelper) plan.push({ step: "cred-helper", act: "offer-drop-global" });
  }
  if (f.sparse.enabled) {
    if (f.sparse.cone) plan.push({ step: "sparse", act: "cone-needs-decision" });
    else if (f.sparse.foreign) {
      // Checked BEFORE the missing-base test: a whitelist has no `/*` by
      // design, and treating that as damage is how the 0.6.6 repair
      // could discard custom include lists.
      plan.push({ step: "sparse", act: "foreign-needs-decision" });
    } else if (!f.sparse.hasBase || f.sparse.hasEmptyingDefault) {
      plan.push({ step: "sparse", act: "repair-definition" });
    }
  }
  // After the blockers: deepening needs the network and the credentials, and
  // a lock or a refused identity would only make it fail for another reason.
  if (f.historyCut) plan.push({ step: "history", act: "deepen" });
  if (f.rescueBranches.length > 0) plan.push({ step: "leftovers", act: "rescue-branches" });
  if (f.previousGitDirs.length > 0) plan.push({ step: "leftovers", act: "previous-git" });
  return plan;
}

/** One decision table for the whole job; `stage` says which step just answered. */
export function decideRepair(
  stage: RepairStage,
  findings: RepairFindings,
  ctx: RepairContext
): RepairDecision {
  const oids = missingOids(findings.fsckMissing);
  if (oids.length === 0) {
    return findings.fsckRemaining.trim() === "" ? { kind: "clean" } : { kind: "damaged" };
  }
  if (stage === "scan") return { kind: "fetch-missing", oids };
  if (stage === "fetch-missing") return { kind: "ask-refetch" };
  // After a full refetch. Ahead-of-upstream commits and a broken cache-tree
  // are both states the remote cannot know about; either one means the missing
  // object was never on the remote and the reset is the exit. Without an
  // upstream there is nothing to rebuild on, so the honest ending is the
  // remote-cannot-help one even when the evidence points local.
  if (ctx.hasUpstream && (ctx.ahead > 0 || ctx.cacheTreeBroken)) return { kind: "offer-reset" };
  // A shallow refetch only covers the current depth. Missing older objects do not
  // establish that the remote lacks them.
  if (ctx.shallow) return { kind: "missing-shallow" };
  return { kind: "missing-remote" };
}

/**
 * Group repeated fsck findings for display and retain the full evidence in the
 * log.
 */
export function summarizeFsckMissing(text: string): string {
  const counts = new Map<string, number>();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "") continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts.entries()].map(([line, n]) => (n > 1 ? `${line} (×${n})` : line)).join("\n");
}


/** Non-empty lines of a newline-separated runner field. */
export function countLines(field: string | undefined): number {
  return (field ?? "").split("\n").filter((l) => l.trim() !== "").length;
}

/**
 * In partial clones fsck accepts promised objects. Report removals separately
 * because offline operations may still need them.
 */
export function repairRefetchLine(refetched: number, pending: number): string {
  const parts: string[] = [];
  if (refetched > 0) parts.push(` Downloaded ${refetched === 1 ? "it" : `${refetched} of them`} again from the remote.`);
  if (pending > 0) {
    parts.push(
      ` ${pending === 1 ? "One" : String(pending)} could not be downloaded again because the remote cannot be reached;` +
        " git fetches " +
        (pending === 1 ? "it" : "them") +
        " when the device is online, and until then some actions (unstage, reset) ask for the network."
    );
  }
  return parts.join("");
}

/**
 * What an unstage did to protected (hidden) paths: their staged changes were
 * undone and the last commit's version put back into the index, the files on
 * disk untouched. Empty when there were none.
 */
export function hiddenPutBackLine(total: string | undefined): string {
  const n = Number(total ?? "0");
  if (!Number.isFinite(n) || n <= 0) return "";
  return ` ${n === 1 ? "1 hidden file was" : `${n} hidden files were`} put back as in the last commit (nothing on disk changed).`;
}
