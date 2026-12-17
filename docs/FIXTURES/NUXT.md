# `nuxt`

The [Nuxt](https://nuxt.com) minimal starter: the template
`npm create nuxt@latest` uses by default (the `v4` branch of
[`nuxt/starter`](https://github.com/nuxt/starter/tree/v4), at commit `8ab4b39`),
with one change described under
[The `postinstall` script](#the-postinstall-script).

- Directory: `suite/fixtures/nuxt`
- Manifest name: `nuxt-app`, private
- Dependencies: 3 runtime (`nuxt`, `vue`, `vue-router`), 0 development
- Notable files: `nuxt.config.ts`, `app/app.vue`, `tsconfig.json`

## What it exercises

A short manifest over a deep graph. Three declared dependencies resolve to
about as many packages as [`vue`](VUE.md)'s 25 do: 468 with npm on linux-x64
when the fixture was added (2026-12-17, `nuxt@4.7.1`), where
[`astro`](ASTRO.md)'s one dependency gives 277. Like `astro`, nearly all the
work is graph work rather than reading a manifest, on a tree about two-thirds
larger.

Two properties of that graph are specific to this fixture:

- **Platform-specific optional dependencies.** 97 of the 560 entries in npm's
  lockfile are optional native builds (`@rolldown/binding-*`,
  `@rollup/rollup-*`, `@esbuild/*`, `lightningcss-*`), and a Linux machine
  installs five of them. A tool that fetches or links more of them than it
  needs shows up in its package count, which is why the site reports
  per-package time next to total time. See
  [`../METHODOLOGY.md`](../METHODOLOGY.md#normalization-why-per-package-time-matters).
- **The same package at several versions.** 57 package names resolve at more
  than one version (`magic-string` at 0.30 and 1.x, `estree-walker` at 2 and 3,
  Babel 7 and 8), so placement and deduplication matter more here than on the
  other starters.

## The `postinstall` script

The stock starter declares `"postinstall": "nuxt prepare"`. The fixture's
`package.json` leaves that script out, and is otherwise the starter's.

The suite disables install scripts so that every tool is timed on resolution
and linking alone (`suite/scripts/variations/common.sh`). That covers the
scripts of dependencies. A script the project itself declares is another
matter: with the suite's install commands, vlt and Yarn 4 (`berry`) run the
project's `postinstall`, and npm, Yarn 1, pnpm, bun, deno, aube and upm do not
(measured 2026-12-17 with vlt 1.10.1 and Yarn 4.19.0, on a project whose
`postinstall` writes a file; `zpm` was not measured). `nuxt prepare` loads Nuxt
and writes `.nuxt/`, about 0.7 s on a warm machine, so with the script in place
two or three tools would be timed doing work the others skip, and `.nuxt/`
would be left behind for the next tool. No other fixture declares an
install-time script.

## Variations

All install variations. No `build`, `build-cache` or `run`.

`add-overlap` and `remove-overlap` use `@rollup/plugin-data-uri@1.1.0` here, not
the `@rollup/plugin-replace` the other Vite-based starters use: nitropack
depends on `@rollup/plugin-replace`, so on `nuxt` it is already in the graph.
See [`../METHODOLOGY.md`](../METHODOLOGY.md#add--remove-variations).
