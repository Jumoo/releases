const feedEl = document.getElementById("feed");
const statusEl = document.getElementById("status");
const titleEl = document.getElementById("package-title");
const subtitleEl = document.getElementById("package-subtitle");
const versionsEl = document.getElementById("package-versions");
const summaryEl = document.getElementById("package-summary");

const params = new URLSearchParams(location.search);
const packageId = params.get("name") || "";

const SERIES = { downloads: BRAND_COLORS.blue, commits: BRAND_COLORS.blue, prsMerged: BRAND_COLORS.green, issuesOpened: BRAND_COLORS.orange };

const day = 24 * 60 * 60 * 1000;
const daysSince = (date) => Math.floor((Date.now() - new Date(date).getTime()) / day);
const days = (n) => (n === 1 ? "1 day" : `${n} days`);

function monthKey(date) {
  const d = new Date(date);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function lastNMonths(n) {
  const now = new Date();
  const months = [];
  for (let i = n - 1; i >= 0; i--) {
    months.push(monthKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))));
  }
  return months;
}

function card(value, label, title) {
  const el = document.createElement("div");
  el.className = "trivia-card";
  if (title) el.title = title;
  el.innerHTML = `<span class="trivia-value">${escapeHtml(String(value))}</span><span class="trivia-label">${escapeHtml(label)}</span>`;
  return el;
}

function note(text) {
  const p = document.createElement("p");
  p.className = "stats-section-subtitle";
  p.textContent = text;
  return p;
}

function chartCanvas(parent, height) {
  const wrap = document.createElement("div");
  wrap.className = "package-chart";
  wrap.style.height = `${height}px`;
  const canvas = document.createElement("canvas");
  wrap.appendChild(canvas);
  parent.appendChild(wrap);
  return canvas;
}

const axes = () => ({
  x: { ticks: { maxRotation: 0, autoSkipPadding: 12 } },
  y: { beginAtZero: true, ticks: { precision: 0 } },
});

// --- At a glance --------------------------------------------------------

function renderGlance(packageReleases, dl, weeks, activity) {
  const sorted = [...packageReleases].sort((a, b) => new Date(a.publishedAt) - new Date(b.publishedAt));
  const last = sorted[sorted.length - 1];
  const gap = sorted.length > 1
    ? Math.round((new Date(last.publishedAt) - new Date(sorted[0].publishedAt)) / day / (sorted.length - 1))
    : null;

  const grid = document.createElement("div");
  grid.className = "trivia-grid package-glance";
  if (dl) grid.appendChild(card(dl.totalDownloads.toLocaleString(), "downloads all-time", "Cumulative NuGet downloads, not a live install count"));
  if (weeks.length) grid.appendChild(card(weeks[weeks.length - 1].toLocaleString(), "downloads last week"));
  grid.appendChild(card(daysSince(last.publishedAt) === 0 ? "today" : `${days(daysSince(last.publishedAt))} ago`, `v${last.version} released`, formatDate(last.publishedAt)));
  grid.appendChild(card(sorted.length, "releases", `First on ${formatDate(sorted[0].publishedAt)}`));
  if (gap !== null) grid.appendChild(card(days(gap), "average gap between releases"));
  if (activity?.commitsSince != null) {
    grid.appendChild(card(activity.commitsSince, "commits since last release",
      `On ${activity.ltsBranch} since ${activity.lastReleaseTag}; last commit ${formatDate(activity.lastCommitDate)}`));
  }
  return grid;
}

// --- Downloads ----------------------------------------------------------

// Downloads per Umbraco major, newest major first.
function majorShares(dl, packageReleases) {
  const majorOfVersion = new Map(packageReleases.map((r) => [r.version, effectiveMajor(r)]));
  const byMajor = new Map();
  for (const v of dl.versions ?? []) {
    const m = majorOfVersion.get(v.version) ?? majorOf(v.version);
    byMajor.set(m, (byMajor.get(m) || 0) + v.downloads);
  }
  const total = [...byMajor.values()].reduce((a, b) => a + b, 0);
  return [...byMajor.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([major, count]) => ({ major, count, share: total ? count / total : 0 }));
}

