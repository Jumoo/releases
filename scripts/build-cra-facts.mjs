// Facts for the EU Cyber Resilience Act pages on jumoo.co.uk/security/,
// which jumoo-simple-site builds from docs/cra-facts.json. Run after
// fetch-releases.mjs: it reads docs/releases.json.
//
//   - refreshes docs/lifecycle.json from https://jumoo.co.uk/support-lifecycle.json;
//   - copies the CycloneDX SBOMs attached to the latest release of each
//     supported major into docs/sbom/{nugetId}/{version}/, and deletes older copies;
//   - writes docs/cra-facts.json: per package, its product and the latest
//     stable release of each supported Umbraco major, with the SBOM addresses;
//   - refreshes docs/cra-products.json from https://jumoo.co.uk/security/products.json,
//     so the package page links to published products.
//
// Env: GH_TOKEN - read access to the package repos (private ones included).

import { mkdir, readFile, readdir, rm, writeFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DOCS = path.join(ROOT, "docs");
const SBOM = path.join(DOCS, "sbom");
const SITE = "https://releases.jumoo.co.uk";
const LIFECYCLE_URL = "https://jumoo.co.uk/support-lifecycle.json";
const PRODUCTS_URL = "https://jumoo.co.uk/security/products.json";
const GH_TOKEN = process.env.GH_TOKEN || process.env.RELEASES_GH_TOKEN || "";

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (err) {
    if (fallback !== undefined) return fallback;
    throw err;
  }
}

async function exists(file) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function compareVersions(a, b) {
  const [aMain, aPre] = a.split("-");
  const [bMain, bPre] = b.split("-");
  const aParts = aMain.split(".").map(Number);
  const bParts = bMain.split(".").map(Number);
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const diff = (aParts[i] || 0) - (bParts[i] || 0);
    if (diff !== 0) return diff;
  }
  if (aPre && !bPre) return -1;
  if (!aPre && bPre) return 1;
  if (aPre && bPre) return aPre.localeCompare(bPre);
  return 0;
}

function majorOf(release) {
  return release.umbracoMajor ?? (parseInt(release.version.split(".")[0], 10) || 0);
}

function normalizeVersion(tag) {
  const match = tag.match(/(\d+\.\d+\.\d+(?:[-+][\w.]+)?)/);
  return match ? match[1] : tag;
}

function githubHeaders(accept = "application/vnd.github+json") {
  const headers = { Accept: accept };
  if (GH_TOKEN) headers.Authorization = `Bearer ${GH_TOKEN}`;
  return headers;
}

// Fetches a JSON file from jumoo.co.uk into docs/, keeping the last copy if
// the fetch fails.
async function refresh(url, file, check) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const json = await res.json();
    if (!check(json)) throw new Error("unexpected content");
    await writeFile(file, JSON.stringify(json, null, 2) + "\n", "utf8");
    return json;
  } catch (err) {
    console.warn(`  ${url} fetch failed (${err.message}); using the last copy.`);
    return readJson(file, null);
  }
}

// Same rule as isMajorSupported in docs/common.js and supportOf in
// jumoo-simple-site scripts/cra.mjs.
function isSupported(major, versions) {
  const entry = versions[String(major)];
  if (entry?.eolDate) return new Date(entry.eolDate).getTime() >= Date.now();
  const listed = Object.keys(versions).map(Number).filter(Number.isFinite);
  return listed.length > 0 && major > Math.max(...listed);
}

const releaseCache = new Map();
async function githubReleases(repo) {
  if (!releaseCache.has(repo)) {
    const p = fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, { headers: githubHeaders() })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`${res.status} ${res.statusText}`))))
      .catch((err) => {
        console.warn(`  GitHub releases fetch failed for ${repo}: ${err.message}`);
        return [];
      });
    releaseCache.set(repo, p);
  }
  return releaseCache.get(repo);
}

