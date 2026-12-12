// Light / dark theme, as on jumoo.co.uk: light for everyone by default,
// whatever the OS prefers, and dark only when picked with the footer switch.
// Loaded in <head> so the page paints in the right theme straight away.

(function () {
  const KEY = "jumoo-theme";
  const root = document.documentElement;

  // Before the rebrand the choice was kept under "theme"; carry it over once.
  const old = localStorage.getItem("theme");
  if (old) {
    if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, old);
    localStorage.removeItem("theme");
  }

  if (localStorage.getItem(KEY) === "dark") root.dataset.theme = "dark";

  const isDark = () => root.dataset.theme === "dark";
  const cssVar = (name) => getComputedStyle(root).getPropertyValue(name).trim();

  // Chart.js text, gridlines and legends take their colours from the theme.
  // Charts leave those colours unset so the defaults apply when drawn; a chart
  // already on the page keeps its resolved colours, so those are set on it.
  function applyChartTheme() {
    if (!window.Chart) return;
    const text = cssVar("--ink-3");
    const grid = cssVar("--line");
    Chart.defaults.color = text;
    Chart.defaults.borderColor = grid;
    Chart.defaults.font.family = cssVar("--font-body") || Chart.defaults.font.family;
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

  function label(button) {
    button.setAttribute("aria-label", isDark() ? "Switch to light theme" : "Switch to dark theme");
  }

  applyChartTheme();

  document.addEventListener("DOMContentLoaded", () => {
    applyChartTheme();
    document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = new Date().getFullYear()));

    const button = document.getElementById("theme-toggle");
    if (!button) return;
    label(button);
    button.addEventListener("click", () => {
      if (isDark()) delete root.dataset.theme;
      else root.dataset.theme = "dark";
      localStorage.setItem(KEY, isDark() ? "dark" : "light");
      label(button);
      applyChartTheme();
    });
  });
})();
