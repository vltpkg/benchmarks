# Exit on error
set -Eeuxo pipefail

# Where yarn classic, berry and zpm live (BENCH_YARN_BIN, BENCH_BERRY_BIN, ...)
source "$(dirname "${BASH_SOURCE[0]}")/pm-bins.sh"

# Function to safely remove files/directories
safe_remove() {
  if [ -e "$1" ]; then
    rm -rf "$1" || true
  fi
}

# Function to safely clean npm cache
clean_npm_cache() {
  if command -v npm &> /dev/null; then
    npm cache clean --force --silent || true
  fi
}

# Function to safely clean yarn cache
clean_yarn_cache() {
  if [ -x "$BENCH_YARN_BIN" ]; then
    "$BENCH_YARN_BIN" cache clean --all --silent || true
  fi
  # Yarn 1 refuses to run in a project whose packageManager names another
  # yarn (a berry or zpm pin from the previous run), so also remove its cache
  # directly: ~/.cache/yarn, or under $XDG_CACHE_HOME when that is set.
  safe_remove "${XDG_CACHE_HOME:-$HOME/.cache}/yarn"
}

# berry's cache and its metadata cache (packuments) both live in its global
# folder: ~/.yarn/berry, or under $XDG_DATA_HOME when that is set. Removing
# the folder covers both. `yarn cache clean --all` would leave the metadata
# behind (so cold runs skipped every packument download), and Corepack is not
# on PATH anyway since it got its own prefix (BENCH_COREPACK_BIN).
clean_berry_cache() {
  safe_remove "$HOME/.yarn/berry"
  safe_remove "${XDG_DATA_HOME:-$HOME/.local/share}/yarn/berry"
}

# zpm keeps its cache and metadata in ~/.yarn/zpm (with or without XDG_*).
# `yarn cache clean` doesn't reach it: without a packageManager field the
# Yarn Switch `yarn` runs Yarn 1, and with one zpm reports "No entries to
# clear". The Yarn Switch binaries (~/.yarn/switch) are the tool, not cache.
clean_zpm_cache() {
  safe_remove "$HOME/.yarn/zpm"
}

# Function to safely clean pnpm cache
clean_pnpm_cache() {
  if command -v pnpm &> /dev/null; then
    pnpm cache delete '*' --silent || true
    # Remove the version-specific store directory reported by this pnpm
    safe_remove "$(pnpm store path 2>/dev/null | xargs)"
  fi
  # Also wipe the entire metadata cache and store parent to catch any
  # leftover version directories (v3, v9, v10, v11 …) that a single
  # `pnpm store path` wouldn't return.
  safe_remove "${XDG_CACHE_HOME:-$HOME/.cache}/pnpm"
  safe_remove "${XDG_DATA_HOME:-$HOME/.local/share}/pnpm/store"
}


# Function to safely clean vlt cache
clean_vlt_cache() {
  if command -v vlt &> /dev/null; then
    safe_remove "$(vlt config get cache | xargs)"
  fi
}

# vlt_background_running / vlt_background_pids: vlt's detached children of
# this run (BENCH_RUN_ID), or of the user when that is unset.
source "$(dirname "${BASH_SOURCE[0]}")/vlt-background.sh"

# Wait for vlt's detached children to finish (cache unpacking, manifest
# revalidation, rollback-remove, ...). Unpacking alone runs about 19s after a
# cold babylon install, so without this they
# overlaps the next timed run and writes into a cache that is being cleaned.
# Waiting is untimed: in real use nobody starts the next install that soon.
# Requires two clear checks in a row; returns non-zero after $1 seconds
# (default 300).
wait_for_vlt_background() {
  local limit="${1:-300}" clear=0 i
  { set +x; } 2>/dev/null
  for i in $(seq 1 $((limit * 10))); do
    if vlt_background_running; then
      clear=0
    else
      clear=$((clear + 1))
      if [ "$clear" -ge 2 ]; then
        set -x
        return 0
      fi
    fi
    sleep 0.1
  done
  set -x
  return 1
}

# Stop the vlt children wait_for_vlt_background gave up on: only the matched
# processes, so a run on a shared machine never stops another run's (or the
# user's) vlt.
stop_vlt_background() {
  local pids
  pids=$(vlt_background_pids)
  [ -z "$pids" ] || echo "$pids" | xargs kill || true
}

