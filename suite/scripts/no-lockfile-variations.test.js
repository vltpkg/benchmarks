const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const test = require("node:test");

// The variations that start every timed install without a lockfile must remove
// every lockfile, not only the one the next tool writes: the tools read each
// other's (vlt seeds a first install from package-lock.json, bun, deno, upm
// and aube from several, see BENCH_LOCKFILES in clean-helpers.sh). Listed
// here on its own, so dropping a name there fails a test.
const LOCKFILES = [
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "vlt-lock.json",
  "bun.lock",
  "bun.lockb",
  "deno.lock",
  "aube-lock.yaml",
  "upm.lock",
];
const PMS = ["npm", "yarn", "berry", "zpm", "pnpm", "vlt", "bun", "deno", "aube", "upm"];
// berry and zpm need a yarn.lock to treat the fixture as their own project, so
// their setup step touches an empty one (BENCH_SETUP_BERRY in common.sh).
const EMPTY_YARN_LOCK = new Set(["berry", "zpm"]);

const lockfilesIn = (dir) =>
  LOCKFILES.filter((name) => fs.existsSync(path.join(dir, name))).map(
    (name) => `${name} (${fs.statSync(path.join(dir, name)).size} bytes)`,
  );
const expectedFor = (pm) => (EMPTY_YARN_LOCK.has(pm) ? ["yarn.lock (0 bytes)"] : []);
const leaveEveryLockfile = (dir) => {
  for (const name of LOCKFILES) fs.writeFileSync(path.join(dir, name), `left by another tool\n`);
};
// spawnSync, but without blocking the event loop, so the variation tests below
// really run side by side
const run = (command, args, options) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let stderr = "";
    child.stdout.resume();
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stderr }));
  });

test("clean_lockfiles removes every lockfile any tool reads, and leaves node_modules alone", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clean-lockfiles-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  leaveEveryLockfile(dir);
  fs.writeFileSync(path.join(dir, "package.json"), "{}\n");
  // the lockfiles a tool keeps in node_modules go with node_modules
  fs.mkdirSync(path.join(dir, "node_modules"));
  fs.writeFileSync(path.join(dir, "node_modules", ".package-lock.json"), "{}\n");
  fs.writeFileSync(path.join(dir, "node_modules", ".vlt-lock.json"), "{}\n");

  const result = spawnSync("bash", ["-c", 'source "$HELPERS" >/dev/null; clean_lockfiles'], {
    cwd: dir,
    encoding: "utf8",
    env: { PATH: process.env.PATH, HOME: dir, HELPERS: path.join(__dirname, "clean-helpers.sh") },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(lockfilesIn(dir), []);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["node_modules", "package.json"]);
  assert.deepEqual(fs.readdirSync(path.join(dir, "node_modules")).sort(), [".package-lock.json", ".vlt-lock.json"]);
});

