/**
 * Skip the Termux round trip only when a known status is clean, the branch is
 * not ahead and no vault edits have arrived since the last sync. An unknown
 * status still needs a check.
 */
export interface AutoSyncEvidence {
  /** Vault edits seen since the last successful sync. */
  editsSinceSync: boolean;
  /** Counts from the last status the plugin holds; null when none was read. */
  status: {
    ahead: number;
    staged: number;
    unstaged: number;
    untracked: number;
    conflicted: number;
  } | null;
}

export function localWorkPending(e: AutoSyncEvidence): boolean {
  if (e.editsSinceSync) return true;
  if (e.status === null) return true;
  const s = e.status;
  return s.ahead > 0 || s.staged > 0 || s.unstaged > 0 || s.untracked > 0 || s.conflicted > 0;
}
