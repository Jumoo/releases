// Chart colours from the Jumoo palette, mid-tones that read on both the
// light and the dark theme. Supported versions are green, the security phase
// brand orange, as on the packages page.
const BRAND_COLORS = {
  blue: "#2f6fe4",
  orange: "#e8590c",
  green: "#2e9a5c",
  violet: "#7b5bd6",
  rose: "#d6336c",
  slate: "#7e8ca2",
};
const BRAND_SERIES = [BRAND_COLORS.blue, BRAND_COLORS.orange, BRAND_COLORS.green, BRAND_COLORS.violet, BRAND_COLORS.rose, BRAND_COLORS.slate];

// Shared helpers used by both the homepage (app.js) and the
// per-package page (package.js).

function escapeHtml(str) {
  return str.replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

// Minimal, safe markdown -> HTML for GitHub release notes.
// Handles headings, bold/italic, inline code, links, and lists —
// enough for typical release-note formatting without pulling in a library.
function renderMarkdown(md) {
  const escaped = escapeHtml(md);
  const lines = escaped.split("\n");
  const html = [];
  let inList = false;

  for (const line of lines) {
    const heading = line.match(/^(#{1,6})\s+(.*)/);
    const listItem = line.match(/^[-*]\s+(.*)/);

    if (listItem) {
      if (!inList) {
        html.push("<ul>");
        inList = true;
      }
      html.push(`<li>${inlineMarkdown(listItem[1])}</li>`);
      continue;
    }
    if (inList) {
      html.push("</ul>");
      inList = false;
    }

    if (heading) {
      const level = Math.min(heading[1].length + 2, 6); // demote to h3+
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
    } else if (line.trim() === "") {
      html.push("");
    } else {
      html.push(`<p>${inlineMarkdown(line)}</p>`);
    }
  }
  if (inList) html.push("</ul>");
  return html.join("\n");
}

// `text` is already HTML-escaped, so a bare URL stops at an escaped quote. Code spans are left alone; everything else
// gets emphasis and links. GitHub's generated notes use bare URLs, so those
// are linked too, and pull request / issue URLs shortened to #123 as GitHub
// shows them.
function inlineMarkdown(text) {
  return text
    .split(/(`[^`]+`)/)
    .map((part, i) => (i % 2 ? `<code>${part.slice(1, -1)}</code>` : inlineText(part)))
    .join("");
}

const LINK_PATTERN = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/(?:(?!&quot;|&#39;|&gt;)[^\s<])*[^\s<.,:;!?)\]&])|(^|[^\w/])@([A-Za-z0-9][A-Za-z0-9-]*(?:\[bot\])?)/g;

function inlineText(text) {
  const links = [];
  const keep = (html) => `\u0000${links.push(html) - 1}\u0000`;
  const anchor = (href, label) => keep(`<a href="${href}" target="_blank" rel="noopener">${label}</a>`);

  // Links first, held aside, so emphasis can't break a URL's * or _.
  const linked = text.replace(LINK_PATTERN, (match, label, href, bare, before, user) => {
    if (href) return anchor(href, label);
    if (bare) return anchor(bare, shortGithubLabel(bare));
    const login = user.replace(/\[bot\]$/, "");
    const profile = user.endsWith("[bot]") ? `https://github.com/apps/${login}` : `https://github.com/${login}`;
    return before + anchor(profile, `@${user}`);
  });

  return linked
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => links[i]);
}

// https://github.com/o/r/pull/12 -> #12, as GitHub renders it in release notes.
function shortGithubLabel(url) {
  const m = url.match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/(?:pull|issues)\/(\d+)$/);
  return m ? `#${m[1]}` : url;
}

function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function releaseAnchorId(version) {
  return `v${version}`;
}

// `phase` is "active", "security" or "eol", from majorPhase.
function renderVersionChip(release, phase) {
  const el = document.createElement("a");
  el.className = "version-chip";
  if (phase === "eol") el.className += " version-chip-eol";
  else if (phase === "security") el.className += " version-chip-security";
  else if (release.prerelease) el.className += " version-chip-pre";
  el.href = `package.html?name=${encodeURIComponent(release.package)}#${releaseAnchorId(release.version)}`;
  const note = { eol: " (end of life)", security: " (security fixes only)" }[phase] ?? "";
  el.title = `${release.version} — ${formatDate(release.publishedAt)}${note}`;
  el.textContent = `v${release.version}`;
  return el;
}