// Runs a variation script with every tool, hyperfine and strace stubbed, like
// ci-setup-prepare.test.js. Each tool's `install` writes the lockfile that tool
// writes. The hyperfine stub records its argv, so the test can run each tool's
// --prepare by hand. The strace stub records which lockfiles are there when a
// counted install starts, then writes every lockfile, as if that tool had left
// them all behind for the next one. Nothing touches the real home or caches:
// HOME and the fixture are temporary directories and XDG_* / npm_config_* are
// not passed on. `sleep` returns at once: the prepares' `sleep 1` and the polls
// of wait_for_vlt_background only cost time here.
function setup(t, variation) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "no-lockfile-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const bin = path.join(dir, "bin");
  const home = path.join(dir, "home");
  const fixture = path.join(dir, "fixtures", "next");
  const commandLog = path.join(dir, "commands.txt");
  const seenLog = path.join(dir, "seen.txt");
  const argvFile = path.join(dir, "hyperfine-argv.json");
  for (const d of [bin, home, path.join(fixture, "packages", "a")]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(fixture, "package.json"), '{"name":"next","version":"1.0.0"}\n');
  // a workspace, so vlt's setup step (migrate_workspace_protocol) runs too
  fs.writeFileSync(path.join(fixture, "packages", "a", "package.json"), '{"name":"a","version":"1.0.0"}\n');
  fs.writeFileSync(commandLog, "");
  fs.writeFileSync(seenLog, "");

  const tool = (file, lockfile) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(
      file,
      `#!/bin/sh
printf '%s %s\\n' "$0" "$*" >> "$COMMAND_LOG"
if [ "$1" = install ]; then
  printf 'written by %s\\n' "$0" > ${lockfile}
fi
exit 0
`,
      { mode: 0o755 },
    );
  };
  tool(path.join(bin, "npm"), "package-lock.json");
  // Yarn 1, berry and zpm live where pm-bins.sh says, under HOME
  tool(path.join(home, ".bench-pms", "yarn", "bin", "yarn"), "yarn.lock");
  tool(path.join(home, ".bench-pms", "corepack", "bin", "yarn"), "yarn.lock");
  tool(path.join(home, ".yarn", "switch", "bin", "yarn"), "yarn.lock");
  tool(path.join(bin, "pnpm"), "pnpm-lock.yaml");
  tool(path.join(bin, "vlt"), "vlt-lock.json");
  tool(path.join(bin, "bun"), "bun.lock");
  tool(path.join(bin, "deno"), "deno.lock");
  tool(path.join(bin, "aube"), "aube-lock.yaml");
  tool(path.join(bin, "upm"), "upm.lock");
  for (const name of ["nx", "vp", "corepack", "curl", "sleep"]) {
    fs.writeFileSync(path.join(bin, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  }
  // process-count.sh: strace -f -e trace=execve,execveat -o <dir>/<pm>-strace.log bash -c <install>
  fs.writeFileSync(
    path.join(bin, "strace"),
    `#!/bin/sh
out=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    bash) break ;;
    *) shift ;;
  esac
done
pm=$(basename "$out" -strace.log)
for f in ${LOCKFILES.join(" ")}; do
  [ -e "$f" ] && printf '%s %s (%s bytes)\\n' "$pm" "$f" "$(wc -c < "$f" | tr -d ' ')" >> "$SEEN_LOG"
  printf 'left by %s\\n' "$pm" > "$f"
done
printf '%s counted\\n' "$pm" >> "$SEEN_LOG"
exit 0
`,
    { mode: 0o755 },
  );
  fs.writeFileSync(
    path.join(bin, "hyperfine"),
    `#!/usr/bin/env node
require("node:fs").writeFileSync(process.env.HYPERFINE_ARGV, JSON.stringify(process.argv.slice(2)));
`,
    { mode: 0o755 },
  );

  const env = {
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    HOME: home,
    LANG: "C.UTF-8",
    // wait_for_vlt_background then only looks for this test's vlt processes
    // (none), never another run's or the user's
    BENCH_RUN_ID: `no-lockfile-test-${variation}-${process.pid}-${Date.now()}`,
    BENCH_BERRY_VERSION: "4.9.2",
    BENCH_ZPM_VERSION: "6.0.0-rc.20",
    BENCH_INCLUDE: PMS.join(","),
    BENCH_INCLUDE_REGISTRY: "npm,vlt",
    VLT_TOKEN: "test-token",
    BENCH_WARMUP: "1",
    BENCH_RUNS: "1",
    COMMAND_LOG: commandLog,
    SEEN_LOG: seenLog,
    HYPERFINE_ARGV: argvFile,
  };
  const scripts = path.resolve(__dirname);
  const runVariation = () =>
    run(
      "bash",
      [path.join(scripts, "variations", `${variation}.sh`), scripts, path.join(dir, "results"), "next", variation],
      { cwd: fixture, env },
    );
  const argv = () => JSON.parse(fs.readFileSync(argvFile, "utf8"));
  const commandNames = () =>
    argv()
      .filter((a) => a.startsWith("--command-name="))
      .map((a) => a.slice("--command-name=".length));
  // the --prepare that precedes --command-name=<name>
  const prepareOf = (name) => {
    const a = argv();
    const i = a.indexOf(`--command-name=${name}`);
    assert.ok(i > 0, `no command named ${name}`);
    assert.match(a[i - 1], /^--prepare=/);
    return a[i - 1].slice("--prepare=".length);
  };
  const runPrepare = async (name) => {
    const p = await run("sh", ["-c", prepareOf(name)], { cwd: fixture, env });
    assert.equal(p.status, 0, `${name}: ${p.stderr}`);
  };
  // by tool: whether its counted install ran, and the lockfiles it started with
  const seen = () => {
    const byPm = {};
    for (const line of fs.readFileSync(seenLog, "utf8").trim().split("\n").filter(Boolean)) {
      const [pm, ...rest] = line.split(" ");
      byPm[pm] ??= { counted: false, lockfiles: [] };
      if (rest.join(" ") === "counted") byPm[pm].counted = true;
      else byPm[pm].lockfiles.push(rest.join(" "));
    }
    return byPm;
  };
  return { fixture, runVariation, commandNames, runPrepare, seen };
}

// Each test has its own temporary directories and BENCH_RUN_ID, so they run
// side by side.
test.describe("variations without a lockfile", { concurrency: true }, () => {
  for (const variation of ["clean", "cache", "node_modules", "cache+node_modules"]) {
    test(`${variation}: every tool's timed and counted install starts without a lockfile`, async (t) => {
      const s = setup(t, variation);
      // what an earlier variation, or a fixture, could leave behind
      leaveEveryLockfile(s.fixture);
      const r = await s.runVariation();
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(s.commandNames(), PMS);

      for (const pm of PMS) {
        leaveEveryLockfile(s.fixture);
        await s.runPrepare(pm);
        assert.deepEqual(lockfilesIn(s.fixture), expectedFor(pm), `${pm}: timed install`);
      }

      // The process-count pass ran with the script (hyperfine is a stub). Each
      // counted install followed one that left every lockfile behind.
      const seen = s.seen();
      for (const pm of PMS) {
        assert.ok(seen[pm]?.counted, `${pm}: no counted install`);
        assert.deepEqual(seen[pm].lockfiles, expectedFor(pm), `${pm}: counted install`);
      }
    });
  }

  test("registry-clean: every registry's timed install starts without a lockfile", async (t) => {
    const s = setup(t, "registry-clean");
    const r = await s.runVariation();
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(s.commandNames(), ["npm", "vlt"]);
    for (const registry of ["npm", "vlt"]) {
      leaveEveryLockfile(s.fixture);
      await s.runPrepare(registry);
      assert.deepEqual(lockfilesIn(s.fixture), [], registry);
    }
  });
});
