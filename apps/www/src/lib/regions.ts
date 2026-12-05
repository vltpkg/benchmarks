/**
 * Regions: where a registry benchmark was run from, in words.
 *
 * The id (`na`, `eu`) is the key the data uses (see `@benchmarks/types`). Its
 * NAME lives here. What the region actually was on a given night -- which
 * cloud, which data centre -- is never written here: it is read from that
 * night's `regions.json`, which each job filled in from where it found itself.
 * A label here says what we meant; the record says what happened.
 */
import { DEFAULT_REGION, isRegionId, type RegionId, type RegionRun } from "@benchmarks/types";

export { DEFAULT_REGION };

const NAMES: { readonly [region: string]: { readonly label: string; readonly short: string } } = {
  na: { label: "North America", short: "NA" },
  eu: { label: "Europe", short: "EU" },
  apac: { label: "Asia-Pacific", short: "APAC" },
};

/** "North America"; an id with no entry is shown as published, upper-cased. */
export const regionLabel = (region: RegionId): string =>
  NAMES[region]?.label ?? region.toUpperCase();

export const regionShort = (region: RegionId): string =>
  NAMES[region]?.short ?? region.toUpperCase();

/**
 * The region a page shows: the one asked for when this run published it,
 * else the default. A region the run did not publish is ignored, as a stale
 * fixture is, rather than answered with an empty page.
 */
export const resolveRegion = (asked: string | null, available: readonly RegionId[]): RegionId =>
  asked !== null && isRegionId(asked) && available.includes(asked) ? asked : DEFAULT_REGION;

const PROVIDERS: { readonly [provider: string]: string } = {
  aws: "AWS",
  azure: "Azure",
  gcp: "Google Cloud",
};

const providerLabel = (provider: string | undefined): string =>
  provider === undefined ? "Unknown cloud" : (PROVIDERS[provider] ?? provider);

/** Distinct values with how many runs had each, most common first. */
const tally = (values: readonly (string | undefined)[]): { value: string; count: number }[] => {
  const counts = new Map<string, number>();
  for (const v of values) if (v !== undefined && v !== "") counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
};

const median = (values: readonly number[]): number | null => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid];
  if (upper === undefined) return null;
  const lower = sorted.length % 2 === 1 ? upper : (sorted[mid - 1] ?? upper);
  return (lower + upper) / 2;
};

export interface RegionSummary {
  /** Jobs that recorded anything. */
  readonly jobs: number;
  /** What the workflow asked for, e.g. "AWS eu-central-1 (Frankfurt)". */
  readonly requested: readonly string[];
  /** Where the jobs found themselves, e.g. "AWS eu-central-1", with how many jobs each. */
  readonly clouds: readonly { readonly value: string; readonly count: number }[];
  /** Jobs whose cloud could not be read. */
  readonly unlocated: number;
  /** The Cloudflare data centres that answered the runners. */
  readonly edges: readonly string[];
  /** "4 vCPU ARM64", per job shape seen. */
  readonly machines: readonly string[];
  /** Per registry: the median of each job's median time to first byte, and the CDN PoPs seen. */
  readonly registries: {
    readonly [registry: string]:
      | { readonly ttfb: number | null; readonly pops: readonly string[]; readonly jobs: number }
      | undefined;
  };
}

/** One region's jobs on one night, summarised for a sentence and a table. */
export const summariseRuns = (runs: readonly RegionRun[]): RegionSummary => {
  const located = runs.filter((r) => r.cloud?.region !== undefined);
  const registries: { [registry: string]: { ttfb: number | null; pops: string[]; jobs: number } } =
    {};
  const names = [...new Set(runs.flatMap((r) => Object.keys(r.registries ?? {})))].sort();
  for (const name of names) {
    const probes = runs.flatMap((r) => {
      const p = r.registries?.[name];
      return p === undefined ? [] : [p];
    });
    registries[name] = {
      ttfb: median(probes.flatMap((p) => (typeof p.ttfb === "number" ? [p.ttfb] : []))),
      pops: tally(probes.map((p) => p.pop)).map((t) => t.value),
      jobs: probes.length,
    };
  }
  return {
    jobs: runs.length,
    requested: tally(runs.map((r) => r.requested)).map((t) => t.value),
    clouds: tally(located.map((r) => `${providerLabel(r.cloud?.provider)} ${r.cloud?.region}`)),
    unlocated: runs.length - located.length,
    edges: tally(runs.map((r) => r.edge?.colo)).map((t) => t.value),
    machines: tally(
      runs.map((r) =>
        r.cpus === undefined ? undefined : `${r.cpus} vCPU ${(r.arch ?? "").toUpperCase()}`.trim(),
      ),
    ).map((t) => t.value),
    registries,
  };
};

/**
 * Where a region's runs came from, as a phrase for the lede: "AWS eu-central-1",
 * "Azure eastus2 (7 jobs) and AWS us-east-1 (5 jobs)", or -- with nothing
 * recorded -- what was asked for, or that it was not recorded.
 */
export const whereRunsRan = (summary: RegionSummary | null): string => {
  if (summary === null || summary.jobs === 0) return "a runner whose location was not recorded";
  const { clouds, requested, unlocated } = summary;
  if (clouds.length === 0) {
    const [asked] = requested;
    return requested.length === 1 && asked !== undefined
      ? `${asked} (location not confirmed by the runner)`
      : "runners whose location was not recorded";
  }
  const only = clouds[0];
  if (clouds.length === 1 && only !== undefined && unlocated === 0) return only.value;
  const parts = clouds.map((c) => `${c.value} (${c.count} ${c.count === 1 ? "job" : "jobs"})`);
  if (unlocated > 0) parts.push(`unknown (${unlocated} ${unlocated === 1 ? "job" : "jobs"})`);
  const last = parts.pop();
  return parts.length === 0 ? (last ?? "") : `${parts.join(", ")} and ${last}`;
};

/**
 * How the lede and the Markdown twin say where a report's runs came from.
 *
 * Package managers and task runners: the suite's runner, as it always was.
 * Registries: the region, and where its jobs recorded they were -- or, on a
 * date before anything was recorded, the runner every registry run then used,
 * with its location stated as unrecorded rather than assumed.
 */
export const runnerPhrase = (
  region: {
    readonly current: RegionId;
    readonly available: readonly RegionId[];
    readonly runs: readonly RegionRun[] | null;
  } | null,
): string => {
  const legacy = "on GitHub-hosted ubuntu-24.04-arm runners";
  if (region === null) return legacy;
  if (region.runs === null || region.runs.length === 0) {
    return region.current === DEFAULT_REGION
      ? `${legacy} (location not recorded)`
      : `measured from ${regionLabel(region.current)} (runner location not recorded)`;
  }
  return `measured from ${regionLabel(region.current)}, on ${whereRunsRan(summariseRuns(region.runs))}`;
};