// A link to a package's own page, for tables that list packages.
function packageLink(packageId, title) {
  return `<a href="package.html?name=${encodeURIComponent(packageId)}">${escapeHtml(title || packageId)}</a>`;
}

// One release as a collapsible <details>: the title and date are always
// shown, the links and notes open below. `open` expands it to start with.
// `security` ({ affectedBy, fixes } from releaseSecurity) adds badges for
// advisories that cover this version or that it fixes.
function renderRelease(r, open = false, security = null) {
  const el = document.createElement("details");
  el.className = "release";
  el.id = releaseAnchorId(r.version);
  el.open = open;

  const advisoryList = (list) => list.map((a) => a.ghsaId).join(", ");
  const prereleaseBadge = (r.prerelease ? '<span class="badge">pre-release</span>' : "")
    + (security?.fixes.length ? `<a class="badge badge-fix" href="#${escapeHtml(security.fixes[0].ghsaId)}" title="Fixes ${escapeHtml(advisoryList(security.fixes))}">security fix</a>` : "")
    + (security?.affectedBy.length ? `<a class="badge badge-vulnerable" href="#${escapeHtml(security.affectedBy[0].ghsaId)}" title="Affected by ${escapeHtml(advisoryList(security.affectedBy))}">vulnerable</a>` : "");

  el.innerHTML = `
    <summary class="release-header">
      <span class="release-title">${escapeHtml(r.title || r.package)} v${escapeHtml(r.version)}${prereleaseBadge}</span>
      <span class="release-date">${formatDate(r.publishedAt)}</span>
    </summary>
    <div class="release-links">
      <a href="${escapeHtml(r.githubUrl)}" target="_blank" rel="noopener">GitHub release</a>
      <a href="${escapeHtml(r.nugetUrl)}" target="_blank" rel="noopener">NuGet</a>
      <a href="https://github.com/${escapeHtml(r.repo)}" target="_blank" rel="noopener">Repo</a>
    </div>
    ${r.notes ? `<div class="release-notes">${renderMarkdown(r.notes)}</div>` : ""}
  `;
  return el;
}

async function fetchDownloads() {
  try {
    const res = await fetch("downloads.json", { cache: "no-store" });
    if (!res.ok) return { packages: [] };
    return res.json();
  } catch {
    return { packages: [] };
  }
}