# Function to safely clean bun cache
clean_bun_cache() {
  if command -v bun &> /dev/null; then
    bun pm cache rm -g || true
    bun pm cache rm || true
  fi
  # Remove the entire install directory (includes cache/ and metadata files):
  # ~/.bun/install, or $XDG_CACHE_HOME/.bun/install when that is set.
  safe_remove "$HOME/.bun/install"
  if [ -n "${XDG_CACHE_HOME:-}" ]; then
    safe_remove "$XDG_CACHE_HOME/.bun/install"
  fi
  # Also remove BUN_INSTALL_CACHE_DIR if set to a custom location
  if [ -n "${BUN_INSTALL_CACHE_DIR:-}" ]; then
    safe_remove "$BUN_INSTALL_CACHE_DIR"
  fi
}

# Function to safely clean nx cache
# Outside an Nx workspace these commands fail ("not part of an Nx workspace")
# and nx also runs `npm view nx@latest`, writing nx's packument into the npm
# cache that was just cleaned. nx's own cache lives in .nx, which
# clean_build_files removes.
clean_nx_cache() {
  if command -v nx &> /dev/null &&
    { [ -f nx.json ] || grep -q '"nx"' package.json 2>/dev/null; }; then
    nx daemon --stop >/dev/null || true
    nx clear-cache >/dev/null || true
    nx reset >/dev/null || true
  fi
}

# Function to safely clean deno cache
clean_deno_cache() {
  if command -v deno &> /dev/null; then
    deno clean --quiet || true
  fi
}

# Deno keeps compiled code for the CommonJS files it runs in
# $DENO_DIR/v8_code_cache_v2 (a SQLite database, with -wal/-shm sidecars).
# When a build writes a file with the same path and size as the previous
# build but different content (`next build` emits `.next/server/chunks/961.js`
# in two such variants), Deno runs the old compiled code against the new file
# and webpack's runtime throws `TypeError: e[o] is not a function`. A failed
# run doesn't refresh the entry, so it keeps failing until the variant flips
# back. Only the entries for the regenerated files can go stale, so remove just
# those for the current project's .next/ (deno-code-cache.js) and keep the rest:
# the entries for next's own files in node_modules are what a user's build runs
# with. If the database isn't shaped as expected, remove the whole code cache
# instead; the npm cache and the rest of $DENO_DIR always stay. (#215)
#
# `deno info --json` reports the directory wherever it is (DENO_DIR, XDG_CACHE_HOME
# or the platform default); fall back to the Linux default if it can't be asked.
clean_deno_code_cache() {
  local deno_dir="" entry
  if command -v deno &> /dev/null; then
    deno_dir="$(deno info --json 2>/dev/null | sed -n 's/^ *"denoDir": *"\(.*\)",\{0,1\}$/\1/p' || true)"
  fi
  if [ -z "$deno_dir" ]; then
    deno_dir="${DENO_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/deno}"
  fi
  [ -e "$deno_dir/v8_code_cache_v2" ] || return 0
  if node "$(dirname "${BASH_SOURCE[0]}")/deno-code-cache.js" "$deno_dir/v8_code_cache_v2" "$PWD"; then
    return 0
  fi
  echo "Warning: couldn't prune Deno's code cache for $PWD/.next, removing all of it"
  for entry in "$deno_dir"/v8_code_cache_v2*; do
    safe_remove "$entry"
  done
}

# Function to safely clean vp cache
clean_vp_cache() {
  if command -v vp &> /dev/null; then
    vp cache clean >/dev/null 2>&1 || true
  fi
}

# Function to safely clean aube metadata cache (packument JSONs only).
# This removes the registry metadata that `aube cache delete` covers,
# but leaves the global store and the rest of ~/.cache/aube intact.
clean_aube_metadata_cache() {
  if command -v aube &> /dev/null; then
    aube cache delete '*' >/dev/null 2>&1 || true
  fi
}

# Function to safely clean upm cache (shared store, metadata, and compile cache).
# upm resolves its directories via XDG base directories on Linux:
#   data  (store + metadata): $XDG_DATA_HOME/upm  or ~/.local/share/upm
#   cache (compile cache):    $XDG_CACHE_HOME/upm  or ~/.cache/upm
# When ~/.upm/store already exists, upm falls back to ~/.upm for both.
# `upm prune` only removes unreferenced entries, so we wipe everything.
clean_upm_cache() {
  safe_remove "$HOME/.upm"
  safe_remove "${XDG_DATA_HOME:-$HOME/.local/share}/upm"
  safe_remove "${XDG_CACHE_HOME:-$HOME/.cache}/upm"
}

