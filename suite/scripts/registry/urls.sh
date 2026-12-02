# Sourced by registry/common.sh and registry/runner-info.sh: where each
# registry under test is. One definition, so the benchmark and the probe that
# records how far each registry was from the runner cannot disagree.
#
# Only the selected registries need their variables (common.sh checks). With
# `set -u`, the `${VAR#//}` expansions below abort on an unset one, so give the
# optional registry URLs an empty default first: `--registries=npm` must run
# without CLOUDSMITH_REGISTRY, GH_REGISTRY and JFROG_REGISTRY.
CLOUDSMITH_REGISTRY="${CLOUDSMITH_REGISTRY:-}"
GH_REGISTRY="${GH_REGISTRY:-}"
JFROG_REGISTRY="${JFROG_REGISTRY:-}"

# Registry definitions
BENCH_REGISTRY_NPM_URL="https://registry.npmjs.org/"
BENCH_REGISTRY_VLT_URL="https://registry.vlt.io/vlt-benchmarks/npm/"
BENCH_REGISTRY_VLT_URL_NPMRC_KEY="${BENCH_REGISTRY_VLT_URL#http*://}"
BENCH_REGISTRY_AWS_URL="https://vlt-451504312483.d.codeartifact.us-east-1.amazonaws.com/npm/code-artifact-benchmark-test/"
BENCH_REGISTRY_AWS_NPMRC_KEY="${BENCH_REGISTRY_AWS_URL#http*://}"
# Cloudsmith registry URL is injected without the protocol prefix
# (e.g. "//example.com/..."), so we prepend "https:" for the registry config.
# The auth .npmrc key uses the URL as-is (without protocol).
BENCH_REGISTRY_CLOUDSMITH_URL="https:${CLOUDSMITH_REGISTRY:-}"
BENCH_REGISTRY_CLOUDSMITH_NPMRC_KEY="${CLOUDSMITH_REGISTRY#//}"

# GitHub registry URL is injected without the protocol prefix
# (e.g. "//npm.pkg.github.com/..."), so we prepend "https:" for the registry config.
# The auth .npmrc key uses the URL as-is (without protocol).
BENCH_REGISTRY_GITHUB_URL="https:${GH_REGISTRY:-}"
BENCH_REGISTRY_GITHUB_NPMRC_KEY="${GH_REGISTRY#//}"

# JFrog registry URL is injected without the protocol prefix
# (e.g. "//example.jfrog.io/..."), so we prepend "https:" for the registry config.
# The auth .npmrc key uses the URL as-is (without protocol).
BENCH_REGISTRY_JFROG_URL="https:${JFROG_REGISTRY:-}"
BENCH_REGISTRY_JFROG_NPMRC_KEY="${JFROG_REGISTRY#//}"
