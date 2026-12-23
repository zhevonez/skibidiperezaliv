(() => {
  "use strict";

  const toastContainer = document.getElementById("toastContainer");
  let toastTimer = null;

  function showToast(message) {
    if (!toastContainer) return;
    const toast = document.createElement("div");
    toast.className = "toast";
    const text = document.createElement("span");
    text.textContent = message;
    toast.appendChild(text);
    toastContainer.replaceChildren(toast);
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.remove(), 2200);
  }

  async function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(value);
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (!ok) throw new Error("copy failed");
  }

  document.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-copy-value]").forEach((btn) => {
      const labelEl = btn.querySelector("[data-copy-label]");
      const defaultLabel = labelEl ? labelEl.textContent : "";
      let resetTimer = null;

      btn.addEventListener("click", async () => {
        const value = btn.getAttribute("data-copy-value") || "";
        const title = btn.getAttribute("data-copy-title") || "Скопировано";
        if (!value) return;
        try {
          await copyText(value);
          btn.classList.add("is-copied");
          if (labelEl) labelEl.textContent = "Скопировано";
          showToast(title);
          window.clearTimeout(resetTimer);
          resetTimer = window.setTimeout(() => {
            btn.classList.remove("is-copied");
            if (labelEl) labelEl.textContent = defaultLabel;
          }, 1800);
        } catch {
          showToast("Не удалось скопировать");
        }
      });
    });
  });
})();