# Function to safely clean ALL aube caches, including the configured store.
# Current releases put content and package indexes under the XDG data directory;
# metadata and the global virtual store live under the XDG cache directory.
# Keep cleaning ~/.aube-store for older releases too.
clean_aube_cache() {
  clean_aube_metadata_cache
  if command -v aube &> /dev/null; then
    local store_path
    store_path="$(aube store path 2>/dev/null)" || store_path=""
    if [ -n "$store_path" ]; then
      safe_remove "$store_path"
    fi
  fi
  safe_remove "${XDG_CACHE_HOME:-$HOME/.cache}/aube"
  safe_remove "$HOME/.aube-store"
}

# Every lockfile one of the benchmarked tools reads, not only the one each
# writes: the tools read each other's. npm reads yarn.lock; vlt seeds a first
# install from package-lock.json (vltpkg/vltpkg#2337, after vlt 1.10.0); bun
# migrates npm-shrinkwrap.json, package-lock.json, yarn.lock and
# pnpm-lock.yaml; deno seeds deno.lock from package-lock.json, pnpm-lock.yaml,
# yarn.lock or bun.lock; upm installs from package-lock.json, pnpm-lock.yaml
# or bun.lock, and aube from those, npm-shrinkwrap.json or yarn.lock. So every
# start without a lockfile removes all of them, whichever tool runs next: the
# clean, cache, node_modules, cache+node_modules and registry-clean
# variations, and the install that writes a tool's lockfile in the lockfile,
# ci, ci+setup, registry-lockfile and add/remove variations. A lockfile left
# by another tool would otherwise turn that run into a lockfile install.
# The lockfiles a tool keeps inside node_modules (npm's .package-lock.json,
# vlt's .vlt-lock.json, pnpm's .pnpm/lock.yaml, ...) describe what is
# installed there and go with node_modules (clean_node_modules).
BENCH_LOCKFILES=(
  package-lock.json
  npm-shrinkwrap.json
  yarn.lock
  pnpm-lock.yaml
  vlt-lock.json
  bun.lock
  bun.lockb
  deno.lock
  aube-lock.yaml
  upm.lock
)

# Function to clean lockfiles for all package managers
clean_lockfiles() {
  echo "Cleaning lockfiles..."
  local lockfile
  for lockfile in "${BENCH_LOCKFILES[@]}"; do
    safe_remove "$lockfile"
  done
}

# Function to clean package manager field from package.json
clean_package_manager_field() {
  echo "Removing packageManager / devEngines.packageManager from package.json..."
  if command -v vlt &> /dev/null; then
    # The berry and zpm prepares pin packageManager to their own version;
    # yarn classic and pnpm refuse to run in a project pinned to another
    # package manager.
    vlt pkg rm packageManager
    # Some package managers can write a devEngines.packageManager entry into
    # package.json. npm and pnpm enforce devEngines and refuse to run any
    # command when it doesn't match (EBADDEVENGINES), which breaks every
    # benchmark that isn't that package manager. Strip it so each PM can run.
    # vlt is used because it doesn't enforce devEngines, whereas npm/pnpm
    # would themselves fail on the field we're trying to remove.
    vlt pkg rm devEngines.packageManager
  fi
}

# Function to clean the node_modules directories: the project's and every
# workspace's. On a monorepo (babylon), vlt, pnpm, bun and the yarns also
# write packages/*/node_modules; vlt fills them with symlinks into the root
# node_modules/.vlt store. Removing only the root left those behind, dangling,
# for the next tool: npm's lockfile install then fails with
# "Invalid Version: ". Hidden directories (.aube, .upm-store, ...) are the
# tools' own stores, which clean_package_manager_files removes whole.
clean_node_modules() {
  echo "Cleaning node_modules directories..."
  find . -mindepth 1 \( -name '.*' -prune \) -o \
    -type d -name node_modules -prune -exec rm -rf {} + || true
}

# Function to clean transient package manager artifacts.
# Keep fixture config files (e.g. .yarnrc.yml / .npmrc) intact.
clean_package_manager_files() {
  echo "Cleaning package manager files..."
  safe_remove ".yarn"
  safe_remove ".pnp.data.json"
  safe_remove ".pnp.loader.mjs"
  safe_remove "pnpm-debug.log"
  safe_remove "yarn-error.log"
  safe_remove ".aube"
  safe_remove ".upm"
  safe_remove ".upm-store"
}

