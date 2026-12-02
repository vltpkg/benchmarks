const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const test = require("node:test");

const { collectRegions, splitRegion } = require("./collect-regions.js");

const tree = (t, files) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "collect-regions-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [file, content] of Object.entries(files)) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, typeof content === "string" ? content : JSON.stringify(content));
  }
  return root;
};

test("splits a region suffix the way packages/types does", () => {
  assert.deepEqual(splitRegion("registry-clean"), { variation: "registry-clean", region: "na" });
  assert.deepEqual(splitRegion("registry-clean@eu"), { variation: "registry-clean", region: "eu" });
  assert.deepEqual(splitRegion("registry-clean@EU"), {
    variation: "registry-clean@EU",
    region: "na",
  });
});

test("groups artifact runner files by the region in the folder name", (t) => {
  const root = tree(t, {
    "results-next-registry-clean/runner.json": { region: "na", cloud: { provider: "azure" } },
    "results-next-registry-clean@eu/runner.json": { region: "na", cloud: { provider: "aws" } },
    "results-astro-registry-lockfile@eu/runner.json": { cloud: { provider: "aws" } },
    "results-next-clean/runner.json": { ignored: true },
    "results-next-registry-clean/benchmarks.json": { results: [] },
  });
  const regions = collectRegions(root);
  assert.deepEqual(Object.keys(regions).sort(), ["eu", "na"]);
  assert.deepEqual(regions.na.runs, [
    { cloud: { provider: "azure" }, fixture: "next", variation: "registry-clean" },
  ]);
  // The folder says eu; the file's own (wrong) region field is not trusted.
  assert.deepEqual(
    regions.eu.runs.map((r) => `${r.fixture} ${r.variation}`),
    ["next registry-clean", "astro registry-lockfile"],
  );
});

test("reads local run folders and counts a job once when both layouts hold it", (t) => {
  const root = tree(t, {
    "next/registry-clean@eu/runner.json": { arch: "ARM64" },
    "results-next-registry-clean@eu/runner.json": { arch: "ARM64" },
    "next/clean/runner.json": { arch: "ignored" },
  });
  const regions = collectRegions(root);
  assert.equal(regions.eu.runs.length, 1);
  assert.equal(regions.na, undefined);
});

test("skips a runner file that does not parse", (t) => {
  const root = tree(t, { "results-vue-registry-clean@eu/runner.json": "{not json" });
  assert.deepEqual(collectRegions(root), {});
});

test("writes no file when no job recorded where it ran", (t) => {
  const root = tree(t, { "results-next-registry-clean/benchmarks.json": { results: [] } });
  const out = path.join(root, "out", "regions.json");
  execFileSync(process.execPath, [path.join(__dirname, "collect-regions.js"), root, out]);
  assert.equal(fs.existsSync(out), false);
});
