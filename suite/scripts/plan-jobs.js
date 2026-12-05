// Split a benchmark run into its two kinds of job, for .github/workflows/benchmark.yaml.
//
// Package-manager and task-runner variations measure the client, so they run
// once, on the suite's usual runner. Registry variations measure the network
// between a runner and each registry, so they run once per REGION, each on a
// runner pinned to that region. This turns the run's inputs into both job
// lists.
//
// Inputs (environment, all JSON):
//   BENCH_FIXTURES     fixtures to run, e.g. ["next", "astro"]
//   BENCH_VARIATIONS   variations to run, registry-* and the rest mixed
//   BENCH_REGIONS      regions to run registry variations from, e.g. ["na", "eu"]
//   REGISTRY_RUNNERS   the REGISTRY_RUNNERS repository variable: region id ->
//                      { "runs-on": <label, labels or {group, labels}>, "label": <description> }.
//                      `{run_id}` anywhere in a runs-on value is replaced with
//                      RUN_ID (RunsOn wants it; a variable cannot hold an
//                      expression). Unset or empty means DEFAULT_RUNNERS.
//   RUN_ID             github.run_id
//
// Outputs (to GITHUB_OUTPUT when set, else printed):
//   pm_variations      the variations that are not registry-*
//   registry_matrix    {"include": [{fixture, variation, region, name, runner, label}]}
//   registry_jobs      how many registry jobs that is
//   registry_regions   the regions that will actually run, in order
const fs = require("node:fs");

const DEFAULT_REGION = "na";
const REGION = /^[a-z]{2,8}$/;

/**
 * What runs when REGISTRY_RUNNERS is not set: the default region only, on the
 * runner every registry benchmark used before regions existed. Its location
 * is GitHub's choice, not ours, and the job records where it landed.
 */
const DEFAULT_RUNNERS = {
  [DEFAULT_REGION]: {
    "runs-on": "ubuntu-24.04-arm",
    label: "GitHub-hosted ubuntu-24.04-arm (location chosen by GitHub)",
  },
};

const isRegistry = (variation) => variation.startsWith("registry-");

const published = (variation, region) =>
  region === DEFAULT_REGION ? variation : `${variation}@${region}`;

const parseJson = (name, text, fallback) => {
  if (text === undefined || text.trim() === "") return fallback;
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${name} is not valid JSON: ${error.message}`);
  }
};

const isStringArray = (value) =>
  Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === "string" && v);

/** A `runs-on` value GitHub accepts: a label, a list of labels, or {group, labels}. */
const isRunsOn = (value) => {
  if (typeof value === "string") return value.length > 0;
  if (Array.isArray(value)) return isStringArray(value);
  if (typeof value !== "object" || value === null) return false;
  const { group, labels, ...rest } = value;
  if (Object.keys(rest).length > 0) return false;
  if (group !== undefined && (typeof group !== "string" || group === "")) return false;
  if (labels !== undefined && !(typeof labels === "string" ? labels : isStringArray(labels))) {
    return false;
  }
  return group !== undefined || labels !== undefined;
};

const substitute = (value, runId) => {
  if (typeof value === "string") return value.split("{run_id}").join(runId);
  if (Array.isArray(value)) return value.map((v) => substitute(v, runId));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, runId)]));
  }
  return value;
};

/**
 * Plan the run. Returns the outputs and the warnings worth surfacing; throws
 * only on inputs the workflow itself wrote wrong (fixtures, variations,
 * regions). A broken REGISTRY_RUNNERS is a warning and falls back to the
 * default, so one bad variable cannot cost a night's package-manager results.
 */
const planJobs = ({ fixtures, variations, regions, runners, runId = "" }) => {
  const warnings = [];
  const fixtureList = parseJson("BENCH_FIXTURES", fixtures, null);
  const variationList = parseJson("BENCH_VARIATIONS", variations, null);
  const regionList = parseJson("BENCH_REGIONS", regions, [DEFAULT_REGION]);
  if (!isStringArray(fixtureList)) throw new Error("BENCH_FIXTURES must be a non-empty JSON array");
  if (!isStringArray(variationList)) {
    throw new Error("BENCH_VARIATIONS must be a non-empty JSON array");
  }
  if (!isStringArray(regionList) || !regionList.every((r) => REGION.test(r))) {
    throw new Error("BENCH_REGIONS must be a non-empty JSON array of 2-8 lowercase letters each");
  }

  let config;
  try {
    config = parseJson("REGISTRY_RUNNERS", runners, DEFAULT_RUNNERS);
    if (typeof config !== "object" || config === null || Array.isArray(config)) {
      throw new Error("REGISTRY_RUNNERS must be a JSON object keyed by region id");
    }
    for (const [region, entry] of Object.entries(config)) {
      if (!REGION.test(region)) throw new Error(`REGISTRY_RUNNERS: bad region id '${region}'`);
      if (typeof entry !== "object" || entry === null || !isRunsOn(entry["runs-on"])) {
        throw new Error(`REGISTRY_RUNNERS.${region} needs a valid "runs-on"`);
      }
    }
  } catch (error) {
    warnings.push(`${error.message}. Falling back to the default runner for '${DEFAULT_REGION}' only.`);
    config = DEFAULT_RUNNERS;
  }

  const pmVariations = variationList.filter((v) => !isRegistry(v));
  const registryVariations = variationList.filter(isRegistry);

  const planned = [];
  for (const region of [...new Set(regionList)]) {
    if (config[region] === undefined) {
      warnings.push(
        `Region '${region}' has no runner in REGISTRY_RUNNERS; its registry benchmarks are skipped.`,
      );
      continue;
    }
    planned.push(region);
  }

  const include = [];
  if (registryVariations.length > 0) {
    for (const region of planned) {
      const { label } = config[region];
      const runner = substitute(config[region]["runs-on"], String(runId));
      for (const variation of registryVariations) {
        for (const fixture of fixtureList) {
          include.push({
            fixture,
            variation,
            region,
            name: published(variation, region),
            runner,
            label: typeof label === "string" && label ? label : `${region} registry runner`,
          });
        }
      }
    }
  }

  return {
    outputs: {
      pm_variations: JSON.stringify(pmVariations),
      registry_matrix: JSON.stringify({ include }),
      registry_jobs: String(include.length),
      registry_regions: JSON.stringify(registryVariations.length > 0 ? planned : []),
    },
    warnings,
  };
};

module.exports = { DEFAULT_RUNNERS, planJobs };

if (require.main === module) {
  const { outputs, warnings } = planJobs({
    fixtures: process.env.BENCH_FIXTURES,
    variations: process.env.BENCH_VARIATIONS,
    regions: process.env.BENCH_REGIONS,
    runners: process.env.REGISTRY_RUNNERS,
    runId: process.env.RUN_ID,
  });
  for (const warning of warnings) console.log(`::warning::${warning}`);
  const lines = Object.entries(outputs).map(([key, value]) => `${key}=${value}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
  console.log(lines.join("\n"));
}
