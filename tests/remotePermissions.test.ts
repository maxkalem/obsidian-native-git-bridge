import { describe, expect, it } from "vitest";
import {
  ALL_ALLOWED,
  allowedForAutomatic,
  looksLikePushDenied,
  planSync,
  pushRefusedForSize,
  singleRequestFor,
} from "../src/ops/remotePermissions";

describe("planSync", () => {
  it("is the runner's own sync when everything is allowed", () => {
    expect(planSync(ALL_ALLOWED)).toEqual({ kind: "sync" });
  });

  it("is only a pull for a device that reads and does not write", () => {
    expect(planSync({ pull: true, commit: false, push: false })).toEqual({ kind: "steps", steps: ["pull"] });
  });

  it("keeps a sync's order for whatever is left", () => {
    expect(planSync({ pull: true, commit: true, push: false })).toEqual({ kind: "steps", steps: ["pull", "commit"] });
    expect(planSync({ pull: false, commit: true, push: true })).toEqual({ kind: "steps", steps: ["commit", "push"] });
    expect(planSync({ pull: true, commit: false, push: true })).toEqual({ kind: "steps", steps: ["pull", "push"] });
  });

  it("is nothing when nothing is allowed", () => {
    expect(planSync({ pull: false, commit: false, push: false })).toEqual({ kind: "none" });
  });
});

describe("allowedForAutomatic", () => {
  it("changes nothing while no push has been refused", () => {
    expect(allowedForAutomatic(ALL_ALLOWED, false)).toEqual(ALL_ALLOWED);
  });

  it("stops automatic commits and pushes after a refusal and keeps pulling", () => {
    expect(allowedForAutomatic(ALL_ALLOWED, true)).toEqual({ pull: true, commit: false, push: false });
  });

  it("does not switch a pull back on that the user switched off", () => {
    expect(allowedForAutomatic({ pull: false, commit: true, push: true }, true)).toEqual({
      pull: false,
      commit: false,
      push: false,
    });
  });
});

describe("singleRequestFor", () => {
  it("sends the whole sync when the device may do all of it", () => {
    expect(singleRequestFor(ALL_ALLOWED)).toBe("sync");
  });

  it("prefers recording the work over fetching, and sends nothing when nothing is allowed", () => {
    expect(singleRequestFor({ pull: true, commit: true, push: false })).toBe("commit");
    expect(singleRequestFor({ pull: true, commit: false, push: false })).toBe("pull");
    expect(singleRequestFor({ pull: false, commit: false, push: true })).toBeNull();
    expect(singleRequestFor({ pull: false, commit: false, push: false })).toBeNull();
  });
});

describe("looksLikePushDenied", () => {
  it.each([
    ["remote: Permission to owner/repo.git denied to reader.\nfatal: unable to access 'https://github.com/owner/repo.git/': The requested URL returned error: 403"],
    ["ERROR: Permission to owner/repo.git denied to reader.\nfatal: Could not read from remote repository."],
    ["ERROR: The key you are authenticating with has been marked as read only."],
    ["ERROR: This repository was archived so it is read-only."],
    ["remote: You are not allowed to push code to this project."],
    ["remote: GitLab: You are not allowed to push code to protected branches on this project."],
    [" ! [remote rejected] main -> main (protected branch hook declined)"],
    ["remote: error: GH006: Protected branch update failed for refs/heads/main."],
  ])("recognises a refusal about rights: %s", (text) => {
    expect(looksLikePushDenied(text)).toBe(true);
    expect(looksLikePushDenied("", text)).toBe(true);
  });

  it.each([
    [" ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs"],
    [" ! [rejected]        main -> main (non-fast-forward)"],
    ["fatal: Authentication failed for 'https://github.com/owner/repo.git/'"],
    ["fatal: could not read Username for 'https://github.com': terminal prompts disabled"],
    ["fatal: unable to access 'https://github.com/o/r.git/': Could not resolve host: github.com"],
    ["Everything up-to-date"],
    [""],
  ])("leaves an ordinary failure alone: %s", (text) => {
    expect(looksLikePushDenied(text)).toBe(false);
  });
});

describe("a server that takes no pushes at all", () => {
  it("reads git's own daemon refusing the push as a denial", () => {
    expect(looksLikePushDenied("fatal: remote error: access denied or repository not exported: /ngb-qa.git")).toBe(true);
    expect(looksLikePushDenied("fatal: remote error: service not enabled: /ngb-qa.git")).toBe(true);
    expect(looksLikePushDenied("remote: error: insufficient permission for adding an object to repository database ./objects")).toBe(true);
  });

  it("does not read an unreachable server or a rejected non-fast-forward as one", () => {
    expect(looksLikePushDenied("fatal: unable to access 'https://example.com/r.git/': Could not resolve host: example.com")).toBe(false);
    expect(looksLikePushDenied("! [rejected] main -> main (fetch first)")).toBe(false);
  });
});

describe("a push the remote refused for its size", () => {
  it("is certain when the remote says so", () => {
    expect(
      pushRefusedForSize(
        "remote: error: GH001: Large files detected. You may want to try Git Large File Storage\nremote: error: File big.bin is 150.00 MB; this exceeds GitHub's file size limit of 100.00 MB"
      )
    ).toBe("certain");
    expect(pushRefusedForSize("remote: fatal: pack exceeds maximum allowed size (2.00 GiB)")).toBe("certain");
    expect(pushRefusedForSize("error: RPC failed; HTTP 413 curl 22 The requested URL returned error: 413")).toBe("certain");
  });

  it("is likely when the connection broke while the pack was sent", () => {
    expect(
      pushRefusedForSize(
        "error: RPC failed; HTTP 500 curl 22 The requested URL returned error: 500\nsend-pack: unexpected disconnect while reading sideband packet\nfatal: the remote end hung up unexpectedly"
      )
    ).toBe("likely");
    expect(pushRefusedForSize("Writing objects: 40% (4/10)\nfatal: the remote end hung up unexpectedly")).toBe("likely");
  });

  it("is neither for the ordinary refusals, a lost login or a push this plugin stopped", () => {
    expect(pushRefusedForSize("! [rejected] main -> main (fetch first)")).toBeNull();
    expect(pushRefusedForSize("remote: Permission to a/b.git denied to c.")).toBeNull();
    expect(pushRefusedForSize("fatal: Authentication failed for 'https://example.invalid/a.git'")).toBeNull();
    expect(pushRefusedForSize("fatal: the remote end hung up unexpectedly")).toBeNull();
    expect(
      pushRefusedForSize("send-pack: unexpected disconnect\n(stopped: nothing arrived from the remote for 120s)")
    ).toBeNull();
    expect(pushRefusedForSize("", "")).toBeNull();
  });
});
