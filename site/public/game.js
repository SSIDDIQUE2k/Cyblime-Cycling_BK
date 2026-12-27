(function parkClicker() {
  const $ = (id) => document.getElementById(id);
  const btn = $("pedal");
  if (!btn) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const NS = "http://www.w3.org/2000/svg";
  const SAVE_KEY = "cy_clicker_v1";
  const LAP_MI = 3.35;
  const SCENE_W = 600;
  const BOOST_X = 6, BOOST_S = 15, BOOST_CD = 60;
  const LANDMARKS = ["Long Meadow", "Bandshell", "Park Circle", "The Lake", "Boathouse", "Prospect Park Zoo", "Grand Army Plaza"];

  const UPGRADES = [
    { id: "pedals", name: "Clipless pedals", kind: "click", add: 0.1, cost: 2, color: "#f5c518" },
    { id: "rookie", name: "Club rookie", kind: "idle", add: 0.1, cost: 10, color: "#1e9db0", jersey: "#1e9db0" },
    { id: "legs", name: "Leg day", kind: "click", add: 1, cost: 60, color: "#f2642d" },
    { id: "warrior", name: "Weekend warrior", kind: "idle", add: 1, cost: 120, color: "#f5c518", jersey: "#f5c518" },
    { id: "century", name: "Century rider", kind: "idle", add: 8, cost: 1300, color: "#9b6bd6", jersey: "#9b6bd6" },
    { id: "wheels", name: "Carbon wheels", kind: "click", add: 8, cost: 2000, color: "#c8cbc4" },
    { id: "team", name: "Race team", kind: "idle", add: 47, cost: 14000, color: "#e2453c", jersey: "#e2453c" },
    { id: "aero", name: "Aero helmet", kind: "click", add: 60, cost: 25000, color: "#5cc3cf" },
    { id: "peloton", name: "Pro peloton", kind: "idle", add: 260, cost: 160000, color: "#2d6fe0", jersey: "#2d6fe0" },
    { id: "ebike", name: "Secret motor (just kidding)", kind: "idle", add: 1400, cost: 1700000, color: "#3fbf6f", jersey: "#3fbf6f" },
  ];
  const PAINTS = [
    { id: "white", name: "Chalk white", need: 0, color: "#f7f7f2" },
    { id: "orange", name: "Club orange", need: 100, color: "#f2642d" },
    { id: "teal", name: "Lake teal", need: 1000, color: "#1e9db0" },
    { id: "pink", name: "Bandshell pink", need: 10000, color: "#ff6fae" },
    { id: "gold", name: "Champion gold", need: 100000, color: "#f5c518" },
  ];
  const SCENES = [
    { id: "day", name: "Sunny day", need: 0 },
    { id: "sunset", name: "Sunset", need: 500 },
    { id: "night", name: "Night ride", need: 5000 },
    { id: "snow", name: "Snow day", need: 50000 },
  ];

  const el = {
    scene: btn.querySelector(".park-scene"), far: $("layer-far"), near: $("layer-near"), road: $("layer-road"),
    rear: document.querySelector("#wheel-rear .spokes"), front: document.querySelector("#wheel-front .spokes"),
    crank: $("crank-arm"), legNear: $("leg-near"), legFar: $("leg-far"), cyclist: $("cyclist"), pack: $("pack"), snow: $("snow"),
    sign: $("sign"), signText: $("sign-text"), hint: $("scene-hint"), fx: $("fx"), kudos: $("kudos"), banner: $("boost-banner"),
    bank: $("bank"), perClick: $("per-click"), perSec: $("per-sec"), speed: $("speed"),
    boost: $("boost"), boostLabel: $("boost-label"), boostFill: $("boost-fill"), list: $("shop-list"),
    paints: $("paints"), scenes: $("scenes"), stats: $("garage-stats"), live: $("game-live"), flag: $("flag"),
    share: $("share-lap"), ride: $("odo-ride"), reset: $("reset"),
  };

  // ---------- state ----------
  const fresh = () => ({ bank: 0, total: 0, clicks: 0, owned: {}, paint: "white", scene: "day", boostEnd: 0, boostReady: 0, saved: Date.now() });
  let S = fresh();
  try {
    localStorage.removeItem("cy_best_lap"); localStorage.removeItem("cy_park_lap");
    const raw = JSON.parse(localStorage.getItem(SAVE_KEY) || "null");
    if (raw && typeof raw === "object") S = Object.assign(fresh(), raw, { owned: Object.assign({}, raw.owned) });
  } catch {}
  for (const k of ["bank", "total", "clicks"]) if (!Number.isFinite(S[k]) || S[k] < 0) S[k] = 0;
  const save = () => { S.saved = Date.now(); try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch {} };

  const owned = (u) => Math.max(0, Math.floor(Number(S.owned[u.id]) || 0));
  const costOf = (u) => u.cost * Math.pow(1.15, owned(u));
  const boosting = () => Date.now() < S.boostEnd;
  const mult = () => (boosting() ? BOOST_X : 1);
  const perClick = () => (0.1 + UPGRADES.filter((u) => u.kind === "click").reduce((t, u) => t + u.add * owned(u), 0)) * mult();
  const perSec = () => UPGRADES.filter((u) => u.kind === "idle").reduce((t, u) => t + u.add * owned(u), 0) * mult();

  function fmt(n) {
    if (n < 1) return n > 0 ? n.toFixed(2).replace(/0$/, "") : "0";
    if (n < 10) return n.toFixed(1).replace(/\.0$/, "");
    if (n < 1000) return n.toFixed(n < 100 ? 1 : 0).replace(/\.0$/, "");
    const units = ["K", "M", "B", "T", "Qa", "Qi"];
    let i = -1;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    return n.toFixed(n < 10 ? 2 : n < 100 ? 1 : 0) + units[i];
  }
  const say = (msg) => { el.live.textContent = ""; setTimeout(() => { el.live.textContent = msg; }, 30); };

  // offline earnings (half rate, up to 8 hours)
  const away = Math.min(8 * 3600, Math.max(0, (Date.now() - S.saved) / 1000));
  if (away > 30) {
    const base = UPGRADES.filter((u) => u.kind === "idle").reduce((t, u) => t + u.add * owned(u), 0);
    const got = base * away * 0.5;
    if (got > 0) { S.bank += got; S.total += got; setTimeout(() => toast(`Welcome back! Your club rode ${fmt(got)} mi while you were away`), 600); }
  }

  // ---------- drawing the rider ----------
  let mph = 0, crank = 0, wheel = 0, scroll = 0, signX = 470, signDist = 0, signIdx = 0;
  function ik(hip, bb, thigh, shin, len, angle) {
    const fx = bb[0] + len * Math.cos(angle), fy = bb[1] + len * Math.sin(angle);
    const dx = fx - hip[0], dy = fy - hip[1];
    const d = Math.min(Math.hypot(dx, dy), thigh + shin - 0.5);
    const a = Math.atan2(dy, dx);
    const b = Math.acos((thigh * thigh + d * d - shin * shin) / (2 * thigh * d));
    const kx = hip[0] + thigh * Math.cos(a - b), ky = hip[1] + thigh * Math.sin(a - b);
    return `M${hip[0]} ${hip[1]} L${kx.toFixed(1)} ${ky.toFixed(1)} L${fx.toFixed(1)} ${fy.toFixed(1)}`;
  }
  function drawBike() {
    const r = (crank * Math.PI) / 180;
    el.crank.setAttribute("d", `M${(-16 * Math.cos(r)).toFixed(1)} ${(-16 * Math.sin(r)).toFixed(1)} L${(16 * Math.cos(r)).toFixed(1)} ${(16 * Math.sin(r)).toFixed(1)}`);
    el.legNear.setAttribute("d", ik([238, 194], [252, 270], 46, 46, 16, r) + " l9 1");
    el.legFar.setAttribute("d", ik([238, 194], [252, 270], 46, 46, 16, r + Math.PI) + " l9 1");
    el.rear.setAttribute("transform", `rotate(${wheel % 360})`);
    el.front.setAttribute("transform", `rotate(${wheel % 360})`);
    const bob = still ? 0 : Math.sin(r * 2) * Math.min(1.5, mph / 20);
    el.cyclist.setAttribute("transform", `translate(0 ${bob.toFixed(2)})`);
  }

  // club riders in the back lane, one per rider type owned
  const SLOTS = [40, 420, 120, 500, 470, 70];
  const minis = [];
  function syncPack() {
    const types = UPGRADES.filter((u) => u.kind === "idle" && owned(u) > 0);
    while (minis.length < types.length) {
      const i = minis.length, u = types[i];
      const g = document.createElementNS(NS, "g");
      g.setAttribute("class", "mini");
      g.innerHTML = '<g class="mini-leg-far"><path/></g><circle r="15" class="tire"/><circle cx="50" r="15" class="tire"/>' +
        '<g class="mini-spokes"><path d="M-12 0H12M0-12V12"/></g><g class="mini-spokes" transform="translate(50 0)"><path d="M-12 0H12M0-12V12"/></g>' +
        '<path class="mini-frame" d="M0 0 L22 2 L16 -24 Z M16 -24 L44 -24 L50 0 M22 2 L44 -16"/>' +
        '<path class="mini-torso" d="M16 -28 L38 -44"/><path class="mini-arm" d="M37 -43 L44 -30 L46 -24"/>' +
        '<circle class="face" cx="42" cy="-51" r="6"/><path class="mini-helmet" d="M35 -52c0-7 6-11 12-9c4 2 5 5 5 8z"/>' +
        '<g class="mini-leg-near"><path/></g>';
      g.style.setProperty("--jersey", u.jersey);
      el.pack.append(g);
      minis.push({ g, x: SLOTS[i % SLOTS.length], phase: i * 1.7, legs: g.querySelectorAll(".mini-leg-far path, .mini-leg-near path"), spokes: g.querySelectorAll(".mini-spokes") });
    }
    drawPack(0);
  }
  function drawPack(t) {
    minis.forEach((m, i) => {
      const drift = still ? 0 : Math.sin(t / 1300 + m.phase) * 14;
      m.g.setAttribute("transform", `translate(${(m.x + drift).toFixed(1)} 256) scale(.62)`);
      const r = ((crank * 0.9 + i * 70) * Math.PI) / 180;
      m.legs[0].setAttribute("d", ik([16, -28], [22, 2], 18, 18, 7, r + Math.PI));
      m.legs[1].setAttribute("d", ik([16, -28], [22, 2], 18, 18, 7, r));
      m.spokes.forEach((s, k) => s.setAttribute("transform", `${k ? "translate(50 0) " : ""}rotate(${(wheel * 1.1) % 360})`));
    });
  }

  function drawScene() {
    el.far.setAttribute("transform", `translate(${-((scroll * 0.18) % SCENE_W)} 0)`);
    el.near.setAttribute("transform", `translate(${-((scroll * 0.55) % SCENE_W)} 0)`);
    el.road.setAttribute("transform", `translate(${-(scroll % 52)} 0)`);
    el.sign.setAttribute("transform", `translate(${signX} 0)`);
  }

  // ---------- HUD + shop ----------
  let shownBank = S.bank;
  function drawHud(dt) {
    shownBank = still || !dt ? S.bank : shownBank + (S.bank - shownBank) * Math.min(1, dt * 12);
    if (Math.abs(S.bank - shownBank) < 0.005) shownBank = S.bank;
    el.bank.textContent = fmt(Math.max(0, shownBank));
    el.perClick.textContent = fmt(perClick());
    el.perSec.textContent = fmt(perSec());
    el.speed.textContent = String(Math.round(mph));
  }

  const rows = new Map();
  function buildShop() {
    el.list.innerHTML = "";
    for (const u of UPGRADES) {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = "shop-item";
      b.innerHTML = '<span class="shop-icon" aria-hidden="true"></span><span class="shop-name"></span><span class="shop-eff"></span><span class="shop-cost"></span><span class="shop-own"></span>';
      b.querySelector(".shop-icon").style.background = u.color;
      b.querySelector(".shop-name").textContent = u.name;
      b.querySelector(".shop-eff").textContent = `+${fmt(u.add)} mi ${u.kind === "click" ? "per click" : "per second"}`;
      b.addEventListener("click", () => buy(u, b));
      li.append(b);
      el.list.append(li);
      rows.set(u.id, b);
    }
    refreshShop();
  }
  function refreshShop() {
    let lockedShown = 0;
    for (const [i, u] of UPGRADES.entries()) {
      const b = rows.get(u.id), c = costOf(u), n = owned(u);
      const seen = i === 0 || n > 0 || S.total >= u.cost * 0.4;
      const hidden = !seen && lockedShown++ > 0;
      b.parentElement.hidden = hidden;
      b.classList.toggle("mystery", !seen);
      b.querySelector(".shop-name").textContent = seen ? u.name : "???";
      b.querySelector(".shop-cost").textContent = `${fmt(c)} mi`;
      b.querySelector(".shop-own").textContent = n ? String(n) : "";
      const can = S.bank >= c;
      b.classList.toggle("can", can);
      b.setAttribute("aria-disabled", String(!can));
      b.setAttribute("aria-label", `${seen ? u.name : "Locked upgrade"}, plus ${fmt(u.add)} miles ${u.kind === "click" ? "per click" : "per second"}, costs ${fmt(c)} miles, owned ${n}`);
    }
  }

  function chips() {
    const make = (list, ul, key, label) => {
      ul.innerHTML = "";
      for (const it of list) {
        const li = document.createElement("li");
        const b = document.createElement("button");
        b.type = "button";
        b.className = "chip";
        const open = S.total >= it.need;
        b.disabled = !open;
        b.setAttribute("aria-pressed", String(S[key] === it.id));
        if (it.color) { const sw = document.createElement("span"); sw.className = "chip-sw"; sw.style.background = it.color; b.append(sw); }
        b.append(open ? it.name : `${it.name} · ${fmt(it.need)} mi`);
        b.addEventListener("click", () => { S[key] = it.id; applyLook(); chips(); save(); say(`${label}: ${it.name}`); });
        li.append(b);
        ul.append(li);
      }
    };
    make(PAINTS, el.paints, "paint", "Bike paint");
    make(SCENES, el.scenes, "scene", "Scene");
    el.stats.textContent = `${fmt(S.total)} mi ridden · ${fmt(S.total / LAP_MI)} laps of Prospect Park · ${S.clicks.toLocaleString()} clicks`;
  }

  function applyLook() {
    const p = PAINTS.find((x) => x.id === S.paint && S.total >= x.need) || PAINTS[0];
    el.scene.style.setProperty("--bike", p.color);
    for (const sc of SCENES) el.scene.classList.toggle(`scene-${sc.id}`, S.scene === sc.id);
    if (S.scene === "snow" && !el.snow.childElementCount && !still) {
      let h = "";
      for (let i = 0; i < 40; i++) h += `<circle cx="${(i * 37) % 600}" cy="${(i * 53) % 340}" r="${1 + (i % 3)}" class="flake f${i % 4}"/>`;
      el.snow.innerHTML = h;
    }
  }

  // unlock announcements
  const unlocked = new Set([...PAINTS, ...SCENES].filter((x) => S.total >= x.need).map((x) => x.name));
  function checkUnlocks() {
    for (const it of [...PAINTS, ...SCENES]) {
      if (S.total >= it.need && !unlocked.has(it.name)) {
        unlocked.add(it.name);
        toast(`Unlocked: ${it.name}. Find it in the Garage`);
        confetti();
        chips();
      }
    }
  }

  // ---------- effects ----------
  function toast(msg) {
    const t = document.createElement("p");
    t.className = "game-toast";
    t.textContent = msg;
    el.fx.append(t);
    say(msg);
    setTimeout(() => t.remove(), 3600);
  }
  function floatNum(x, y, text, big) {
    if (still) return;
    const s = document.createElement("span");
    s.className = big ? "float big" : "float";
    s.textContent = text;
    s.style.left = `${x}px`; s.style.top = `${y}px`;
    s.style.setProperty("--dx", `${(Math.random() * 40 - 20).toFixed(0)}px`);
    el.fx.append(s);
    s.addEventListener("animationend", () => s.remove());
  }
  function sparks(x, y, n = 6) {
    if (still) return;
    for (let i = 0; i < n; i++) {
      const s = document.createElement("i");
      s.className = "spark";
      const a = Math.random() * Math.PI * 2, d = 24 + Math.random() * 30;
      s.style.left = `${x}px`; s.style.top = `${y}px`;
      s.style.setProperty("--tx", `${(Math.cos(a) * d).toFixed(0)}px`);
      s.style.setProperty("--ty", `${(Math.sin(a) * d).toFixed(0)}px`);
      el.fx.append(s);
      s.addEventListener("animationend", () => s.remove());
    }
  }
  function confetti() {
    if (still) return;
    const w = el.fx.clientWidth;
    const colors = ["#f5c518", "#f2642d", "#1e9db0", "#f7f7f2", "#ff6fae"];
    for (let i = 0; i < 28; i++) {
      const c = document.createElement("i");
      c.className = "confetti";
      c.style.left = `${Math.random() * w}px`;
      c.style.background = colors[i % colors.length];
      c.style.setProperty("--r", `${Math.floor(Math.random() * 720 - 360)}deg`);
      c.style.animationDelay = `${(Math.random() * 0.3).toFixed(2)}s`;
      el.fx.append(c);
      c.addEventListener("animationend", () => c.remove());
    }
  }
  function earn(n) { S.bank += n; S.total += n; }

  // ---------- actions ----------
  let lastInput = 0, lastKey = 0;
  function stroke(x, y) {
    lastInput = performance.now();
    if (el.hint) { el.hint.remove(); el.hint = null; }
    const got = perClick();
    earn(got);
    S.clicks++;
    mph = Math.min(boosting() ? 48 : 36, mph + 2.6);
    if (still) { crank = (crank + 90) % 360; wheel += 30; drawBike(); }
    const r = el.fx.getBoundingClientRect();
    const px = x == null ? r.width * 0.45 : x - r.left, py = y == null ? r.height * 0.45 : y - r.top;
    floatNum(px, py, `+${fmt(got)}`);
    sparks(px, py, boosting() ? 9 : 5);
    drawHud(0);
    refreshShop();
    checkUnlocks();
    run();
  }

  function buy(u, b) {
    const c = costOf(u);
    if (S.bank < c) {
      b.classList.remove("nope"); void b.offsetWidth; b.classList.add("nope");
      say(`Not enough miles. ${u.name} costs ${fmt(c)} miles`);
      return;
    }
    S.bank -= c;
    S.owned[u.id] = owned(u) + 1;
    shownBank = S.bank;
    b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop");
    if (u.kind === "idle") syncPack();
    say(`Bought ${u.name}. You have ${owned(u)}`);
    refreshShop(); drawHud(0); save(); run();
    if (owned(u) === 1 && u.kind === "idle") toast(`${u.name} joined your ride!`);
  }

  function drawBoost() {
    const now = Date.now();
    if (now < S.boostEnd) {
      const left = (S.boostEnd - now) / 1000;
      el.boost.disabled = true;
      el.boostLabel.textContent = `Drafting! ×6 for ${Math.ceil(left)}s`;
      el.boostFill.style.transform = `scaleX(${(left / BOOST_S).toFixed(3)})`;
      el.boost.classList.add("on");
    } else if (now < S.boostReady) {
      const left = (S.boostReady - now) / 1000;
      el.boost.disabled = true;
      el.boost.classList.remove("on");
      el.boostLabel.textContent = `Catch your breath: ${Math.ceil(left)}s`;
      el.boostFill.style.transform = `scaleX(${(1 - left / BOOST_CD).toFixed(3)})`;
    } else {
      el.boost.disabled = false;
      el.boost.classList.remove("on");
      el.boostLabel.textContent = "Draft the pack: ×6 miles for 15s";
      el.boostFill.style.transform = "scaleX(1)";
    }
    const on = boosting();
    el.banner.hidden = !on;
    el.scene.classList.toggle("boosting", on);
  }
  el.boost.addEventListener("click", () => {
    if (Date.now() < S.boostReady) return;
    S.boostEnd = Date.now() + BOOST_S * 1000;
    S.boostReady = S.boostEnd + BOOST_CD * 1000;
    mph = Math.max(mph, 30);
    say("Drafting the pack. Six times the miles for 15 seconds");
    confetti();
    drawBoost(); save(); run();
  });

  // kudos bubble: pops up now and then for bonus miles
  let kudosTimer = 0;
  function scheduleKudos() {
    clearTimeout(kudosTimer);
    kudosTimer = setTimeout(showKudos, 25000 + Math.random() * 35000);
  }
  function showKudos() {
    if (document.hidden || S.clicks < 10) { scheduleKudos(); return; }
    const k = el.kudos;
    k.style.left = `${10 + Math.random() * 70}%`;
    k.style.top = `${8 + Math.random() * 35}%`;
    k.hidden = false;
    k.classList.remove("in"); void k.offsetWidth; k.classList.add("in");
    say("Kudos! Catch it for bonus miles");
    clearTimeout(k._t);
    k._t = setTimeout(() => { k.hidden = true; scheduleKudos(); }, 9000);
  }
  el.kudos.addEventListener("click", (e) => {
    const k = el.kudos;
    clearTimeout(k._t);
    const bonus = Math.max(5, perSec() * 30, perClick() * 25);
    earn(bonus);
    const r = el.fx.getBoundingClientRect(), kr = k.getBoundingClientRect();
    floatNum(kr.left - r.left + kr.width / 2, kr.top - r.top, `+${fmt(bonus)} kudos!`, true);
    sparks(kr.left - r.left + kr.width / 2, kr.top - r.top + kr.height / 2, 14);
    k.hidden = true;
    say(`Kudos caught: ${fmt(bonus)} bonus miles`);
    drawHud(0); refreshShop(); checkUnlocks(); save(); scheduleKudos();
    void e;
  });

  // ---------- loop ----------
  let raf = 0, lastT = 0, visible = true;
  function cruise() {
    const ps = perSec() / mult();
    return ps > 0 ? Math.min(24, 8 + 4 * Math.log10(1 + ps * 10)) : 0;
  }
  function frame(t) {
    const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 1 / 60;
    lastT = t;
    const base = cruise() * (boosting() ? 1.6 : 1);
    mph = Math.max(base, mph * Math.pow(0.99, dt * 60));
    if (mph < 0.3) mph = 0;
    const px = mph * dt * 26;
    scroll += px;
    crank = (crank + mph * dt * 22) % 360;
    wheel += mph * dt * 40;
    if (signX > -400) signX -= px;
    signDist += px;
    if (signDist > 1400) { signDist = 0; el.signText.textContent = LANDMARKS[signIdx++ % LANDMARKS.length]; signX = SCENE_W + 90; }
    drawBike(); drawScene(); drawPack(t); drawHud(dt);
    if ((mph > 0 || Math.abs(S.bank - shownBank) > 0.005) && visible && !document.hidden) raf = requestAnimationFrame(frame);
    else { raf = 0; lastT = 0; }
  }
  function run() { if (!still && !raf && visible && !document.hidden) { lastT = 0; raf = requestAnimationFrame(frame); } }

  // income ticks on the clock, not on frames, so it keeps counting when the scene is off screen
  let lastTick = Date.now(), lastSave = Date.now();
  setInterval(() => {
    const now = Date.now();
    const dt = Math.min(5, (now - lastTick) / 1000);
    lastTick = now;
    const ps = perSec();
    if (ps > 0) earn(ps * dt);
    drawBoost();
    if (still || !raf) drawHud(0);
    refreshShop();
    checkUnlocks();
    if (now - lastSave > 5000) { lastSave = now; save(); }
    if (ps > 0) run();
  }, 250);

  if ("IntersectionObserver" in window) {
    new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) run(); }).observe(btn);
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) save(); else run(); });
  addEventListener("pagehide", save);

  // ---------- input ----------
  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    stroke(e.clientX, e.clientY);
  });
  btn.addEventListener("click", (e) => { if (e.detail === 0 && performance.now() - lastKey > 600) stroke(); });
  btn.addEventListener("keydown", (e) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    lastKey = performance.now();
    if (e.repeat && performance.now() - lastInput < 120) return;
    stroke();
  });
  btn.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); lastKey = performance.now(); } });

  // tabs
  const tabs = [$("tab-up"), $("tab-garage")];
  function pick(i) {
    tabs.forEach((t, k) => {
      t.setAttribute("aria-selected", String(k === i));
      t.tabIndex = k === i ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = k !== i;
    });
    if (i === 1) chips();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => pick(i));
    t.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const n = (i + (e.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length;
      pick(n); tabs[n].focus();
    });
  });

  let resetArmed = 0;
  el.reset.addEventListener("click", () => {
    if (Date.now() - resetArmed > 4000) {
      resetArmed = Date.now();
      el.reset.textContent = "Tap again to wipe your progress";
      setTimeout(() => { el.reset.textContent = "Start over"; }, 4000);
      return;
    }
    S = fresh(); shownBank = 0; save();
    el.pack.innerHTML = ""; minis.length = 0; unlocked.clear(); PAINTS.concat(SCENES).filter((x) => !x.need).forEach((x) => unlocked.add(x.name));
    el.reset.textContent = "Start over";
    applyLook(); chips(); refreshShop(); drawHud(0); drawBoost();
    say("Progress cleared");
  });

  const next = $("next-ride");
  if (next) el.ride.href = next.href;

  el.share.addEventListener("click", async () => {
    const c = document.createElement("canvas");
    c.width = 1080; c.height = 1080;
    const g = c.getContext("2d");
    try { await document.fonts.ready; } catch {}
    g.fillStyle = "#2a2e33"; g.fillRect(0, 0, 1080, 1080);
    g.fillStyle = "#f5c518";
    for (let y = 40; y < 1080; y += 70) g.fillRect(1000, y, 10, 38);
    const logo = new Image();
    logo.src = "/img/logo.png";
    try { await logo.decode(); g.drawImage(logo, 80, 80, 160, 160); } catch {}
    g.textBaseline = "top";
    g.fillStyle = "#f7f7f2"; g.font = "64px Bungee, 'Arial Black', sans-serif";
    g.fillText("I'VE RIDDEN", 80, 330);
    g.fillStyle = "#f5c518"; g.font = "170px Bungee, 'Arial Black', sans-serif";
    g.fillText(`${fmt(S.total)} MI`, 80, 420);
    g.fillStyle = "#f7f7f2"; g.font = "64px Bungee, 'Arial Black', sans-serif";
    g.fillText("IN PROSPECT PARK", 80, 630);
    g.fillStyle = "#dfe1dc"; g.font = "600 40px Archivo, Arial, sans-serif";
    g.fillText(`${fmt(S.total / LAP_MI)} laps  ·  ${fmt(perSec() / mult())} mi per second`, 80, 740);
    g.fillStyle = "#f2642d"; g.font = "48px Bungee, 'Arial Black', sans-serif";
    g.fillText("RIDE THE REAL ONE", 80, 860);
    g.fillStyle = "#f7f7f2"; g.font = "600 36px Archivo, Arial, sans-serif";
    g.fillText("CyBlime Cycling Club · Brooklyn", 80, 930);
    const blob = await new Promise((r) => c.toBlob(r, "image/png"));
    if (!blob) return;
    const file = new File([blob], "cyblime-miles.png", { type: "image/png" });
    try {
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: "My CyBlime miles", text: `I've ridden ${fmt(S.total)} miles in the CyBlime park game. Ride the real loop with CyBlime Cycling Club.` });
        return;
      }
    } catch (err) { if (err && err.name === "AbortError") return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "cyblime-miles.png";
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });

  buildShop();
  applyLook();
  syncPack();
  drawBike();
  drawScene();
  drawHud(0);
  drawBoost();
  scheduleKudos();
  if (S.clicks > 0 && el.hint) { el.hint.remove(); el.hint = null; }
  run();
})();