// Copies the *.cdx.json assets of one release into dir. Returns the file
// names there, or [] when the release has none (releases made before the
// shared release workflow added SBOMs, Dec 2026).
async function copySboms(repo, version, dir) {
  if (await exists(dir)) {
    const files = (await readdir(dir)).filter((f) => f.endsWith(".cdx.json")).sort();
    if (files.length) return files;
  }
  const release = (await githubReleases(repo)).find((r) => normalizeVersion(r.tag_name) === version);
  const assets = (release?.assets ?? []).filter((a) => a.name.endsWith(".cdx.json"));
  if (!assets.length) return [];
  await mkdir(dir, { recursive: true });
  for (const asset of assets) {
    const res = await fetch(asset.url, { headers: githubHeaders("application/octet-stream") });
    if (!res.ok) {
      console.warn(`  SBOM download failed for ${repo} ${asset.name}: ${res.status}`);
      continue;
    }
    // Re-serialise compactly: the release copies are pretty-printed.
    const json = JSON.parse(await res.text());
    await writeFile(path.join(dir, asset.name), JSON.stringify(json) + "\n", "utf8");
  }
  return (await readdir(dir)).filter((f) => f.endsWith(".cdx.json")).sort();
}

async function pruneSboms(keep) {
  if (!(await exists(SBOM))) return;
  for (const pkg of await readdir(SBOM)) {
    for (const version of await readdir(path.join(SBOM, pkg))) {
      if (!keep.has(`${pkg}/${version}`)) await rm(path.join(SBOM, pkg, version), { recursive: true, force: true });
    }
    if (!(await readdir(path.join(SBOM, pkg))).length) await rm(path.join(SBOM, pkg), { recursive: true, force: true });
  }
}

async function main() {
  const packages = await readJson(path.join(ROOT, "data", "packages.json"));
  const releases = await readJson(path.join(DOCS, "releases.json"));
  const lifecycle = await refresh(LIFECYCLE_URL, path.join(DOCS, "lifecycle.json"), (j) => j.versions);
  const productsFile = path.join(DOCS, "cra-products.json");
  let products = await refresh(PRODUCTS_URL, productsFile, (j) => Array.isArray(j.products));
  if (!products) {
    // First run before the site publishes the list: an empty one links nothing.
    products = { products: [] };
    await writeFile(productsFile, JSON.stringify(products, null, 2) + "\n", "utf8");
  }

  // latest stable release per package per Umbraco major
  const latest = new Map();
  for (const r of releases) {
    if (r.prerelease) continue;
    if (!latest.has(r.package)) latest.set(r.package, new Map());
    const byMajor = latest.get(r.package);
    const m = majorOf(r);
    if (!byMajor.has(m) || compareVersions(r.version, byMajor.get(m).version) > 0) byMajor.set(m, r);
  }

  const known = new Set(products?.products?.map((p) => p.id) ?? []);
  const keep = new Set();
  const out = [];
  let withSboms = 0;
  for (const pkg of packages) {
    if (known.size && !known.has(pkg.product)) console.warn(`  ${pkg.nugetId}: product "${pkg.product}" is not in jumoo.co.uk/security/products.json`);
    const entry = { nugetId: pkg.nugetId, title: pkg.title ?? pkg.nugetId, product: pkg.product, githubRepo: pkg.githubRepo };
    if (pkg.issuesRepo) entry.issuesRepo = pkg.issuesRepo;
    entry.latest = {};
    for (const [major, r] of [...(latest.get(pkg.nugetId) ?? new Map())].sort((a, b) => a[0] - b[0])) {
      if (!isSupported(major, lifecycle?.versions ?? {})) continue;
      keep.add(`${pkg.nugetId}/${r.version}`);
      const files = await copySboms(pkg.githubRepo, r.version, path.join(SBOM, pkg.nugetId, r.version));
      if (files.length) withSboms++;
      entry.latest[major] = {
        version: r.version,
        published: r.publishedAt?.slice(0, 10) ?? null,
        sbom: files.map((f) => `${SITE}/sbom/${encodeURIComponent(pkg.nugetId)}/${encodeURIComponent(r.version)}/${encodeURIComponent(f)}`),
      };
    }
    out.push(entry);
  }
  await pruneSboms(keep);

  const facts = {
    _comment: "Written by Jumoo/releases scripts/build-cra-facts.mjs. jumoo-simple-site reads it for the EU Cyber Resilience Act pages on jumoo.co.uk/security/. latest holds the newest stable release of each supported Umbraco major; sbom lists the SBOMs copied for it.",
    packages: out,
  };
  await writeFile(path.join(DOCS, "cra-facts.json"), JSON.stringify(facts, null, 2) + "\n", "utf8");
  console.log(`  cra-facts.json: ${out.length} packages, ${keep.size} supported releases, ${withSboms} with SBOMs`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
