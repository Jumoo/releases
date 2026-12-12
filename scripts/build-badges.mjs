// Writes README badges for every package, as self-contained SVGs:
//
//   docs/badges/{nugetId}.svg            name + one chip per supported major
//   docs/badges/versions/{nugetId}.svg   the same chips, without the name
//   docs/badges/downloads/{nugetId}.svg  total downloads, weekly trend, last week
//
// e.g. [![uSync.Complete](https://releases.jumoo.co.uk/badges/uSync.Complete.svg)](https://releases.jumoo.co.uk/package.html?name=uSync.Complete)
//
// Reads docs/releases.json, docs/downloads.json, docs/downloads-history.json
// and the support dates, so run it after `npm run fetch`. The version logic
// mirrors highestPerMajor / isMajorSupported / majorSupport in docs/common.js, which is a
// browser script with no exports; keep the two in step.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(root, "docs");
const outDir = join(docs, "badges");

// Colours from the dark theme in docs/style.css (the Jumoo palette). The
// badge carries its own dark background, so it reads the same on GitHub's
// light and dark themes. Supported green, security-phase orange, prerelease
// blue, as on the packages page.
const colours = {
  bg: "#141b25",
  border: "#26313f",
  chipBg: "#1b2431",
  label: "#7e8ca2",
  fg: "#e7edf6",
  stable: "#4bbd7c",
  pre: "#6d9dff",
  security: "#e8590c",
  eol: "#7e8ca2",
};

// Monospace, so text width is predictable: about 0.6em per character.
// textLength pins each run to that width, whichever font GitHub's viewer picks.
const font = "SFMono-Regular, Consolas, 'Liberation Mono', Menlo, monospace";
const fontSize = 12;
const charWidth = fontSize * 0.6;

const height = 32;
const pad = 6;
const chipHeight = height - pad * 2;
const chipPadX = 7;
const gap = 5;
const sparkWidth = 72;
const sparkHeight = 16;
const trendWeeks = 12;

const day = 24 * 60 * 60 * 1000;

// --- Versions ---------------------------------------------------------------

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

function effectiveMajor(r) {
  return r.umbracoMajor ?? (parseInt(r.version.split(".")[0], 10) || 0);
}

function highestPerMajor(releases) {
  const byMajor = new Map();
  for (const r of releases) {
    const m = effectiveMajor(r);
    const current = byMajor.get(m);
    if (!current || compareVersions(r.version, current.version) > 0) byMajor.set(m, r);
  }
  return [...byMajor.entries()].sort((a, b) => a[0] - b[0]).map(([, r]) => r);
}

// Support end dates per major, from docs/lifecycle.json when it exists
// (the shared jumoo.co.uk copy, which only lists current majors, so an
// unlisted older major has ended) or else docs/eol.json (which lists every
// major, so an unlisted one counts as supported). Security-phase start dates
// come from eol.json either way: lifecycle.json doesn't carry them.
async function loadSupport() {
  const eolJson = await readJson("eol.json").catch(() => ({}));
  const security = Object.fromEntries(
    Object.entries(eolJson).filter(([m, v]) => /^\d+$/.test(m) && v?.security).map(([m, v]) => [m, v.security])
  );
  try {
    const lifecycle = await readJson("lifecycle.json");
    const dates = Object.fromEntries(
      Object.entries(lifecycle.versions ?? {}).map(([m, v]) => [m, v.eolDate])
    );
    return { dates, security, unlistedOlderEnded: true };
  } catch {}
  const dates = Object.fromEntries(
    Object.entries(eolJson).filter(([m]) => /^\d+$/.test(m)).map(([m, v]) => [m, v?.eol])
  );
  if (Object.keys(dates).length === 0) console.warn("No support dates found: every major counts as supported.");
  return { dates, security, unlistedOlderEnded: false };
}

function isMajorSupported(major, { dates, unlistedOlderEnded }) {
  const date = dates[String(major)];
  if (date) return new Date(date).getTime() >= Date.now();
  if (!unlistedOlderEnded) return true;
  const listed = Object.keys(dates).map(Number).filter(Number.isFinite);
  return listed.length === 0 || major > Math.max(...listed);
}

// major -> supported? for one package. A standalone package (no Umbraco
// dependency, e.g. uSync.Portal) has no support lifecycle of its own yet, so
// its newest major always counts too. Mirrors majorSupport in docs/common.js.
function majorSupport(releases, support) {
  const newest = releases.some((r) => r.standalone) ? Math.max(...releases.map(effectiveMajor)) : null;
  return (major) => major === newest || isMajorSupported(major, support);
}

