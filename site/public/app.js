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

  const notes = [
    "Spin the crank to ride a lap",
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

    // Only change the live message when it actually changes, so screen readers
    // announce milestones, not every tick.
    const say = (t) => { if (note.textContent !== t) note.textContent = t; };
    const newLaps = Math.floor(miles / LAP_MI);
    if (newLaps > laps) {
      laps = newLaps;
      say(laps === 1
        ? "Lap done. The real loop is 3.35 miles, come ride it with us"
        : `${laps} laps. You'd fit right in`);
    } else if (laps === 0 && miles > 0) {
      say(notes[Math.min(3, 1 + Math.floor(lapFrac * 3))]);
    }
  }

  function advance(deg) {
    if (deg <= 0) return;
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

  draw();
})();

/* ------------------------------------------------------------------
   Club pulse: club-level facts + Strava's own widgets.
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

    if (club.widget) {
      const base = `https://www.strava.com/clubs/${encodeURIComponent(club.club_id)}/latest-rides/${club.widget}`;
      $("w-summary").src = `${base}?show_rides=false`;
      $("w-rides").src = `${base}?show_rides=true`;
      $("widgets").hidden = false;
      $("pulse-empty").hidden = true;
    }

    if (!club.connect) {
      const btn = $("connect");
      btn.removeAttribute("href");
      btn.setAttribute("aria-disabled", "true");
      btn.style.opacity = ".5";
      btn.style.pointerEvents = "none";
      $("card-msg").textContent = "Ride cards are switching on soon.";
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
   Latest from the blog: three newest, only if there are any.
------------------------------------------------------------------ */
(async function latest() {
  if (!window.Cy) return;
  const { el, fmtDate } = window.Cy;
  try {
    const res = await fetch("/api/posts");
    if (!res.ok) return;
    const { posts = [] } = await res.json();
    if (!posts.length) return;
    const feed = $("latest-feed");
    posts.slice(0, 3).forEach((post) => {
      const isVideo = post.kind === "video";
      const href = `/blog/${post.slug}`;
      feed.append(el("li", { class: `feed-item ${isVideo ? "is-video" : "is-post"}` },
        el("a", { href, class: "feed-media", tabindex: "-1", "aria-hidden": "true" },
          post.cover_url ? el("img", { src: post.cover_url, alt: "", loading: "lazy" }) : el("span", { class: "feed-blank" }),
          isVideo ? el("span", { class: "play" }) : null),
        el("div", { class: "feed-text" },
          el("p", { class: "feed-meta" },
            el("span", { class: "tag", text: isVideo ? "Video" : "Post" }),
            el("time", { datetime: post.published_at || "", text: fmtDate(post.published_at) })),
          el("h2", {}, el("a", { href, text: post.title })))));
    });
    $("latest").hidden = false;
  } catch { /* the homepage works without it */ }
})();
