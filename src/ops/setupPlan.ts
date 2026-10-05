/**
 * Keep setup decisions independent of the UI so both routes produce the same
 * intent.
 */

export type SetupMode = "clone" | "create";

/**
 * `vault`: the vault is the repository (the usual case). `above`: the vault
 * is one folder of a larger repository, `above` folders up. `inside`: the
 * repository is one folder of the vault, named by `inside`.
 */
export type SetupLayout = "vault" | "above" | "inside";

export interface SetupChoice {
  mode: SetupMode;
  /** Validated remote URL; clone only. */
  url: string;
  /** A partial clone (`blob:none`): file content arrives on demand. */
  lightweight: boolean;
  layout: SetupLayout;
  /** Folders between the vault and the repository root; `above` only, 1..8. */
  above: number;
  /** The repository folder relative to the vault; `inside` only. */
  inside: string;
  /** The branch to follow, when chosen; empty means the remote's default. */
  branch: string;
}

export const DEFAULT_SETUP_CHOICE: SetupChoice = {
  mode: "clone",
  url: "",
  lightweight: false,
  layout: "vault",
  above: 1,
  inside: "",
  branch: "",
};

/**
 * The paste route delegates pairing to the installer. Direct setup sends
 * requests through the existing runner.
 */
export type SetupRoute = "paste" | "direct";

export function setupRoute(choice: SetupChoice, paired: boolean): SetupRoute {
  if (choice.layout === "above") return "paste";
  return paired ? "direct" : "paste";
}

/** What `runtime/setup.json` carries for the installer. */
export interface SetupIntent {
  createdAt: string;
  vault: string;
  /** 0 when the vault is the repository or the repository is inside it. */
  repoAbove: number;
  repoInVault?: string;
  cloneUrl?: string;
  branch?: string;
  create?: boolean;
  hideOutside?: boolean;
}

export function intentFor(choice: SetupChoice, vaultName: string, now: Date): SetupIntent {
  const intent: SetupIntent = {
    createdAt: now.toISOString(),
    vault: vaultName,
    repoAbove: choice.layout === "above" ? choice.above : 0,
  };
  if (choice.layout === "inside" && choice.inside !== "") intent.repoInVault = choice.inside;
  if (choice.mode === "clone") {
    intent.cloneUrl = choice.url;
    if (choice.branch !== "") intent.branch = choice.branch;
  } else {
    intent.create = true;
  }
  // The rest of a larger repository is hidden on this device without asking:
  // the hidden folders join the
  // protected set so nothing outside the vault can be committed from here.
  if (choice.layout === "above") intent.hideOutside = true;
  return intent;
}

/**
 * Whether the branch has to be asked: only when the remote has several. The
 * answer carries the default so the question can mark it.
 */
export function branchQuestion(branches: readonly string[], defaultBranch: string): { ask: boolean; branch: string } {
  const list = branches.filter((b) => b.trim() !== "");
  if (list.length <= 1) return { ask: false, branch: list[0] ?? "" };
  return { ask: true, branch: defaultBranch !== "" && list.includes(defaultBranch) ? defaultBranch : (list[0] ?? "") };
}

/**
 * The summary the last screen shows before the one action, in plain words
 * and with the git verb the user can recognise.
 */
export function describeChoice(choice: SetupChoice, vaultName: string): string[] {
  const lines: string[] = [];
  if (choice.mode === "clone") {
    lines.push(`Clone ${choice.url}${choice.branch ? ` (branch ${choice.branch})` : ""}${choice.lightweight ? ", lightweight" : ""}.`);
  } else {
    lines.push("Create a new, empty repository (branch main).");
  }
  switch (choice.layout) {
    case "vault":
      lines.push(`The repository is this vault, ${vaultName}.`);
      break;
    case "above":
      lines.push(
        choice.above === 1
          ? `The repository is the folder that contains this vault; ${vaultName} is one folder of it. The rest of the repository is hidden on this device.`
          : `The repository root is ${choice.above} folders above this vault. The rest of the repository is hidden on this device.`
      );
      break;
    case "inside":
      lines.push(`The repository is the folder ${choice.inside} inside this vault. Notes outside it stay out of git.`);
      break;
  }
  lines.push(
    choice.mode === "clone"
      ? "What this vault already holds is kept and staged, not committed; your first sync commits it."
      : "What this vault already holds is staged, not committed; your first sync commits it."
  );
  return lines;
}

/** A folder name for the `inside` layout: relative, inside the vault, not the config directory. */
export function validInsideFolder(raw: string, configDir: string): { ok: true; folder: string } | { ok: false; reason: string } {
  const folder = raw.trim().replace(/^\/+|\/+$/g, "");
  if (folder === "") return { ok: false, reason: "Name the folder, relative to the vault root (for example project or Work/project)." };
  if (folder.startsWith("..") || folder.includes("/../") || folder.endsWith("/..") || folder.includes("\\"))
    return { ok: false, reason: "The folder has to be inside the vault." };
  if (folder === configDir || folder.startsWith(`${configDir}/`))
    return { ok: false, reason: `${configDir} is Obsidian's own folder and cannot be the repository.` };
  return { ok: true, folder };
}
