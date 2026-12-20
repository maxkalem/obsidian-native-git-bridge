/**
 * Extract the actionable Git error from the runner's surrounding progress
 * output.
 */

/** Distinguish object corruption from errors that merely mention the repository. */
export function looksLikeObjectCorruption(stderr?: string, stdout?: string): boolean {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  return (
    /object file .* is empty/i.test(s) ||
    /unable to read (tree|sha1 file|object)/i.test(s) ||
    /loose object .* is corrupt/i.test(s) ||
    /(^|\n)error: (garbage|inflate)/i.test(s)
  );
}

/**
 * Offer credential setup only when Git needed a prompt that the runner
 * suppressed.
 */
export function needsTermuxCredentials(stderr?: string, stdout?: string): boolean {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  return (
    /terminal prompts disabled/i.test(s) ||
    /could not read (Username|Password)/i.test(s) ||
    /Authentication failed for/i.test(s) ||
    /Host key verification failed/i.test(s)
  );
}

/** Recognize an existing lock so the panel can offer lock recovery. */
export function looksLikeStaleLock(stderr?: string, stdout?: string): boolean {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  return (
    /Unable to create '.*\.lock': File exists/i.test(s) ||
    /Another git process seems to be running/i.test(s)
  );
}

/**
 * Git and the runner report missing commit identity differently. Both need the
 * same setup command.
 */
export function needsGitIdentity(stderr?: string, stdout?: string): boolean {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  return (
    /user\.(name|email)[^\n]*not configured/i.test(s) ||
    /Please tell me who you are/i.test(s) ||
    /unable to auto-detect email address/i.test(s)
  );
}

/**
 * Does this output say git refuses the repository over dubious ownership?
 *
 * The shape on Android shared storage, where the files belong to another uid:
 * git's own "detected dubious ownership in repository at …" (which names
 * `safe.directory` in its advice), and the runner's `REPO_MISSING` reason for
 * an unusable profile, which quotes the same fix. It is the most common
 * first-run failure on shared storage, and the fix is one clipboard command.
 */
/**
 * Offer to deepen history only when the shallow boundary could hide the common
 * ancestor.
 */
export function looksLikeUnrelatedHistories(stderr?: string, stdout?: string): boolean {
  return /refusing to merge unrelated histories/i.test(`${stderr ?? ""}\n${stdout ?? ""}`);
}

export function looksLikeDubiousOwnership(stderr?: string, stdout?: string): boolean {
  const s = `${stderr ?? ""}\n${stdout ?? ""}`;
  return /dubious ownership/i.test(s) || /safe\.directory/i.test(s);
}

/**
 * Lines git writes to describe how far along it is. They are noise in a report
 * and they are the bulk of it: every one of these is emitted once per percent.
 */
const PROGRESS = new RegExp(
  "^(" +
    [
      "Updating index flags",
      "Updating files",
      "Counting objects",
      "Compressing objects",
      "Receiving objects",
      "Resolving deltas",
      "Unpacking objects",
      "Filtering content",
      "Checking out files",
      "remote: (Counting|Compressing|Enumerating|Resolving|Total)",
    ].join("|") +
    ")"
);

/** Lines that carry no information of their own. */
function isNoise(line: string): boolean {
  const t = line.trim();
  if (t === "") return true;
  if (PROGRESS.test(t)) return true;
  // A bare percentage tail left over from a split carriage return.
  if (/^\d{1,3}% \(\d+\/\d+\)$/.test(t)) return true;
  return false;
}

/**
 * The first meaningful lines of git's output, for the body of an error window.
 *
 * `limit` is small on purpose: this is the summary, and the full output is
 * still one tap away under the fold. Git puts its reason first and its advice
 * immediately after ("Please commit your changes or stash them before you
 * merge."), which is exactly the part a reader needs and exactly the part that
 * was being hidden.
 */
export function summarizeGitError(stderr?: string, stdout?: string, limit = 6): string[] {
  const source = [stderr ?? "", stdout ?? ""].join("\n");
  const lines = source
    .split(/[\r\n]+/)
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => !isNoise(l));
  const out: string[] = [];
  for (const l of lines) {
    // git indents the file list under "would be overwritten by merge:"; keep
    // the indent, it is what makes the list read as a list.
    if (!out.includes(l)) out.push(l);
    if (out.length >= limit) break;
  }
  return out;
}
