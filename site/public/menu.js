(function menu() {
  const btn = document.getElementById("menu-btn");
  const nav = document.getElementById("main-nav");
  const top = document.querySelector(".top");
  // the Stories sub-menu closes after a pick, a click elsewhere or Escape
  const group = document.getElementById("nav-group");
  if (group) {
    document.addEventListener("click", (e) => {
      if (!group.contains(e.target) || e.target.closest("a")) group.open = false;
    });
    group.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !group.open) return;
      e.stopPropagation();
      group.open = false;
      group.querySelector("summary").focus();
    });
  }
  if (!btn || !nav || !top) return;
  const small = matchMedia("(max-width: 900px)");
  document.documentElement.classList.add("has-menu");
  btn.hidden = false;

  const set = (open) => {
    top.classList.toggle("menu-open", open);
    btn.setAttribute("aria-expanded", String(open));
    btn.querySelector(".menu-label").textContent = open ? "Close" : "Menu";
  };
  btn.addEventListener("click", () => {
    const open = btn.getAttribute("aria-expanded") !== "true";
    set(open);
    if (open) { const first = nav.querySelector("a:not([hidden])"); if (first) first.focus(); }
  });
  nav.addEventListener("click", (e) => { if (e.target.closest("a")) set(false); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && btn.getAttribute("aria-expanded") === "true") { set(false); btn.focus(); }
  });
  document.addEventListener("click", (e) => {
    if (btn.getAttribute("aria-expanded") === "true" && !top.contains(e.target)) set(false);
  });
  small.addEventListener("change", () => set(false));
})();