# Function to remove benchmark-added registry lines from .npmrc
clean_npmrc() {
  echo "Cleaning .npmrc registry lines..."
  if [ -f ".npmrc" ]; then
    awk '!/^[[:space:]]*(registry=|\/\/)/ { print }' ".npmrc" > ".npmrc.tmp"
    if [ -s ".npmrc.tmp" ]; then
      mv ".npmrc.tmp" ".npmrc"
    else
      rm -f ".npmrc" ".npmrc.tmp"
    fi
  fi
}

# Function to clean caches for all package managers
clean_all_cache() {
  echo "Cleaning package manager caches..."
  clean_npm_cache
  clean_yarn_cache
  clean_berry_cache
  clean_zpm_cache
  clean_pnpm_cache
  clean_vlt_cache
  clean_bun_cache
  clean_nx_cache
  clean_deno_cache
  clean_vp_cache
  clean_aube_cache
  clean_upm_cache
}

clean_build_files() {
  echo "Cleaning build tool files..."
  safe_remove ".nx"
  safe_remove ".turbo"
  safe_remove ".cache"
}

clean_build_output() {
  echo "Cleaning framework build output..."
  safe_remove ".next"
}

clean_git() {
  echo "Cleaning git changes..."
  if command -v git &> /dev/null; then
    git add . || true
    git stash || true
  fi
}

# vlt rewrites plain ranges that link a workspace sibling to `workspace:*`
# (on `babylon`, 80 package.json files) on its first install. Restore the
# fixture's manifests so the next tool starts from the project as committed.
clean_workspace_protocol() {
  echo "Restoring package.json files (undo workspace: protocol changes)..."
  if command -v git &> /dev/null && git rev-parse --git-dir > /dev/null 2>&1; then
    # Restore each path independently. A single `git checkout -- packages/
    # package.json` fails as a whole when `packages/` does not exist (most
    # fixtures are not monorepos), leaving package.json un-restored.
    git checkout -- package.json 2>/dev/null || true
    [ -e packages ] && git checkout -- packages/ 2>/dev/null || true
  fi
}

# Tools also touch the fixture's config files: turbo's build on `next` appends
# `.turbo` to .gitignore (the `run` fixture already ignores it), and the berry,
# zpm and vp prepares write a .yarnrc.yml. Restore a tracked file to what is
# committed and remove an untracked one (next and babylon commit a .yarnrc.yml;
# the other fixtures don't), so the next tool starts from the fixture as
# committed.
clean_fixture_config() {
  echo "Restoring fixture config files (.gitignore, .yarnrc.yml)..."
  if command -v git &> /dev/null && git rev-parse --git-dir > /dev/null 2>&1; then
    local file
    for file in .gitignore .yarnrc.yml; do
      if git ls-files --error-unmatch "$file" > /dev/null 2>&1; then
        git checkout -- "$file" 2>/dev/null || true
      elif [ -e "$file" ]; then
        rm -f "$file"
      fi
    done
  fi
}

# The inverse of clean_workspace_protocol: migrate the workspace ranges the
# way vlt's first install does, untimed, before vlt's first install of a set.
# A vlt user's repo stays migrated after that first install (the rewritten
# manifests get committed), so in the warm variations vlt starts from
# already-migrated manifests. `clean` is the exception: there the migration is
# part of what a first install costs, so clean.sh sets BENCH_SETUP_VLT empty.
#
# `vlt install --lockfile-only` rewrites the manifests exactly as a full
# install does (on `babylon`, 80 package.json files, plus 36 unrelated `bugs`
# field rewrites, a vlt quirk), with no node_modules and no tarballs. The
# lockfile it writes is not what the variation wants: discard it, or put back
# the one that was there byte for byte. Runs once per set: every later
# prepare finds `workspace:` already present and does nothing. On a fixture
# without workspaces (no packages/) there is nothing to migrate.
#
# If `--lockfile-only` fails (registry or token trouble), warn and carry on:
# vlt's first install then migrates the manifests as part of its timed run,
# as it did before this step existed.
migrate_workspace_protocol() {
  if ! command -v vlt &> /dev/null || [ ! -d packages ]; then
    return 0
  fi
  if grep -rqs --include=package.json --exclude-dir=node_modules '"workspace:' package.json packages; then
    return 0
  fi
  echo "Migrating workspace ranges to workspace:* (vlt install --lockfile-only)..."
  local had_lockfile=""
  if [ -f vlt-lock.json ]; then
    had_lockfile=1
    cp vlt-lock.json .bench-vlt-lock.json
  fi
  vlt install --lockfile-only --view=silent >/dev/null 2>&1 ||
    echo "Warning: vlt install --lockfile-only failed; vlt's first install will migrate instead"
  if [ -n "$had_lockfile" ]; then
    mv .bench-vlt-lock.json vlt-lock.json
  else
    rm -f vlt-lock.json
  fi
}

