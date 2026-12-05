/**
 * What each registry under test IS, as distinct from how fast it was: the plan
 * the benchmark's account is on, where the vendor says it serves from, and
 * whether that plan lets the account choose.
 *
 * It matters to the numbers. A registry that serves from one place is fast near
 * it and slow far from it, and on some plans that place cannot be changed --
 * Cloudsmith's Pro plan stores every repository in Dublin, so its North
 * American numbers carry an Atlantic crossing no setting on that plan removes.
 * The benchmark uses the cheapest plan each vendor offers that can host it (the
 * free tier where there is one), and says so here rather than letting a reader
 * assume an enterprise configuration.
 *
 * Hand-maintained, and the one place in the site that is: these are account
 * facts, not measurements. `null` means "not yet written down", and the page
 * shows it as missing rather than guessing. Measured location -- where the
 * runner was, and which CDN edge answered it -- comes from each run's
 * `regions.json`, never from here.
 */

export interface RegistryFacts {
  /** The plan the benchmark account is on. */
  readonly plan: string;
  /** Where responses come from, as far as the vendor says; `null` when not yet recorded. */
  readonly origin: string | null;
  /** Whether this plan lets the account choose where the registry serves from; `null` when not yet recorded. */
  readonly regionChoice: string | null;
  /**
   * Delivery (egress) price per GB on this plan, once it is tracked. Absent
   * everywhere for now: the column appears when any registry has a value.
   */
  readonly deliveryPerGb?: string;
  /** Where a reader can check the plan or region claim. */
  readonly source?: { readonly label: string; readonly href: string };
}

export const REGISTRY_FACTS: { readonly [registry: string]: RegistryFacts | undefined } = {
  npm: {
    plan: "Free (the public registry)",
    origin: "Cloudflare's CDN, in front of an origin npm does not publish",
    regionChoice: "No",
  },
  vlt: {
    plan: "Free",
    // TODO: where registry.vlt.io serves from (edge network and origin region),
    // and whether a vlt registry can be pinned to a region.
    origin: null,
    regionChoice: null,
  },
  aws: {
    plan: "Pay as you go (no tiers)",
    origin: "AWS us-east-1 (N. Virginia)",
    regionChoice: "Yes: a CodeArtifact domain lives in the region it is created in",
    source: {
      label: "AWS CodeArtifact pricing",
      href: "https://aws.amazon.com/codeartifact/pricing/",
    },
  },
  cloudsmith: {
    plan: "Pro",
    origin: "Dublin, Ireland (Cloudsmith's default storage region)",
    regionChoice: "Not on Pro: custom storage regions need Ultra or Enterprise",
    source: {
      label: "Cloudsmith: custom storage regions",
      href: "https://docs.cloudsmith.com/repositories/custom-storage-regions",
    },
  },
  github: {
    plan: "Free",
    origin: null,
    regionChoice: "No (github.com)",
  },
  jfrog: {
    plan: "Pro",
    // TODO: the cloud and region the benchmark's JFrog instance was created in.
    origin: null,
    regionChoice: "Yes: chosen when the instance is created (AWS, Google Cloud or Azure)",
    source: { label: "JFrog pricing", href: "https://jfrog.com/pricing/" },
  },
};

export const registryFacts = (registry: string): RegistryFacts | undefined =>
  REGISTRY_FACTS[registry];

/** One row of the "Registries under test" table: what a registry is, and how far it was from this region's runners. */
export interface OriginRow {
  readonly tool: string;
  readonly plan: string | null;
  readonly origin: string | null;
  readonly regionChoice: string | null;
  readonly deliveryPerGb: string | null;
  /** Median time to first byte for one request to the registry, from this region; seconds. */
  readonly ttfb: number | null;
  /** CDN points of presence its responses named, most common first. */
  readonly pops: readonly string[];
  readonly source: NonNullable<RegistryFacts["source"]> | null;
}

/** The table's rows, in the order the report ranks the registries. */
export const originRows = (
  tools: readonly string[],
  measured: {
    readonly [registry: string]:
      | { readonly ttfb: number | null; readonly pops: readonly string[] }
      | undefined;
  },
): OriginRow[] =>
  tools.map((tool) => {
    const facts = registryFacts(tool);
    const probe = measured[tool];
    return {
      tool,
      plan: facts?.plan ?? null,
      origin: facts?.origin ?? null,
      regionChoice: facts?.regionChoice ?? null,
      deliveryPerGb: facts?.deliveryPerGb ?? null,
      ttfb: probe?.ttfb ?? null,
      pops: probe?.pops ?? [],
      source: facts?.source ?? null,
    };
  });

/** A PoP as recorded (`cloudflare:FRA`) in words: "Cloudflare FRA". */
export const popLabel = (pop: string): string => {
  const [cdn, where] = pop.split(":");
  const name =
    cdn === "cloudflare"
      ? "Cloudflare"
      : cdn === "cloudfront"
        ? "CloudFront"
        : cdn === "fastly"
          ? "Fastly"
          : (cdn ?? pop);
  return where === undefined ? name : `${name} ${where}`;
};