function renderDownloads(dl, weeks, packageReleases, eol) {
  const { details, body } = section("Downloads", "NuGet downloads per week over the last 12 weeks, and all-time downloads by Umbraco major", true);
  if (!dl) {
    body.appendChild(note("Download data isn't available yet."));
    return details;
  }

  if (weeks.length >= 3) {
    const canvas = chartCanvas(body, 180);
    new Chart(canvas, {
      type: "line",
      data: {
        labels: weeks.map((_, i) => (i === weeks.length - 1 ? "last week" : `${weeks.length - 1 - i}w ago`)),
        datasets: [{
          data: weeks,
          borderColor: SERIES.downloads,
          backgroundColor: "rgba(47, 111, 228, 0.12)",
          fill: true,
          borderWidth: 1.5,
          pointRadius: 0,
          tension: 0.2,
        }],
      },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.raw.toLocaleString()} downloads` } } },
        scales: axes(),
      },
    });
  } else {
    body.appendChild(note("Weekly numbers appear once there are three weeks of history."));
  }

  // Supported majors get a row each; end-of-life ones share one row, with
  // the per-major breakdown in its tooltip.
  const phaseOf = majorPhase(packageReleases, eol);
  const all = majorShares(dl, packageReleases).map((s) => ({ ...s, phase: phaseOf(s.major), label: `v${s.major}` }));
  const ended = all.filter((s) => s.phase === "eol");
  const rows = all.filter((s) => s.phase !== "eol");
  if (ended.length === 1) rows.push(ended[0]);
  if (ended.length > 1) {
    rows.push({
      label: `v${ended[ended.length - 1].major}–v${ended[0].major}`,
      phase: "eol",
      count: ended.reduce((a, s) => a + s.count, 0),
      share: ended.reduce((a, s) => a + s.share, 0),
      title: ended.map((s) => `v${s.major}: ${s.count.toLocaleString()}`).join("\n"),
    });
  }
  if (all.length > 1) {
    const table = document.createElement("table");
    table.className = "stats-table package-majors";
    table.innerHTML = `
      <thead><tr><th>Umbraco</th><th>Downloads</th><th>Share</th></tr></thead>
      <tbody>${rows.map((s) => `
        <tr class="phase-${s.phase}"${s.title ? ` title="${escapeHtml(s.title)}"` : ""}>
          <td>${s.label}${s.phase === "eol" ? ' <span class="branch-note">end of life</span>' : ""}</td>
          <td>${s.count.toLocaleString()}</td>
          <td><span class="share-bar"><span style="width:${(s.share * 100).toFixed(1)}%"></span></span>${(s.share * 100).toFixed(1)}%</td>
        </tr>`).join("")}
      </tbody>`;
    body.appendChild(table);
  }
  return details;
}

// --- Activity -----------------------------------------------------------

function renderActivity(engagement) {
  const { details, body } = section("Activity", "Issues, pull requests and commits per month over the last 12 months", true);
  if (!engagement) {
    body.appendChild(note("No GitHub activity data for this package."));
    return details;
  }

  const months = lastNMonths(12);
  const byMonth = new Map(engagement.months.map((m) => [m.month, m]));
  const series = (key) => months.map((m) => byMonth.get(m)?.[key] ?? 0);
  const sum = (key) => series(key).reduce((a, b) => a + b, 0);

  const grid = document.createElement("div");
  grid.className = "trivia-grid package-glance package-glance-4";
  grid.appendChild(card(sum("issuesOpened"), "issues opened"));
  grid.appendChild(card(sum("issuesClosed"), "issues closed"));
  grid.appendChild(card(sum("prsMerged"), "PRs merged"));
  grid.appendChild(card(sum("commits"), "commits", "On the default branch"));
  body.appendChild(grid);

  const canvas = chartCanvas(body, 180);
  new Chart(canvas, {
    type: "bar",
    data: {
      labels: months,
      datasets: [
        { label: "Commits", data: series("commits"), backgroundColor: SERIES.commits },
        { label: "PRs merged", data: series("prsMerged"), backgroundColor: SERIES.prsMerged },
        { label: "Issues opened", data: series("issuesOpened"), backgroundColor: SERIES.issuesOpened },
      ],
    },
    options: {
      maintainAspectRatio: false,
      plugins: { legend: { labels: { boxWidth: 10 } } },
      scales: axes(),
    },
  });
  return details;
}

// --- Releases -----------------------------------------------------------

// Newest release open, the rest collapsed; a #v1.2.3 link opens that one.
function renderReleases(packageReleases, advisories) {
  const { details, body: wrap } = section(`Releases (${packageReleases.length})`, null, true);

  const targetId = location.hash.slice(1);
  packageReleases.forEach((r, i) => {
    const open = targetId ? releaseAnchorId(r.version) === targetId : i === 0;
    wrap.appendChild(renderRelease(r, open, advisories.length ? releaseSecurity(packageId, r.version, advisories) : null));
  });
  return details;
}

// --- Security advisories ------------------------------------------------

// Only shown when the package has advisories. Each one is open, as there
// will rarely be more than a couple and they matter more than old releases.
function renderAdvisories(advisories) {
  const { details, body } = section(
    `Security advisories (${advisories.length})`,
    "Published GitHub security advisories for this package. Upgrade to a fixed version.",
    true
  );
  details.classList.add("advisories-section");
  for (const a of advisories) body.appendChild(renderAdvisory(a, { open: true, showPackages: false }));
  return details;
}

// Opens the release (or advisory) a #v1.2.3 / #GHSA-… link names and
// scrolls its header into view. Also runs when only the hash changes, e.g. a
// version chip or a "vulnerable" badge on this page.
function openReleaseFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  const el = id && document.getElementById(id);
  if (!el || !el.matches("details.release")) return;
  el.open = true;
  el.closest("details")?.parentElement?.closest("details")?.setAttribute("open", "");
  el.scrollIntoView({ block: "start" });
}

window.addEventListener("hashchange", openReleaseFromHash);

// --- Boot ---------------------------------------------------------------

async function loadPackage() {
  if (!packageId) {
    statusEl.textContent = "No package specified.";
    return;
  }

  try {
    const [releases, eol, downloads, history, activity, engagement, advisoryData] = await Promise.all([
      fetchReleases(),
      fetchEol(),
      fetchDownloads(),
      fetchDownloadsHistory(),
      fetchActivity().catch(() => ({ packages: [] })),
      fetchEngagement(),
      fetchAdvisories(),
    ]);
    const packageReleases = releases.filter((r) => r.package === packageId);

    if (packageReleases.length === 0) {
      titleEl.textContent = packageId;
      statusEl.textContent = "No releases found for this package.";
      return;
    }

    const displayTitle = packageReleases[0].title || packageId;
    titleEl.textContent = displayTitle;
    const repo = packageReleases[0].repo;
    subtitleEl.innerHTML = `<a href="https://github.com/${escapeHtml(repo)}" target="_blank" rel="noopener">${escapeHtml(repo)}</a> on GitHub &middot; <a href="https://www.nuget.org/packages/${escapeHtml(packageId)}" target="_blank" rel="noopener">${escapeHtml(packageId)}</a> on NuGet`;
    document.title = `${displayTitle} — Jumoo Releases`;

    const advisories = advisoryData.advisories.filter((a) => a.packages.includes(packageId));

    versionsEl.innerHTML = "";
    const phaseOf = majorPhase(packageReleases, eol);
    for (const r of highestPerMajor(packageReleases)) {
      const chip = renderVersionChip(r, phaseOf(effectiveMajor(r)));
      // The newest release on a major still being affected means there's no
      // fix on that major yet: worth flagging on the chip itself.
      const { affectedBy } = releaseSecurity(packageId, r.version, advisories);
      if (affectedBy.length) {
        chip.classList.add("version-chip-vulnerable");
        chip.title += ` — affected by ${affectedBy.map((a) => a.ghsaId).join(", ")}`;
      }
      versionsEl.appendChild(chip);
    }

    const dl = downloads.packages.find((p) => p.package === packageId);
    const weeks = weeklyDownloads(history.filter((h) => h.package === packageId));
    const act = activity.packages.find((p) => p.package === packageId);
    const eng = engagement.packages.find((p) => p.package === packageId);

    summaryEl.innerHTML = "";
    summaryEl.appendChild(renderGlance(packageReleases, dl, weeks, act));
    if (advisories.length) summaryEl.appendChild(renderAdvisories(advisories));
    summaryEl.appendChild(renderDownloads(dl, weeks, packageReleases, eol));
    summaryEl.appendChild(renderActivity(eng));

    feedEl.innerHTML = "";
    feedEl.appendChild(renderReleases(packageReleases, advisories));

    // Charts above the releases size themselves a frame after they're added,
    // so wait for that before scrolling, or the release ends up off screen.
    requestAnimationFrame(() => requestAnimationFrame(openReleaseFromHash));
  } catch (err) {
    statusEl.textContent = `Couldn't load releases: ${err.message}`;
    feedEl.innerHTML = "";
    feedEl.appendChild(statusEl);
  }
}

loadPackage();
