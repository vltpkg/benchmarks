/**
 * Typed client over the served tree.
 *
 * This is the only thing `apps/www` should use to reach the data. Per the
 * mission's interface contract it talks HTTP against a base URL and never
 * reads across the workspace boundary on disk, so the same code works against
 * a local server and against the gh-pages origin.
 */
import {
  DEFAULT_REGION,
  type BenchmarkFile,
  type ChartData,
  type Fixture,
  type PackageCount,
  type ProcessCount,
  type RegionId,
  type RegionsFile,
  type Variation,
  type Versions,
} from "@benchmarks/types";
import type { DataIndex, DataManifest, DirectoryEntry } from "./manifest.ts";
import {
  benchmarkFile,
  CHART_DATA_FILE,
  dataUrl,
  INDEX_FILE,
  MANIFEST_FILE,
  manifestShardPath,
  packageCountFile,
  processCountFile,
  REGIONS_FILE,
  summaryPath,
  VERSIONS_FILE,
} from "./paths.ts";
import {
  projectEntry,
  projectIndex,
  projectManifest,
  projectSummary,
  publishedRegions,
  publishedVariation,
} from "./regions.ts";
import type { DateSummary } from "./summary.ts";

export type FetchLike = (url: string) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export interface DataClientOptions {
  /** Base URL of the served tree, e.g. `https://benchmarks-data.vlt.io`. */
  baseUrl: string;
  /** Injectable for tests; defaults to global fetch. */
  fetch?: FetchLike;
  /**
   * Which region's registry runs to show (src/regions.ts). Defaults to the
   * default region, whose files are the unsuffixed ones every consumer read
   * before regions existed -- so an existing caller sees the same tree, minus
   * the other regions' `@` files.
   */
  region?: RegionId;
}

export class DataFetchError extends Error {
  readonly url: string;
  readonly status: number;

  constructor(url: string, status: number) {
    super(`Request for ${url} failed with status ${status}`);
    this.name = "DataFetchError";
    this.url = url;
    this.status = status;
  }
}

export class DataClient {
  readonly baseUrl: string;
  /** The region this client shows registry runs from. */
  readonly region: RegionId;
  readonly #fetch: FetchLike;

  constructor(options: DataClientOptions) {
    this.baseUrl = options.baseUrl;
    this.region = options.region ?? DEFAULT_REGION;
    this.#fetch =
      options.fetch ?? ((url: string) => fetch(url) as unknown as ReturnType<FetchLike>);
  }

  /** The same tree through another region's view; this client is left as it is. */
  withRegion(region: RegionId): DataClient {
    if (region === this.region) return this;
    return new DataClient({ baseUrl: this.baseUrl, fetch: this.#fetch, region });
  }

  url(...segments: string[]): string {
    return dataUrl(this.baseUrl, ...segments);
  }

  async #get<T>(...segments: string[]): Promise<T> {
    const url = this.url(...segments);
    const response = await this.#fetch(url);
    if (!response.ok) throw new DataFetchError(url, response.status);
    return (await response.json()) as T;
  }

  /** The light index: which dates exist, and the observed vocabularies. */
  async getIndex(): Promise<DataIndex> {
    return projectIndex(await this.#get<DataIndex>(INDEX_FILE), this.region);
  }

  /**
   * The full per-directory detail: ~842KB over the real tree.
   *
   * Prefer {@link getDirectoryEntry} when one directory is wanted. Reach for
   * this only for genuinely cross-date work.
   */
  async getManifest(): Promise<DataManifest> {
    return projectManifest(await this.#get<DataManifest>(MANIFEST_FILE), this.region);
  }

  /**
   * One directory's entry, without fetching the whole manifest.
   *
   * `name` is a `yyyy-mm-dd` date or `latest`. The value is byte-for-byte the
   * same object as `getManifest().entries[name]`, so switching between the two
   * changes cost and nothing else.
   */
  async getDirectoryEntry(name: string): Promise<DirectoryEntry> {
    return projectEntry(await this.#get<DirectoryEntry>(...manifestShardPath(name)), this.region);
  }

  /**
   * The regions one directory published registry results from, default first,
   * whatever this client's own region is. Reads the same shard as
   * {@link getDirectoryEntry}, before projection.
   */
  async getPublishedRegions(name: string): Promise<RegionId[]> {
    return publishedRegions(await this.#get<DirectoryEntry>(...manifestShardPath(name)));
  }

  getBenchmark(
    date: string,
    fixture: Fixture,
    variation: Variation | string,
  ): Promise<BenchmarkFile> {
    return this.#get<BenchmarkFile>(
      date,
      benchmarkFile(fixture, publishedVariation(variation, this.region)),
    );
  }

  getPackageCount(
    date: string,
    fixture: Fixture,
    variation: Variation | string,
  ): Promise<PackageCount> {
    return this.#get<PackageCount>(
      date,
      packageCountFile(fixture, publishedVariation(variation, this.region)),
    );
  }

  /**
   * Note that `registry-*` variations publish no process-count file at all, so
   * this rejects with a 404 for them rather than returning an empty object.
   * Check the manifest's `processCounts` before calling.
   */
  getProcessCount(
    date: string,
    fixture: Fixture,
    variation: Variation | string,
  ): Promise<ProcessCount> {
    return this.#get<ProcessCount>(
      date,
      processCountFile(fixture, publishedVariation(variation, this.region)),
    );
  }

  /** Every benchmark file of one date in one fetch (src/summary.ts); 404 until a deploy has written it. */
  async getSummary(date: string): Promise<DateSummary> {
    return projectSummary(await this.#get<DateSummary>(...summaryPath(date)), this.region);
  }

  getChartData(date: string): Promise<ChartData> {
    return this.#get<ChartData>(date, CHART_DATA_FILE);
  }

  /** `latest/` carries no `versions.json`; this rejects with a 404 there. */
  getVersions(date: string): Promise<Versions> {
    return this.#get<Versions>(date, VERSIONS_FILE);
  }

  /**
   * Where each region's registry jobs ran on one date (`regions.json`), for
   * every region regardless of this client's own. Rejects with a 404 on any
   * date before regions were recorded.
   */
  getRegions(date: string): Promise<RegionsFile> {
    return this.#get<RegionsFile>(date, REGIONS_FILE);
  }
}