// The chip colour for a supported major: purple once the major is in
// Umbraco's security phase (a standalone package's newest major never is),
// then amber for a prerelease, green otherwise. Mirrors majorPhase and
// renderVersionChip in docs/common.js.
function supportedColour(release, releases, support) {
  const major = effectiveMajor(release);
  const newestStandalone = releases.some((r) => r.standalone) && major === Math.max(...releases.map(effectiveMajor));
  const date = support.security[String(major)];
  if (!newestStandalone && date && new Date(date).getTime() <= Date.now()) return colours.security;
  return release.prerelease ? colours.pre : colours.stable;
}

// Supported majors only: a long-lived package (uSync.Complete goes back to
// v8) would otherwise make a badge too wide for a README. A package with no
// supported major shows its newest release, greyed out.
function versionChips(releases, eol) {
  const perMajor = highestPerMajor(releases);
  const isSupported = majorSupport(releases, eol);
  const supported = perMajor.filter((r) => isSupported(effectiveMajor(r)));
  if (supported.length > 0) {
    return supported.map((r) => chip(`v${r.version}`, supportedColour(r, releases, eol)));
  }
  const newest = perMajor[perMajor.length - 1];
  return newest ? [chip(`v${newest.version}`, colours.eol)] : [];
}

// --- Downloads --------------------------------------------------------------

function formatCount(n) {
  if (n >= 1e6) return `${(n / 1e6).toFixed(2).replace(/\.?0+$/, "")}M`;
  if (n >= 1e5) return `${Math.round(n / 1e3)}k`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1).replace(/\.0$/, "")}k`;
  return String(n);
}

// Downloads per week for the last `trendWeeks` weeks, oldest first, from the
// daily running totals in downloads-history.json, weeks ending on the newest
// logged day. NuGet's counts sometimes stall for days and then catch up in
// one jump, or stall again after a partial catch-up (uSync.Complete, October
// 2026). So a stall, its catch-up and any stall straight after are one
// stretch, its downloads spread evenly across it. A day missing from the log
// counts as flat. docs/common.js has a copy for the stats page; keep the two
// in step.
function weeklyDownloads(rows) {
  const totals = new Map(rows.map((r) => [r.date, r.totalDownloads]));
  const dates = [...totals.keys()].sort();
  if (dates.length < 2) return [];

  const daily = [];
  let prev = totals.get(dates[0]);
  let stretchStart = null; // index of the first flat day of the current stretch
  let stretchSum = 0;
  let caughtUp = false; // the stretch's last day was a catch-up
  const last = new Date(dates[dates.length - 1]).getTime();
  for (let t = new Date(dates[0]).getTime() + day; t <= last; t += day) {
    const total = totals.get(new Date(t).toISOString().slice(0, 10)) ?? prev;
    const diff = Math.max(0, total - prev);
    prev = total;

    if (diff > 0 && (stretchStart === null || caughtUp)) {
      // An ordinary day, which also closes any stretch.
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

function downloadSegments(total, weeks) {
  const segments = [label("downloads"), value(formatCount(total), colours.stable)];
  if (weeks.length >= 3) segments.push(spark(weeks));
  if (weeks.length >= 1) segments.push(label(`${formatCount(weeks[weeks.length - 1])}/wk`));
  return segments;
}

// --- Rendering ---------------------------------------------------------------

const label = (text) => ({ kind: "label", text });
const value = (text, colour) => ({ kind: "value", text, colour });
const chip = (text, colour) => ({ kind: "chip", text, colour });
const spark = (points) => ({ kind: "spark", points });

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  }[c]));
}

function textWidth(s) {
  return Math.ceil(s.length * charWidth);
}

function renderText(x, top, text, colour, bold) {
  return `<text x="${x}" y="${top + height / 2 + fontSize * 0.35}" fill="${colour}"${bold ? ' font-weight="bold"' : ""} textLength="${textWidth(text)}" lengthAdjust="spacingAndGlyphs">${escapeXml(text)}</text>`;
}

function renderSpark(x, top, points) {
  const y0 = top + (height - sparkHeight) / 2;
  // From zero, so a small wobble doesn't look like a crash.
  const range = Math.max(...points) || 1;
  const step = sparkWidth / (points.length - 1);
  const coords = points.map((p, i) => [
    +(x + i * step).toFixed(1),
    +(y0 + sparkHeight - (p / range) * sparkHeight).toFixed(1),
  ]);
  const line = coords.map(([cx, cy]) => `${cx},${cy}`).join(" ");
  const area = `${coords[0][0]},${y0 + sparkHeight} ${line} ${coords[coords.length - 1][0]},${y0 + sparkHeight}`;
  const [lx, ly] = coords[coords.length - 1];
  return [
    `<polygon points="${area}" fill="${colours.stable}" fill-opacity="0.15"/>`,
    `<polyline points="${line}" fill="none" stroke="${colours.stable}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>`,
    `<circle cx="${lx}" cy="${ly}" r="2" fill="${colours.stable}"/>`,
  ].join("\n");
}

