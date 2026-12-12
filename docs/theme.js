// Light / dark theme. Follows the system setting until the footer switch is
// used, then keeps that choice. (jumoo.co.uk is light unless picked; this
// site follows the system instead.) Loaded in <head> so the page paints in
// the right theme straight away.

(function () {
  const KEY = "jumoo-theme";
  const root = document.documentElement;

  // Before the rebrand the choice was kept under "theme"; carry it over once.
  const old = localStorage.getItem("theme");
  if (old) {
    if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, old);
    localStorage.removeItem("theme");
  }

  const systemDark = matchMedia("(prefers-color-scheme: dark)");
  const chosen = () => {
    const saved = localStorage.getItem(KEY);
    return saved === "dark" || saved === "light" ? saved : null;
  };

  function setDark(dark) {
    if (dark) root.dataset.theme = "dark";
    else delete root.dataset.theme;
  }

  setDark((chosen() ?? (systemDark.matches ? "dark" : "light")) === "dark");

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

  // Follow the system changing (e.g. at sunset) unless a choice was made.
  systemDark.addEventListener("change", () => {
    if (chosen()) return;
    setDark(systemDark.matches);
    applyChartTheme();
    const button = document.getElementById("theme-toggle");
    if (button) label(button);
  });

  document.addEventListener("DOMContentLoaded", () => {
    applyChartTheme();
    document.querySelectorAll("[data-year]").forEach((el) => (el.textContent = new Date().getFullYear()));

    const button = document.getElementById("theme-toggle");
    if (!button) return;
    label(button);
    button.addEventListener("click", () => {
      setDark(!isDark());
      localStorage.setItem(KEY, isDark() ? "dark" : "light");
      label(button);
      applyChartTheme();
    });
  });
})();