clean_all() {
  clean_node_modules
  clean_lockfiles
  clean_package_manager_files
  clean_workspace_protocol
  clean_fixture_config
  clean_all_cache
  # Strip packageManager / devEngines.packageManager AFTER the cache cleans,
  # so nothing they write survives: this must run last to guarantee a
  # neutral manifest before the next benchmark.
  clean_package_manager_field
  clean_build_files
  clean_build_output
  echo "Cleanup completed successfully!"
}

# Function to display available functions
show_help() {
  echo "Available functions:"
  echo "  clean_npm_cache"
  echo "  clean_yarn_cache"
  echo "  clean_berry_cache"
  echo "  clean_zpm_cache"
  echo "  clean_pnpm_cache"
  echo "  clean_vlt_cache"
  echo "  clean_bun_cache"
  echo "  clean_nx_cache"
  echo "  clean_deno_cache"
  echo "  clean_deno_code_cache"
  echo "  clean_aube_cache"
  echo "  clean_aube_metadata_cache"
  echo "  clean_upm_cache"
  echo "  clean_lockfiles"
  echo "  clean_package_manager_field"
  echo "  clean_package_manager_files"
  echo "  clean_npmrc"
  echo "  clean_node_modules"
  echo "  clean_all_cache"
  echo "  clean_build_files"
  echo "  clean_build_output"
  echo "  clean_workspace_protocol"
  echo "  clean_fixture_config"
  echo "  clean_git"
  echo "  clean_all"
  echo "  migrate_workspace_protocol"
  echo "  wait_for_vlt_background"
  echo ""
  echo "Usage: $0 [function_name1] [function_name2] ..."
  echo "Example: $0 clean_npm_cache clean_lockfiles"
}

# Main execution logic
if [ $# -eq 0 ]; then
  show_help
else
  for arg in "$@"; do
    case "$arg" in
      clean_npm_cache)
        clean_npm_cache
        ;;
      clean_yarn_cache)
        clean_yarn_cache
        ;;
      clean_berry_cache)
        clean_berry_cache
        ;;
      clean_pnpm_cache)
        clean_pnpm_cache
        ;;
      clean_vlt_cache)
        clean_vlt_cache
        ;;
      clean_bun_cache)
        clean_bun_cache
        ;;
      clean_zpm_cache)
        clean_zpm_cache
        ;;
      clean_nx_cache)
        clean_nx_cache
        ;;
      clean_deno_cache)
        clean_deno_cache
        ;;
      clean_deno_code_cache)
        clean_deno_code_cache
        ;;
      clean_aube_cache)
        clean_aube_cache
        ;;
      clean_aube_metadata_cache)
        clean_aube_metadata_cache
        ;;
      clean_upm_cache)
        clean_upm_cache
        ;;
      clean_lockfiles)
        clean_lockfiles
        ;;
      clean_package_manager_field)
        clean_package_manager_field
        ;;
      clean_package_manager_files)
        clean_package_manager_files
        ;;
      clean_npmrc)
        clean_npmrc
        ;;
      clean_node_modules)
        clean_node_modules
        ;;
      clean_all_cache)
        clean_all_cache
        ;;
      clean_build_files)
        clean_build_files
        ;;
      clean_build_output)
        clean_build_output
        ;;
      clean_workspace_protocol)
        clean_workspace_protocol
        ;;
      clean_fixture_config)
        clean_fixture_config
        ;;
      migrate_workspace_protocol)
        migrate_workspace_protocol
        ;;
      clean_git)
        clean_git
        ;;
      clean_all)
        clean_all
        ;;
      wait_for_vlt_background)
        # Never block a benchmark forever: past the limit, stop the process
        # so it can't overlap what comes next.
        if ! wait_for_vlt_background; then
          echo "Warning: vlt background work still running after 300s, stopping it"
          stop_vlt_background
        fi
        ;;
      help|--help|-h)
        show_help
        exit 0
        ;;
      *)
        echo "Unknown function: $arg"
        echo "Use 'help' to see available functions."
        exit 1
        ;;
    esac
  done
fi
