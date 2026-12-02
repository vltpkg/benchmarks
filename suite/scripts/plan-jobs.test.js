const assert = require("node:assert/strict");
const test = require("node:test");

const { planJobs } = require("./plan-jobs.js");

const FIXTURES = JSON.stringify(["next", "vue"]);
const VARIATIONS = JSON.stringify(["clean", "registry-clean", "registry-lockfile", "ci+setup"]);
const RUNNERS = JSON.stringify({
  na: { "runs-on": "runs-on={run_id}/region=us-east-1", label: "AWS us-east-1" },
  eu: { "runs-on": { group: "benchmarks-eu", labels: ["linux-4core"] }, label: "Azure Frankfurt" },
});

const plan = (overrides = {}) =>
  planJobs({
    fixtures: FIXTURES,
    variations: VARIATIONS,
    regions: JSON.stringify(["na", "eu"]),
    runners: RUNNERS,
    runId: "42",
    ...overrides,
  });

test("keeps package-manager variations out of the registry jobs and vice versa", () => {
  const { outputs } = plan();
  assert.deepEqual(JSON.parse(outputs.pm_variations), ["clean", "ci+setup"]);
  const { include } = JSON.parse(outputs.registry_matrix);
  assert.ok(include.every((job) => job.variation.startsWith("registry-")));
});

test("plans every registry variation and fixture once per region", () => {
  const { outputs, warnings } = plan();
  const { include } = JSON.parse(outputs.registry_matrix);
  assert.equal(outputs.registry_jobs, "8");
  assert.equal(include.length, 8);
  assert.deepEqual(JSON.parse(outputs.registry_regions), ["na", "eu"]);
  assert.deepEqual(warnings, []);
  assert.deepEqual(
    include.map((job) => job.name),
    [
      "registry-clean",
      "registry-clean",
      "registry-lockfile",
      "registry-lockfile",
      "registry-clean@eu",
      "registry-clean@eu",
      "registry-lockfile@eu",
      "registry-lockfile@eu",
    ],
  );
});

test("fills {run_id} into the runner label and passes group runners through", () => {
  const { include } = JSON.parse(plan().outputs.registry_matrix);
  assert.equal(include[0].runner, "runs-on=42/region=us-east-1");
  assert.equal(include[0].label, "AWS us-east-1");
  assert.deepEqual(include.at(-1).runner, { group: "benchmarks-eu", labels: ["linux-4core"] });
});

test("runs the default region on the default runner when nothing is configured", () => {
  const { outputs, warnings } = plan({ runners: "" });
  const { include } = JSON.parse(outputs.registry_matrix);
  assert.deepEqual(JSON.parse(outputs.registry_regions), ["na"]);
  assert.ok(include.every((job) => job.runner === "ubuntu-24.04-arm" && job.region === "na"));
  assert.match(warnings.join("\n"), /'eu' has no runner/);
});

test("falls back to the default runner, loudly, when the variable is broken", () => {
  for (const runners of ["{nope", '{"EU": {"runs-on": "x"}}', '{"eu": {"runs-on": ""}}', "[]"]) {
    const { outputs, warnings } = plan({ runners });
    assert.deepEqual(JSON.parse(outputs.registry_regions), ["na"], runners);
    assert.ok(warnings.some((w) => /Falling back/.test(w)), runners);
  }
});

test("plans no registry jobs when no registry variation was asked for", () => {
  const { outputs } = plan({ variations: JSON.stringify(["clean"]) });
  assert.equal(outputs.registry_jobs, "0");
  assert.deepEqual(JSON.parse(outputs.registry_matrix), { include: [] });
  assert.deepEqual(JSON.parse(outputs.registry_regions), []);
});

test("rejects inputs the workflow itself got wrong", () => {
  assert.throws(() => plan({ fixtures: "[]" }), /BENCH_FIXTURES/);
  assert.throws(() => plan({ variations: "nope" }), /BENCH_VARIATIONS/);
  assert.throws(() => plan({ regions: JSON.stringify(["eu-central-1"]) }), /BENCH_REGIONS/);
});
