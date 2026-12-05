# Exit on error
set -Eeuxo pipefail

# Get current date for results directory
# BENCH_DATE overrides the folder date (see .github/workflows/reprocess.yml)
DATE=${BENCH_DATE:-$(date +%Y-%m-%d)}

# Create results directory structure
mkdir -p "results/$DATE"
mkdir -p "results/latest"

# Clean benchmark files before processing summaries and chart data.
node ./scripts/clean-benchmarks.js ./results

# Find any versions.json file from downloaded artifacts, otherwise use local one
if [ -d "versions-temp" ]; then
    find versions-temp -name "versions.json" -type f | head -1 | xargs -I {} cp {} "./results/$DATE/versions.json" || echo "No versions.json found in versions-temp"
elif [ -f "results/versions.json" ]; then
    cp "results/versions.json" "./results/$DATE/versions.json"
else
    echo "No versions.json found"
fi

resolve_result_path() {
    local fixture=$1
    local variation=$2
    local filename=$3

    local artifact_path="results/results-$fixture-$variation/$filename"
    local local_path="results/$fixture/$variation/$filename"

    if [ -f "$artifact_path" ]; then
        echo "$artifact_path"
        return 0
    fi

    if [ -f "$local_path" ]; then
        echo "$local_path"
        return 0
    fi

    return 1
}

# Function to print summary of results
print_summary() {
    local file=$1
    local fixture=$2
    local variation=$3

    if [ ! -f "$file" ]; then
        echo "Warning: Results file $file not found"
        return 1
    fi

    echo "=== RESULTS: $fixture ($variation) ==="
    if ! jq -r '.results[] | "\(.command): \(.mean)s (stddev: \(.stddev)s)"' "$file"; then
        echo "Warning: Could not parse results from $file"
        return 1
    fi
    echo
}

print_package_count() {
    local file=$1
    local fixture=$2
    local variation=$3

    if [ ! -f "$file" ]; then
        echo "Warning: Package count file $file not found"
        return 1
    fi

    echo "=== PACKAGE COUNT: $fixture ($variation) ==="
    if ! node -p "console.table(JSON.parse(fs.readFileSync('$file', 'utf8')))"; then
        echo "Warning: Could not parse package count from $file"
        return 1
    fi
    echo
}

print_process_count() {
    local file=$1
    local fixture=$2
    local variation=$3

    if [ ! -f "$file" ]; then
        echo "Warning: Process count file $file not found"
        return 1
    fi

    echo "=== PROCESS COUNT: $fixture ($variation) ==="
    if ! node -p "console.table(JSON.parse(fs.readFileSync('$file', 'utf8')))"; then
        echo "Warning: Could not parse process count from $file"
        return 1
    fi
    echo
}

# Process and copy results
echo "Processing results..."

# Process variations results
for fixture in next astro svelte vue large babylon; do
    for variation in cache cache+lockfile cache+lockfile+node_modules cache+node_modules ci ci+setup clean lockfile lockfile+node_modules node_modules add-singleton remove-singleton add-overlap remove-overlap build build-cache run; do
        if benchmark_file=$(resolve_result_path "$fixture" "$variation" "benchmarks.json"); then
            print_summary "$benchmark_file" "$fixture" "$variation"
            cp "$benchmark_file" "results/$DATE/$fixture-$variation.json"
            cp "$benchmark_file" "results/latest/$fixture-$variation.json"
        else
            echo "Warning: No results found for $fixture & $variation"
        fi

        if package_count_file=$(resolve_result_path "$fixture" "$variation" "package-count.json"); then
            print_package_count "$package_count_file" "$fixture" "$variation"
            cp "$package_count_file" "results/$DATE/$fixture-$variation-package-count.json"
            cp "$package_count_file" "results/latest/$fixture-$variation-package-count.json"
        else
            echo "Warning: No package count found for $fixture & $variation"
        fi

        if process_count_file=$(resolve_result_path "$fixture" "$variation" "process-count.json"); then
            print_process_count "$process_count_file" "$fixture" "$variation"
            cp "$process_count_file" "results/$DATE/$fixture-$variation-process-count.json"
            cp "$process_count_file" "results/latest/$fixture-$variation-process-count.json"
        else
            echo "Warning: No process count found for $fixture & $variation"
        fi
    done
done

# Every published name a registry variation has for this fixture: the plain
# one (the default region) plus one per region that ran it, discovered from
# the folders present -- results-<fixture>-registry-clean@eu/ (artifacts) or
# <fixture>/registry-clean@eu/ (local). See scripts/registry/region.sh.
registry_variations() {
    local fixture=$1
    local base dir name
    for base in registry-clean registry-lockfile; do
        echo "$base"
        for dir in "results/results-$fixture-$base@"* "results/$fixture/$base@"*; do
            [ -d "$dir" ] || continue
            name="${dir##*/}"
            name="${name#results-$fixture-}"
            if [[ "$name" =~ ^$base@[a-z]{2,8}$ ]]; then
                echo "$name"
            fi
        done
    done | sort -u
}

# Process registry variation results
for fixture in next astro svelte vue large babylon; do
    for variation in $(registry_variations "$fixture"); do
        if benchmark_file=$(resolve_result_path "$fixture" "$variation" "benchmarks.json"); then
            print_summary "$benchmark_file" "$fixture" "$variation"
            cp "$benchmark_file" "results/$DATE/$fixture-$variation.json"
            cp "$benchmark_file" "results/latest/$fixture-$variation.json"
        else
            echo "Warning: No results found for $fixture & $variation"
        fi

        if package_count_file=$(resolve_result_path "$fixture" "$variation" "package-count.json"); then
            print_package_count "$package_count_file" "$fixture" "$variation"
            cp "$package_count_file" "results/$DATE/$fixture-$variation-package-count.json"
            cp "$package_count_file" "results/latest/$fixture-$variation-package-count.json"
        else
            echo "Warning: No package count found for $fixture & $variation (registry)"
        fi
    done
done

# Where each region's registry jobs ran (registry/runner-info.sh). Absent when
# no job recorded it, as on every date before regions.
# Dated only: latest/ is merged across runs, so a copy there could outlive the
# regions it describes.
node ./scripts/collect-regions.js ./results "results/$DATE/regions.json"

# Process run results
if run_file=$(resolve_result_path "run" "run" "benchmarks.json"); then
    print_summary "$run_file" "run" "run"
    cp "$run_file" "results/$DATE/run-run.json"
    cp "$run_file" "results/latest/run-run.json"
else
    echo "Warning: No results found for run"
fi

# Get the commit SHA associated with this run (available in GitHub Actions)
COMMIT_SHA="${GITHUB_SHA:-$(git rev-parse HEAD 2>/dev/null || echo "")}"

# Generate visualization
echo "Generating visualization..."
if ! node scripts/generate-chart.js "$DATE" "$COMMIT_SHA"; then
    echo "Error: Failed to generate chart"
    exit 1
fi

# Copy chart data to latest
cp "results/$DATE/chart-data.json" "results/latest/chart-data.json"

echo "Results processing complete!"

