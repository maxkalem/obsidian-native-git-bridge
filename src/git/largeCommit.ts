/**
 * The warning before a commit that a remote is likely to refuse for size.
 * The limits are this device's settings; the backend measures what is
 * staged and answers LARGE_COMMIT instead of committing when it is over.
 */

const MB = 1024 * 1024;

export interface LargeCommitLimits {
  /** One staged file above this many megabytes asks first; 0 = never. */
  largeFileWarnMb: number;
  /** Staged content above this many megabytes in total asks first; 0 = never. */
  largeCommitWarnMb: number;
}

/** The request arguments for a commit or a sync. `allow` is the user's "commit anyway". */
export function largeCommitArgs(limits: LargeCommitLimits, allow: boolean): Record<string, unknown> {
  if (allow) return { allowLarge: true };
  const args: Record<string, unknown> = {};
  if (limits.largeFileWarnMb > 0) args["largeFileBytes"] = Math.floor(limits.largeFileWarnMb) * MB;
  if (limits.largeCommitWarnMb > 0) args["largeTotalBytes"] = Math.floor(limits.largeCommitWarnMb) * MB;
  return args;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / MB;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

export interface LargeCommitReport {
  largestPath: string;
  largestBytes: number;
  stagedBytes: number;
  stagedFiles: number;
}

export function readLargeCommit(data: Record<string, string> | null | undefined): LargeCommitReport {
  const num = (v: string | undefined): number => (v !== undefined && /^\d+$/.test(v) ? Number(v) : 0);
  return {
    largestPath: data?.["largestPath"] ?? "",
    largestBytes: num(data?.["largestBytes"]),
    stagedBytes: num(data?.["stagedBytes"]),
    stagedFiles: num(data?.["stagedFiles"]),
  };
}

export function largeCommitSummary(r: LargeCommitReport): string {
  const files = `${r.stagedFiles} ${r.stagedFiles === 1 ? "file" : "files"}, ${formatBytes(r.stagedBytes)} in all`;
  return r.largestPath === "" ? files : `${files}; the largest is ${r.largestPath} (${formatBytes(r.largestBytes)})`;
}

export function largeCommitBody(r: LargeCommitReport, limits: LargeCommitLimits): string[] {
  const lines = [`Staged: ${largeCommitSummary(r)}.`];
  const fileOver = limits.largeFileWarnMb > 0 && r.largestBytes > limits.largeFileWarnMb * MB;
  if (fileOver) {
    lines.push(
      `That is above the ${limits.largeFileWarnMb} MB this device allows for one file without asking. GitHub refuses any file above 100 MB, and other hosts have limits of their own. A push the remote refuses leaves a commit here that cannot be sent.`
    );
  } else {
    lines.push(
      `That is above the ${limits.largeCommitWarnMb} MB this device allows for one commit without asking. Hosts drop a push of a few gigabytes; GitHub's limit is 2 GB. Committing in smaller parts is the safer way.`
    );
  }
  lines.push("Nothing was committed. The files stay staged, so you can unstage what should not go in.");
  lines.push("The limits are in the plugin's settings, below \"Allow push\".");
  return lines;
}
