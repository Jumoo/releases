const feedEl = document.getElementById("feed");
const statusEl = document.getElementById("status");

// How many releases to list. The full history is on each package page.
const FEED_LIMIT = 150;

function dayKey(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function renderFeedItem(r) {
  const el = document.createElement("a");
  el.className = "package-card";
  el.href = `package.html?name=${encodeURIComponent(r.package)}#${releaseAnchorId(r.version)}`;
  const prereleaseBadge = r.prerelease ? '<span class="badge">pre-release</span>' : "";
  el.innerHTML = `
    <span class="package-card-name">${escapeHtml(r.title || r.package)}</span>
    <span class="package-card-meta">
      <span class="package-card-version">v${escapeHtml(r.version)}${prereleaseBadge}</span>
    </span>
  `;
  return el;
}

async function loadFeed() {
  try {
    // releases.json is already sorted newest first by publish date.
    const releases = (await fetchReleases()).slice(0, FEED_LIMIT);

    feedEl.innerHTML = "";
    if (releases.length === 0) {
      statusEl.textContent = "No releases yet.";
      feedEl.appendChild(statusEl);
      return;
    }

    let currentDay = null;
    for (const r of releases) {
      const day = dayKey(r.publishedAt);
      if (day !== currentDay) {
        currentDay = day;
        const heading = document.createElement("h2");
        heading.className = "category-heading";
        heading.textContent = formatDate(r.publishedAt);
        feedEl.appendChild(heading);
      }
      feedEl.appendChild(renderFeedItem(r));
    }
  } catch (err) {
    statusEl.textContent = `Couldn't load releases: ${err.message}`;
    feedEl.innerHTML = "";
    feedEl.appendChild(statusEl);
  }
}

loadFeed();
