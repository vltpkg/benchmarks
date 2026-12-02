# Sourced by registry/common.sh, and by anything else that needs to name a
# registry variation's results the way they are published.
#
# Registry benchmarks measure the network between the runner and each
# registry, so they can be run from more than one region (BENCH_REGION). The
# default region, `na`, is published without a suffix -- next-registry-clean.json,
# exactly as before regions existed -- and every other region appends
# @<region>: next-registry-clean@eu.json. packages/types documents the same
# rule for the readers.

BENCH_DEFAULT_REGION="na"
BENCH_REGION="${BENCH_REGION:-$BENCH_DEFAULT_REGION}"

if ! [[ "$BENCH_REGION" =~ ^[a-z]{2,8}$ ]]; then
  echo "Error: BENCH_REGION must be 2-8 lowercase letters (got '$BENCH_REGION')"
  exit 1
fi

# The folder/published name of a variation run from BENCH_REGION.
bench_regional_variation() {
  if [ "$BENCH_REGION" = "$BENCH_DEFAULT_REGION" ]; then
    echo "$1"
  else
    echo "$1@$BENCH_REGION"
  fi
}
