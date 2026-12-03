# Jumoo Releases

Static feed of releases across Jumoo's NuGet packages, combining NuGet version/publish data with GitHub release notes (including from private repos). Published via GitHub Pages at `releases.jumoo.co.uk`.

## How it works

- `data/packages.json` lists the tracked packages (NuGet package ID + GitHub repo).
- `scripts/fetch-releases.mjs` fetches version data from the NuGet API and release notes from the GitHub Releases API, merges them, and writes `docs/releases.json` and `docs/feed.xml`. It also writes `docs/activity.json` (see below).
- `docs/` is a plain static site (no build step) that fetches `releases.json` and renders it. This is also the GitHub Pages publish directory.
- `scripts/build-cra.mjs` writes the EU Cyber Resilience Act pages under `docs/cra/` (see [CRA pages](#cra-pages)) and refreshes `docs/lifecycle.json`.
- `.github/workflows/update-releases.yml` runs both scripts every 12 hours, on manual trigger, and when `data/` or the CRA script changes on `main`. It commits the regenerated files if anything changed. Since Pages serves straight from `docs/` on `main`, the commit itself triggers a redeploy.

## Support dates

`docs/lifecycle.json` is a copy of https://jumoo.co.uk/support-lifecycle.json, the one list of support end dates per Umbraco major. `build-cra.mjs` refreshes it on each run and keeps the last copy if the fetch fails. A major is supported until its `eolDate`; a major missing from the list counts as ended when it is older than the newest listed major, and as supported when it is newer. Edit the dates in jumoo-simple-site, never here.

## CRA pages

Each product the EU Cyber Resilience Act covers gets a user information page (Annex II) at `/cra/{id}/` and an EU declaration of conformity at `/cra/{id}/declaration/`. They are plain HTML, readable without JavaScript, and the package page links to them.

- `data/products.json` lists the products ([schema](data/products.schema.json)). Every entry in `packages.json` names its product with `product`. Products marked `out-of-scope` get a line on `/cra/` with the reason and no page. Never change an `id` once a page is published: the declaration and the packages link to that address.
- `data/products/{id}.md` holds the hand-written sections, each under a fixed `## key` heading: `purpose`, `risks`, `secure-use`, `data-changes`, `updates` (added to the generated text), `decommission`, `integrators`. Cite the `file:line` each statement was checked against in an HTML comment; the comments don't reach the page. Write `{unchecked}` after anything not checked yet.
- `data/manufacturer.json` holds the manufacturer block. Values in `[SQUARE BRACKETS]` are placeholders: the pages highlight them and the script lists every placeholder still on a page.
- Everything else is generated: package ids and latest versions from `releases.json`, support dates from the lifecycle, and the security contact.
- **SBOMs**: the script copies the `*.cdx.json` assets from the code repo's GitHub release (private repos too) for the latest release of each supported major into `docs/cra/{id}/sbom/{nugetId}/{version}/`, and deletes older copies. Releases without SBOMs say so and point to security@jumoo.co.uk.
- **Status**: `draft` pages carry a banner and `noindex`, and the declaration says it is not issued. Set `"status": "published"` and fill in `declaration` when it is signed.
- **History**: `docs/cra/{id}/history.json` records when the statement (the `.md` text, the product entry and the manufacturer block) last changed. For a published product, a change copies the current pages to `docs/cra/{id}/history/{date}.html` and `{date}-declaration.html` first, and the page links to them, so earlier versions stay reachable for the 10 years Article 13(18) asks for.

Run it locally after a fetch: `GH_TOKEN=ghp_xxx npm run cra`.

## Adding a package

Add an entry to `data/packages.json`. Its shape is described by [`data/packages.schema.json`](data/packages.schema.json) — `.vscode/settings.json` wires that schema up for autocomplete/validation in VS Code.

```json
{
  "nugetId": "Jumoo.SomePackage",
  "aliasNugetIds": ["Jumoo.SomePackage.Old"],
  "title": "Some Package",
  "category": "Integrations",
  "githubRepo": "Jumoo/SomePackage"
}
```

- `nugetId` — the current NuGet package ID (used to build package links and as the site's canonical package key).
- `aliasNugetIds` — optional list of prior NuGet IDs the package has shipped under (e.g. after a rename); their version history and download counts are fetched and merged into `nugetId`'s totals. Omit if the package has never changed ID.
- `title` — display name shown on the site; falls back to `nugetId` if omitted.
- `category` — groups packages into sections on the homepage (e.g. "uSync", "Integrations"); omit it to leave a package uncategorized — uncategorized packages are listed first, with no heading.
- `githubRepo` — `owner/repo` for releases, branches, and commits (the code repo).
- `issuesRepo` — optional `owner/repo` for issues and PRs, when different from `githubRepo` — e.g. a package whose code lives in a private repo but whose issues are tracked in a separate public `*.Issues` repo. Omit if issues/PRs live in `githubRepo` itself.

No code changes needed — the next scheduled run (or a manual `workflow_dispatch`) will pick it up.

## Category order

By default, category sections on the homepage and versions page are ordered by whichever category had the most recent release (the uncategorized group always comes first, with no heading). To pin a specific order instead, list category names in `docs/categories.json`, e.g.:

```json
["uSync Addon", "Translation Connectors", "Other"]
```

Categories listed there are shown in that order, before any unlisted categories (which keep the default most-recent-first behavior). It's hand-maintained (not regenerated by the fetch script) — edit it directly and commit.

## Activity page

`activity.html` lists, per package, how many commits sit on its LTS branch since the last release cut from that branch — a quick way to spot packages that are overdue a release. The LTS branch is the repo's default branch (e.g. `v17/main`). Newer lines (`v18/main`, v19 pre-releases) are left out on purpose, so the counts aren't muddled by several versions in flight. For each package the fetch script:

1. Fetches the repo's default branch and its GitHub releases.
2. Picks the newest stable release whose major matches the branch (`v17/main` → 17.x; all stable releases for packages versioned independently of Umbraco) and whose tag is an ancestor of the branch.
3. Counts the commits on the branch since that tag.

Packages on a different LTS branch from the rest get an "on `<branch>`" note. Packages with no matching release are called out as "no tagged releases".

## Partner `.Issues` repos

When a package sets `issuesRepo` (private code repo, public `*.Issues` repo):

- Release links, the repo link and release notes point at the public repo. The private repo's notes are only used for versions with no public release (e.g. pre-releases).
- Issues are counted from the public repo; PRs are counted from the code repo via `/pulls`, so the token needs pull-request read access there.

## Private repos

Release notes for private repos are fetched using a GitHub token and shown publicly on the site (repo code itself stays private — only release metadata/notes are surfaced).

Setup:

1. Create a fine-grained GitHub PAT scoped to `Contents: read` and `Pull requests: read` on the private repos listed in `data/packages.json`.
2. Add it as a repository secret named `RELEASES_GH_TOKEN` (Settings → Secrets and variables → Actions).

## Local development

```bash
npm install

# Fetch latest release data (requires a GH token env var for private repos)
GH_TOKEN=ghp_xxx npm run fetch

# Serve the site locally at http://localhost:4173
npm run dev
```

## GitHub Pages setup

1. Repo Settings → Pages → Source: `main` branch, `/docs` folder.
2. `docs/CNAME` already contains `releases.jumoo.co.uk` — add a DNS `CNAME` record at your DNS provider pointing `releases.jumoo.co.uk` to the org's `github.io` Pages domain.
