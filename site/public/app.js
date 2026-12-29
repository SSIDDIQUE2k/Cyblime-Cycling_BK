const $ = (id) => document.getElementById(id);

(async function gram() {
  const box = $("gram-posts");
  if (!box) return;
  const show = () => { box.hidden = false; $("photos").hidden = false; $("nav-photos").hidden = false; };
  try {
    const cfg = await fetch("/instagram.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));

    const elf = String(cfg.elfsightWidget || "").trim().replace(/^elfsight-app-/, "");
    if (/^[a-f0-9-]{20,}$/i.test(elf)) {
      box.classList.add("gram-elfsight", "gram-loading");
      show();
      const load = () => {
        const holder = document.createElement("div");
        holder.className = `elfsight-app-${elf}`;
        box.append(holder);
        const sc = document.createElement("script");
        sc.src = "https://elfsightcdn.com/platform.js";
        sc.async = true;
        document.head.append(sc);
        shuffleElfsight(box);
      };
      let started = false;
      const go = () => { if (!started) { started = true; load(); } };
      if (!("IntersectionObserver" in window)) { go(); return; }
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) { io.disconnect(); go(); }
      }, { rootMargin: "1200px 0px" });
      io.observe(box);
      return;
    }

    const posts = Array.isArray(cfg.posts) ? cfg.posts : [];
    const ids = posts
      .map((u) => String(u).match(/instagram\.com\/(?:[\w.]+\/)?(p|reel|tv)\/([\w-]+)/))
      .filter(Boolean)
      .slice(0, 6);
    if (!ids.length) return;
    for (const [, kind, code] of ids) {
      const f = document.createElement("iframe");
      f.src = `https://www.instagram.com/${kind}/${encodeURIComponent(code)}/embed/`;
      f.title = "CyBlime Cycling Club post on Instagram";
      f.loading = "lazy";
      f.className = kind === "p" ? "gram-post" : "gram-post gram-reel";
      box.append(f);
    }
    show();
  } catch {}
})();

function shuffleElfsight(box) {
  const POST = '[class*="Post__PostRoot"]';
  const wanted = [];
  let busy = false;
  const mix = (grid) => {
    if (busy) return;
    const posts = [...grid.children].filter((c) => c.matches(POST));
    const fresh = posts.filter((c) => !wanted.includes(c));
    for (let i = fresh.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [fresh[i], fresh[j]] = [fresh[j], fresh[i]];
    }
    wanted.push(...fresh);
    for (let i = wanted.length - 1; i >= 0; i--) if (!wanted[i].isConnected) wanted.splice(i, 1);
    const now = [...grid.children].filter((c) => c.matches(POST));
    if (now.every((c, i) => c === wanted[i])) return;
    busy = true;
    wanted.forEach((c) => grid.append(c));
    busy = false;
  };
  let tries = 0;
  let styled = false;
  const find = setInterval(() => {
    tries++;
    const host = [...box.querySelectorAll("*")].find((e) => e.shadowRoot);
    if (host && !styled) {
      styled = true;
      const look = document.createElement("style");
      look.textContent = `.es-load-more-button{background:#f7f7f2!important;color:#2a2e33!important;border:2px solid #2a2e33!important;border-radius:999px!important;font-weight:700!important;box-shadow:4px 4px 0 #f2642d!important}
  @media (max-width:600px){.es-grid-layout{grid-template-columns:repeat(2,minmax(0,1fr))!important}.es-grid-layout>*{width:auto!important}}`;
      host.shadowRoot.append(look);
    }
    const first = host && host.shadowRoot.querySelector(POST);
    if (!first) { if (tries > 400) { clearInterval(find); box.classList.remove("gram-loading"); } return; }
    clearInterval(find);
    setTimeout(() => box.classList.remove("gram-loading"), 800);
    const grid = first.parentElement;
    mix(grid);
    new MutationObserver(() => mix(grid)).observe(grid, { childList: true });
  }, 50);
}

(function stories() {
  const list = $("story-list"), more = $("stories-more"), news = $("news");
  if (more && list) {
    more.addEventListener("click", () => {
      const rest = [...list.querySelectorAll("li[hidden]")];
      rest.slice(0, 6).forEach((li) => (li.hidden = false));
      more.hidden = rest.length <= 6;
    });
  }
  const id = news && news.dataset.story;
  if (!id) return;
  let seen = "";
  try { seen = localStorage.getItem("cy_story_seen") || ""; } catch {}
  if (seen === id) return;
  const markSeen = () => {
    try { localStorage.setItem("cy_story_seen", id); } catch {}
    news.hidden = true;
    $("nav-stories").classList.remove("nav-new");
    $("nav-stories").removeAttribute("aria-label");
  };
  $("news-link").addEventListener("click", markSeen);
  $("news-close").addEventListener("click", markSeen);
  const reveal = () => {
    if (scrollY < innerHeight * 0.6) return;
    removeEventListener("scroll", reveal);
    news.hidden = false;
  };
  addEventListener("scroll", reveal, { passive: true });
  reveal();
  $("nav-stories").classList.add("nav-new");
  $("nav-stories").setAttribute("aria-label", "Articles, new story");
})();

(function videos() {
  const list = $("video-list"), more = $("videos-more");
  if (!list) return;
  // nothing loads from YouTube's player until someone presses play
  list.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-yt]");
    if (!btn) return;
    const f = document.createElement("iframe");
    f.src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(btn.dataset.yt)}?autoplay=1&rel=0`;
    f.title = btn.getAttribute("aria-label").replace(/^Play video: /, "");
    f.allow = "accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen";
    f.allowFullscreen = true;
    btn.replaceWith(f);
    f.focus();
  });
  if (more) more.addEventListener("click", () => {
    const rest = [...list.querySelectorAll("li[hidden]")];
    rest.slice(0, 6).forEach((li) => (li.hidden = false));
    more.hidden = rest.length <= 6;
  });
})();

(function road() {
  const root = document.documentElement;
  let queued = false;
  const update = () => {
    queued = false;
    const max = root.scrollHeight - innerHeight;
    root.style.setProperty("--p", max > 0 ? Math.min(1, Math.max(0, scrollY / max)).toFixed(4) : "0");
  };
  const onScroll = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  addEventListener("scroll", onScroll, { passive: true });
  addEventListener("resize", onScroll, { passive: true });
  update();
})();

(function stravaWidgets() {
  const frames = [...document.querySelectorAll("iframe.strava-widget[data-src]")];
  if (!frames.length) return;
  const load = (f) => { if (!f.src) f.src = f.dataset.src; };
  if (!("IntersectionObserver" in window)) { frames.forEach(load); return; }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { load(e.target); io.unobserve(e.target); }
  }, { rootMargin: "400px 0px" });
  frames.forEach((f) => io.observe(f));
})();
