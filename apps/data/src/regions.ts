/**
 * One region's view of the published tree.
 *
 * Registry variations can be published once per region (`registry-clean` for
 * the default region, `registry-clean@eu` for Europe; see `@benchmarks/types`).
 * A consumer asks for one region at a time and sees that region's files under
 * the plain variation names, so everything downstream of the client -- scenario
 * lists, averages, trends, summaries -- works on any region without knowing
 * regions exist.
 *
 * The rules, for a view of region R:
 *
 * - `x@R` is shown as `x`.
 * - `x@S`, for any other region S, is hidden.
 * - An unsuffixed `x` is the default region's. It is shown when R is the
 *   default region, and also when `x` is not regional at all (a package-manager
 *   or task-runner variation, which is run once and belongs to every region).
 *   An unsuffixed REGISTRY variation is hidden from any other region's view:
 *   North American numbers must never be read as European ones, even on a date
 *   Europe did not run.
 */
import { DEFAULT_REGION, regionalVariation, splitRegion, type RegionId } from "@benchmarks/types";
import type { DataIndex, DataManifest, DirectoryEntry, VariationsByFixture } from "./manifest.ts";
import { SUMMARY_PACKAGE_COUNTS, type DateSummary } from "./summary.ts";

/** Variations measured from more than one region. Everything else is run once. */
export const REGIONAL_PREFIX = "registry-";

export const isRegional = (variation: string): boolean => variation.startsWith(REGIONAL_PREFIX);

/** A published variation as region `region` sees it, or `undefined` when that view hides it. */
export const projectVariation = (published: string, region: RegionId): string | undefined => {
  const { variation, region: from } = splitRegion(published);
  if (from === region) return variation;
  if (from !== DEFAULT_REGION) return undefined;
  return isRegional(variation) ? undefined : variation;
};

/** The published name to fetch for a variation, as region `region` names it. */
export const publishedVariation = (variation: string, region: RegionId): string =>
  isRegional(variation) ? regionalVariation(variation, region) : variation;

const projectList = (list: readonly string[], region: RegionId): string[] => [
  ...new Set(
    list.flatMap((v) => {
      const shown = projectVariation(v, region);
      return shown === undefined ? [] : [shown];
    }),
  ),
];

const projectByFixture = (
  byFixture: VariationsByFixture | undefined,
  region: RegionId,
): VariationsByFixture => {
  const out: VariationsByFixture = {};
  for (const [fixture, list] of Object.entries(byFixture ?? {})) {
    const shown = projectList(list ?? [], region).sort();
    if (shown.length > 0) out[fixture] = shown;
  }
  return out;
};

/**
 * The regions a directory published registry results from, the default region
 * first and the rest alphabetically. Read off a RAW (unprojected) entry.
 */
export const publishedRegions = (entry: DirectoryEntry): RegionId[] => {
  const found = new Set<RegionId>();
  for (const list of Object.values(entry.benchmarks ?? {})) {
    for (const published of list ?? []) {
      const { variation, region } = splitRegion(published);
      if (isRegional(variation)) found.add(region);
    }
  }
  return [...found].sort((a, b) =>
    a === DEFAULT_REGION ? -1 : b === DEFAULT_REGION ? 1 : a.localeCompare(b),
  );
};

export const projectEntry = (entry: DirectoryEntry, region: RegionId): DirectoryEntry => ({
  ...entry,
  benchmarks: projectByFixture(entry.benchmarks, region),
  packageCounts: projectByFixture(entry.packageCounts, region),
  processCounts: projectByFixture(entry.processCounts, region),
});

export const projectIndex = (index: DataIndex, region: RegionId): DataIndex =>
  Array.isArray(index.variations)
    ? { ...index, variations: projectList(index.variations, region).sort() }
    : index;

export const projectManifest = (manifest: DataManifest, region: RegionId): DataManifest => ({
  ...manifest,
  entries: Object.fromEntries(
    Object.entries(manifest.entries ?? {}).map(([name, entry]) => [
      name,
      entry === undefined ? undefined : projectEntry(entry, region),
    ]),
  ),
});

/* Variation-keyed records, with reserved `#` keys passed through untouched. */
const projectKeys = <T>(
  record: { readonly [key: string]: T },
  region: RegionId,
): { [key: string]: T } => {
  const out: { [key: string]: T } = Object.create(null);
  for (const [key, value] of Object.entries(record)) {
    if (key.startsWith("#")) {
      out[key] = value;
      continue;
    }
    const shown = projectVariation(key, region);
    if (shown !== undefined) out[shown] = value;
  }
  return out;
};

export const projectSummary = (summary: DateSummary, region: RegionId): DateSummary => {
  const out = projectKeys(summary as { readonly [key: string]: unknown }, region);
  const counts = out[SUMMARY_PACKAGE_COUNTS];
  if (typeof counts === "object" && counts !== null && !Array.isArray(counts)) {
    out[SUMMARY_PACKAGE_COUNTS] = projectKeys(
      counts as { readonly [key: string]: unknown },
      region,
    );
  }
  return out as DateSummary;
};
