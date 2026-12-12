// Light / dark theme. Loaded in <head> so the page paints in the right theme
// straight away. A choice made with the switch is kept in localStorage;
// without one the site follows the system setting.

(function () {
  const root = document.documentElement;
  const saved = localStorage.getItem("theme");
  const system = () => (matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark");
  root.dataset.theme = saved === "light" || saved === "dark" ? saved : system();

  const cssVar = (name) => getComputedStyle(root).getPropertyValue(name).trim();

  // Chart.js text, gridlines and legends take their colours from the theme.
  // Charts leave those colours unset so the defaults apply when drawn; a chart
  // already on the page keeps its resolved colours, so those are set on it.
  function applyChartTheme() {
    if (!window.Chart) return;
    const text = cssVar("--muted");
    const grid = cssVar("--border");
    Chart.defaults.color = text;
    Chart.defaults.borderColor = grid;
    for (const chart of Object.values(Chart.instances)) {
      for (const scale of Object.values(chart.options.scales ?? {})) {
        if (scale.ticks) scale.ticks.color = text;
        if (scale.grid) scale.grid.color = grid;
        if (scale.border) scale.border.color = grid;
      }
      const legend = chart.options.plugins?.legend?.labels;
      if (legend) legend.color = text;
      chart.update("none");
    }
  }

  function setTheme(theme, remember) {
    root.dataset.theme = theme;
    if (remember) localStorage.setItem("theme", theme);
    applyChartTheme();
    const button = document.querySelector(".theme-toggle");
    if (button) label(button);
  }

  const SUN = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';

  function label(button) {
    const next = root.dataset.theme === "dark" ? "light" : "dark";
    button.innerHTML = next === "light" ? SUN : MOON;
    button.title = `Switch to ${next} mode`;
    button.setAttribute("aria-label", button.title);
  }

  applyChartTheme();

  matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => {
    if (!localStorage.getItem("theme")) setTheme(system(), false);
  });

  document.addEventListener("DOMContentLoaded", () => {
    applyChartTheme();
    const nav = document.querySelector(".site-nav-top");
    if (!nav) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "theme-toggle";
    label(button);
    button.addEventListener("click", () => setTheme(root.dataset.theme === "dark" ? "light" : "dark", true));
    nav.appendChild(button);
  });
})();
