// Gather every registry job's runner.json (written by registry/runner-info.sh)
// into one regions.json for the date: region id -> { runs: [...] }.
//
//   node collect-regions.js <results-dir> <output-file>
//
// <results-dir> is searched the way process-results.sh resolves results:
// downloaded artifact folders (results-<fixture>-<variation>[@region]/) and
// local run folders (<fixture>/<variation>[@region]/). The region comes from
// the folder name, the same rule that names the published files, so the two
// cannot disagree; a runner.json's own `region` field is only a fallback.
//
// Writes nothing when no job left a runner.json, so a date without regions
// stays a date without regions.json rather than one with an empty file.
const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_REGION = "na";
const REGION = /^[a-z]{2,8}$/;
const FIXTURES = ["astro", "babylon", "large", "next", "run", "svelte", "vue"];

/** `registry-clean@eu` -> { variation: "registry-clean", region: "eu" }. */
const splitRegion = (published) => {
  const at = published.lastIndexOf("@");
  if (at <= 0) return { variation: published, region: DEFAULT_REGION };
  const region = published.slice(at + 1);
  if (!REGION.test(region)) return { variation: published, region: DEFAULT_REGION };
  return { variation: published.slice(0, at), region };
};

/** Every runner.json under the results tree, with the fixture and published variation it belongs to. */
const findRunnerFiles = (resultsDir) => {
  const found = [];
  if (!fs.existsSync(resultsDir)) return found;
  for (const entry of fs.readdirSync(resultsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(resultsDir, entry.name);

    // results-<fixture>-<variation>[@region]/runner.json (CI artifacts)
    const artifact = /^results-([a-z]+)-(registry-.+)$/.exec(entry.name);
    if (artifact) {
      const file = path.join(dir, "runner.json");
      if (fs.existsSync(file)) found.push({ file, fixture: artifact[1], published: artifact[2] });
      continue;
    }

    // <fixture>/<variation>[@region]/runner.json (local runs)
    if (!FIXTURES.includes(entry.name)) continue;
    for (const sub of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!sub.isDirectory() || !sub.name.startsWith("registry-")) continue;
      const file = path.join(dir, sub.name, "runner.json");
      if (fs.existsSync(file)) found.push({ file, fixture: entry.name, published: sub.name });
    }
  }
  return found;
};

const collectRegions = (resultsDir) => {
  const regions = {};
  const seen = new Set();
  for (const { file, fixture, published } of findRunnerFiles(resultsDir)) {
    // An artifact folder and a local folder for the same job are one job.
    const key = `${fixture}/${published}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let run;
    try {
      run = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (error) {
      console.warn(`Warning: skipping unreadable ${file}: ${error.message}`);
      continue;
    }
    if (typeof run !== "object" || run === null || Array.isArray(run)) continue;

    const { variation, region } = splitRegion(published);
    const { region: _ignored, ...rest } = run;
    (regions[region] ??= { runs: [] }).runs.push({ ...rest, fixture, variation });
  }
  for (const value of Object.values(regions)) {
    value.runs.sort(
      (a, b) => a.variation.localeCompare(b.variation) || a.fixture.localeCompare(b.fixture),
    );
  }
  return regions;
};

module.exports = { collectRegions, splitRegion };

if (require.main === module) {
  const [resultsDir, outputFile] = process.argv.slice(2);
  if (!resultsDir || !outputFile) {
    console.error("Usage: node collect-regions.js <results-dir> <output-file>");
    process.exit(1);
  }
  const regions = collectRegions(resultsDir);
  const count = Object.values(regions).reduce((n, r) => n + r.runs.length, 0);
  if (count === 0) {
    console.log("No runner.json files found; not writing regions.json");
    process.exit(0);
  }
  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  fs.writeFileSync(outputFile, `${JSON.stringify(regions, null, 2)}\n`);
  for (const [region, { runs }] of Object.entries(regions)) {
    const where = [
      ...new Set(
        runs.map((r) =>
          r.cloud ? `${r.cloud.provider ?? "?"} ${r.cloud.region ?? "?"}` : "unknown location",
        ),
      ),
    ];
    console.log(`regions.json: ${region}: ${runs.length} jobs (${where.join(", ")})`);
  }
}
