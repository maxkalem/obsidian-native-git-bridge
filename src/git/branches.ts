/**
 * The branch list as the `branch-list` action answers it: one line a ref,
 * tab-separated `refname`, short hash, upstream, `*` for the branch that is
 * checked out, committer date.
 */

export interface LocalBranch {
  name: string;
  hash: string;
  /** "origin/main", or "" when the branch follows nothing. */
  upstream: string;
  current: boolean;
  date: string;
}

export interface RemoteBranch {
  /** As git names it: "origin/feature". */
  ref: string;
  /** The name a local branch that follows it would get: "feature". */
  name: string;
  hash: string;
  date: string;
}

export interface BranchList {
  local: LocalBranch[];
  /** Branches of the remote that no local branch has the name of. */
  remoteOnly: RemoteBranch[];
}

export function parseBranchList(raw: string): BranchList {
  const local: LocalBranch[] = [];
  const remote: RemoteBranch[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const [refname = "", hash = "", upstream = "", head = "", date = ""] = line.split("\t");
    if (refname.startsWith("refs/heads/")) {
      local.push({ name: refname.slice(11), hash, upstream, current: head.trim() === "*", date });
    } else if (refname.startsWith("refs/remotes/")) {
      const ref = refname.slice(13);
      const slash = ref.indexOf("/");
      // "origin/HEAD" only says which branch the remote opens with.
      if (slash === -1 || ref.endsWith("/HEAD")) continue;
      remote.push({ ref, name: ref.slice(slash + 1), hash, date });
    }
  }
  // The branch you are on first, then by name.
  local.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
  const names = new Set(local.map((b) => b.name));
  const seen = new Set<string>();
  const remoteOnly = remote
    .filter((b) => !names.has(b.name) && !seen.has(b.name) && seen.add(b.name) !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name));
  return { local, remoteOnly };
}

/**
 * What is wrong with a name typed for a new branch, or "" when it will do.
 * The same rule as the runner's and the desktop backend's, said in words.
 */
export function branchNameProblem(name: string, existing: readonly string[]): string {
  if (name === "") return "Enter a name.";
  if (name.length > 100) return "The name is longer than 100 characters.";
  if (!/^[A-Za-z0-9]/.test(name)) return "The name starts with a letter or a digit.";
  if (!/^[A-Za-z0-9._/-]*$/.test(name)) return "Use letters, digits, dots, dashes, underscores and slashes only.";
  if (name.includes("..") || name.endsWith(".lock") || name.endsWith("/") || name.includes("//")) {
    return "Git does not accept this name.";
  }
  if (existing.includes(name)) return "A branch with this name already exists.";
  return "";
}
