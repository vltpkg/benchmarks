#!/bin/bash
# Record where a registry benchmark job actually ran, and how far each
# registry was from there, as runner.json beside the job's benchmarks.json.
#
#   bash runner-info.sh <scripts-dir> <output-file>
#
# Run AFTER the benchmark, never before: the requests below reach every
# registry, and a request before the timed installs could warm something they
# measure.
#
# Best-effort by design. Every probe has a short timeout, a probe that fails
# leaves its field out, and the script always exits 0 -- a missing location
# must not cost a night's results. No IP address is written: the Cloudflare
# trace and the cloud metadata services both return one, and only the
# location fields are kept.
#
# Environment (all optional):
#   BENCH_REGION            region id this job was asked to run in (default na)
#   BENCH_REGION_LABEL      human description of the runner asked for
#   BENCH_FIXTURE           fixture, for the record
#   BENCH_VARIATION         variation, without a region suffix
#   BENCH_INCLUDE_REGISTRY  registries to probe (default: all six)
#   RUNNER_ARCH, RUNNER_OS  as the Actions runner sets them
#   plus the registry URL/token variables registry/common.sh reads.

set -uo pipefail

if [ -z "${1:-}" ] || [ -z "${2:-}" ]; then
  echo "Usage: runner-info.sh <scripts-dir> <output-file>"
  exit 0
fi
BENCH_SCRIPTS="$1"
OUT="$2"

# shellcheck source=/dev/null
source "$BENCH_SCRIPTS/registry/urls.sh"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# --- the machine --------------------------------------------------------------

cpus="$(nproc 2>/dev/null || echo "")"
memory_mb="$(awk '/^MemTotal:/ { printf "%d", $2 / 1024 }' /proc/meminfo 2>/dev/null || echo "")"

# --- the cloud, from whichever instance metadata service answers ---------------
#
# GitHub-hosted Linux runners may land on Azure or AWS (GitHub schedules eligible
# jobs across both), so neither can be assumed. --noproxy because IMDS must be
# reached directly.

cloud="{}"

azure="$(curl -s -m 2 --noproxy '*' -H 'Metadata: true' \
  'http://169.254.169.254/metadata/instance/compute?api-version=2021-02-01' 2>/dev/null || true)"
if echo "$azure" | jq -e '.location' >/dev/null 2>&1; then
  cloud="$(echo "$azure" | jq -c '{provider: "azure", region: .location, zone: .zone, instanceType: .vmSize} | with_entries(select(.value != null and .value != ""))' || echo "{}")"
