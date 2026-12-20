import { nodeRequire } from "./gitExec";
import { callbackPage, parseCallback, type CallbackResult } from "./oauth";

interface Req {
  url?: string;
}
interface Res {
  writeHead(status: number, headers: Record<string, string>): void;
  end(body: string): void;
}
interface Server {
  listen(port: number, host: string, cb: () => void): void;
  address(): { port: number } | string | null;
  close(): void;
  on(ev: "error", cb: (e: Error) => void): void;
}
interface HttpModule {
  createServer(handler: (req: Req, res: Res) => void): Server;
}

export interface Loopback {
  redirectUri: string;
  /** Resolves with the browser's return, or { error: "timeout" }. */
  result: Promise<CallbackResult>;
  close(): void;
}

/**
 * A one-time listener on 127.0.0.1 at a port the system picks, for the
 * browser's return from the host's sign-in page. It answers only
 * /callback with the expected state, then closes.
 */
export async function openLoopback(
  state: string,
  timeoutMs = 10 * 60 * 1000,
  httpModule: unknown = nodeRequire()?.("http"),
  /** 0: any free port. */
  port = 0
): Promise<Loopback | null> {
  const http = httpModule as HttpModule | undefined;
  if (http === undefined) return null;
  let finish: (r: CallbackResult) => void = () => undefined;
  const result = new Promise<CallbackResult>((resolve) => (finish = resolve));
  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (!url.startsWith("/callback")) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    const r = parseCallback(url, state);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(callbackPage("code" in r));
    if ("error" in r && r.error === "state_mismatch") return;
    finish(r);
  });
  const bound = await new Promise<number | null>((resolve) => {
    server.on("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const a = server.address();
      resolve(typeof a === "object" && a !== null ? a.port : null);
    });
  });
  if (bound === null) return null;
  const timer = window.setTimeout(() => finish({ error: "timeout" }), timeoutMs);
  const close = (): void => {
    window.clearTimeout(timer);
    try {
      server.close();
    } catch {
      /* already closed */
    }
  };
  void result.then(close);
  return { redirectUri: `http://127.0.0.1:${bound}/callback`, result, close };
}
