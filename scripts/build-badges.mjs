// Writes docs/badges/{nugetId}.svg: an image of a package's current
// versions, one chip per supported Umbraco major, for embedding in READMEs:
//
//   [![uSync.Complete](https://releases.jumoo.co.uk/badges/uSync.Complete.svg)](https://releases.jumoo.co.uk/package.html?name=uSync.Complete)
//
// Reads docs/releases.json and the support dates, so run it after
// `npm run fetch`. The version logic mirrors highestPerMajor /
// isMajorSupported in docs/common.js, which is a browser script with no
// exports; keep the two in step.

import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const docs = join(root, "docs");
const outDir = join(docs, "badges");

// Colours from docs/style.css. The badge carries its own dark background,
// so it reads the same on GitHub's light and dark themes.
const colours = {
  bg: "#0a0f1e",
  border: "#1c2740",
  chipBg: "#101830",
  label: "#7d8eb5",
  stable: "#3ddc97",
  pre: "#e8a94b",
  eol: "#7d8eb5",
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
// major, so an unlisted one counts as supported).
async function loadSupport() {
  try {
    const lifecycle = JSON.parse(await readFile(join(docs, "lifecycle.json"), "utf8"));
    const dates = Object.fromEntries(
      Object.entries(lifecycle.versions ?? {}).map(([m, v]) => [m, v.eolDate])
    );
    return { dates, unlistedOlderEnded: true };
  } catch {}
  try {
    const eol = JSON.parse(await readFile(join(docs, "eol.json"), "utf8"));
    const dates = Object.fromEntries(
      Object.entries(eol).filter(([m]) => /^\d+$/.test(m)).map(([m, v]) => [m, v?.eol])
    );
    return { dates, unlistedOlderEnded: false };
  } catch {}
  console.warn("No support dates found: every major counts as supported.");
  return { dates: {}, unlistedOlderEnded: false };
}

function isMajorSupported(major, { dates, unlistedOlderEnded }) {
  const date = dates[String(major)];
  if (date) return new Date(date).getTime() >= Date.now();
  if (!unlistedOlderEnded) return true;
  const listed = Object.keys(dates).map(Number).filter(Number.isFinite);
  return listed.length === 0 || major > Math.max(...listed);
}

function escapeXml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
  }[c]));
}

function textWidth(s) {
  return Math.ceil(s.length * charWidth);
}

// Supported majors only: a long-lived package (uSync.Complete goes back to
// v8) would otherwise make a badge too wide for a README. A package with no
// supported major shows its newest release, greyed out.
function chipsFor(releases, eol) {
  const perMajor = highestPerMajor(releases);
  const supported = perMajor.filter((r) => isMajorSupported(effectiveMajor(r), eol));
  if (supported.length > 0) {
    return supported.map((r) => ({ text: `v${r.version}`, colour: r.prerelease ? colours.pre : colours.stable }));
  }
  const newest = perMajor[perMajor.length - 1];
  return newest ? [{ text: `v${newest.version}`, colour: colours.eol }] : [];
}

function renderBadge(label, chips) {
  const textY = height / 2 + fontSize * 0.35;
  const parts = [];
  let x = pad + 4;

  const labelWidth = textWidth(label);
  parts.push(
    `<text x="${x}" y="${textY}" fill="${colours.label}" textLength="${labelWidth}" lengthAdjust="spacingAndGlyphs">${escapeXml(label)}</text>`
  );
  x += labelWidth + gap + 4;

  for (const chip of chips) {
    const w = textWidth(chip.text);
    const chipWidth = w + chipPadX * 2;
    parts.push(
      `<rect x="${x + 0.5}" y="${pad + 0.5}" width="${chipWidth - 1}" height="${chipHeight - 1}" rx="4" fill="${colours.chipBg}" stroke="${chip.colour}"/>`,
      `<text x="${x + chipPadX}" y="${textY}" fill="${chip.colour}" font-weight="bold" textLength="${w}" lengthAdjust="spacingAndGlyphs">${escapeXml(chip.text)}</text>`
    );
    x += chipWidth + gap;
  }

  const width = x - gap + pad;
  const title = `${label}: ${chips.map((c) => c.text).join(", ")}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeXml(title)}">
<title>${escapeXml(title)}</title>
<rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" rx="6" fill="${colours.bg}" stroke="${colours.border}"/>
<g font-family="${font}" font-size="${fontSize}">
${parts.join("\n")}
</g>
</svg>
`;
}

const releases = JSON.parse(await readFile(join(docs, "releases.json"), "utf8"));
const eol = await loadSupport();

const byPackage = new Map();
for (const r of releases) {
  if (!byPackage.has(r.package)) byPackage.set(r.package, []);
  byPackage.get(r.package).push(r);
}

// Start clean, so a package dropped from the list loses its badge.
await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

let count = 0;
for (const [nugetId, pkgReleases] of byPackage) {
  const chips = chipsFor(pkgReleases, eol);
  if (chips.length === 0) continue;
  await writeFile(join(outDir, `${nugetId}.svg`), renderBadge(nugetId, chips));
  count++;
}
console.log(`Wrote ${count} badges to docs/badges/`);
