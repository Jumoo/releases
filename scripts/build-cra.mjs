// Builds the EU Cyber Resilience Act pages: for each in-scope product in
// data/products.json, a user information page (Regulation (EU) 2024/2847,
// Annex II) at docs/cra/{id}/ and an EU declaration of conformity (Annex V)
// at docs/cra/{id}/declaration/. Plain static HTML, readable without
// JavaScript. Run after fetch-releases.mjs: it reads docs/releases.json.
//
// Also:
//   - refreshes docs/lifecycle.json from https://jumoo.co.uk/support-lifecycle.json
//     (keeps the last copy if the fetch fails);
//   - copies the CycloneDX SBOMs attached to the latest release of each
//     supported major into docs/cra/{id}/sbom/;
//   - snapshots a published product's pages into docs/cra/{id}/history/
//     whenever its statement (text, declaration, manufacturer) changes.
//
// Env: GH_TOKEN - read access to the package repos (private ones included).

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile, copyFile, access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DOCS = path.join(ROOT, "docs");
const CRA = path.join(DOCS, "cra");
const SITE = "https://releases.jumoo.co.uk";
const LIFECYCLE_URL = "https://jumoo.co.uk/support-lifecycle.json";
const GH_TOKEN = process.env.GH_TOKEN || process.env.RELEASES_GH_TOKEN || "";
const TODAY = new Date().toISOString().slice(0, 10);

const placeholders = new Set();

// ---------------------------------------------------------------- helpers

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

function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

// Escapes a value and highlights it when it is a [placeholder].
function val(str) {
  const s = String(str ?? "");
  if (/^\[.*\]$/.test(s)) {
    placeholders.add(s);
    return `<mark class="placeholder">${escapeHtml(s)}</mark>`;
  }
  return escapeHtml(s);
}

function inlineMarkdown(text) {
  return text
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\{unchecked\}/g, '<span class="unchecked" title="Draft text not yet checked against the code">not yet checked</span>')
    .replace(/(\[[A-Z][A-Z0-9 ,.:'/-]+\])/g, (m) => {
      placeholders.add(m);
      return `<mark class="placeholder">${m}</mark>`;
    });
}

// Minimal markdown: paragraphs, "- " lists, inline code, bold, italic,
// links, {unchecked} markers and [PLACEHOLDERS]. HTML comments are dropped
// (use them for the file:line each statement was checked against).
function renderMarkdown(md) {
  const stripped = md.replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*\r?\n/gm, "").replace(/<!--[\s\S]*?-->/g, "");
  const lines = escapeHtml(stripped).split(/\r?\n/);
  const html = [];
  let para = [];
  let inList = null; // "ul" or "ol"
  const flush = () => {
    if (para.length) html.push(`<p>${inlineMarkdown(para.join(" "))}</p>`);
    para = [];
  };
  for (const line of lines) {
    const item = line.match(/^\s*(?:([-*])|\d+\.)\s+(.*)/);
    if (item) {
      flush();
      const tag = item[1] ? "ul" : "ol";
      if (inList !== tag) {
        if (inList) html.push(`</${inList}>`);
        html.push(`<${tag}>`);
        inList = tag;
      }
      html.push(`<li>${inlineMarkdown(item[2])}</li>`);
      continue;
    }
    if (inList && /^\s{2,}\S/.test(line)) {
      // continuation of the previous list item
      html[html.length - 1] = html[html.length - 1].replace(/<\/li>$/, ` ${inlineMarkdown(line.trim())}</li>`);
      continue;
    }
    if (inList) {
      html.push(`</${inList}>`);
      inList = null;
    }
    if (line.trim() === "") flush();
    else para.push(line.trim());
  }
  flush();
  if (inList) html.push(`</${inList}>`);
  return html.join("\n");
}

