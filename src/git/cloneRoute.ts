/**
 * Use the interactive Termux route for HTTPS clones without saved credentials.
 * Older runners omit credsConfigured, so try the companion first when the
 * value is unknown.
 */
export type CloneRoute = "companion" | "termux";

/**
 * Clone into the runtime scratch directory with --no-checkout. The runner
 * handles collisions before writing to the vault. Keep the credential file in
 * Termux and return null until the absolute path is known.
 */
export function manualCloneCommand(opts: {
  url: string;
  /** The vault as TERMUX sees it (repository path hint), absolute. */
  vaultPath: string;
  /** Obsidian's config directory name, usually `.obsidian`. */
  configDir: string;
  profileId: string;
  filter?: string;
  depth?: number;
}): string | null {
  const vault = opts.vaultPath.trim().replace(/\/+$/, "");
  if (vault === "" || !vault.startsWith("/") || opts.profileId === "") return null;
  const dir = `${vault}/${opts.configDir}/plugins/native-git-bridge/runtime/clone-tmp/repo`;
  const extras =
    (opts.filter !== undefined ? ` --filter=${opts.filter}` : "") +
    (opts.depth !== undefined ? ` --depth ${opts.depth}` : "");
  // Git accumulates helpers across scopes. Reset the list before adding the
  // profile store so inherited helpers cannot shadow it.
  const helper =
    `-c credential.helper= ` +
    `-c credential.helper="store --file=$HOME/.config/native-git-bridge/creds/${opts.profileId}"`;
  return `rm -rf "${dir}" && git clone --no-checkout --progress${extras} ${helper} -- "${opts.url}" "${dir}"`;
}

export function cloneRoute(opts: {
  url: string;
  replaceExisting: boolean;
  /** From the last status; null when the runner did not report it. */
  credsConfigured: boolean | null;
}): CloneRoute {
  if (!opts.url.startsWith("https://")) return "companion";
  if (!opts.replaceExisting) return "termux";
  if (opts.credsConfigured === false) return "termux";
  return "companion";
}
