import { describe, expect, it } from "vitest";
import { DataClient, type FetchLike } from "../src/client.ts";
import type { DirectoryEntry } from "../src/manifest.ts";
import {
  projectEntry,
  projectSummary,
  projectVariation,
  publishedRegions,
  publishedVariation,
} from "../src/regions.ts";
import { SUMMARY_PACKAGE_COUNTS, SUMMARY_VERSIONS, type DateSummary } from "../src/summary.ts";

/* A date that ran registries from North America (unsuffixed) and Europe (@eu). */
const entry: DirectoryEntry = {
  name: "2026-12-01",
  isLatest: false,
  fileCount: 0,
  benchmarks: {
    next: ["clean", "registry-clean", "registry-clean@eu", "registry-lockfile", "run"],
    vue: ["registry-clean"],
    astro: ["registry-lockfile@eu", "registry-lockfile@apac"],
  },
  packageCounts: { next: ["clean", "registry-clean", "registry-clean@eu"] },
  processCounts: { next: ["clean"] },
  hasChartData: true,
  hasVersions: true,
};

describe("projectVariation", () => {
  it("shows the default region's files as published and hides every suffixed one", () => {
    expect(projectVariation("registry-clean", "na")).toBe("registry-clean");
    expect(projectVariation("clean", "na")).toBe("clean");
    expect(projectVariation("registry-clean@eu", "na")).toBeUndefined();
  });

  it("shows a region's own files under the plain name", () => {
    expect(projectVariation("registry-clean@eu", "eu")).toBe("registry-clean");
    expect(projectVariation("registry-clean@apac", "eu")).toBeUndefined();
  });

  it("never lets the default region's registry runs stand in for another region's", () => {
    expect(projectVariation("registry-clean", "eu")).toBeUndefined();
  });

  it("keeps variations that are run once, in every region's view", () => {
    expect(projectVariation("cache+lockfile", "eu")).toBe("cache+lockfile");
    expect(projectVariation("run", "eu")).toBe("run");
  });
});

describe("publishedVariation", () => {
  it("names the file to fetch", () => {
    expect(publishedVariation("registry-clean", "na")).toBe("registry-clean");
    expect(publishedVariation("registry-clean", "eu")).toBe("registry-clean@eu");
    expect(publishedVariation("clean", "eu")).toBe("clean");
  });
});

describe("publishedRegions", () => {
  it("lists the regions registry files came from, default first", () => {
    expect(publishedRegions(entry)).toEqual(["na", "apac", "eu"]);
  });

  it("is empty for a date that ran no registry variation", () => {
    expect(publishedRegions({ ...entry, benchmarks: { next: ["clean", "run"] } })).toEqual([]);
  });
});

describe("projectEntry", () => {
  it("is the tree as it looked before regions, for the default region", () => {
    const na = projectEntry(entry, "na");
    expect(na.benchmarks).toEqual({
      next: ["clean", "registry-clean", "registry-lockfile", "run"],
      vue: ["registry-clean"],
    });
    expect(na.packageCounts).toEqual({ next: ["clean", "registry-clean"] });
  });

  it("is Europe's registry runs plus everything run once, for eu", () => {
    const eu = projectEntry(entry, "eu");
    expect(eu.benchmarks).toEqual({
      next: ["clean", "registry-clean", "run"],
      astro: ["registry-lockfile"],
    });
    expect(eu.packageCounts).toEqual({ next: ["clean", "registry-clean"] });
    expect(eu.processCounts).toEqual({ next: ["clean"] });
  });

  it("leaves the entry it was given alone", () => {
    projectEntry(entry, "eu");
    expect(entry.benchmarks["next"]).toContain("registry-clean@eu");
  });
});

describe("projectSummary", () => {
  const result = { command: "npm", mean: 1, stddev: 0, exit_codes: [0] };
  const summary = {
    clean: { next: [result] },
    "registry-clean": { next: [result] },
    "registry-clean@eu": { next: [{ ...result, mean: 2 }] },
    [SUMMARY_VERSIONS]: { npm: "12.0.0" },
    [SUMMARY_PACKAGE_COUNTS]: {
      "registry-clean": { next: { npm: { count: 1 } } },
      "registry-clean@eu": { next: { npm: { count: 2 } } },
    },
  } as unknown as DateSummary;

  it("renames a region's variations and keeps the reserved keys", () => {
    const eu = projectSummary(summary, "eu") as { [key: string]: unknown };
    expect(Object.keys(eu).sort()).toEqual(
      ["#packageCounts", "#versions", "clean", "registry-clean"].sort(),
    );
    expect((eu["registry-clean"] as DateSummary[string])?.["next"]?.[0]?.mean).toBe(2);
    expect(eu[SUMMARY_PACKAGE_COUNTS]).toEqual({
      "registry-clean": { next: { npm: { count: 2 } } },
    });
    expect(eu[SUMMARY_VERSIONS]).toEqual({ npm: "12.0.0" });
  });
});

describe("DataClient regions", () => {
  const recording = (body: unknown): { fetch: FetchLike; urls: string[] } => {
    const urls: string[] = [];
    const fetch: FetchLike = (url) => {
      urls.push(url);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
    };
    return { fetch, urls };
  };

  it("fetches the region's files under the plain variation name", async () => {
    const { fetch, urls } = recording({});
    const client = new DataClient({ baseUrl: "https://x.test", fetch }).withRegion("eu");
    expect(client.region).toBe("eu");
    await client.getBenchmark("2026-12-01", "next", "registry-clean");
    await client.getPackageCount("2026-12-01", "next", "registry-lockfile");
    await client.getBenchmark("2026-12-01", "next", "clean");
    await client.getRegions("2026-12-01");
    expect(urls).toEqual([
      "https://x.test/2026-12-01/next-registry-clean%40eu.json",
      "https://x.test/2026-12-01/next-registry-lockfile%40eu-package-count.json",
      "https://x.test/2026-12-01/next-clean.json",
      "https://x.test/2026-12-01/regions.json",
    ]);
  });

  it("defaults to the default region and returns itself for it", () => {
    const client = new DataClient({ baseUrl: "https://x.test" });
    expect(client.region).toBe("na");
    expect(client.withRegion("na")).toBe(client);
  });

  it("projects the shard it fetches", async () => {
    const { fetch } = recording(entry);
    const eu = await new DataClient({
      baseUrl: "https://x.test",
      fetch,
      region: "eu",
    }).getDirectoryEntry("2026-12-01");
    expect(eu.benchmarks["vue"]).toBeUndefined();
  });
});