async function fetchDownloadsHistory() {
  try {
    const res = await fetch("downloads-history.json", { cache: "no-store" });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

async function fetchActivity() {
  const res = await fetch("activity.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

async function fetchEngagement() {
  try {
    const res = await fetch("engagement.json", { cache: "no-store" });
    if (!res.ok) return { packages: [] };
    return res.json();
  } catch {
    return { packages: [] };
  }
}

async function fetchReleases() {
  const res = await fetch("releases.json", { cache: "no-store" });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.json();
}

// Compares two semver-ish version strings ("18.1.0", "17.1.0-rc1").
// Returns >0 if a > b, <0 if a < b, 0 if equal. A prerelease always
// sorts below the same numeric version without one.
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

// Groups a flat, already-sorted (newest first) release list by package,
// returning one entry per package with its full release history and
// the latest release singled out. "Latest" is the highest version
// number, not simply the most recently published release — packages
// can publish an older maintenance branch after a newer major version.
function groupByPackage(releases) {
  const groups = new Map();
  for (const r of releases) {
    if (!groups.has(r.package)) {
      groups.set(r.package, {
        package: r.package,
        title: r.title || r.package,
        category: r.category || "",
        repo: r.repo,
        releases: [],
      });
    }
    groups.get(r.package).releases.push(r);
  }
  return [...groups.values()]
    .map((g) => ({
      ...g,
      latest: g.releases.reduce((best, r) =>
        compareVersions(r.version, best.version) > 0 ? r : best
      ),
    }))
    .sort((a, b) => new Date(b.latest.publishedAt) - new Date(a.latest.publishedAt));
}

// Extracts the major version number from a version string ("18.1.0" -> 18).
function majorOf(version) {
  return parseInt(version.split(".")[0], 10) || 0;
}

// The Umbraco major a release actually targets. Most packages version
// themselves to match Umbraco directly, but some (e.g. uSync.Hangfire)
// don't - for those, fetch-releases.mjs resolves the real Umbraco major
// from NuGet dependency data and stores it as `umbracoMajor`. Fall back
// to the release's own version major for data fetched before that existed.
function effectiveMajor(release) {
  return release.umbracoMajor ?? majorOf(release.version);
}

// Given one package's release list, returns the highest-versioned release
// for each (Umbraco-compatible) major version, sorted ascending by major
// (e.g. v13.4, v14.5, v16.5 for a package that skipped a major).
function highestPerMajor(releases) {
  const byMajor = new Map();
  for (const r of releases) {
    const m = effectiveMajor(r);
    const current = byMajor.get(m);
    if (!current || compareVersions(r.version, current.version) > 0) {
      byMajor.set(m, r);
    }
  }
  return [...byMajor.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, r]) => r);
}

async function fetchEol() {
  try {
    const res = await fetch("eol.json", { cache: "no-store" });
    if (!res.ok) return {};
    return res.json();
  } catch {
    return {};
  }
}

// Returns { details, body }: `details` is the collapsible <details> element
// to append to the page, `body` is where callers should append their
// section's content. `open` controls whether it starts expanded.
function section(title, subtitle, open) {
  const details = document.createElement("details");
  details.className = "stats-section";
  details.open = Boolean(open);

  const summary = document.createElement("summary");
  summary.className = "stats-section-title";
  summary.textContent = title;
  details.appendChild(summary);

  const body = document.createElement("div");
  body.className = "stats-section-body";
  details.appendChild(body);

  if (subtitle) {
    const p = document.createElement("p");
    p.className = "stats-section-subtitle";
    p.textContent = subtitle;
    body.appendChild(p);
  }

  return { details, body };
}

// Optional, hand-maintained list of categories in display order (see
// docs/categories.json). Categories not listed fall back to the default
// most-recently-released-first order, after all listed categories.

async function fetchCategoryOrder() {
  try {
    const res = await fetch("categories.json", { cache: "no-store" });
    if (!res.ok) return [];
    return res.json();
  } catch {
    return [];
  }
}

// A major version is supported unless eol.json has an entry for it with
// an "eol" date that has already passed. Majors with no entry (or a null
// eol) are treated as supported.
function isMajorSupported(major, eol) {
  const entry = eol[String(major)];
  if (!entry || !entry.eol) return true;
  return new Date(entry.eol).getTime() >= Date.now();
}

// A supported major is in Umbraco's security phase (only security issues
// fixed) once eol.json's "security" date for it has passed.
function isMajorInSecurityPhase(major, eol) {
  const entry = eol[String(major)];
  return Boolean(entry?.security) && new Date(entry.security).getTime() <= Date.now();
}

// Returns major -> "active" | "security" | "eol" for one package's releases.
// A standalone package's newest major is always active (see majorSupport).
function majorPhase(packageReleases, eol) {
  const isSupported = majorSupport(packageReleases, eol);
  const newest = packageReleases.some((r) => r.standalone)
    ? Math.max(...packageReleases.map(effectiveMajor))
    : null;
  return (major) => {
    if (!isSupported(major)) return "eol";
    if (major !== newest && isMajorInSecurityPhase(major, eol)) return "security";
    return "active";
  };
}

// Returns major -> supported? for one package's releases, from Umbraco's
// dates in eol.json. A standalone package (no Umbraco dependency, e.g.
// uSync.Portal; fetch-releases.mjs marks these) has no support lifecycle of
// its own yet, so its newest major always counts as supported too.
// scripts/build-badges.mjs has a copy; keep the two in step.
function majorSupport(packageReleases, eol) {
  const newest = packageReleases.some((r) => r.standalone)
    ? Math.max(...packageReleases.map(effectiveMajor))
    : null;
  return (major) => major === newest || isMajorSupported(major, eol);
}

// Buckets package groups (from groupByPackage) by category. Order is:
// 1. the uncategorized bucket (empty category) always first, no heading;
// 2. categories listed in `order` (see fetchCategoryOrder), in that order;
// 3. any remaining categories, sorted by their most recently released
//    package (the pre-existing default when no order is configured).
function groupByCategory(packageGroups, order = []) {
  const categories = new Map();
  for (const g of packageGroups) {
    if (!categories.has(g.category)) {
      categories.set(g.category, { category: g.category, packages: [] });
    }
    categories.get(g.category).packages.push(g);
  }
  const rank = (category) => {
    const i = order.indexOf(category);
    return i === -1 ? order.length : i;
  };
  return [...categories.values()].sort((a, b) => {
    if (a.category === "" && b.category !== "") return -1;
    if (b.category === "" && a.category !== "") return 1;
    const rankDiff = rank(a.category) - rank(b.category);
    if (rankDiff !== 0) return rankDiff;
    return new Date(b.packages[0].latest.publishedAt) - new Date(a.packages[0].latest.publishedAt);
  });
}

// Downloads per week for the last `trendWeeks` weeks, oldest first, from the
// daily running totals in downloads-history.json. A copy of weeklyDownloads in
// scripts/build-badges.mjs, which draws the download badges; keep the two in
// step. NuGet's counts sometimes stall for days and then catch up in one jump,
// so a stall, its catch-up and any stall straight after are one stretch, its
// downloads spread evenly across it. A day missing from the log counts as flat.
function weeklyDownloads(rows, trendWeeks = 12) {
  const day = 24 * 60 * 60 * 1000;
  const totals = new Map(rows.map((r) => [r.date, r.totalDownloads]));
  const dates = [...totals.keys()].sort();
  if (dates.length < 2) return [];

  const daily = [];
  let prev = totals.get(dates[0]);
  let stretchStart = null;
  let stretchSum = 0;
  let caughtUp = false;
  const last = new Date(dates[dates.length - 1]).getTime();
  for (let t = new Date(dates[0]).getTime() + day; t <= last; t += day) {
    const total = totals.get(new Date(t).toISOString().slice(0, 10)) ?? prev;
    const diff = Math.max(0, total - prev);
    prev = total;

    if (diff > 0 && (stretchStart === null || caughtUp)) {
      stretchStart = null;
      stretchSum = 0;
      caughtUp = false;
      daily.push(diff);
      continue;
    }
    if (stretchStart === null) stretchStart = daily.length;
    daily.push(0);
    stretchSum += diff;
    caughtUp = diff > 0;
    const share = stretchSum / (daily.length - stretchStart);
    for (let i = stretchStart; i < daily.length; i++) daily[i] = share;
  }

  const weeks = [];
  for (let end = daily.length; end >= 7 && weeks.length < trendWeeks; end -= 7) {
    weeks.unshift(Math.round(daily.slice(end - 7, end).reduce((a, b) => a + b, 0)));
  }
  return weeks;
}

// --- Security advisories ----------------------------------------------------
// docs/advisories.json is written by scripts/fetch-advisories.mjs: published
// GitHub advisories for the tracked packages, newest first.

async function fetchAdvisories() {
  try {
    const res = await fetch("advisories.json", { cache: "no-store" });
    if (!res.ok) return { advisories: [] };
    return res.json();
  } catch {
    return { advisories: [] };
  }
}

const SEVERITY_ORDER = ["critical", "high", "medium", "moderate", "low"];

function severityPill(severity) {
  const s = (severity || "unknown").toLowerCase();
  const label = s === "moderate" ? "medium" : s;
  return `<span class="severity severity-${escapeHtml(label)}">${escapeHtml(label)}</span>`;
}

// Does `version` fall in a GitHub vulnerable_version_range for NuGet, e.g.
// "< 13.2.5" or ">= 10.0.0, < 10.3.1"? Every clause must hold.
function versionInRange(version, range) {
  if (!range) return false;
  return range.split(",").every((clause) => {
    const m = clause.trim().match(/^(<=|>=|<|>|=)?\s*v?(\S+)$/);
    if (!m) return false;
    const diff = compareVersions(version, m[2]);
    switch (m[1] || "=") {
      case "<": return diff < 0;
      case "<=": return diff <= 0;
      case ">": return diff > 0;
      case ">=": return diff >= 0;
      default: return diff === 0;
    }
  });
}

// "13.2.5, 12.5.1" -> ["13.2.5", "12.5.1"].
function patchedVersionList(patched) {
  return (patched || "").split(",").map((v) => v.trim().replace(/^v/, "")).filter(Boolean);
}

// The version ranges in an advisory that apply to `packageId`'s releases. An
// advisory can name several NuGet packages; when one is the package itself
// only its ranges count. Otherwise it names sub-packages that ship alongside
// it (uSync.BackOffice for uSync) with the same version numbers, so all do.
function vulnerabilitiesFor(advisory, packageId) {
  const own = advisory.vulnerabilities.filter((v) => v.package?.toLowerCase() === packageId.toLowerCase());
  return own.length ? own : advisory.vulnerabilities;
}

// For one package's advisories, how a release relates to them: the advisories
// whose vulnerable range covers it, and those it's the first fix for.
function releaseSecurity(packageId, version, advisories) {
  const affectedBy = [];
  const fixes = [];
  for (const a of advisories) {
    const vulns = vulnerabilitiesFor(a, packageId);
    if (vulns.some((v) => versionInRange(version, v.vulnerableVersionRange))) affectedBy.push(a);
    if (vulns.some((v) => patchedVersionList(v.patchedVersions).includes(version))) fixes.push(a);
  }
  return { affectedBy, fixes };
}

// One advisory as a collapsible <details>, like a release. `titles` maps a
// package ID to its display name; `showPackages` lists the packages it
// affects (the security page), which the package page leaves out.
function renderAdvisory(a, { open = false, titles = new Map(), showPackages = true } = {}) {
  const el = document.createElement("details");
  el.className = "release advisory";
  el.id = a.ghsaId;
  el.open = open;

  const ids = [
    `<a href="${escapeHtml(a.url)}" target="_blank" rel="noopener">${escapeHtml(a.ghsaId)}</a>`,
    a.cveId ? `<a href="https://www.cve.org/CVERecord?id=${encodeURIComponent(a.cveId)}" target="_blank" rel="noopener">${escapeHtml(a.cveId)}</a>` : "",
  ].filter(Boolean).join("");

  const packages = showPackages && a.packages.length
    ? `<p class="advisory-packages">Affects ${a.packages.map((id) => packageLink(id, titles.get(id))).join(", ")}</p>`
    : "";

  const rows = a.vulnerabilities.map((v) => `
    <tr>
      <td>${escapeHtml(v.package || "")}</td>
      <td><code>${escapeHtml(v.vulnerableVersionRange || "unknown")}</code></td>
      <td>${patchedVersionList(v.patchedVersions).map((p) => `<code>${escapeHtml(p)}</code>`).join(" ") || "none yet"}</td>
    </tr>`).join("");
  const table = rows
    ? `<table class="stats-table advisory-versions"><thead><tr><th>Package</th><th>Affected</th><th>Fixed in</th></tr></thead><tbody>${rows}</tbody></table>`
    : "";

  const facts = [
    a.cvssScore != null ? `CVSS ${Number(a.cvssScore).toFixed(1)}` : "",
    ...a.cwes.map((c) => `<span title="${escapeHtml(c.name || "")}">${escapeHtml(c.id)}</span>`),
    a.updatedAt && a.updatedAt !== a.publishedAt ? `updated ${formatDate(a.updatedAt)}` : "",
  ].filter(Boolean).join(" &middot; ");

  el.innerHTML = `
    <summary class="release-header">
      <span class="release-title">${severityPill(a.severity)} ${escapeHtml(a.summary)}</span>
      <span class="release-date">${formatDate(a.publishedAt)}</span>
    </summary>
    <div class="release-links">${ids}</div>
    ${packages}
    ${facts ? `<p class="advisory-facts">${facts}</p>` : ""}
    ${table}
    ${a.description ? `<div class="release-notes">${renderMarkdown(a.description)}</div>` : ""}
  `;
  return el;
}
