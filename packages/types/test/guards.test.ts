import { describe, expect, it } from "vitest";
import {
  benchmarkFileStem,
  DATE_KEY_PATTERN,
  DEFAULT_REGION,
  FIXTURES,
  isDateKey,
  isFixture,
  isRegionId,
  isVariation,
  regionalVariation,
  splitRegion,
  VARIATIONS,
} from "../src/index.ts";

describe("enumerations", () => {
  it("lists the seven fixtures the suite exposes", () => {
    expect([...FIXTURES]).toEqual(["astro", "babylon", "large", "next", "run", "svelte", "vue"]);
  });

  it("lists the nineteen variations, five of which contain a plus", () => {
    expect(VARIATIONS).toHaveLength(19);
    expect(VARIATIONS.filter((v) => v.includes("+"))).toEqual([
      "cache+lockfile",
      "cache+lockfile+node_modules",
      "cache+node_modules",
      "ci+setup",
      "lockfile+node_modules",
    ]);
  });
});

describe("isFixture / isVariation", () => {
  it("accepts every declared member", () => {
    for (const f of FIXTURES) expect(isFixture(f)).toBe(true);
    for (const v of VARIATIONS) expect(isVariation(v)).toBe(true);
  });

  it("rejects near-misses and non-strings", () => {
    for (const value of ["Astro", "nextjs", "", "clean ", "registry_clean"]) {
      expect(isFixture(value)).toBe(false);
    }
    for (const value of [undefined, null, 7, {}, ["clean"]]) {
      expect(isFixture(value)).toBe(false);
      expect(isVariation(value)).toBe(false);
    }
  });
});

describe("isDateKey", () => {
  it("accepts real published directory names", () => {
    for (const d of ["2025-08-22", "2026-02-28", "2026-09-30", "2024-02-29"]) {
      expect(isDateKey(d), d).toBe(true);
    }
  });

  it("rejects impossible calendar dates that match the pattern", () => {
    for (const d of ["2026-02-30", "2026-13-01", "2026-00-10", "2025-02-29"]) {
      expect(DATE_KEY_PATTERN.test(d), `${d} should match the pattern`).toBe(true);
      expect(isDateKey(d), `${d} should not be a valid date`).toBe(false);
    }
  });

  it("rejects malformed strings, `latest`, and non-strings", () => {
    for (const d of ["latest", "2026-9-30", "26-09-30", "2026/09/30", ""]) {
      expect(isDateKey(d), d).toBe(false);
    }
    for (const d of [undefined, null, 20260930]) expect(isDateKey(d)).toBe(false);
  });
});

describe("benchmarkFileStem", () => {
  it("joins fixture and variation with a hyphen", () => {
    expect(benchmarkFileStem("next", "clean")).toBe("next-clean");
  });

  it("leaves the plus in place rather than encoding it", () => {
    expect(benchmarkFileStem("astro", "cache+lockfile+node_modules")).toBe(
      "astro-cache+lockfile+node_modules",
    );
  });
});

describe("regions", () => {
  it("reads an unsuffixed variation as the default region, as every file before regions was", () => {
    expect(splitRegion("registry-clean")).toEqual({ variation: "registry-clean", region: "na" });
    expect(splitRegion("cache+lockfile")).toEqual({ variation: "cache+lockfile", region: "na" });
    expect(DEFAULT_REGION).toBe("na");
  });

  it("splits a region suffix off a registry variation", () => {
    expect(splitRegion("registry-clean@eu")).toEqual({ variation: "registry-clean", region: "eu" });
    expect(splitRegion("registry-lockfile@apac")).toEqual({
      variation: "registry-lockfile",
      region: "apac",
    });
  });

  it("leaves a malformed suffix alone rather than guessing a region", () => {
    expect(splitRegion("registry-clean@EU").region).toBe("na");
    expect(splitRegion("registry-clean@").variation).toBe("registry-clean@");
    expect(splitRegion("@eu").variation).toBe("@eu");
  });

  it("publishes the default region without a suffix and round-trips the rest", () => {
    expect(regionalVariation("registry-clean", "na")).toBe("registry-clean");
    expect(regionalVariation("registry-clean", "eu")).toBe("registry-clean@eu");
    expect(splitRegion(regionalVariation("registry-lockfile", "eu"))).toEqual({
      variation: "registry-lockfile",
      region: "eu",
    });
  });

  it("accepts short lowercase ids only", () => {
    expect(["na", "eu", "apac"].every(isRegionId)).toBe(true);
    expect(["", "e", "EU", "eu-central-1", "toolongregion", 1].some(isRegionId)).toBe(false);
  });
});