// Splits data/products/{id}.md into sections keyed by their "## key" heading.
function parseSections(md) {
  const sections = {};
  let key = null;
  for (const line of md.split(/\r?\n/)) {
    const h = line.match(/^##\s+([a-z-]+)\s*$/);
    if (h) {
      key = h[1];
      sections[key] = "";
    } else if (key) {
      sections[key] += line + "\n";
    }
  }
  for (const k of Object.keys(sections)) sections[k] = sections[k].trim();
  return sections;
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

// ---------------------------------------------------------------- lifecycle

async function refreshLifecycle() {
  const file = path.join(DOCS, "lifecycle.json");
  try {
    const res = await fetch(LIFECYCLE_URL);
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
    const lifecycle = await res.json();
    if (!lifecycle.versions) throw new Error("no versions in the lifecycle JSON");
    await writeFile(file, JSON.stringify(lifecycle, null, 2) + "\n", "utf8");
    return lifecycle;
  } catch (err) {
    console.warn(`  Lifecycle fetch failed (${err.message}); using the last copy.`);
    return readJson(file);
  }
}

// Same rule as isMajorSupported in docs/common.js.
function supportOf(major, versions) {
  const entry = versions[String(major)];
  if (entry?.eolDate) {
    return new Date(entry.eolDate).getTime() >= Date.now() ? entry : null;
  }
  const listed = Object.keys(versions).map(Number).filter(Number.isFinite);
  return listed.length && major > Math.max(...listed) ? { type: "", eol: "not announced yet" } : null;
}

// ---------------------------------------------------------------- SBOMs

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

// ---------------------------------------------------------------- page parts

function layout({ title, description, body, depth, draft, noindex }) {
  const up = "../".repeat(depth);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)} — Jumoo Releases</title>
  <meta name="description" content="${escapeHtml(description)}" />
  ${draft || noindex ? '<meta name="robots" content="noindex" />' : ""}
  <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=JetBrains+Mono:ital,wght@0,400;0,500;0,700;1,400&display=swap" />
  <link rel="stylesheet" href="${up}style.css" />
  <link rel="stylesheet" href="${up}cra.css" />
</head>
<body>
  <header>
    <div class="site-header-top">
      <a href="${up}index.html"><img class="site-icon" src="${up}jumoo-icon.png" alt="Jumoo" /></a>
      <nav class="site-nav site-nav-top">
        <a href="${up}index.html">releases</a>
        <a href="${up}versions.html">versions</a>
        <a href="${up}cra/" class="current">security</a>
      </nav>
    </div>
  </header>
  <main class="cra">
<!--history-banner-->
${draft ? `    <p class="cra-banner">Draft. This page is being prepared for the EU Cyber Resilience Act and is not yet the published user information for this product.</p>\n` : ""}${body}
  </main>
  <footer>
    <a class="footer-logo" href="https://jumoo.co.uk"><img src="${up}jumoo-logo.png" alt="Jumoo" /></a>
  </footer>
</body>
</html>
`;
}

function section(n, title, html) {
  return `    <section id="item-${n}">
      <h2><span class="cra-n">${n}</span>${escapeHtml(title)}</h2>
${html}
    </section>
`;
}

function handText(sections, key, fallback) {
  if (sections[key]) return renderMarkdown(sections[key]);
  if (fallback) return fallback;
  placeholders.add("[TEXT NOT WRITTEN]");
  return `<p><mark class="placeholder">[TEXT NOT WRITTEN]</mark></p>`;
}

function securityRepoOf(product, packages) {
  return product.securityRepo ?? packages[0]?.issuesRepo ?? packages[0]?.githubRepo;
}

// ---------------------------------------------------------------- pages

function userInfoPage(ctx) {
  const { product, packages, maker, sections, majors, latest, sboms, history } = ctx;
  const secRepo = securityRepoOf(product, packages);
  const primary = packages[0];
  const url = `${SITE}/cra/${product.id}/`;

  const majorHead = majors.map((m) => `<th>v${m.major} (${escapeHtml(m.support.type || "next")})</th>`).join("");
  const rows = [];
  for (const pkg of packages) {
    const repo = pkg.issuesRepo ?? pkg.githubRepo;
    const cells = majors.map((m) => {
      const r = latest.get(pkg.nugetId)?.get(m.major);
      return `<td>${r ? `<a href="https://www.nuget.org/packages/${escapeHtml(pkg.nugetId)}/${escapeHtml(r.version)}">${escapeHtml(r.version)}</a>` : "–"}</td>`;
    });
    rows.push(`<tr><td><a href="../../package.html?name=${encodeURIComponent(pkg.nugetId)}">${escapeHtml(pkg.nugetId)}</a><br><span class="cra-meta"><a href="https://github.com/${escapeHtml(repo)}">${escapeHtml(repo)}</a></span></td>${cells.join("")}</tr>`);
  }
  const componentsHtml = product.components?.length
    ? `      <p>Each ${escapeHtml(primary?.nugetId ?? "")} release also ships these packages, with the same version number: ${product.components.map((c) => `<code>${escapeHtml(c)}</code>`).join(", ")}.</p>\n`
    : "";

  const supportRows = majors
    .map((m) => `<tr><td>${m.major}.x</td><td>${escapeHtml(m.support.type || "not announced")}</td><td>${escapeHtml(m.support.standardEnds ?? "–")}</td><td>${escapeHtml(m.support.eol)}</td></tr>`)
    .join("\n");

  const sbomRows = [];
  for (const pkg of packages) {
    for (const m of majors) {
      const r = latest.get(pkg.nugetId)?.get(m.major);
      if (!r) continue;
      const files = sboms.get(`${pkg.nugetId}/${r.version}`) ?? [];
      const links = files.length
        ? files.map((f) => `<a href="sbom/${encodeURIComponent(pkg.nugetId)}/${encodeURIComponent(r.version)}/${encodeURIComponent(f)}">${escapeHtml(f)}</a>`).join("<br>")
        : `None attached to this release. Ask <a href="mailto:${escapeHtml(maker.securityEmail)}">${escapeHtml(maker.securityEmail)}</a>.`;
      sbomRows.push(`<tr><td>${escapeHtml(pkg.nugetId)} ${escapeHtml(r.version)}</td><td>${links}</td></tr>`);
    }
  }

  const updateCmd = primary
    ? `<p>Install the latest release for your major with <code>dotnet add package ${escapeHtml(primary.nugetId)} --version &lt;version&gt;</code> (the versions are in the table under 3), then build and deploy the site as usual.${product.docs?.update ? ` See the <a href="${escapeHtml(product.docs.update)}">upgrade guide</a>.` : ""}</p>`
    : "";

  const docLinks = product.docs
    ? `<p>Detailed instructions: ${[
        product.docs.install && `<a href="${escapeHtml(product.docs.install)}">installation</a>`,
        product.docs.configure && `<a href="${escapeHtml(product.docs.configure)}">configuration</a>`,
        product.docs.update && `<a href="${escapeHtml(product.docs.update)}">upgrading</a>`,
      ].filter(Boolean).join(", ")}.</p>`
    : "";

  const historyHtml = history.length > 1
    ? `<p class="cra-meta">This text applies from ${escapeHtml(history[0].date)}. Earlier versions: ${history.slice(1).map((h) => `<a href="history/${h.date}.html">${h.date}</a>`).join(", ")}.</p>`
    : `<p class="cra-meta">This text applies from ${escapeHtml(history[0]?.date ?? TODAY)}.</p>`;

  const body = `    <p class="cra-meta">Regulation (EU) 2024/2847 (Cyber Resilience Act), Annex II</p>
    <h1>${escapeHtml(product.title)}: security and user information</h1>
${historyHtml}
${section(1, "Manufacturer", `      <p>${val(maker.name)}${maker.tradingName && !maker.name.startsWith(maker.tradingName) ? ` (trading as ${escapeHtml(maker.tradingName)})` : ""}<br>
      ${val(maker.address)}<br>
      ${maker.registration ? `${escapeHtml(maker.registration)}<br>` : ""}
      Email: <a href="mailto:${escapeHtml(maker.email)}">${escapeHtml(maker.email)}</a> · Website: <a href="${escapeHtml(maker.website)}">${escapeHtml(maker.website.replace(/^https?:\/\//, ""))}</a></p>`)}
${section(2, "Reporting a vulnerability", `      <p>Single point of contact: <a href="mailto:${escapeHtml(maker.securityEmail)}">${escapeHtml(maker.securityEmail)}</a>. You can also write to the postal address under 1.</p>
      <p>Coordinated vulnerability disclosure policy: <a href="https://github.com/${escapeHtml(secRepo)}/security/policy">SECURITY.md</a> · Published advisories: <a href="https://github.com/${escapeHtml(secRepo)}/security/advisories">${escapeHtml(secRepo)}</a></p>`)}
${section(3, "Product identification", `      <p>${escapeHtml(product.title)}. ${escapeHtml(product.type ?? "")}</p>
      <p>Each release is identified exactly by its NuGet package id and version. The package major version matches the Umbraco major it runs on. Latest release for each supported major:</p>
      <div class="cra-table"><table>
        <tr><th>NuGet package</th>${majorHead}</tr>
        ${rows.join("\n        ")}
      </table></div>
${componentsHtml}      <p class="cra-meta">Every release and its notes: <a href="../../package.html?name=${encodeURIComponent(primary?.nugetId ?? "")}">release history</a>.</p>`)}
${section(4, "Intended purpose and security properties", handText(sections, "purpose"))}
${section(5, "Known risks", handText(sections, "risks"))}
${section(6, "EU declaration of conformity", `      <p><a href="declaration/">${escapeHtml(url)}declaration/</a></p>`)}
${section(7, "Support period", `      <p>Type of support: bug fixes and security updates until the end of standard support, then security updates only until the end of the support period. Vulnerabilities are fixed in the latest release of each supported major, and updating to it within a major is free, with or without a current licence.</p>
      <div class="cra-table"><table>
        <tr><th>Version</th><th>Type</th><th>Standard support ends</th><th>Support period ends</th></tr>
        ${supportRows || '<tr><td colspan="4">No supported major has a release yet.</td></tr>'}
      </table></div>
      <p class="cra-meta">Versions not listed have reached the end of their support period. Full schedule: <a href="https://docs.jumoo.co.uk/SupportLifecycles">docs.jumoo.co.uk/SupportLifecycles</a>.</p>`)}
${section(8, "Secure use, updates and removal", `${docLinks}
      <h3>(a) Secure set-up and use</h3>
${handText(sections, "secure-use")}
      <h3>(b) How changes to the product can affect the security of data</h3>
${handText(sections, "data-changes")}
      <h3>(c) Installing security updates</h3>
${updateCmd}
${sections.updates ? renderMarkdown(sections.updates) : ""}
      <h3>(d) Removing the product and its data</h3>
${handText(sections, "decommission")}
      <h3>(e) Automatic security updates</h3>
      <p>Not provided. NuGet packages change only when the site's developer installs a new version, so there is no automatic update to turn off.</p>
      <h3>(f) Information for integrators</h3>
${handText(sections, "integrators", "<p>The product is used as supplied inside an Umbraco site. There is no separate integration guide.</p>")}`)}
${section(9, "Software bill of materials", `      <p>CycloneDX JSON, one file for the NuGet dependency graph and one for the backoffice client's runtime npm dependencies where there is a client.</p>
      <div class="cra-table"><table>
        <tr><th>Release</th><th>SBOM</th></tr>
        ${sbomRows.join("\n        ") || '<tr><td colspan="2">No releases.</td></tr>'}
      </table></div>`)}`;

  return layout({
    title: `${product.title} security and user information`,
    description: `EU Cyber Resilience Act user information for ${product.title}: manufacturer, vulnerability contact, support period, secure use and SBOMs.`,
    body,
    depth: 2,
    draft: product.status !== "published",
  });
}

function declarationPage({ product, packages, maker }) {
  const d = product.declaration;
  const issued = product.status === "published" && d?.issued;
  const url = `${SITE}/cra/${product.id}/declaration/`;
  const ids = [...packages.map((p) => p.nugetId), ...(product.components ?? [])];
  const standards = d?.standards?.length ? d.standards.map(escapeHtml).join("; ") : "None. Conformity is assessed against the essential requirements in Annex I directly.";

  const body = `    <p class="cra-meta">Regulation (EU) 2024/2847 (Cyber Resilience Act), Annex V</p>
    <h1>EU declaration of conformity: ${escapeHtml(product.title)}</h1>
    ${issued ? "" : `<p class="cra-banner">Not issued. This declaration has not been drawn up yet: it is a draft of its structure.</p>`}
    <ol class="cra-doc">
      <li><strong>Product:</strong> ${escapeHtml(product.title)}, ${escapeHtml((product.type ?? "").split(". ")[0])}. NuGet packages: ${ids.map(escapeHtml).join(", ")}.</li>
      <li><strong>Manufacturer:</strong> ${val(maker.name)}, ${val(maker.address)}.</li>
      <li>This declaration of conformity is issued under the sole responsibility of the manufacturer.</li>
      <li><strong>Object of the declaration:</strong> every release of the packages above whose major version is listed as supported on <a href="../">the product's user information page</a>, identified by package id and version.</li>
      <li>The object of the declaration described above is in conformity with Regulation (EU) 2024/2847 of the European Parliament and of the Council of 23 October 2024 on horizontal cybersecurity requirements for products with digital elements.</li>
      <li><strong>Harmonised standards and common specifications:</strong> ${standards}</li>
      <li><strong>Conformity assessment:</strong> internal control (module A, Annex VIII part I). No notified body was involved.</li>
      <li><strong>Additional information:</strong><br>
        Signed for and on behalf of: ${val(maker.name)}<br>
        Place and date of issue: ${issued ? `${val(d.place)}, ${escapeHtml(d.issued)}` : '<mark class="placeholder">[PLACE AND DATE OF ISSUE]</mark>'}<br>
        Name, function: ${issued ? val(d.signatory) : '<mark class="placeholder">[NAME, FUNCTION]</mark>'}<br>
        Signature: ${issued ? "signed electronically" : '<mark class="placeholder">[SIGNATURE]</mark>'}</li>
    </ol>
    ${issued ? '<p class="cra-ce" aria-label="CE marking">CE</p>' : ""}
    <h2>Simplified declaration (Annex VI)</h2>
    <p>For the package README and release notes:</p>
    <blockquote>Hereby, ${val(maker.name)} declares that the product with digital elements type ${escapeHtml(product.title)} is in compliance with Regulation (EU) 2024/2847. The full text of the EU declaration of conformity is available at the following internet address: <a href="${escapeHtml(url)}">${escapeHtml(url)}</a></blockquote>
    <p class="cra-meta">Language: English. <mark class="placeholder">[TRANSLATIONS: ARTICLE 28(2) ASKS FOR THE LANGUAGES REQUIRED BY EACH MEMBER STATE]</mark></p>`;
  placeholders.add("[TRANSLATIONS: ARTICLE 28(2) ASKS FOR THE LANGUAGES REQUIRED BY EACH MEMBER STATE]");
  if (!issued) ["[PLACE AND DATE OF ISSUE]", "[NAME, FUNCTION]", "[SIGNATURE]"].forEach((p) => placeholders.add(p));

  return layout({
    title: `${product.title} EU declaration of conformity`,
    description: `EU declaration of conformity for ${product.title} under Regulation (EU) 2024/2847.`,
    body,
    depth: 3,
    draft: product.status !== "published",
  });
}

function indexPage(products, packagesByProduct) {
  const inScope = products.filter((p) => p.cra === "in-scope");
  const out = products.filter((p) => p.cra === "out-of-scope");
  const body = `    <h1>Security and user information</h1>
    <p>Under the EU Cyber Resilience Act (Regulation (EU) 2024/2847) each product comes with information on who makes it, how to report a vulnerability, how long it is supported and how to use, update and remove it securely. Report a vulnerability in any Jumoo package to <a href="mailto:security@jumoo.co.uk">security@jumoo.co.uk</a>.</p>
    <ul class="cra-list">
${inScope.map((p) => `      <li><a href="${p.id}/">${escapeHtml(p.title)}</a>${p.status !== "published" ? ' <span class="cra-meta">(draft)</span>' : ""}<br><span class="cra-meta">${(packagesByProduct.get(p.id) ?? []).map((k) => escapeHtml(k.nugetId)).join(", ")}</span></li>`).join("\n")}
    </ul>
    <h2>Not covered by the Cyber Resilience Act</h2>
    <ul class="cra-list">
${out.map((p) => `      <li>${escapeHtml(p.title)}: ${escapeHtml(p.reason ?? "")}</li>`).join("\n")}
    </ul>`;
  return layout({ title: "Security and user information", description: "EU Cyber Resilience Act user information for Jumoo's products.", body, depth: 1, noindex: inScope.every((p) => p.status !== "published") });
}

// ---------------------------------------------------------------- history

// A published product keeps every earlier statement reachable: when its
// statement hash changes, the current pages are copied into history/ under
// the date they took effect. Drafts only track the hash.
async function updateHistory(product, dir, statementHash) {
  const file = path.join(dir, "history.json");
  const history = await readJson(file, []);
  const current = history[0];
  if (current?.hash === statementHash) return history;

  if (current && product.status === "published" && current.published && current.date !== TODAY) {
    const histDir = path.join(dir, "history");
    await mkdir(histDir, { recursive: true });
    // history/ sits one level below the product page and level with
    // declaration/. A <base> keeps the product page's relative links working.
    const copies = [
      ["index.html", `${current.date}.html`, '<base href="../" />', "./"],
      ["declaration/index.html", `${current.date}-declaration.html`, "", "../declaration/"],
    ];
    for (const [src, dest, base, currentHref] of copies) {
      if (!(await exists(path.join(dir, src)))) continue;
      const banner = `    <p class="cra-banner">Superseded on ${TODAY}. This is the text that applied from ${current.date}. <a href="${currentHref}">Current version</a>.</p>`;
      const html = (await readFile(path.join(dir, src), "utf8"))
        .replace("<!--history-banner-->", banner)
        .replace(/\s*<meta name="robots"[^>]*>/, "")
        .replace("<head>", `<head>\n  ${base}\n  <meta name="robots" content="noindex" />`);
      await writeFile(path.join(histDir, dest), html, "utf8");
    }
  }
  const entry = { date: TODAY, hash: statementHash, published: product.status === "published" };
  const next = current && current.date === TODAY ? [entry, ...history.slice(1)] : [entry, ...history];
  await writeFile(file, JSON.stringify(next, null, 2) + "\n", "utf8");
  return next;
}

// ---------------------------------------------------------------- main

async function main() {
  const products = await readJson(path.join(ROOT, "data", "products.json"));
  const packages = await readJson(path.join(ROOT, "data", "packages.json"));
  const maker = await readJson(path.join(ROOT, "data", "manufacturer.json"));
  const releases = await readJson(path.join(DOCS, "releases.json"));
  const lifecycle = await refreshLifecycle();

  const ids = new Set(products.map((p) => p.id));
  for (const pkg of packages) {
    if (!ids.has(pkg.product)) throw new Error(`${pkg.nugetId}: product "${pkg.product}" is not in data/products.json`);
  }

  const packagesByProduct = new Map();
  for (const pkg of packages) {
    if (!packagesByProduct.has(pkg.product)) packagesByProduct.set(pkg.product, []);
    packagesByProduct.get(pkg.product).push(pkg);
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

  await mkdir(CRA, { recursive: true });
  const packageLinks = {};

  for (const product of products.filter((p) => p.cra === "in-scope")) {
    const pkgs = packagesByProduct.get(product.id) ?? [];
    const dir = path.join(CRA, product.id);
    await mkdir(path.join(dir, "declaration"), { recursive: true });

    const md = await readFile(path.join(ROOT, "data", "products", `${product.id}.md`), "utf8").catch(() => "");
    const sections = parseSections(md);

    const majorSet = new Set();
    for (const pkg of pkgs) for (const m of latest.get(pkg.nugetId)?.keys() ?? []) majorSet.add(m);
    const majors = [...majorSet]
      .sort((a, b) => a - b)
      .map((major) => ({ major, support: supportOf(major, lifecycle.versions) }))
      .filter((m) => m.support);

    // SBOMs for the latest release of each supported major; older copies go.
    const sboms = new Map();
    const keep = new Set();
    for (const pkg of pkgs) {
      for (const m of majors) {
        const r = latest.get(pkg.nugetId)?.get(m.major);
        if (!r) continue;
        const rel = path.join(pkg.nugetId, r.version);
        keep.add(rel);
        sboms.set(`${pkg.nugetId}/${r.version}`, await copySboms(pkg.githubRepo, r.version, path.join(dir, "sbom", rel)));
      }
    }
    await pruneSboms(path.join(dir, "sbom"), keep);

    const statementHash = createHash("sha256")
      .update(JSON.stringify({ md, product, maker }))
      .digest("hex")
      .slice(0, 16);
    const history = await updateHistory(product, dir, statementHash);

    const ctx = { product, packages: pkgs, maker, sections, majors, latest, sboms, history };
    await writeFile(path.join(dir, "index.html"), userInfoPage(ctx), "utf8");
    await writeFile(path.join(dir, "declaration", "index.html"), declarationPage(ctx), "utf8");

    for (const pkg of pkgs) packageLinks[pkg.nugetId] = { id: product.id, title: product.title, status: product.status ?? "draft" };
    console.log(`  cra/${product.id}/: ${pkgs.length} packages, majors ${majors.map((m) => m.major).join(", ") || "none"}, ${[...sboms.values()].filter((f) => f.length).length} releases with SBOMs`);
  }

  await writeFile(path.join(CRA, "index.html"), indexPage(products, packagesByProduct), "utf8");
  await writeFile(path.join(CRA, "packages.json"), JSON.stringify(packageLinks, null, 2) + "\n", "utf8");

  if (placeholders.size) {
    console.log(`Placeholders still on the CRA pages:\n${[...placeholders].sort().map((p) => `  ${p}`).join("\n")}`);
  }
}

async function pruneSboms(root, keep) {
  if (!(await exists(root))) return;
  for (const pkg of await readdir(root)) {
    for (const version of await readdir(path.join(root, pkg))) {
      if (!keep.has(path.join(pkg, version))) await rm(path.join(root, pkg, version), { recursive: true, force: true });
    }
    if (!(await readdir(path.join(root, pkg))).length) await rm(path.join(root, pkg), { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
