const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

(function pedalToy() {
  const LAP_MI = 3.35;
  const MI_PER_TURN = 0.25;
  const crank = $("crank");
  const ring = $("ring");
  const route = $("route");
  const done = $("route-done");
  const rider = $("rider");
  const milesEl = $("miles");
  const note = $("odo-note");
  if (!crank || !route) return;

  const len = route.getTotalLength();
  let angle = 0;          // crank angle, degrees (only forward counts)
  let miles = 0;
  let velocity = 0;       // deg per frame while freewheeling
  let laps = 0;
  let dragging = false;
  let lastPointerAngle = null;
  let spaceHeld = false;
  let moved = false;
  let raf = null;

  const lapNoEl = $("lap-no");
  const lapTimeEl = $("lap-time");
  const bestEl = $("best-time");
  const shareBtn = $("share-lap");
  const flag = $("flag");
  const store = {
    get() { try { return Number(localStorage.getItem("cy_best_lap")) || 0; } catch { return 0; } },
    set(v) { try { localStorage.setItem("cy_best_lap", String(v)); } catch {} },
  };
  let best = store.get();
  let lapStart = 0;       // ms timestamp when the current lap started; 0 = not started
  let lastLap = 0;        // seconds
  let tick = null;
  const fmt = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
  };
  if (best) bestEl.textContent = fmt(best);
  function showTime() { if (lapStart) lapTimeEl.textContent = fmt((performance.now() - lapStart) / 1000); }
  function startClock() {
    if (lapStart) return;
    lapStart = performance.now();
    if (!tick) tick = setInterval(() => {
      showTime();
      if (!dragging && !spaceHeld && velocity < 0.2 && performance.now() - lastPush > 8000) resetLap();
    }, 100);
  }
  let lastPush = 0;
  function resetLap() {
    lapStart = 0;
    clearInterval(tick); tick = null;
    lapTimeEl.textContent = "0:00.0";
  }
  function finishLap() {
    lastLap = (performance.now() - lapStart) / 1000;
    const pb = !best || lastLap < best;
    if (pb) { best = lastLap; store.set(best); bestEl.textContent = fmt(best); }
    lapTimeEl.textContent = fmt(lastLap);
    lapStart = performance.now();          // next lap starts straight away
    lapNoEl.textContent = String(laps + 1);
    shareBtn.hidden = false;
    const ride = $("odo-ride"), next = $("next-ride");
    if (ride) { if (next) ride.href = next.href; ride.hidden = false; }
    if (!reduceMotion) { flag.classList.remove("go"); void flag.offsetWidth; flag.classList.add("go"); }
    return pb;
  }

  const notes = [
    "Spin the crank to race a lap of the park",
    "Rolling. Keep pedaling",
    "Halfway round the park",
    "Almost back to the start",
  ];

  function draw() {
    ring.setAttribute("transform", `rotate(${angle})`);
    const lapFrac = (miles % LAP_MI) / LAP_MI;
    const p = route.getPointAtLength(lapFrac * len);
    rider.setAttribute("transform", `translate(${p.x} ${p.y})`);
    done.style.strokeDasharray = `${lapFrac * len} ${len}`;
    milesEl.textContent = miles.toFixed(2);

    const newLaps = Math.floor(miles / LAP_MI);
    if (newLaps > laps) {
      laps = newLaps;
      const pb = finishLap();
      note.textContent = pb
        ? `New best lap: ${fmt(lastLap)}. The real loop is 3.35 miles, come ride it with us`
        : `Lap ${laps} in ${fmt(lastLap)}. Your best is ${fmt(best)}`;
    } else if (laps === 0 && miles > 0) {
      note.textContent = notes[Math.min(3, 1 + Math.floor(lapFrac * 3))];
    }
  }

  function advance(deg) {
    if (deg <= 0) return;
    lastPush = performance.now();
    startClock();
    angle = (angle + deg) % 360;
    miles += (deg / 360) * MI_PER_TURN;
    draw();
  }

  let lastT = 0;
  function loop(t) {
    const dt = lastT ? Math.min(4, (t - lastT) / (1000 / 60)) : 1;
    lastT = t;
    if (spaceHeld) velocity = Math.min(velocity + 1.2 * dt, 18);
    else if (!dragging) velocity *= Math.pow(0.95, dt);
    if (velocity > 0.2) advance(velocity * dt);
    if (spaceHeld || dragging || velocity > 0.2) raf = requestAnimationFrame(loop);
    else { velocity = 0; raf = null; lastT = 0; }
  }
  const kick = () => { if (!raf) { lastT = 0; raf = requestAnimationFrame(loop); } };

  function pointerAngle(e) {
    const r = crank.getBoundingClientRect();
    return (Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2)) * 180) / Math.PI;
  }

  crank.addEventListener("pointerdown", (e) => {
    dragging = true;
    moved = false;
    lastPointerAngle = pointerAngle(e);
    crank.setPointerCapture(e.pointerId);
    velocity = 0;
    kick();
  });
  crank.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const a = pointerAngle(e);
    let d = a - lastPointerAngle;
    if (d > 180) d -= 360;
    if (d < -180) d += 360;
    lastPointerAngle = a;
    if (d > 0) {
      moved = true;
      advance(d);
      velocity = reduceMotion ? 0 : Math.min(d, 18);
    }
  });
  const release = () => { dragging = false; lastPointerAngle = null; if (reduceMotion) velocity = 0; kick(); };
  crank.addEventListener("pointerup", release);
  crank.addEventListener("pointercancel", release);

  crank.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (reduceMotion) { advance(45); return; }
      spaceHeld = true; kick();
    } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
      e.preventDefault(); advance(45);
    }
  });
  crank.addEventListener("keyup", (e) => {
    if (e.key === " " || e.key === "Enter") spaceHeld = false;
  });
  crank.addEventListener("blur", () => { spaceHeld = false; });
  crank.addEventListener("click", (e) => { if (e.detail > 0 && !moved) advance(60); });

  shareBtn.addEventListener("click", async () => {
    const c = document.createElement("canvas");
    c.width = 1080; c.height = 1080;
    const g = c.getContext("2d");
    try { await document.fonts.ready; } catch {}
    g.fillStyle = "#2a2e33"; g.fillRect(0, 0, 1080, 1080);
    g.fillStyle = "#f5c518";
    for (let y = 40; y < 1080; y += 70) g.fillRect(1000, y, 10, 38);   // bike-lane stripe
    const logo = new Image();
    logo.src = "/img/logo.png";
    try { await logo.decode(); g.drawImage(logo, 80, 80, 160, 160); } catch {}
    g.textBaseline = "top";
    g.fillStyle = "#f7f7f2"; g.font = "64px Bungee, 'Arial Black', sans-serif";
    g.fillText("I RODE A LAP", 80, 330);
    g.fillText("OF PROSPECT PARK", 80, 410);
    g.fillStyle = "#f5c518"; g.font = "180px Bungee, 'Arial Black', sans-serif";
    g.fillText(fmt(lastLap), 80, 520);
    g.fillStyle = "#dfe1dc"; g.font = "600 40px Archivo, Arial, sans-serif";
    g.fillText(`Best: ${fmt(best)}  ·  3.35 mi loop`, 80, 740);
    g.fillStyle = "#f2642d"; g.font = "48px Bungee, 'Arial Black', sans-serif";
    g.fillText("RIDE THE REAL ONE", 80, 860);
    g.fillStyle = "#f7f7f2"; g.font = "600 36px Archivo, Arial, sans-serif";
    g.fillText("CyBlime Cycling Club · Brooklyn", 80, 930);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    if (!blob) return;
    const file = new File([blob], "cyblime-lap.png", { type: "image/png" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "My CyBlime lap", text: `I rode a Prospect Park lap in ${fmt(lastLap)}. Ride the real one with CyBlime Cycling Club.` });
        return;
      }
    } catch (err) { if (err && err.name === "AbortError") return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "cyblime-lap.png";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  draw();
})();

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
  $("nav-stories").setAttribute("aria-label", "Stories, new story");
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