else
  token="$(curl -s -m 2 --noproxy '*' -X PUT -H 'X-aws-ec2-metadata-token-ttl-seconds: 60' \
    'http://169.254.169.254/latest/api/token' 2>/dev/null || true)"
  if [ -n "$token" ]; then
    aws="$(curl -s -m 2 --noproxy '*' -H "X-aws-ec2-metadata-token: $token" \
      'http://169.254.169.254/latest/dynamic/instance-identity/document' 2>/dev/null || true)"
    if echo "$aws" | jq -e '.region' >/dev/null 2>&1; then
      cloud="$(echo "$aws" | jq -c '{provider: "aws", region: .region, zone: .availabilityZone, instanceType: .instanceType} | with_entries(select(.value != null and .value != ""))' || echo "{}")"
    fi
  fi
  if [ "$cloud" = "{}" ]; then
    zone="$(curl -s -m 2 --noproxy '*' -H 'Metadata-Flavor: Google' \
      'http://metadata.google.internal/computeMetadata/v1/instance/zone' 2>/dev/null || true)"
    if [[ "$zone" == projects/*/zones/* ]]; then
      zone="${zone##*/}"
      cloud="$(jq -nc --arg zone "$zone" '{provider: "gcp", region: ($zone | sub("-[a-z]$"; "")), zone: $zone}' || echo "{}")"
    fi
  fi
fi

# --- the edge: which Cloudflare data centre answered this runner ---------------

trace="$(curl -s -m 5 'https://www.cloudflare.com/cdn-cgi/trace' 2>/dev/null || true)"
colo="$(echo "$trace" | sed -n 's/^colo=//p' | head -1)"
loc="$(echo "$trace" | sed -n 's/^loc=//p' | head -1)"
edge="$(jq -nc --arg colo "$colo" --arg loc "$loc" \
  '{colo: $colo, country: $loc} | with_entries(select(.value != ""))' || echo "{}")"

# --- each registry: one request to its base URL, three times, median kept -----

# The CDN point of presence a response came through, where a header says.
pop_of() {
  local headers="$1" value
  value="$(grep -i '^cf-ray:' "$headers" | tail -1 | tr -d '\r' | sed -E 's/.*-([A-Z]{3})$/\1/')"
  if [ -n "$value" ]; then echo "cloudflare:$value"; return; fi
  value="$(grep -i '^x-amz-cf-pop:' "$headers" | tail -1 | tr -d '\r' | awk '{print $2}')"
  if [ -n "$value" ]; then echo "cloudfront:$value"; return; fi
  value="$(grep -i '^x-served-by:' "$headers" | tail -1 | tr -d '\r' | grep -oE '[A-Z]{3}$' || true)"
  if [ -n "$value" ]; then echo "fastly:$value"; return; fi
  echo ""
}

probe() {
  local name="$1" url="$2" token="${3:-}" i headers samples pop
  headers="$TMP/$name.headers"
  samples="$TMP/$name.samples"
  : > "$samples"
  for i in 1 2 3; do
    local auth=()
    [ -n "$token" ] && auth=(-H "Authorization: Bearer $token")
    # Only timings and the status are written out: never the URL, which can
    # carry an account name, and never the remote address.
    curl -s -o /dev/null -D "$headers" -m 15 "${auth[@]}" \
      -w '{"status":%{http_code},"connect":%{time_connect},"tls":%{time_appconnect},"ttfb":%{time_starttransfer},"total":%{time_total}}\n' \
      "$url" >> "$samples" 2>/dev/null || true
  done
  pop="$(pop_of "$headers")"
  jq -sc --arg pop "$pop" \
    'map(select(.status > 0)) | sort_by(.total) | if length == 0 then null else .[(length - 1) / 2 | floor] + ({pop: $pop} | with_entries(select(.value != ""))) end' \
    "$samples" 2>/dev/null || echo "null"
}

registries="{}"
add() {
  local result
  result="$(probe "$1" "$2" "${3:-}")"
  if [ -n "$result" ] && [ "$result" != "null" ]; then
    registries="$(echo "$registries" | jq -c --arg name "$1" --argjson result "$result" '. + {($name): $result}')"
  fi
}

for entry in $(echo "${BENCH_INCLUDE_REGISTRY:-npm,vlt,aws,cloudsmith,github,jfrog}" | tr ',' '\n'); do
  case "$entry" in
    npm)        add npm "$BENCH_REGISTRY_NPM_URL" ;;
    vlt)        add vlt "$BENCH_REGISTRY_VLT_URL" "${VLT_TOKEN:-}" ;;
    aws)        add aws "$BENCH_REGISTRY_AWS_URL" "${CODEARTIFACT_AUTH_TOKEN:-}" ;;
    cloudsmith) [ -n "$CLOUDSMITH_REGISTRY" ] && add cloudsmith "$BENCH_REGISTRY_CLOUDSMITH_URL" "${CLOUDSMITH_TOKEN:-}" ;;
    github)     [ -n "$GH_REGISTRY" ] && add github "$BENCH_REGISTRY_GITHUB_URL" "${GH_AUTH_TOKEN:-}" ;;
    jfrog)      [ -n "$JFROG_REGISTRY" ] && add jfrog "$BENCH_REGISTRY_JFROG_URL" "${JFROG_TOKEN:-}" ;;
  esac
done

# --- write it -------------------------------------------------------------------

mkdir -p "$(dirname "$OUT")"
jq -n \
  --arg region "${BENCH_REGION:-na}" \
  --arg requested "${BENCH_REGION_LABEL:-}" \
  --arg fixture "${BENCH_FIXTURE:-}" \
  --arg variation "${BENCH_VARIATION:-}" \
  --arg arch "${RUNNER_ARCH:-$(uname -m)}" \
  --arg os "${RUNNER_OS:-$(uname -s)}" \
  --arg cpus "$cpus" \
  --arg memory "$memory_mb" \
  --argjson cloud "$cloud" \
  --argjson edge "$edge" \
  --argjson registries "$registries" \
  '{
    region: $region,
    requested: $requested,
    fixture: $fixture,
    variation: $variation,
    arch: $arch,
    os: $os,
    cpus: ($cpus | tonumber? // null),
    memoryMb: ($memory | tonumber? // null),
    cloud: $cloud,
    edge: $edge,
    registries: $registries
  } | with_entries(select(.value != null and .value != "" and .value != {}))' > "$OUT" || echo "{\"region\":\"${BENCH_REGION:-na}\"}" > "$OUT"

echo "Runner info written to $OUT:"
cat "$OUT"
exit 0
