/**
 * Trigger transport: the companion app is the only supported mechanism.
 *
 * The plugin opens a custom-scheme URI; the companion app (which holds
 * com.termux.permission.RUN_COMMAND) forwards a RUN_COMMAND intent to Termux
 * that executes the fixed runner script. Only the request id travels in the
 * URI — never the pairing token, never command content.
 *
 * `quiet` is the one other thing the URI may say, and it is still intent
 * rather than content: it asks the companion to forward WITHOUT acknowledging
 * back to Obsidian and without a toast. It exists for the trigger fired as
 * Obsidian leaves the foreground — the companion's ack is a startActivity of
 * obsidian://, which would drag the app the user just left back onto the
 * screen (see the companion's BridgeActivity).
 *
 * The Termux:Widget "tap a shortcut" variant was dropped: it required a manual
 * tap for every operation. The runner can still be launched by hand from
 * Termux (~/.config/native-git-bridge/runner.sh) if the companion app is
 * unavailable, which is documented as a recovery path only.
 */
export interface TriggerOutcome {
  kind: "intent" | "direct";
}

/**
 * Choose the transport by how requests run. Callers should not infer it from the
 * platform.
 */
export type BridgeKind = "companion" | "direct" | "none";

export interface PlatformFacts {
  isAndroidApp: boolean;
  isDesktopApp: boolean;
  isMacOS: boolean;
  isWin: boolean;
}

export function bridgeKindFor(p: PlatformFacts): BridgeKind {
  if (p.isAndroidApp) return "companion";
  // macOS and Windows. The direct backend is the same code on Linux, but
  // nobody has watched it run there, and a platform is switched on when it
  // has been checked, not when it compiles.
  if (p.isDesktopApp && (p.isMacOS || p.isWin)) return "direct";
  return "none";
}

export interface TriggerOptions {
  /** Forward only: no ack back to Obsidian, no toast. */
  quiet?: boolean;
}

export interface TriggerTransport {
  trigger(requestId: string, options?: TriggerOptions): TriggerOutcome;
}

export class CompanionIntentTransport implements TriggerTransport {
  constructor(
    private uriTemplate: string,
    private openUri: (uri: string) => void
  ) {}

  trigger(requestId: string, options?: TriggerOptions): TriggerOutcome {
    const safeId = encodeURIComponent(requestId);
    let uri = this.uriTemplate.replace("{id}", safeId);
    if (options?.quiet) uri += (uri.includes("?") ? "&" : "?") + "quiet=1";
    this.openUri(uri);
    return { kind: "intent" };
  }
}

/** The parts of the request queue a direct run needs; `RuntimeFS` satisfies it. */
export interface QueueFiles {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export interface QueuePaths {
  requestFile(id: string): string;
  resultFile(id: string): string;
  cancelFile(id: string): string;
}

/** What a request file must hold before anything is run for it. */
export interface QueuedRequest {
  protocolVersion: number;
  id: string;
  action: string;
}

/**
 * On desktop the queue format stays the same, but Git runs on demand in this
 * process without a listening service.
 */
export class DirectGitTransport<Req extends QueuedRequest, Res extends { id: string }> implements TriggerTransport {
  constructor(
    private files: QueueFiles,
    private paths: QueuePaths,
    private run: (req: Req) => Promise<Res>,
    private refuse: (req: QueuedRequest, code: string, message: string) => Res
  ) {}

  trigger(requestId: string): TriggerOutcome {
    void this.process(requestId);
    return { kind: "direct" };
  }

  /** Exposed for tests; `trigger` is the entry point. */
  async process(requestId: string): Promise<void> {
    const reqFile = this.paths.requestFile(requestId);
    let req: Req;
    try {
      req = JSON.parse(await this.files.read(reqFile)) as Req;
    } catch {
      // No readable request means nothing to answer; the waiting side times
      // out and says so, as it does when a trigger is lost on Android.
      return;
    }
    if (typeof req !== "object" || req === null || req.id !== requestId) return;
    let result: Res;
    try {
      if (await this.files.exists(this.paths.cancelFile(requestId))) {
        result = this.refuse(req, "CANCELLED", "The request was cancelled before it started.");
      } else {
        result = await this.run(req);
      }
    } catch (e) {
      result = this.refuse(req, "RUNNER_INTERNAL", e instanceof Error ? e.message : String(e));
    }
    await this.files.write(this.paths.resultFile(requestId), JSON.stringify(result, null, 2));
    try {
      await this.files.remove(reqFile);
    } catch {
      /* the sweep removes it later */
    }
  }
}
