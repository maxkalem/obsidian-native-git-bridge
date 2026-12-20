import type { GitStatusSummary } from "../types";
import { toVault, type RootOffset } from "../git/repoRoot";

/**
 * Key signs by vault path for constant-time explorer lookups. Predictions fill
 * gaps until the next status confirms or replaces them.
 */

/**
 * Resolve overlapping groups by priority. Propagate deletions to parent folders
 * even when the file row is gone.
 */
export type FileSign = "conflict" | "deleted" | "added" | "modified" | "untracked";

/**
 * What a folder shows for what lies under it. One kind of change below gives
 * the folder that kind; several kinds give "mixed"; a conflict anywhere below
 * wins outright, because it is the one thing the user has to go and resolve.
 */
export type FolderSign = "conflict" | "mixed" | "deleted" | "added" | "modified" | "untracked";

/** The signs a vault event can predict before git has looked. */
export type PredictedSign = "modified" | "untracked";

export interface ExplorerSigns {
  /** Confirmed by git, after the predictions that remove a file are applied. */
  files: Map<string, FileSign>;
  /** Guessed from vault events; only for paths with no confirmed sign. */
  predicted: Map<string, PredictedSign>;
  folders: Map<string, FolderSign>;
  /** Folders whose dot rests on predictions alone; a confirmed change below outranks a guess. */
  predictedFolders: Set<string>;
}

const EMPTY: ExplorerSigns = { files: new Map(), predicted: new Map(), folders: new Map(), predictedFolders: new Set() };

const RANK: Record<FileSign, number> = { conflict: 5, deleted: 4, added: 3, modified: 2, untracked: 1 };

function strip(path: string): string {
  return path.replace(/\/+$/, "");
}

/** Keep signs to one letter and distinguish states without relying on color. */
export function signLetter(sign: FileSign | PredictedSign, predicted = false): string {
  let letter: string;
  switch (sign) {
    case "conflict":
      letter = "!";
      break;
    case "deleted":
      letter = "";
      break;
    case "added":
      letter = "A";
      break;
    case "modified":
      letter = "M";
      break;
    case "untracked":
      letter = "U";
      break;
  }
  return predicted ? letter.toLowerCase() : letter;
}

/** The tooltip for a sign, for devices that have one. */
export function signTitle(sign: FileSign | FolderSign, predicted = false): string {
  const base = (() => {
    switch (sign) {
      case "conflict":
        return "Conflict";
      case "deleted":
        return "Deleted";
      case "added":
        return "Added";
      case "modified":
        return "Modified";
      case "untracked":
        return "Untracked";
      case "mixed":
        return "Several kinds of changes";
    }
  })();
  return predicted ? `${base} (not confirmed by git yet)` : base;
}

/** The tooltip for a folder's dot. */
export function folderTitle(sign: FolderSign): string {
  return sign === "mixed" ? "Several kinds of changes inside" : `${signTitle(sign)} inside`;
}

/** Timestamp predictions so the next applicable status can retire them. */
export interface Prediction {
  sign: PredictedSign | "deleted" | "gone";
  at: number;
}

/** Keyed by VAULT path, like the table. */
export type Predictions = Map<string, Prediction>;

export type VaultEvent =
  | { kind: "modify" | "create" | "delete"; path: string }
  | { kind: "rename"; path: string; oldPath: string };

/**
 * Predict the next Git status. Editing a newly created file still leaves it
 * added.
 */
export function predictFromEvent(
  predictions: Predictions,
  confirmed: Map<string, FileSign>,
  event: VaultEvent,
  at: number
): void {
  if (event.kind === "rename") {
    predictFromEvent(predictions, confirmed, { kind: "delete", path: event.oldPath }, at);
    predictFromEvent(predictions, confirmed, { kind: "create", path: event.path }, at);
    return;
  }
  const path = event.path;
  const have = confirmed.get(path);
  const guess = predictions.get(path);
  const exists = have !== undefined && have !== "deleted";
  switch (event.kind) {
    case "modify":
    case "create": {
      if (guess !== undefined && (guess.sign === "modified" || guess.sign === "untracked")) {
        guess.at = at;
        return;
      }
      if (exists) {
        // A file git knows is back, or was only written: whatever git said
        // about it still holds, and a guess that it was gone is withdrawn.
        if (guess !== undefined) predictions.delete(path);
        return;
      }
      // Not listed by git, or listed as deleted. An edit to a file git does
      // not list is an edit to a clean tracked file; a deleted file written
      // again is that tracked file modified; a new path is a new file.
      const sign = event.kind === "modify" || have === "deleted" ? "modified" : "untracked";
      predictions.set(path, { sign, at });
      return;
    }
    case "delete": {
      if (guess !== undefined && guess.sign === "untracked") {
        // Created and deleted between two statuses: git never saw it.
        predictions.delete(path);
        return;
      }
      if (have === "deleted" || have === "conflict") return;
      // An untracked file deleted is nothing for git to report; a tracked
      // one deleted is a deletion, whatever its content did before.
      predictions.set(path, { sign: have === "untracked" ? "gone" : "deleted", at });
      return;
    }
  }
}

