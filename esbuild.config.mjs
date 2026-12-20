import esbuild from "esbuild";
import fs from "fs";
import process from "process";

/*
 * The manifest version does not identify a build: every build between two
 * releases carries the same one. The stamp does. It is UTC, yyMMdd.HHmm
 * followed by the milliseconds, written into the banner below and into the
 * log entry the plugin adds on every load, so an installed main.js can be
 * matched against the build it came from.
 *
 * NGB_BUILD_STAMP overrides it. CI passes the stamp read from the committed
 * main.js, so its fresh build can still be compared byte for byte with what
 * was committed.
 */
function buildStamp() {
  const fromEnv = process.env.NGB_BUILD_STAMP;
  if (fromEnv !== undefined && fromEnv !== "") {
    if (!/^\d{6}\.\d{7}$/.test(fromEnv)) {
      console.error(`NGB_BUILD_STAMP is not a build stamp: ${fromEnv}`);
      process.exit(1);
    }
    return fromEnv;
  }
  const d = new Date();
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return (
    p(d.getUTCFullYear() % 100) + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) +
    "." + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCMilliseconds(), 3)
  );
}

const stamp = buildStamp();

const banner = `/*
Obsidian Native Git Bridge - bundled output.
Build: ${stamp}
*/`;

const prod = process.argv[2] === "production";

/**
 * Keep the manual install folder in sync with the root files used by BRAT and
 * releases.
 */
function syncStaticFiles() {
  const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
  const { version, minAppVersion } = read("manifest.json");
  const lock = read("package-lock.json");
  if (read("package.json").version !== version ||
      lock.version !== version || lock.packages[""].version !== version) {
    throw new Error(`Package versions must match manifest.json (${version})`);
  }
  if (!minAppVersion || read("versions.json")[version] !== minAppVersion) {
    throw new Error(`versions.json must map ${version} to ${minAppVersion}`);
  }

  for (const f of ["manifest.json", "styles.css"]) {
    fs.copyFileSync(f, `native-git-bridge/${f}`);
  }
}

syncStaticFiles();

const ctx = await esbuild.context({
  banner: { js: banner },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian", "electron", "@codemirror/*", "@lezer/*"],
  format: "cjs",
  target: "es2021",
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  treeShaking: true,
  // NGB_GITHUB_OAUTH_SECRET is set only by the release workflow (and by hand
  // for a test build): the committed main.js never carries the secret.
  define: {
    __NGB_BUILD__: JSON.stringify(stamp),
    __NGB_GITHUB_OAUTH_SECRET__: JSON.stringify(process.env.NGB_GITHUB_OAUTH_SECRET ?? ""),
  },
  // Obsidian's convention (and its release verification) expects main.js in
  // the repository root; the copy under native-git-bridge/ is for manual
  // installs and is written after each build.
  outfile: "main.js",
});

if (prod) {
  await ctx.rebuild();
  fs.copyFileSync("main.js", "native-git-bridge/main.js");
  process.exit(0);
} else {
  await ctx.watch({
    onEnd: () => fs.copyFileSync("main.js", "native-git-bridge/main.js"),
  });
}
