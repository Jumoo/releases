// Writes docs/advisories.json: the published GitHub security advisories
// that affect the packages in data/packages.json. Run alongside the other
// fetch scripts by the scheduled workflow.
//
// Two sources, merged on GHSA id:
//   1. Repository advisories on each package's repos (githubRepo and, when
//      set, issuesRepo). These are the advisories Jumoo publishes itself.
//      GitHub only lets a public repo publish one, so for a private code repo
//      they live on its public `*.Issues` repo.
//   2. The global GitHub Advisory Database, by NuGet package ID (nugetId and
//      aliasNugetIds). This also picks up advisories someone else filed.
//
// A source that fails this run (no token access, rate limit, outage) keeps
// whatever it found last time, so a bad run never empties the page.
// Withdrawn advisories are dropped.
//
// Env:
//   GH_TOKEN - GitHub token. Repository advisories on public repos need no
//              special access; a fine-grained token wants
//              "Repository security advisories: read" on the repos.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_PATH = path.join(ROOT, "docs", "advisories.json");

const GH_TOKEN = process.env.GH_TOKEN || process.env.RELEASES_GH_TOKEN || "";

function githubHeaders() {
  const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  if (GH_TOKEN) headers.Authorization = `Bearer ${GH_TOKEN}`;
  return headers;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: githubHeaders() });
  const remaining = res.headers.get("x-ratelimit-remaining");
  if (remaining && Number(remaining) < 20) {
    const resetAt = Number(res.headers.get("x-ratelimit-reset")) * 1000;
    const waitMs = Math.max(0, resetAt - Date.now()) + 1000;
    console.warn(`  Rate limit low (${remaining} left) - waiting ${Math.round(waitMs / 1000)}s for reset...`);
    await new Promise((r) => setTimeout(r, waitMs));
  }
  if (!res.ok) {
    const message = await res.json().then((body) => body?.message, () => null);
    const accepted = res.headers.get("x-accepted-github-permissions");
    const detail = [message, accepted && `needs: ${accepted}`].filter(Boolean).join("; ");
    throw new Error(`${res.status} ${res.statusText} fetching ${url}${detail ? ` (${detail})` : ""}`);
  }
  return res.json();
}

// Both endpoints page with per_page/page; a short page is the last one.
async function fetchAllPages(baseUrl) {
  const items = [];
  for (let page = 1; ; page++) {
    const sep = baseUrl.includes("?") ? "&" : "?";
    const batch = await fetchJson(`${baseUrl}${sep}per_page=100&page=${page}`);
    items.push(...batch);
    if (batch.length < 100) return items;
  }
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return fallback;
  }
}

// Repository and global advisories describe a fix slightly differently:
// `patched_versions` (a string, possibly a list) vs `first_patched_version`
// (a string, or { identifier } in older responses).
function patchedOf(v) {
  if (v.patched_versions) return v.patched_versions;
  const first = v.first_patched_version;
  return (typeof first === "string" ? first : first?.identifier) || null;
}

function normalise(raw) {
  return {
    ghsaId: raw.ghsa_id,
    cveId: raw.cve_id || null,
    summary: raw.summary || raw.ghsa_id,
    description: raw.description || "",
    severity: (raw.severity || "unknown").toLowerCase(),
    cvssScore: raw.cvss?.score ?? raw.cvss_severities?.cvss_v4?.score ?? raw.cvss_severities?.cvss_v3?.score ?? null,
    cvssVector: raw.cvss?.vector_string ?? raw.cvss_severities?.cvss_v4?.vector_string ?? raw.cvss_severities?.cvss_v3?.vector_string ?? null,
    cwes: (raw.cwes ?? []).map((c) => ({ id: c.cwe_id, name: c.name })),
    url: raw.html_url || `https://github.com/advisories/${raw.ghsa_id}`,
    publishedAt: raw.published_at,
    updatedAt: raw.updated_at || raw.published_at,
    vulnerabilities: (raw.vulnerabilities ?? [])
      .filter((v) => !v.package?.ecosystem || v.package.ecosystem.toLowerCase() === "nuget")
      .map((v) => ({
        package: v.package?.name ?? null,
        vulnerableVersionRange: v.vulnerable_version_range || null,
        patchedVersions: patchedOf(v),
      })),
  };
}

