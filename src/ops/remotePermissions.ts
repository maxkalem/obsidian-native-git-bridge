/**
 * Resolve device permissions here so manual and automatic actions use the same
 * policy.
 */
export interface AllowedSteps {
  pull: boolean;
  commit: boolean;
  push: boolean;
}

export const ALL_ALLOWED: AllowedSteps = { pull: true, commit: true, push: true };

export type SyncStep = "pull" | "commit" | "push";

/**
 * Use one sync request when all steps are allowed. Otherwise return the
 * permitted steps in order.
 */
export type SyncPlan = { kind: "sync" } | { kind: "steps"; steps: SyncStep[] } | { kind: "none" };

export function planSync(allowed: AllowedSteps): SyncPlan {
  if (allowed.pull && allowed.commit && allowed.push) return { kind: "sync" };
  const steps: SyncStep[] = [];
  if (allowed.pull) steps.push("pull");
  if (allowed.commit) steps.push("commit");
  if (allowed.push) steps.push("push");
  return steps.length === 0 ? { kind: "none" } : { kind: "steps", steps };
}

/**
 * After a permission denial, suspend automatic commits and pushes until a push
 * succeeds. Pulls can continue.
 */
export function allowedForAutomatic(allowed: AllowedSteps, pushDenied: boolean): AllowedSteps {
  if (!pushDenied) return allowed;
  return { pull: allowed.pull, commit: false, push: false };
}

/** Closing the app allows one request. Prefer full sync, then commit, then pull. */
export function singleRequestFor(allowed: AllowedSteps): "sync" | SyncStep | null {
  const plan = planSync(allowed);
  if (plan.kind === "sync") return "sync";
  if (plan.kind === "none") return null;
  if (allowed.commit) return "commit";
  if (allowed.pull) return "pull";
  return null;
}

/**
 * Classify only write access denials here. Missing credentials and
 * non-fast-forward errors need different remedies.
 */
export function looksLikePushDenied(stderr?: string, stdout?: string): boolean {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  return (
    // GitHub, over https and over ssh.
    /Permission to \S+ denied to /i.test(s) ||
    /The requested URL returned error: 403/i.test(s) ||
    /marked as read[- ]only/i.test(s) ||
    /repository was archived so it is read-only/i.test(s) ||
    // GitLab and Gitea.
    /You are not allowed to push code/i.test(s) ||
    /not allowed to (push|upload) /i.test(s) ||
    // Branch protection on any of them.
    /protected branch hook declined/i.test(s) ||
    /GH006: Protected branch update failed/i.test(s) ||
    /remote: (error: )?(access denied|forbidden|write access to repository not granted)/i.test(s) ||
    // A server that does not take pushes at all (git's own daemon without
    // receive-pack, a read-only mirror).
    /remote error: (access denied|service not enabled)/i.test(s) ||
    /does not appear to be a git repository[\s\S]*receive-pack/i.test(s) ||
    /unable to create temporary object directory|insufficient permission for adding an object/i.test(s)
  );
}

/**
 * Distinguish explicit size limits from interrupted uploads. An idle timeout
 * alone does not establish a size problem.
 */
export function pushRefusedForSize(stderr?: string, stdout?: string): "certain" | "likely" | null {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  if (
    /GH001: Large files detected/i.test(s) ||
    /exceeds GitHub's file size limit/i.test(s) ||
    /this exceeds .{0,40}file size limit/i.test(s) ||
    /pack exceeds maximum allowed size/i.test(s) ||
    /(file|object|push|pack) .{0,60}(is )?(too large|larger than the maximum)/i.test(s) ||
    /The requested URL returned error: 413/i.test(s) ||
    /RPC failed; HTTP 413/i.test(s)
  ) {
    return "certain";
  }
  if (/stopped: nothing arrived from the remote/i.test(s)) return null;
  if (
    /RPC failed; HTTP 5\d\d/i.test(s) ||
    /RPC failed; curl \d+/i.test(s) ||
    /send-pack: unexpected disconnect while reading sideband packet/i.test(s) ||
    (/the remote end hung up unexpectedly/i.test(s) && /Writing objects|send-pack|pack-objects/i.test(s))
  ) {
    return "likely";
  }
  return null;
}