// Lays segments out left to right from x0 in a row whose top edge is `top`.
// Returns the SVG parts and the x where the row's content ends, including
// the right-hand padding a badge needs.
function renderSegments(segments, x0, top) {
  const parts = [];
  let x = x0 + 4;
  let prev;

  for (const s of segments) {
    // Chips carry their own padding; bare text needs a little more room.
    if (prev && (prev.kind !== "chip" || s.kind !== "chip")) x += 4;
    if (s.kind === "chip") {
      if (!prev) x -= 4;
      const w = textWidth(s.text) + chipPadX * 2;
      parts.push(
        `<rect x="${x + 0.5}" y="${top + pad + 0.5}" width="${w - 1}" height="${chipHeight - 1}" rx="4" fill="${colours.chipBg}" stroke="${s.colour}"/>`,
        renderText(x + chipPadX, top, s.text, s.colour, true)
      );
      x += w;
    } else if (s.kind === "spark") {
      parts.push(renderSpark(x, top, s.points));
      x += sparkWidth;
    } else {
      parts.push(renderText(x, top, s.text, s.kind === "value" ? s.colour : colours.label, s.kind === "value"));
      x += textWidth(s.text);
    }
    x += gap;
    prev = s;
  }

  const end = x - gap + (prev?.kind === "chip" ? 0 : 4);
  return { parts, end };
}