async function main() {
  const packages = JSON.parse(await readFile(path.join(ROOT, "data", "packages.json"), "utf8"));
  const previous = await readJson(OUT_PATH, null);

  // Every NuGet ID (current and alias) with its site package ID, plus a
  // lower-cased lookup, as advisories don't always match NuGet's casing.
  const nugetIds = packages.flatMap((pkg) => [pkg.nugetId, ...(pkg.aliasNugetIds ?? [])].map((id) => [id, pkg.nugetId]));
  const byNugetId = new Map(nugetIds.map(([id, siteId]) => [id.toLowerCase(), siteId]));

  // repo (lower-cased) -> site package IDs that use it.
  const byRepo = new Map();
  for (const pkg of packages) {
    for (const repo of new Set([pkg.githubRepo, pkg.issuesRepo].filter(Boolean))) {
      const key = repo.toLowerCase();
      if (!byRepo.has(key)) byRepo.set(key, { repo, packages: [] });
      byRepo.get(key).packages.push(pkg.nugetId);
    }
  }

  const found = new Map(); // ghsaId -> { advisory, packages:Set, sources:Set }
  const failedSources = new Set();

  function add(raw, source, packageIds) {
    if (raw.withdrawn_at) return;
    if (raw.state && raw.state !== "published") return;
    const advisory = normalise(raw);
    const entry = found.get(advisory.ghsaId) ?? { advisory, packages: new Set(), sources: new Set() };
    // Prefer the repository advisory's text: it's the one Jumoo wrote.
    if (source.startsWith("repo:")) entry.advisory = { ...entry.advisory, ...advisory };
    for (const id of packageIds) entry.packages.add(id);
    // A vulnerability naming another tracked package links to it too.
    for (const v of advisory.vulnerabilities) {
      const id = v.package && byNugetId.get(v.package.toLowerCase());
      if (id) entry.packages.add(id);
    }
    entry.sources.add(source);
    found.set(advisory.ghsaId, entry);
  }

  for (const { repo, packages: ids } of byRepo.values()) {
    const source = `repo:${repo}`;
    console.log(`Repository advisories for ${repo}...`);
    try {
      const list = await fetchAllPages(`https://api.github.com/repos/${repo}/security-advisories?state=published`);
      for (const raw of list) add(raw, source, ids);
    } catch (err) {
      failedSources.add(source);
      console.warn(`  Failed: ${err.message}`);
    }
  }

  for (const [nugetId, siteId] of nugetIds) {
    const source = `nuget:${nugetId}`;
    console.log(`Advisory database for ${nugetId}...`);
    try {
      const list = await fetchAllPages(
        `https://api.github.com/advisories?ecosystem=nuget&affects=${encodeURIComponent(nugetId)}`
      );
      for (const raw of list) add(raw, source, [siteId]);
    } catch (err) {
      failedSources.add(source);
      console.warn(`  Failed: ${err.message}`);
    }
  }

  // Keep last run's advisories when every source that reported them failed
  // this time, rather than dropping them for a run.
  for (const old of previous?.advisories ?? []) {
    if (found.has(old.ghsaId)) continue;
    const sources = old.sources ?? [];
    if (sources.length && sources.every((s) => failedSources.has(s))) {
      console.log(`  Keeping ${old.ghsaId} from the last run (its sources failed).`);
      found.set(old.ghsaId, { advisory: old, packages: new Set(old.packages), sources: new Set(sources) });
    }
  }

  const advisories = [...found.values()]
    .map(({ advisory, packages: ids, sources }) => ({
      ...advisory,
      packages: [...ids].sort(),
      sources: [...sources].sort(),
    }))
    .sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));

  // Only rewrite when the advisories themselves change, so the scheduled
  // run doesn't commit a new timestamp every time.
  if (previous && JSON.stringify(previous.advisories) === JSON.stringify(advisories)) {
    console.log(`No change to ${advisories.length} advisories.`);
    return;
  }
  await writeFile(
    OUT_PATH,
    JSON.stringify({ generatedAt: new Date().toISOString(), advisories }, null, 2) + "\n",
    "utf8"
  );
  console.log(`Wrote ${advisories.length} advisories to ${OUT_PATH}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
