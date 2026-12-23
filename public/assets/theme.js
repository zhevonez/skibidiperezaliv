(() => {
  "use strict";

  const STORAGE_KEY = "wsflp_theme";
  const THEME_COLORS = {
    dark: "#0f0f11",
    light: "#f6f3ec",
  };
  let animTimer = null;

  function getCurrentTheme() {
    return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
  }

  function applyTheme(theme, animate) {
    const safe = theme === "light" ? "light" : "dark";
    if (animate) {
      document.documentElement.classList.add("theme-animating");
      window.clearTimeout(animTimer);
      animTimer = window.setTimeout(() => {
        document.documentElement.classList.remove("theme-animating");
      }, 240);
    }

    document.documentElement.setAttribute("data-theme", safe);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[safe]);

    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.setAttribute(
        "aria-label",
        safe === "dark" ? "Включить светлую тему" : "Включить тёмную тему"
      );
      btn.setAttribute("title", safe === "dark" ? "Светлая тема" : "Тёмная тема");
    });
  }

  function saveTheme(theme) {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }

  applyTheme(getCurrentTheme(), false);

  document.addEventListener("DOMContentLoaded", () => {
    applyTheme(getCurrentTheme(), false);
    document.querySelectorAll("[data-theme-toggle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const next = getCurrentTheme() === "dark" ? "light" : "dark";
        applyTheme(next, true);
        saveTheme(next);
      });
    });
  });

  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY && (event.newValue === "light" || event.newValue === "dark")) {
      applyTheme(event.newValue, true);
    }
  });
})();