/**
 * Retire every prediction made before `before`: a status whose run started
 * then has seen the files as they are, so what it confirmed is in the table
 * and what it did not confirm was wrong.
 */
export function prunePredictions(predictions: Predictions, before: number): void {
  for (const [path, p] of predictions) {
    if (p.at < before) predictions.delete(path);
  }
}

/** The confirmed half of the table: one status, nothing guessed. */
export function confirmedSigns(status: GitStatusSummary | undefined, offset: RootOffset): Map<string, FileSign> {
  const files = new Map<string, FileSign>();
  if (!status) return files;
  const put = (repoPath: string, sign: FileSign) => {
    const v = toVault(offset, strip(repoPath));
    if (v === null || v === "") return;
    const have = files.get(v);
    if (have === undefined || RANK[sign] > RANK[have]) files.set(v, sign);
  };
  for (const e of status.conflicted) put(e.path, "conflict");
  for (const e of status.staged) {
    if (e.index === "D") put(e.path, "deleted");
    else if (e.index === "A") put(e.path, "added");
    else put(e.path, "modified");
    // A staged rename lists its old name too; that file is gone from disk.
    if (e.origPath) put(e.origPath, "deleted");
  }
  for (const e of status.unstaged) {
    if (e.worktree === "D") put(e.path, "deleted");
    else put(e.path, "modified");
  }
  // Expand collapsed directories only when the runner supplies
  // untrackedChildren.
  for (const u of status.untracked) {
    if (u.endsWith("/")) {
      const children = status.untrackedChildren?.[u];
      if (children && children.length > 0) {
        for (const c of children) put(c, "untracked");
      } else {
        const v = toVault(offset, strip(u));
        if (v !== null && v !== "") files.set(v, "untracked");
      }
    } else {
      put(u, "untracked");
    }
  }
  return files;
}

/**
 * Prefer confirmed file signs. Keep a folder marked when its only change is a
 * deletion.
 */
export function computeExplorerSigns(
  status: GitStatusSummary | undefined,
  offset: RootOffset,
  predictions: Predictions = new Map()
): ExplorerSigns {
  if (!status && predictions.size === 0) return EMPTY;
  const files = confirmedSigns(status, offset);
  const predicted = new Map<string, PredictedSign>();
  for (const [path, p] of predictions) {
    const have = files.get(path);
    if (p.sign === "gone") {
      files.delete(path);
      continue;
    }
    if (p.sign === "deleted") {
      // Counted with the confirmed ones on purpose: the folder's dot for a
      // deletion is the same muted grey whether git has seen it yet or not.
      if (have !== "conflict") files.set(path, "deleted");
      continue;
    }
    if (have !== undefined && have !== "deleted") continue;
    files.delete(path);
    predicted.set(path, p.sign);
  }
  // Every ancestor of a marked path carries the worst thing below it. Walked
  // once per file, so the cost is the number of changed files times their
  // depth: never the size of the vault.
  const folders = new Map<string, FolderSign>();
  const mark = (path: string, sign: FileSign) => {
    const parts = path.split("/");
    for (let i = parts.length - 1; i >= 1; i--) {
      const folder = parts.slice(0, i).join("/");
      const have = folders.get(folder);
      if (have === "conflict") continue;
      if (sign === "conflict") folders.set(folder, "conflict");
      else if (have === undefined) folders.set(folder, sign);
      else if (have !== sign) folders.set(folder, "mixed");
    }
  };
  for (const [path, sign] of files) mark(path, sign);
  const confirmedFolders = new Set(folders.keys());
  for (const [path, sign] of predicted) mark(path, sign);
  const predictedFolders = new Set<string>();
  for (const folder of folders.keys()) if (!confirmedFolders.has(folder)) predictedFolders.add(folder);
  return { files, predicted, folders, predictedFolders };
}
