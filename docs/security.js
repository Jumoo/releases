const mainEl = document.getElementById("security-main");
const statusEl = document.getElementById("status");

// Counts per severity, most severe first, for the cards at the top.
function severityCounts(advisories) {
  const counts = new Map();
  for (const a of advisories) {
    const s = a.severity === "moderate" ? "medium" : a.severity;
    counts.set(s, (counts.get(s) || 0) + 1);
  }
  const rank = (s) => (SEVERITY_ORDER.includes(s) ? SEVERITY_ORDER.indexOf(s) : SEVERITY_ORDER.length);
  return [...counts.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
}

function renderSummary(advisories) {
  const grid = document.createElement("div");
  grid.className = "trivia-grid";
  const card = (value, label) => {
    const el = document.createElement("div");
    el.className = "trivia-card";
    el.innerHTML = `<span class="trivia-value">${escapeHtml(String(value))}</span><span class="trivia-label">${label}</span>`;
    return el;
  };
  grid.appendChild(card(advisories.length, advisories.length === 1 ? "advisory" : "advisories"));
  grid.appendChild(card(new Set(advisories.flatMap((a) => a.packages)).size, "packages affected"));
  for (const [severity, n] of severityCounts(advisories)) grid.appendChild(card(n, severityPill(severity)));
  return grid;
}

function openAdvisoryFromHash() {
  const id = decodeURIComponent(location.hash.slice(1));
  const el = id && document.getElementById(id);
  if (!el || !el.matches("details.advisory")) return;
  el.open = true;
  el.scrollIntoView({ block: "start" });
}

window.addEventListener("hashchange", openAdvisoryFromHash);

async function loadSecurity() {
  try {
    const [{ advisories }, releases] = await Promise.all([fetchAdvisories(), fetchReleases().catch(() => [])]);
    const titles = new Map(releases.map((r) => [r.package, r.title || r.package]));

    mainEl.innerHTML = "";
    if (advisories.length === 0) {
      const empty = document.createElement("p");
      empty.className = "advisories-empty";
      empty.textContent = "No security advisories have been published for Jumoo packages.";
      mainEl.appendChild(empty);
      return;
    }

    mainEl.appendChild(renderSummary(advisories));
    const { details, body } = section("Advisories", "Newest first. Each lists the affected versions and the release that fixes it.", true);
    const targetId = location.hash.slice(1);
    advisories.forEach((a, i) => body.appendChild(renderAdvisory(a, { open: targetId ? a.ghsaId === targetId : i === 0, titles })));
    mainEl.appendChild(details);
    requestAnimationFrame(openAdvisoryFromHash);
  } catch (err) {
    statusEl.textContent = `Couldn't load advisories: ${err.message}`;
    mainEl.innerHTML = "";
    mainEl.appendChild(statusEl);
  }
}

loadSecurity();