function svg(width, svgHeight, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${svgHeight}" viewBox="0 0 ${width} ${svgHeight}" role="img" aria-label="${escapeXml(title)}">
<title>${escapeXml(title)}</title>
<rect x="0.5" y="0.5" width="${width - 1}" height="${svgHeight - 1}" rx="6" fill="${colours.bg}" stroke="${colours.border}"/>
<g font-family="${font}" font-size="${fontSize}">
${body}
</g>
</svg>
`;
}

function renderBadge(segments, title) {
  const { parts, end } = renderSegments(segments, pad, 0);
  return svg(end + pad, height, title, parts.join("\n"));
}

// A board: several packages in one image, one row each, in columns for
// name, version chips and downloads (count, trend, last week), with an
// optional heading row before a group. For the GitHub org profile, where a
// row of separate badges per package would be too busy.
function renderBoard(rows, title) {
  const colGap = 16;
  const pkgRows = rows.filter((r) => !r.heading);
  const nameX = pad + 4;
  const chipsX = nameX + Math.max(...pkgRows.map((r) => textWidth(r.name))) + colGap;
  const chipsEnd = Math.max(...pkgRows.map((r) => renderSegments(r.chips, chipsX, 0).end));
  const countX = chipsEnd + colGap;
  const countW = Math.max(...pkgRows.map((r) => textWidth(r.count ?? "")));
  const sparkX = countX + countW + gap + 4;
  const weekX = sparkX + sparkWidth + gap + 4;
  const weekW = Math.max(...pkgRows.map((r) => textWidth(r.week ?? "")));
  const width = weekX + weekW + 4 + pad;

  const parts = [];
  let top = 4;
  let stripe = false;
  for (const r of rows) {
    if (r.heading) {
      parts.push(renderText(nameX, top, r.heading, colours.label, true));
      top += height - 6;
      stripe = false;
      continue;
    }
    if (stripe) parts.push(`<rect x="1" y="${top}" width="${width - 2}" height="${height}" fill="${colours.chipBg}"/>`);
    stripe = !stripe;
    parts.push(renderText(nameX, top, r.name, colours.fg, false));
    parts.push(...renderSegments(r.chips, chipsX, top).parts);
    if (r.count) parts.push(renderText(countX, top, r.count, colours.stable, true));
    if (r.weeks?.length >= 3) parts.push(renderSpark(sparkX, top, r.weeks));
    if (r.week) parts.push(renderText(weekX, top, r.week, colours.label, false));
    top += height;
  }
  return svg(width, top + 4, title, parts.join("\n"));
}

// --- Main ----------------------------------------------------------------------

async function readJson(name) {
  return JSON.parse(await readFile(join(docs, name), "utf8"));
}

async function readJsonOr(name, fallback) {
  try {
    return await readJson(name);
  } catch {
    console.warn(`No docs/${name}.`);
    return fallback;
  }
}

const releases = await readJson("releases.json");
const downloads = await readJsonOr("downloads.json", { packages: [] });
const history = await readJsonOr("downloads-history.json", []);
const eol = await loadSupport();

const byPackage = new Map();
for (const r of releases) {
  if (!byPackage.has(r.package)) byPackage.set(r.package, []);
  byPackage.get(r.package).push(r);
}

// Start clean, so a package dropped from the list loses its badges.
await rm(outDir, { recursive: true, force: true });
await mkdir(join(outDir, "versions"), { recursive: true });
await mkdir(join(outDir, "downloads"), { recursive: true });

let count = 0;
for (const [nugetId, pkgReleases] of byPackage) {
  const chips = versionChips(pkgReleases, eol);
  if (chips.length === 0) continue;
  const title = `${nugetId}: ${chips.map((c) => c.text).join(", ")}`;
  await writeFile(join(outDir, `${nugetId}.svg`), renderBadge([label(nugetId), ...chips], title));
  await writeFile(join(outDir, "versions", `${nugetId}.svg`), renderBadge(chips, title));
  count++;
}

let downloadCount = 0;
for (const pkg of downloads.packages ?? []) {
  if (typeof pkg.totalDownloads !== "number") continue;
  const weeks = weeklyDownloads(history.filter((h) => h.package === pkg.package));
  const lastWeek = weeks.length ? `, ${weeks[weeks.length - 1].toLocaleString("en-GB")} last week` : "";
  const title = `${pkg.package}: ${pkg.totalDownloads.toLocaleString("en-GB")} downloads${lastWeek}`;
  await writeFile(join(outDir, "downloads", `${pkg.package}.svg`), renderBadge(downloadSegments(pkg.totalDownloads, weeks), title));
  downloadCount++;
}

// Boards: docs/badges/boards/{category}.svg, one per category in
// data/packages.json (packages with no category are "products"), and
// boards/all.svg with every package under category headings. Categories are
// in docs/categories.json order, packages in data/packages.json order.
const packageList = JSON.parse(await readFile(join(root, "data", "packages.json"), "utf8"));
const categoryOrder = await readJsonOr("categories.json", []);
const downloadsById = new Map((downloads.packages ?? []).map((p) => [p.package, p]));
const slug = (category) => (category ? category.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") : "products");

const groups = new Map();
for (const p of packageList) {
  const pkgReleases = byPackage.get(p.nugetId);
  if (!pkgReleases) continue;
  const chips = versionChips(pkgReleases, eol);
  if (chips.length === 0) continue;
  const dl = downloadsById.get(p.nugetId);
  const weeks = dl ? weeklyDownloads(history.filter((h) => h.package === p.nugetId)) : [];
  const row = {
    name: p.title || p.nugetId,
    chips,
    count: dl ? formatCount(dl.totalDownloads) : undefined,
    weeks,
    week: weeks.length ? `${formatCount(weeks[weeks.length - 1])}/wk` : undefined,
  };
  const category = p.category || "";
  if (!groups.has(category)) groups.set(category, []);
  groups.get(category).push(row);
}

const rank = (c) => (c === "" ? -1 : categoryOrder.includes(c) ? categoryOrder.indexOf(c) : categoryOrder.length);
const orderedGroups = [...groups.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
const rowTitle = (r) => `${r.name} ${r.chips.map((c) => c.text).join(" ")}${r.count ? `, ${r.count} downloads` : ""}`;

await mkdir(join(outDir, "boards"), { recursive: true });
const allRows = [];
for (const [category, rows] of orderedGroups) {
  const name = category || "Products";
  await writeFile(join(outDir, "boards", `${slug(category)}.svg`), renderBoard(rows, `${name}: ${rows.map(rowTitle).join("; ")}`));
  allRows.push({ heading: name }, ...rows);
}
await writeFile(join(outDir, "boards", "all.svg"), renderBoard(allRows, `Jumoo packages: ${allRows.filter((r) => !r.heading).map(rowTitle).join("; ")}`));

console.log(`Wrote ${count} version badges, ${downloadCount} download badges and ${orderedGroups.length + 1} boards to docs/badges/`);
