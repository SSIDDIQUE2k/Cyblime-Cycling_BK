// Cyblime Cycling Club — page behaviour.
const $ = (id) => document.getElementById(id);
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ------------------------------------------------------------------
   Pedal toy: spin the crank, ride the Prospect Park loop.
   One lap of the real loop is 3.35 mi; here one crank turn = 0.25 mi
   so a lap takes about 13 spins.
------------------------------------------------------------------ */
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

  // Lap timing: the clock starts on the first push of each lap.
  const lapNoEl = $("lap-no");
  const lapTimeEl = $("lap-time");
  const bestEl = $("best-time");
  const shareBtn = $("share-lap");
  const flag = $("flag");
  const store = {
    get() { try { return Number(localStorage.getItem("cy_best_lap")) || 0; } catch { return 0; } },
    set(v) { try { localStorage.setItem("cy_best_lap", String(v)); } catch { /* private mode */ } },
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
      // Stop the clock if the rider walks away mid-lap for a while.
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

  function loop() {
    if (spaceHeld) velocity = Math.min(velocity + 1.2, 18);
    else if (!dragging) velocity *= 0.95;       // freewheel
    if (velocity > 0.2) advance(velocity);
    if (spaceHeld || dragging || velocity > 0.2) raf = requestAnimationFrame(loop);
    else { velocity = 0; raf = null; }
  }
  const kick = () => { if (!raf) raf = requestAnimationFrame(loop); };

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

  // Keyboard: hold space/enter to pedal; arrow right for a single push.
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
  // Plain click/tap with no drag still moves you a bit.
  crank.addEventListener("click", (e) => { if (e.detail > 0 && !moved) advance(60); });

  // Share card: a square image of the last lap, shared or downloaded.
  shareBtn.addEventListener("click", async () => {
    const c = document.createElement("canvas");
    c.width = 1080; c.height = 1080;
    const g = c.getContext("2d");
    try { await document.fonts.ready; } catch { /* fonts optional */ }
    g.fillStyle = "#2a2e33"; g.fillRect(0, 0, 1080, 1080);
    g.fillStyle = "#f5c518";
    for (let y = 40; y < 1080; y += 70) g.fillRect(1000, y, 10, 38);   // bike-lane stripe
    const logo = new Image();
    logo.src = "/img/logo.png";
    try { await logo.decode(); g.drawImage(logo, 80, 80, 160, 160); } catch { /* skip logo */ }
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

/* ------------------------------------------------------------------
   Club pulse: club-level facts when Strava API access is set up.
------------------------------------------------------------------ */
(async function clubPulse() {
  try {
    const res = await fetch("/api/club");
    if (!res.ok) return;
    const club = await res.json();

    if (club.live && club.member_count) {
      const count = $("pulse-count");
      count.textContent = "";
      const n = document.createElement("strong");
      n.textContent = club.member_count.toLocaleString();
      count.append(n, ` riders are in the club on Strava. Here's what they've been up to.`);
    }


    // The ride card stays hidden until Strava sign-in is switched on (RIDE_CARD=on).
    if (club.connect) {
      $("card").hidden = false;
      $("nav-card").hidden = false;
    }
  } catch { /* page still works without live data */ }
})();

/* ------------------------------------------------------------------
   Ride card: stats arrive from the Strava callback into this tab only.
------------------------------------------------------------------ */
(function rideCard() {
  const msg = $("card-msg");
  const params = new URLSearchParams(location.search);
  const reasons = {
    cancelled: "No problem. Connect whenever you're ready.",
    expired: "That sign-in took too long. Try connecting again.",
    noscope: "We need permission to read your activities to make the card. Connect again and leave that box ticked.",
    failed: "Strava didn't send your stats. Try connecting again in a minute.",
  };
  if (params.get("card") && reasons[params.get("card")]) {
    msg.textContent = reasons[params.get("card")];
    history.replaceState(null, "", "/#card");
  }

  let card = null;
  try { card = JSON.parse(sessionStorage.getItem("cy_card") || "null"); } catch { card = null; }
  if (!card) return;

  const fmt = (n) => Number(n || 0).toLocaleString();
  $("bib").classList.add("filled");
  $("bib-year").textContent = card.year;
  $("bib-name").textContent = card.first;
  $("bib-unit").textContent = `miles in ${card.year}`;
  $("s-rides").textContent = fmt(card.ytd.rides);
  $("s-climb").textContent = `${fmt(card.ytd.climb_ft)} ft`;
  $("s-hours").textContent = fmt(card.ytd.hours);
  $("s-long").textContent = `${card.longest_mi} mi`;
  $("s-big").textContent = `${fmt(card.biggest_climb_ft)} ft`;
  $("s-all").textContent = fmt(card.all.miles);

  // Count the big number up once — it answers the rider's own action.
  const target = card.ytd.miles;
  const numEl = $("bib-number");
  if (reduceMotion || target < 2) numEl.textContent = fmt(target);
  else {
    const t0 = performance.now();
    const step = (t) => {
      const k = Math.min(1, (t - t0) / 1200);
      numEl.textContent = fmt(Math.round(target * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  $("connect").textContent = "Refresh my card";
  const clear = $("clear");
  clear.hidden = false;
  clear.addEventListener("click", () => {
    sessionStorage.removeItem("cy_card");
    location.replace("/#card");
    location.reload();
  });
})();

/* ------------------------------------------------------------------
   Instagram: official post embeds for the links in /instagram.json.
   No Instagram login, keys or scripts; edit the JSON file to change them.
------------------------------------------------------------------ */
(async function gram() {
  const box = $("gram-posts");
  if (!box) return;
  const show = () => { box.hidden = false; $("photos").hidden = false; $("nav-photos").hidden = false; };
  try {
    const cfg = await fetch("/instagram.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));

    // 1) Elfsight Instagram Feed widget, styled in Elfsight's editor
    const elf = String(cfg.elfsightWidget || "").trim().replace(/^elfsight-app-/, "");
    if (/^[a-f0-9-]{20,}$/i.test(elf)) {
      const holder = document.createElement("div");
      holder.className = `elfsight-app-${elf}`;
      holder.setAttribute("data-elfsight-app-lazy", "");
      box.classList.add("gram-elfsight");
      box.append(holder);
      const sc = document.createElement("script");
      sc.src = "https://elfsightcdn.com/platform.js";
      sc.async = true;
      document.head.append(sc);
      show();
      shuffleElfsight(box);
      return;
    }

    // 2) Automatic: latest club posts from the server (Behold feed, refreshed daily)
    const live = await fetch("/api/instagram").then((r) => (r.ok ? r.json() : { posts: [] })).catch(() => ({ posts: [] }));
    if (live.posts && live.posts.length) {
      box.classList.add("gram-grid");
      for (const p of live.posts) {
        const a = document.createElement("a");
        a.className = "gram-tile";
        a.href = p.url;
        a.rel = "noopener";
        const img = document.createElement("img");
        img.src = p.img;
        img.alt = p.alt;
        img.loading = "lazy";
        img.decoding = "async";
        a.append(img);
        if (p.video) { const tag = document.createElement("span"); tag.className = "gram-play"; tag.textContent = "Video"; a.append(tag); }
        box.append(a);
      }
      show();
      return;
    }
    // 3) Fallback: hand-picked post links as official embeds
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
  } catch { /* section stays hidden */ }
})();

// Show the Elfsight posts in a random order on each visit. The widget draws
// inside an open shadow root; posts are moved within their own grid so the
// keyboard order matches what people see. Posts added by "See More Posts"
// are shuffled among themselves and stay after the first batch.
function shuffleElfsight(box) {
  const POST = '[class*="Post__PostRoot"]';
  // The widget may redraw and put some posts back; the observer restores ours.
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
  const find = setInterval(() => {
    tries++;
    const host = [...box.querySelectorAll("*")].find((e) => e.shadowRoot);
    const first = host && host.shadowRoot.querySelector(POST);
    if (!first) { if (tries > 60) clearInterval(find); return; }
    clearInterval(find);
    const grid = first.parentElement;
    mix(grid);
    new MutationObserver(() => mix(grid)).observe(grid, { childList: true });
  }, 500);
}

// ---------------------------------------------------------------- club stories
// Posts the club adds at /admin. The section stays hidden until there is one.
(async function stories() {
  const sec = $("stories"), list = $("story-list"), more = $("stories-more");
  if (!sec) return;
  let posts = [];
  try {
    const r = await fetch("/api/posts", { cache: "no-cache" });
    if (r.ok) posts = (await r.json()).posts || [];
  } catch { return; }
  if (!posts.length) return;

  const fmt = (d) => {
    const t = new Date(`${d}T12:00:00`);
    return isNaN(t) ? "" : t.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  };
  const card = (p, i) => {
    const li = document.createElement("li");
    li.className = i === 0 ? "story story-first" : "story";
    const a = document.createElement("a");
    a.href = `/story.html?id=${encodeURIComponent(p.id)}`;
    a.className = "story-link";
    const media = p.photo || (p.youtube && `https://i.ytimg.com/vi/${p.youtube}/hqdefault.jpg`);
    if (media) {
      const fig = document.createElement("div");
      fig.className = "story-media";
      const img = document.createElement("img");
      img.src = media; img.alt = ""; img.loading = "lazy"; img.decoding = "async";
      fig.append(img);
      if (p.youtube) {
        const tag = document.createElement("span");
        tag.className = "story-tag"; tag.textContent = "Video";
        fig.append(tag);
      }
      a.append(fig);
    }
    const time = document.createElement("time");
    time.dateTime = p.date; time.textContent = fmt(p.date);
    const h = document.createElement("h3");
    h.textContent = p.title;
    a.append(time, h);
    const text = (p.body || "").replace(/\s+/g, " ").trim();
    if (text) {
      const ex = document.createElement("p");
      ex.textContent = text.length > 160 ? `${text.slice(0, 157).replace(/\s+\S*$/, "")}…` : text;
      a.append(ex);
    }
    li.append(a);
    return li;
  };

  const PAGE = 6;
  let shown = 0;
  const showMore = () => {
    posts.slice(shown, shown + PAGE).forEach((p, k) => list.append(card(p, shown + k)));
    shown = Math.min(posts.length, shown + PAGE);
    more.hidden = shown >= posts.length;
  };
  more.addEventListener("click", showMore);
  showMore();
  sec.hidden = false;
  $("nav-stories").hidden = false;

  // Newest story notice: stays until it's opened or closed.
  const newest = posts[0];
  let seen = "";
  try { seen = localStorage.getItem("cy_story_seen") || ""; } catch {}
  const markSeen = () => {
    try { localStorage.setItem("cy_story_seen", newest.id); } catch {}
    $("news").hidden = true;
    $("nav-stories").classList.remove("nav-new");
  };
  if (seen !== newest.id) {
    $("news-title").textContent = newest.title;
    $("news-link").href = `/story.html?id=${encodeURIComponent(newest.id)}`;
    $("news-link").addEventListener("click", markSeen);
    $("news-close").addEventListener("click", markSeen);
    $("news").hidden = false;
    $("nav-stories").classList.add("nav-new");
    $("nav-stories").setAttribute("aria-label", "Stories, new story");
  }
})();

// ---------------------------------------------------------------- the road
// The road under the header fills, and the bike rides along it, as you scroll.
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
