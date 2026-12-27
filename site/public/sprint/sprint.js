// Cyblime Sprint: click-to-pedal racing. Mounts into any element with [data-sprint].
import { ROUTES, HZ, DT, MIN_GAP, MAX_STEPS, COUNTDOWN_MS, GAME_VERSION, newRider, stepPlayer, stepAI, makeOpponents, simulate, strokeStats, weekWindow } from "./sim.mjs";
import { drawRider, JERSEYS, FRAMES, HELMETS, SKINS, WHEELS, drawJerseyIcon } from "./rider.js";
import { layout, drawBackdrop, drawForeground, drawSpeedLines } from "./scene.js";
import { createAudio } from "./audio.js";
import { createStore, stats, recordRace, ACHIEVEMENTS, jerseyUnlocked, jerseyProgress } from "./progress.js";
import { makeCard, CARD_SIZES } from "./card.js";

const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const ORD = ["", "1st", "2nd", "3rd", "4th"];
const LANE_OF_PLAYER = 3;
const ASSIST_GAP = 22; // assisted pedalling: one stroke every 22 steps while held (about 5.5 a second)

export const fmtTime = (s) => {
  if (s == null || !isFinite(s)) return "--:--.---";
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${String(m).padStart(2, "0")}:${r < 10 ? "0" : ""}${r.toFixed(3)}`;
};
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, body, ms = 4000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal } : { signal: ctl.signal });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Error ${r.status}`), { status: r.status });
    return data;
  } finally { clearTimeout(timer); }
}

export function mountSprint(root) {
  const compact = root.dataset.sprint === "compact";
  const store = createStore();
  const audio = createAudio(store);
  const pid = store.playerId();
  let look = Object.assign({ jersey: "original", frame: "#f7f7f2", helmet: "#f7f7f2", skin: "#c68a5e", wheel: "spoked" }, store.get("look", {}));
  if (!jerseyUnlocked(look.jersey, stats(store))) look.jersey = "original";
  const settings = Object.assign({ route: "prospect", difficulty: "normal", mode: "quick", ghost: true, assisted: false }, store.get("settings", {}));
  if (!ROUTES[settings.route]) settings.route = "prospect";

  root.classList.add("sp");
  root.innerHTML = `
    <a class="sp-skip" href="#after-sprint">Skip the game</a>
    <div class="sp-stage" tabindex="-1">
      <canvas class="sp-canvas" aria-hidden="true"></canvas>
      <div class="sp-hud" hidden>
        <p class="sp-pos"><b data-hud="pos">-</b><span> / <i data-hud="field">4</i></span></p>
        <p class="sp-timer" data-hud="time">00:00.000</p>
        <p class="sp-cps"><b data-hud="cps">0.0</b> CPS</p>
        <div class="sp-track" aria-hidden="true"><span class="sp-track-line"></span><span class="sp-flag"></span></div>
        <p class="sp-delta" data-hud="delta" hidden></p>
        <p class="sp-call" data-hud="call" aria-hidden="true"></p>
        <button class="sp-icon sp-pause" type="button" data-act="pause" aria-label="Pause race">II</button>
      </div>
      <div class="sp-lights" hidden aria-hidden="true"><span></span><span></span><span></span><b></b></div>
      <div class="sp-intro"></div>
      <div class="sp-results" hidden tabindex="-1"></div>
      <div class="sp-paused" hidden><p>Paused</p><button class="sp-btn" type="button" data-act="resume">Resume</button><button class="sp-link" type="button" data-act="quit">Leave race</button></div>
    </div>
    <div class="sp-panel" hidden></div>
    <p class="sr" aria-live="polite" data-live></p>
    <p class="sr" aria-live="assertive" data-alert></p>
    <span id="after-sprint" tabindex="-1"></span>`;
  const $ = (s) => root.querySelector(s);
  const stage = $(".sp-stage"), canvas = $(".sp-canvas"), ctx = canvas.getContext("2d");
  const hud = $(".sp-hud"), intro = $(".sp-intro"), results = $(".sp-results"), lights = $(".sp-lights"), panel = $(".sp-panel"), paused = $(".sp-paused");
  const H = (k) => root.querySelector(`[data-hud="${k}"]`);
  const live = $("[data-live]"), alertEl = $("[data-alert]");
  const say = (m) => { live.textContent = ""; setTimeout(() => { live.textContent = m; }, 20); };
  const shout = (m) => { alertEl.textContent = ""; setTimeout(() => { alertEl.textContent = m; }, 20); };
  const track = $(".sp-track");

  // ---------- race state ----------
  let state = "idle"; // idle | countdown | racing | paused | finished | results
  let race = null;
  let L = null, dpr = 1;
  let challenge = null;

  function bestKey(route, assisted) { return `best_${route}_${assisted ? "a" : "c"}`; }
  const getBest = (route, assisted) => { const b = store.get(bestKey(route, assisted), null); return b && Array.isArray(b.strokes) ? b : null; };

  function ghostSamples(strokes, route) {
    if (!strokes) return null;
    return simulate({ route, strokes, ai: false, trace: true }).samples;
  }

  function newRace(opts) {
    const route = ROUTES[opts.route] || ROUTES.prospect;
    const ai = opts.mode === "quick" || opts.mode === "weekly" || opts.mode === "endurance";
    const seed = opts.seed || (Math.floor(Math.random() * 1e6) + 1);
    const opps = ai ? makeOpponents(opts.difficulty, seed) : [];
    const best = getBest(route.id, opts.assisted);
    let ghost = null;
    if (opts.challenge) ghost = { name: opts.challenge.name, samples: ghostSamples(opts.challenge.strokes, route.id), time: opts.challenge.time, look: { jersey: opts.challenge.jersey || "original", frame: "#23262a", helmet: "#23262a" } };
    else if ((opts.mode === "trial" || settings.ghost) && best) ghost = { name: "Your best", samples: ghostSamples(best.strokes, route.id), time: best.time, look, faint: true };
    return {
      opts, route, seed, opps, me: newRider(), os: opps.map(() => newRider()), ghost, best,
      step: 0, acc: 0, strokes: [], pending: 0, lastStroke: -1e9, hold: false, holdNext: 0,
      crank: 0, wheel: 0, ocrank: opps.map((_, i) => i), owheel: opps.map(() => 0), lastAD: "",
      finishStep: null, place: null, online: null, startAt: 0, firstStroke: null, topSpeed: 0, lastPos: 0, calls: [], callUntil: 0,
      sprintCalled: false, finishedAt: 0, shifts: 0,
    };
  }

  // ---------- sizing ----------
  function resize() {
    const r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    L = layout(r.width, r.height);
    draw(performance.now());
  }
  new ResizeObserver(resize).observe(stage);

  // ---------- drawing ----------
  function riderPose(speed, accel) { return Math.max(0, Math.min(1, speed / 110 + (accel > 0 ? 0.25 : 0))); }

  function draw(now) {
    if (!L) return;
    const t = now / 1000;
    const R = race;
    const route = R ? R.route : ROUTES[settings.route];
    const routeId = R ? R.opts.route : settings.route;
    const me = R ? R.me : { x: 0, v: 0 };
    const cam = me.x;
    const finale = R && me.x > route.length * 0.85 && state !== "idle";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawBackdrop(ctx, L, routeId, route, cam, still ? 0 : t, finale && !still);
    const toX = (x) => L.anchor + (x - cam) * L.ppu;
    const riders = [];
    // opponents in the back lanes
    if (R) R.opps.forEach((o, i) => riders.push({ lane: i, x: R.os[i].x, v: R.os[i].v, crank: R.ocrank[i], wheel: R.owheel[i], look: OPP_LOOKS[i], label: "" }));
    else if (settings.mode !== "trial") [0, 1, 2].forEach((i) => riders.push({ lane: i, x: -2 - i * 1.2, v: 0, crank: 1 + i, wheel: 0, look: OPP_LOOKS[i], idle: true }));
    if (R && R.ghost && R.ghost.samples) {
      const gx = ghostX(R);
      riders.push({ lane: R.opps.length ? LANE_OF_PLAYER : 1, x: gx, v: 0, crank: gx / 2.2, wheel: gx / 1.1, look: R.ghost.look, ghost: R.ghost.faint || false, label: R.ghost.faint ? "" : R.ghost.name.slice(0, 16), behind: true });
    }
    riders.push({ lane: LANE_OF_PLAYER, x: me.x, v: me.v, crank: R ? R.crank : 0, wheel: R ? R.wheel : 0, look, label: "YOU", me: true, idle: !R });
    riders.sort((a, b) => a.lane - b.lane || (a.behind ? -1 : 1));
    for (const r of riders) {
      const s = L.scales[r.lane], gy = L.lanes[r.lane];
      const x = toX(r.x) - 100 * s; // front wheel touches the rider's x
      if (x < -160 * s || x > L.W + 40) {
        if (!r.ghost && !r.me) edgeTag(r, x < 0, s, gy);
        continue;
      }
      const bob = still || r.idle ? 0 : Math.sin(r.crank * 2) * Math.min(1.4, r.v / 60);
      const idleBob = r.idle && !still ? Math.sin(t * 1.6 + r.lane) * 0.8 : 0;
      drawRider(ctx, x, gy - 34 * s, s, { crank: r.idle ? 1.2 + r.lane : r.crank, wheel: r.wheel, lean: r.idle ? 0.15 + idleBob * 0.1 : riderPose(r.v, 0), look: r.look, ghost: r.ghost, bob: bob + idleBob, label: r.label });
    }
    drawForeground(ctx, L, routeId, route, cam, still ? 0 : t, finale);
    if (finale && !still && state === "racing") drawSpeedLines(ctx, L, me.v, t);
  }
  function edgeTag(r, left, s, gy) {
    const gap = race ? Math.abs(r.x - race.me.x) / (race.me.v > 10 ? race.me.v : 50) : 0;
    const x = left ? 8 : L.W - 8, y = gy - 70 * s;
    ctx.font = `700 ${Math.max(11, 12 * L.unit)}px Archivo, Arial, sans-serif`;
    const txt = `${left ? "◀ " : ""}${gap.toFixed(1)}s${left ? "" : " ▶"}`;
    const w = ctx.measureText(txt).width + 12;
    ctx.fillStyle = "rgba(22,24,27,.78)"; ctx.fillRect(left ? x : x - w, y - 11, w, 22);
    ctx.fillStyle = r.look.jerseyColor || "#f7f7f2"; ctx.textBaseline = "middle"; ctx.textAlign = left ? "left" : "right";
    ctx.fillText(txt, left ? x + 6 : x - 6, y);
    ctx.textAlign = "left";
  }
  function ghostX(R) {
    const s = R.ghost.samples, k = R.step / 6, i = Math.floor(k);
    if (i >= s.length - 1) return s[s.length - 1] + Math.max(0, (R.step - (s.length - 1) * 6) * DT * 25);
    return s[i] + (s[i + 1] - s[i]) * (k - i);
  }

  // ---------- loop ----------
  let raf = 0, last = 0, visible = true;
  function loop(now) {
    raf = 0;
    if (!visible || document.hidden) return;
    const dt = last ? Math.min(0.1, (now - last) / 1000) : 0;
    last = now;
    if (state === "racing" || state === "finished") tick(dt, now);
    draw(now);
    if (state === "racing" || state === "finished" || state === "countdown" || (!still && state === "idle") || state === "results") raf = requestAnimationFrame(loop);
  }
  const kick = () => { if (!raf) { last = 0; raf = requestAnimationFrame(loop); } };
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible) kick(); else if (state === "racing") pause(); }).observe(stage);
  document.addEventListener("visibilitychange", () => { if (document.hidden && state === "racing") pause(); else kick(); });

  function tick(dt, now) {
    const R = race;
    R.acc += dt;
    let hudDirty = false;
    while (R.acc >= DT) {
      R.acc -= DT;
      R.step++;
      let n = 0;
      if (R.hold && settings.assisted && R.step >= R.holdNext && state === "racing") { R.pending++; R.holdNext = R.step + ASSIST_GAP; recent.push(now); audio.stroke(); }
      if (R.pending > 0 && state === "racing") {
        if (R.step - R.lastStroke >= MIN_GAP) { n = 1; R.lastStroke = R.step; R.strokes.push(R.step); if (R.firstStroke === null) R.firstStroke = R.step; }
        R.pending = 0;
      }
      const v0 = R.me.v;
      stepPlayer(R.me, R.route, n, R.step);
      R.opps.forEach((o, i) => stepAI(R.os[i], o, R.route, R.step));
      R.crank += R.me.v * DT * 0.11; R.wheel += R.me.v * DT * 0.3;
      R.os.forEach((s, i) => { R.ocrank[i] += s.v * DT * 0.11; R.owheel[i] += s.v * DT * 0.3; });
      if (R.me.v > R.topSpeed + 0.5 && R.step > HZ * 3) { R.topSpeed = R.me.v; }
      if (state === "racing" && R.me.finish !== null) finishRace(now);
      if (R.step >= MAX_STEPS && state === "racing") { finishRace(now, true); }
      if (v0 > 0 && Math.floor(v0 / 30) !== Math.floor(R.me.v / 30) && R.me.v > v0) audio.shift();
      hudDirty = true;
    }
    if (state === "finished" && now - R.finishedAt > 1500) showResults();
    if (hudDirty) updateHud(now);
  }

  const recent = [];
  function updateHud(now) {
    const R = race;
    const t = R.me.finish ?? R.step * DT;
    H("time").textContent = fmtTime(t);
    while (recent.length && now - recent[0] > 1000) recent.shift();
    H("cps").textContent = recent.length.toFixed(1);
    const place = 1 + R.os.filter((s) => s.x > R.me.x || (s.finish !== null && (R.me.finish === null || s.finish < R.me.finish))).length;
    H("pos").textContent = ORD[place] || `${place}th`;
    if (R.opps.length && place < R.lastPos && R.step > HZ) callout("Overtake", now);
    if (R.opps.length && place !== R.lastPos && R.lastPos) say(`${ORD[place]} place`);
    R.lastPos = place;
    // progress markers
    const pct = (x) => `${Math.min(100, (x / R.route.length) * 100).toFixed(2)}%`;
    R.markers.me.style.left = pct(R.me.x);
    R.os.forEach((s, i) => { R.markers.opp[i].style.left = pct(s.x); });
    if (R.markers.ghost) R.markers.ghost.style.left = pct(ghostX(R));
    if (R.ghost && R.ghost.samples) {
      // time gap to the ghost at the current position
      const gs = R.ghost.samples;
      let k = gs.findIndex((x) => x >= R.me.x);
      if (k < 0) k = gs.length - 1;
      const gt = k > 0 ? (k - 1 + (R.me.x - gs[k - 1]) / Math.max(1e-6, gs[k] - gs[k - 1])) * 6 * DT : 0;
      const d = R.step * DT - gt;
      const el = H("delta");
      el.hidden = R.step < HZ;
      el.textContent = `${Math.abs(d).toFixed(2)} sec ${d <= 0 ? "ahead" : "behind"}`;
      el.classList.toggle("up", d <= 0);
    }
    if (!R.sprintCalled && R.me.x > R.route.length * 0.85) { R.sprintCalled = true; callout("Final sprint", now); stage.classList.add("finale"); shout("Final sprint"); }
    if (now > R.callUntil) H("call").classList.remove("on");
    audio.speed(R.me.v, R.me.x > R.route.length * 0.85 && state === "racing");
    if (R.step - R.lastStroke > 30) audio.freewheel(R.me.v, now);
  }
  function callout(text, now) {
    const el = H("call");
    el.textContent = text; el.classList.remove("on"); void el.offsetWidth; el.classList.add("on");
    race.callUntil = now + 1100;
  }

  // ---------- flow ----------
  function setState(s) { state = s; root.dataset.state = s; }

  async function start(opts = {}) {
    if (state === "countdown" || state === "racing") return;
    audio.unlock(); audio.ui();
    const o = { mode: settings.mode, route: settings.route, difficulty: settings.difficulty, assisted: settings.assisted, ...opts };
    if (o.mode === "endurance") o.route = "endurance";
    if (o.mode === "weekly") { o.route = weeklyInfo?.route || "prospect"; o.difficulty = weeklyInfo?.difficulty || "normal"; }
    if (o.mode === "challenge" && challenge) { o.route = challenge.route; o.challenge = challenge; }
    panel.hidden = true;
    results.hidden = true; intro.hidden = true; paused.hidden = true;
    stage.classList.remove("finale");
    stage.classList.add("live");
    // ask the server for a race id while the lights count down
    const startReq = api("/api/sprint/start", { mode: o.mode, route: o.route, difficulty: o.difficulty, assisted: !!o.assisted, challenge: o.challenge ? o.challenge.code : undefined, v: GAME_VERSION }, 2500)
      .catch(() => null);
    race = newRace(o);
    buildTrack();
    setState("countdown");
    hud.hidden = false;
    stage.focus({ preventScroll: true });
    const quick = !!opts.quick;
    const steps = quick ? [2, 1, 0] : [3, 2, 1, 0];
    lights.hidden = false;
    const spans = lights.querySelectorAll("span"), num = lights.querySelector("b");
    spans.forEach((s) => s.className = "");
    kick();
    let i = 0;
    const next = async () => {
      if (state !== "countdown") return;
      const n = steps[i++];
      if (n > 0) {
        num.textContent = String(n);
        spans.forEach((s, k) => s.classList.toggle("red", k < 4 - n));
        audio.countdown(n); say(String(n));
        setTimeout(next, quick ? 600 : COUNTDOWN_MS / 3);
      } else {
        const srv = await Promise.race([startReq, new Promise((r) => setTimeout(() => r(null), 50))]);
        if (srv && srv.id && srv.seed) {
          // the server picks the opponents' plan so the result can be checked later
          race.online = srv;
          race.seed = srv.seed;
          race.opps = race.opps.length ? makeOpponents(race.opts.difficulty, srv.seed) : [];
        } else race.online = null;
        num.textContent = "GO";
        spans.forEach((s) => s.className = "green");
        audio.countdown(0); shout("Go");
        race.startAt = performance.now(); race.acc = 0; last = 0;
        setState("racing");
        setTimeout(() => { lights.hidden = true; }, 700);
      }
    };
    next();
  }

  function buildTrack() {
    track.querySelectorAll(".sp-dot").forEach((d) => d.remove());
    const mk = (cls, label) => { const d = document.createElement("span"); d.className = `sp-dot ${cls}`; if (label) d.title = label; track.append(d); return d; };
    race.markers = { opp: race.opps.map((o, i) => { const d = mk(`opp o${i}`, o.name); d.style.background = OPP_LOOKS[i].jerseyColor; return d; }), ghost: race.ghost ? mk("ghost", race.ghost.name) : null, me: mk("me", "You") };
    H("field").textContent = String(race.opps.length + 1);
    root.querySelector(".sp-pos").hidden = !race.opps.length;
    H("delta").hidden = true;
  }

  function stroke(kind) {
    if (state === "countdown") { H("call").textContent = "Wait for GO"; H("call").classList.add("on"); race.callUntil = performance.now() + 700; return; }
    if (state !== "racing") return;
    race.pending++;
    const now = performance.now();
    recent.push(now);
    audio.stroke();
    if (race.strokes.length === 0 && race.step < HZ * 0.3) callout("Perfect start", now);
  }

  function finishRace(now, timedOut) {
    const R = race;
    setState("finished");
    R.finishedAt = now;
    R.finishStep = R.step;
    audio.stop();
    const timeOut = timedOut || R.me.finish === null;
    // play the opponents forward on copies to settle places, without moving them on screen
    const copies = R.os.map((s) => ({ ...s }));
    for (let k = 1; k < HZ * 60 && copies.some((s) => s.finish === null); k++) R.opps.forEach((o, i) => stepAI(copies[i], o, R.route, R.step + k));
    R.aiTimes = copies.map((s) => s.finish);
    R.place = timeOut ? null : 1 + R.aiTimes.filter((t) => t !== null && t < R.me.finish).length;
    if (!timeOut) { audio.finish(R.place === 1); shout(R.opps.length ? `Finished ${ORD[R.place]}` : "Finished"); }
  }

  function pause() {
    if (state !== "racing") return;
    setState("paused"); paused.hidden = false; audio.stop();
    paused.querySelector("button").focus();
  }
  function resume() {
    if (state !== "paused") return;
    paused.hidden = true; setState("racing"); last = 0; stage.focus({ preventScroll: true }); kick();
  }
  function quit() {
    paused.hidden = true; hud.hidden = true; lights.hidden = true; setState("idle"); race = null; stage.classList.remove("live", "finale");
    showIntro(); kick();
  }

  // ---------- results ----------
  async function showResults() {
    const R = race;
    setState("results");
    stage.classList.remove("live", "finale");
    hud.hidden = true;
    const time = R.me.finish;
    const st = strokeStats(R.strokes, time);
    const prev = R.best;
    const isPB = time !== null && (!prev || time < prev.time);
    if (isPB) store.set(bestKey(R.route.id, R.opts.assisted), { time, strokes: R.strokes, at: Date.now() });
    const ch = time !== null ? recordRace(store, { route: R.route.id, time, place: R.place, field: R.opps.length + 1, clicks: st.total, avg: st.avg, peak: st.peak, miles: R.route.miles, pb: isPB && !!prev, challenge: R.opts.mode === "challenge" }) : null;
    const msg = time === null ? "Out of time. Tap faster to keep rolling." : isPB && prev ? "Your fastest lap yet." : !R.opps.length ? (R.ghost && R.ghost.time && R.opts.mode === "challenge" ? (time < R.ghost.time ? `You beat ${esc(R.ghost.name)}.` : `${esc(R.ghost.name)} holds on. Rematch?`) : "Clock stopped.") : ["", "First across the line.", "So close. One more sprint?", "On the podium.", "Every ride makes you stronger."][R.place];
    const head = time === null ? "Did not finish" : R.opps.length ? `You finished ${ORD[R.place]}` : R.opts.mode === "challenge" ? (time < R.ghost.time ? "Challenge won" : "Challenge lost") : "Time trial";
    const routeLine = `${R.route.name} · ${R.route.miles} virtual mi`;
    results.innerHTML = `
      <div class="sp-res-main">
        <p class="sp-kicker">Cyblime Sprint${R.opts.assisted ? " · Assisted" : ""}</p>
        <h2 class="sp-res-head">${head}</h2>
        <p class="sp-res-time">${fmtTime(time)}</p>
        <p class="sp-res-route">${routeLine}</p>
        <p class="sp-res-msg">${msg}${isPB && prev ? ' <span class="sp-pb">New personal best</span>' : ""}</p>
        <dl class="sp-stats">
          <div><dt>Average CPS</dt><dd>${st.avg.toFixed(1)}</dd></div>
          <div><dt>Peak CPS</dt><dd>${st.peak}</dd></div>
          <div><dt>Total clicks</dt><dd>${st.total}</dd></div>
          ${prev ? `<div><dt>Previous best</dt><dd>${fmtTime(prev.time)}</dd></div>` : ""}
          ${prev && isPB ? `<div><dt>Improvement</dt><dd>${(prev.time - time).toFixed(3)} sec</dd></div>` : ""}
          ${R.opts.mode === "challenge" && R.ghost ? `<div><dt>${esc(R.ghost.name)}</dt><dd>${fmtTime(R.ghost.time)}</dd></div>` : ""}
        </dl>
        <p class="sp-verify" data-verify>${time === null ? "" : R.online ? "Checking your time for the leaderboard…" : "Practice race: the leaderboard couldn't be reached, so this time stays on your device."}</p>
        <div class="sp-actions">
          <button class="sp-btn" type="button" data-act="again">Race again</button>
          ${time !== null ? `<button class="sp-btn ghost" type="button" data-act="challenge-make">Challenge a friend</button><button class="sp-btn ghost" type="button" data-act="share">Share result</button>` : ""}
          ${compact ? `<a class="sp-btn ghost" href="/sprint#leaderboard">Leaderboard</a>` : `<button class="sp-btn ghost" type="button" data-act="board">Leaderboard</button>`}
        </div>
        <div class="sp-unlocks"></div>
        <p class="sp-join">Ready to ride for real? <a href="https://www.strava.com/clubs/762372" rel="noopener">Join Cyblime on Strava</a></p>
      </div>`;
    results.hidden = false;
    results.focus({ preventScroll: true });
    if (time !== null) {
      if (isPB && prev) audio.best();
      if ((R.place === 1 && R.opps.length) || (isPB && prev)) confetti();
      say(`${head}. ${fmtTime(time)}. ${msg.replace(/<[^>]+>/g, "")}`);
    }
    const un = results.querySelector(".sp-unlocks");
    if (ch && (ch.jerseys.length || ch.achievements.length)) {
      audio.unlocked();
      un.innerHTML = ch.jerseys.map((j) => `<p class="sp-unlock"><canvas width="44" height="44" data-jersey="${j.id}"></canvas><span><b>Jersey unlocked</b> ${esc(j.name)}</span></p>`).join("") + ch.achievements.map((a) => `<p class="sp-unlock"><span class="sp-badge" aria-hidden="true">★</span><span><b>Achievement</b> ${esc(a.name)}</span></p>`).join("");
      un.querySelectorAll("canvas[data-jersey]").forEach((c) => { const g = c.getContext("2d"); drawJerseyIcon(g, JERSEYS.find((j) => j.id === c.dataset.jersey), 44, 44); });
    }
    R.result = { time, place: R.place, stats: st, pb: isPB };
    if (time !== null && R.online) submit(R);
    kick();
  }

  async function submit(R) {
    const v = results.querySelector("[data-verify]");
    const name = store.get("name", "");
    if (!name) {
      v.innerHTML = `<label class="sp-name">Add your rider name to the leaderboard <input type="text" maxlength="20" autocomplete="nickname" data-name> </label><button class="sp-btn small" type="button" data-act="save-name">Save time</button><button class="sp-link" type="button" data-act="skip-name">Not now</button>`;
      return;
    }
    v.textContent = "Checking your time for the leaderboard…";
    try {
      const out = await api("/api/sprint/finish", { id: R.online.id, strokes: R.strokes, name, pid, jersey: look.jersey }, 8000);
      R.verified = out;
      const bits = [];
      if (out.rank) bits.push(`#${out.rank} on ${R.route.name} all time`);
      if (out.weekRank) bits.push(`#${out.weekRank} this week`);
      v.textContent = `Verified ${fmtTime(out.time)}${bits.length ? ` · ${bits.join(" · ")}` : ""}${out.challengeResult ? ` · ${out.challengeResult}` : ""}`;
      if (out.weeklyLeader) { const s = stats(store); s.weeklyWins = Math.max(s.weeklyWins, 1); store.set("stats", s); }
    } catch (e) {
      v.textContent = e.status === 429 ? "Too many races sent in a short time. This one stays on your device." : `Couldn't save to the leaderboard (${e.message}). This time stays on your device.`;
    }
  }

  function confetti() {
    if (still) return;
    const box = document.createElement("div"); box.className = "sp-confetti"; box.setAttribute("aria-hidden", "true");
    const colors = ["#f5c518", "#f2642d", "#1e9db0", "#f7f7f2"];
    for (let i = 0; i < 36; i++) { const c = document.createElement("i"); c.style.left = `${Math.random() * 100}%`; c.style.background = colors[i % 4]; c.style.animationDelay = `${Math.random() * 0.4}s`; c.style.setProperty("--r", `${Math.random() * 720 - 360}deg`); box.append(c); }
    stage.append(box); setTimeout(() => box.remove(), 2600);
  }

  // ---------- intro ----------
  let weeklyInfo = null;
  function showIntro() {
    const route = ROUTES[settings.mode === "endurance" ? "endurance" : settings.route];
    const best = getBest(route.id, settings.assisted);
    const modeName = { quick: "Quick race", trial: "Time trial", weekly: "Weekly challenge", endurance: "Endurance", challenge: "Challenge" }[settings.mode];
    const ch = settings.mode === "challenge" && challenge;
    intro.innerHTML = `
      <div class="sp-intro-copy">
        <p class="sp-kicker">Cyblime Sprint</p>
        <h2 class="sp-title">${ch ? `${esc(challenge.name)} challenged you` : "Think you're fast?"}</h2>
        <p class="sp-lede">${ch ? `${esc(ROUTES[challenge.route].name)} in ${fmtTime(challenge.time)}. Think you can beat it?` : `Race a lap of ${esc(route.name)}. Tap or click as fast as you can to pedal.`}</p>
        <p class="sp-meta"><b>${route.miles} mi</b> virtual · ${esc(route.place)}${settings.mode !== "quick" ? ` · ${modeName}` : ""}</p>
        <button class="sp-btn sp-go" type="button" data-act="start">${ch ? "Accept challenge" : "Start race"}</button>
        <p class="sp-best">Personal best <b>${best ? fmtTime(best.time) : "--:--.---"}</b>${settings.assisted ? " · assisted" : ""}</p>
        <p class="sp-more">
          ${compact
            ? `<a href="/sprint">Routes, leaderboard and challenges</a>`
            : `<button type="button" class="sp-link" data-act="panel" data-panel="race">Mode &amp; route</button><button type="button" class="sp-link" data-act="panel" data-panel="rider">Customize rider</button><button type="button" class="sp-link" data-act="panel" data-panel="board">Leaderboard</button><button type="button" class="sp-link" data-act="panel" data-panel="weekly">Weekly challenge</button><button type="button" class="sp-link" data-act="panel" data-panel="awards">Achievements</button>`}
          <button type="button" class="sp-link" data-act="sound" aria-pressed="${audio.on}">Sound ${audio.on ? "on" : "off"}</button>
          ${!compact && document.fullscreenEnabled ? `<button type="button" class="sp-link" data-act="full">Fullscreen</button>` : ""}
        </p>
      </div>`;
    intro.hidden = false;
  }

  // ---------- panels (full page) ----------
  function openPanel(name) {
    panel.hidden = false;
    const h = {
      race: racePanel, rider: riderPanel, board: boardPanel, weekly: weeklyPanel, awards: awardsPanel, share: () => "", challenge: () => "",
    }[name];
    if (!h) return;
    panel.innerHTML = `<div class="sp-panel-head"><h2>${{ race: "Mode & route", rider: "Customize rider", board: "Leaderboard", weekly: "Weekly challenge", awards: "Achievements & records" }[name] || ""}</h2><button class="sp-link" type="button" data-act="close-panel">Close</button></div><div class="sp-panel-body">${h()}</div>`;
    if (name === "rider") paintRider();
    if (name === "board") loadBoard();
    if (name === "weekly") loadWeekly();
    if (name === "awards") panel.querySelectorAll("canvas[data-jersey]").forEach((c) => drawJerseyIcon(c.getContext("2d"), JERSEYS.find((j) => j.id === c.dataset.jersey), 48, 48));
    panel.querySelector("h2").setAttribute("tabindex", "-1");
    panel.querySelector("h2").focus();
    panel.scrollIntoView({ behavior: still ? "auto" : "smooth", block: "nearest" });
  }
  function opt(group, value, label, current, extra = "") { return `<button type="button" class="sp-chip" data-act="set" data-k="${group}" data-v="${value}" aria-pressed="${current === value}" ${extra}>${label}</button>`; }
  function racePanel() {
    const s = stats(store);
    const NEED = { bridge: 3, waterfront: 4, coney: 5, night: 6 };
    const routeOK = (id) => !NEED[id] || s.races >= NEED[id];
    return `
      <fieldset><legend>Mode</legend>
        ${opt("mode", "quick", "Quick race", settings.mode)}${opt("mode", "trial", "Time trial", settings.mode)}${opt("mode", "weekly", "Weekly challenge", settings.mode)}${opt("mode", "endurance", "Endurance (2 laps)", settings.mode)}
      </fieldset>
      <fieldset><legend>Route</legend>
        ${["prospect", "bridge", "waterfront", "coney", "night"].map((id) => opt("route", id, `${ROUTES[id].name} <small>${ROUTES[id].level}${routeOK(id) ? "" : ` · unlocks after ${NEED[id]} races`}</small>`, settings.route, routeOK(id) ? "" : "disabled")).join("")}
      </fieldset>
      <fieldset><legend>Opponents</legend>
        ${["easy", "normal", "hard", "elite"].map((d) => opt("difficulty", d, d[0].toUpperCase() + d.slice(1), settings.difficulty)).join("")}
      </fieldset>
      <fieldset><legend>Options</legend>
        <label class="sp-check"><input type="checkbox" data-act="toggle" data-k="ghost" ${settings.ghost ? "checked" : ""}> Race my best-lap ghost</label>
        <label class="sp-check"><input type="checkbox" data-act="toggle" data-k="assisted" ${settings.assisted ? "checked" : ""}> Assisted mode: hold the mouse, a finger or the space bar to pedal steadily (ranked separately)</label>
      </fieldset>
      <p class="sp-note">Distances and speeds are virtual, for the game. They aren't real rides and never go to Strava.</p>`;
  }
  function riderPanel() {
    const s = stats(store);
    return `
      <div class="sp-rider">
        <canvas class="sp-preview" width="360" height="220" aria-label="Your rider" role="img"></canvas>
        <div>
          <fieldset><legend>Jersey</legend><div class="sp-jerseys">
            ${JERSEYS.map((j) => { const ok = jerseyUnlocked(j.id, s); const [a, b] = jerseyProgress(j.id, s); return `<button type="button" class="sp-jersey" data-act="look" data-k="jersey" data-v="${j.id}" aria-pressed="${look.jersey === j.id}" ${ok ? "" : "disabled"} title="${esc(j.need)}"><canvas width="48" height="48" data-jersey="${j.id}"></canvas><span>${esc(j.name)}</span><small>${ok ? (look.jersey === j.id ? "Wearing" : "Unlocked") : `${esc(j.need)} (${Math.min(a, b)}/${b})`}</small></button>`; }).join("")}
          </div></fieldset>
          <fieldset><legend>Frame</legend>${FRAMES.map((c) => swatch("frame", c)).join("")}</fieldset>
          <fieldset><legend>Helmet</legend>${HELMETS.map((c) => swatch("helmet", c)).join("")}</fieldset>
          <fieldset><legend>Skin tone</legend>${SKINS.map((c) => swatch("skin", c)).join("")}</fieldset>
          <fieldset><legend>Wheels</legend>${WHEELS.map((w) => `<button type="button" class="sp-chip" data-act="look" data-k="wheel" data-v="${w}" aria-pressed="${look.wheel === w}">${w === "deep" ? "Deep carbon" : "Spoked"}</button>`).join("")}</fieldset>
          <label class="sp-name">Rider name for leaderboards <input type="text" maxlength="20" value="${esc(store.get("name", ""))}" data-name-setting autocomplete="nickname"></label>
          <p class="sp-note">Looks are cosmetic. They never change your speed.</p>
        </div>
      </div>`;
  }
  const swatch = (k, c) => `<button type="button" class="sp-swatch" data-act="look" data-k="${k}" data-v="${c}" aria-pressed="${look[k] === c}" aria-label="${k} colour ${c}"><span style="background:${c}"></span></button>`;
  let previewRaf = 0;
  function paintRider() {
    const c = panel.querySelector(".sp-preview");
    panel.querySelectorAll("canvas[data-jersey]").forEach((cv) => drawJerseyIcon(cv.getContext("2d"), JERSEYS.find((j) => j.id === cv.dataset.jersey), 48, 48));
    if (!c) return;
    const g = c.getContext("2d");
    cancelAnimationFrame(previewRaf);
    const frame = (now) => {
      if (!c.isConnected) return;
      const a = still ? 1 : now / 260;
      g.clearRect(0, 0, 360, 220);
      g.fillStyle = "#3a3f45"; g.fillRect(0, 186, 360, 34);
      drawRider(g, 95, 128, 1.3, { crank: a, wheel: a * 2.6, lean: 0.3, look });
      if (!still) previewRaf = requestAnimationFrame(frame);
    };
    previewRaf = requestAnimationFrame(frame);
  }
  function boardPanel() {
    return `
      <div class="sp-board-ctl">
        ${["today", "week", "month", "all"].map((p) => `<button type="button" class="sp-chip" data-act="board-period" data-v="${p}" aria-pressed="${boardQ.period === p}">${{ today: "Today", week: "This week", month: "This month", all: "All time" }[p]}</button>`).join("")}
        <label>Route <select data-board-route>${["prospect", "bridge", "waterfront", "coney", "night", "endurance"].map((id) => `<option value="${id}" ${boardQ.route === id ? "selected" : ""}>${ROUTES[id].name}</option>`).join("")}</select></label>
        <label class="sp-check"><input type="checkbox" data-board-assisted ${boardQ.assisted ? "checked" : ""}> Assisted</label>
      </div>
      <div class="sp-board" aria-live="polite"><p class="sp-note">Loading…</p></div>`;
  }
  const boardQ = { period: "week", route: "prospect", assisted: false };
  async function loadBoard() {
    const box = panel.querySelector(".sp-board");
    if (!box) return;
    try {
      const d = await api(`/api/sprint/board?route=${boardQ.route}&period=${boardQ.period}&assisted=${boardQ.assisted ? 1 : 0}&pid=${pid}`);
      box.innerHTML = renderBoard(d.rows, d.you);
      box.querySelectorAll("canvas[data-jersey]").forEach((c) => drawJerseyIcon(c.getContext("2d"), JERSEYS.find((j) => j.id === c.dataset.jersey) || JERSEYS[0], 22, 22));
    } catch { box.innerHTML = `<p class="sp-note">The leaderboard can't be reached right now. Your races still save on this device.</p>`; }
  }
  function renderBoard(rows, you) {
    if (!rows.length) return `<p class="sp-empty">No times yet. Set the pace.</p>`;
    const pod = rows.slice(0, 3);
    return `<ol class="sp-podium">${pod.map((r) => `<li class="p${r.rank}"><span class="sp-pod-rank">${ORD[r.rank]}</span><canvas width="22" height="22" data-jersey="${esc(r.jersey)}"></canvas><b>${esc(r.name)}</b><span>${fmtTime(r.time)}</span></li>`).join("")}</ol>
      <table class="sp-table"><thead><tr><th scope="col">#</th><th scope="col">Rider</th><th scope="col">Time</th><th scope="col">Avg CPS</th><th scope="col">Date</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="${r.you ? "you" : ""}"><td>${r.rank}</td><td><canvas width="22" height="22" data-jersey="${esc(r.jersey)}"></canvas> ${esc(r.name)}${r.you ? " <small>(you)</small>" : ""}</td><td>${fmtTime(r.time)}</td><td>${r.avg.toFixed(1)}</td><td>${new Date(r.at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}</td></tr>`).join("")}
      </tbody></table>${you && !rows.some((r) => r.you) ? `<p class="sp-note">Your best: #${you.rank} in ${fmtTime(you.time)}</p>` : ""}`;
  }
  function weeklyPanel() { return `<div class="sp-weekly"><p class="sp-note">Loading this week's challenge…</p></div>`; }
  async function loadWeekly() {
    const box = panel.querySelector(".sp-weekly");
    try {
      const d = await api(`/api/sprint/weekly?pid=${pid}`);
      weeklyInfo = d;
      const left = Math.max(0, d.end - Date.now());
      const dd = Math.floor(left / 864e5), hh = Math.floor((left % 864e5) / 36e5), mm = Math.floor((left % 36e5) / 6e4);
      box.innerHTML = `
        <p class="sp-kicker">This week's challenge</p>
        <h3 class="sp-week-title">${esc(ROUTES[d.route].name)} Sprint</h3>
        <p class="sp-meta">${ROUTES[d.route].miles} virtual mi · ${d.difficulty} opponents · same riders for everyone</p>
        <p class="sp-week-left">Time remaining <b>${dd} days ${hh} hours ${mm} minutes</b> <small>(resets Monday 12:00 AM New York time)</small></p>
        ${d.you ? `<p>Your best <b>${fmtTime(d.you.time)}</b> · position <b>#${d.you.rank}</b></p>` : ""}
        <button class="sp-btn" type="button" data-act="start-weekly">Enter challenge</button>
        ${d.rows.length ? renderBoard(d.rows, d.you) : `<p class="sp-empty">No times yet this week. Set the pace.</p>`}
        ${d.champions.length ? `<h4>Previous winners</h4><ul class="sp-champs">${d.champions.map((c) => `<li>Week of ${esc(c.week)}: <b>${esc(c.name)}</b> ${fmtTime(c.time)}</li>`).join("")}</ul>` : ""}`;
      box.querySelectorAll("canvas[data-jersey]").forEach((c) => drawJerseyIcon(c.getContext("2d"), JERSEYS.find((j) => j.id === c.dataset.jersey) || JERSEYS[0], 22, 22));
    } catch { box.innerHTML = `<p class="sp-note">The weekly challenge can't be reached right now. Quick races still work.</p>`; }
  }
  function awardsPanel() {
    const s = stats(store);
    const bests = ["prospect", "bridge", "waterfront", "coney", "night", "endurance"].map((id) => { const b = getBest(id, false); return `<li>${ROUTES[id].name}: <b>${b ? fmtTime(b.time) : "no time yet"}</b></li>`; }).join("");
    return `
      <dl class="sp-stats wide">
        <div><dt>Races</dt><dd>${s.races}</dd></div><div><dt>Wins</dt><dd>${s.wins}</dd></div><div><dt>Podiums</dt><dd>${s.podiums}</dd></div>
        <div><dt>Best win streak</dt><dd>${s.bestStreak}</dd></div><div><dt>Peak CPS</dt><dd>${s.peak}</dd></div><div><dt>Average CPS</dt><dd>${s.races ? (s.avgSum / s.races).toFixed(1) : "0"}</dd></div>
        <div><dt>Total clicks</dt><dd>${s.clicks.toLocaleString()}</dd></div><div><dt>Virtual miles</dt><dd>${s.miles.toFixed(1)}</dd></div>
      </dl>
      <h3>Fastest times</h3><ul class="sp-bests">${bests}</ul>
      <h3>Achievements</h3>
      <ul class="sp-awards">${ACHIEVEMENTS.map((a) => { const done = a.test(s); const [x, y] = a.goal(s); return `<li class="${done ? "done" : ""}"><span class="sp-badge" aria-hidden="true">${done ? "★" : "☆"}</span><span><b>${a.name}</b> ${a.text}<small>${done ? `Earned ${new Date(s.unlockedAt[a.id] || Date.now()).toLocaleDateString()}` : `${Math.min(x, y)} / ${y}`}</small></span></li>`; }).join("")}</ul>
      <p class="sp-note">Records are saved in this browser${store.saved() ? "" : " (storage is off, so they'll reset when you leave)"}.</p>`;
  }

  // ---------- challenge + share ----------
  async function makeChallenge() {
    const R = race;
    const box = results.querySelector(".sp-unlocks");
    if (!R.online || !R.verified) { box.insertAdjacentHTML("afterbegin", `<p class="sp-note">Challenge links need a saved leaderboard time. ${R.online ? "Add your rider name first." : "The leaderboard couldn't be reached for this race."}</p>`); return; }
    try {
      const d = R.challengeCode ? { code: R.challengeCode } : await api("/api/sprint/challenge", { id: R.online.id, pid });
      R.challengeCode = d.code;
      const url = `${location.origin}/sprint/challenge/${d.code}`;
      const text = `${store.get("name", "A rider")} finished ${R.route.name} in ${R.me.finish.toFixed(3)} seconds. Can you beat it?`;
      box.innerHTML = `<div class="sp-share-box"><p><b>Your challenge link</b></p><input readonly value="${esc(url)}" aria-label="Challenge link"><div class="sp-actions"><button class="sp-btn small" type="button" data-act="copy" data-v="${esc(url)}">Copy link</button>${navigator.share ? `<button class="sp-btn small ghost" type="button" data-act="native-share" data-v="${esc(url)}" data-t="${esc(text)}">Share</button>` : ""}<a class="sp-btn small ghost" href="https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}" rel="noopener" target="_blank">WhatsApp</a></div><p class="sp-note">The link shows your rider name, route and time, and replays your strokes. Nothing else.</p></div>`;
    } catch (e) { box.insertAdjacentHTML("afterbegin", `<p class="sp-note">Couldn't make a challenge link (${esc(e.message)}).</p>`); }
  }
  function shareResult() {
    const R = race;
    const box = results.querySelector(".sp-unlocks");
    box.innerHTML = `<div class="sp-share-box"><p><b>Result card</b></p><div class="sp-sizes">${CARD_SIZES.map((s, i) => `<button class="sp-chip" type="button" data-act="card-size" data-v="${i}" aria-pressed="${i === 0}">${s.label}</button>`).join("")}</div><img class="sp-card-img" alt="Your race result card"><div class="sp-actions"><a class="sp-btn small" data-card-dl download="cyblime-sprint.png" href="#">Download PNG</a>${navigator.share ? `<button class="sp-btn small ghost" type="button" data-act="card-share">Share image</button>` : ""}</div></div>`;
    renderCard(0);
  }
  async function renderCard(i) {
    const R = race;
    const img = results.querySelector(".sp-card-img"), dl = results.querySelector("[data-card-dl]");
    const blob = await makeCard(CARD_SIZES[i], { route: R.route, routeId: R.route.id, time: R.me.finish, place: R.opps.length ? R.place : null, field: R.opps.length + 1, avg: R.result.stats.avg, look, name: store.get("name", ""), url: location.host + (R.challengeCode ? `/sprint/challenge/${R.challengeCode}` : "/sprint"), link: location.origin + (R.challengeCode ? `/sprint/challenge/${R.challengeCode}` : "/sprint") });
    if (!blob) return;
    if (img.dataset.url) URL.revokeObjectURL(img.dataset.url);
    const url = URL.createObjectURL(blob);
    img.src = url; img.dataset.url = url; dl.href = url;
    R.cardBlob = blob;
  }

  // ---------- events ----------
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-act]");
    if (!b || !root.contains(b)) return;
    const act = b.dataset.act;
    if (act !== "toggle") audio.ui();
    switch (act) {
      case "start": return start({ mode: settings.mode === "challenge" && !challenge ? "quick" : settings.mode });
      case "again": return start({ quick: true, mode: race.opts.mode, route: race.opts.route, difficulty: race.opts.difficulty, assisted: race.opts.assisted });
      case "pause": return pause();
      case "resume": return resume();
      case "quit": return quit();
      case "sound": { const on = audio.toggle(); b.textContent = `Sound ${on ? "on" : "off"}`; b.setAttribute("aria-pressed", String(on)); return; }
      case "full": try { if (document.fullscreenElement) await document.exitFullscreen(); else await root.requestFullscreen(); } catch {} return;
      case "panel": return openPanel(b.dataset.panel);
      case "close-panel": panel.hidden = true; return stage.querySelector("[data-act=start]")?.focus();
      case "board": if (compact) return; openPanel("board"); return;
      case "set": {
        settings[b.dataset.k] = b.dataset.v; store.set("settings", settings);
        b.parentElement.querySelectorAll("[data-act=set]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        if (state === "idle") showIntro();
        return;
      }
      case "look": {
        look[b.dataset.k] = b.dataset.v; store.set("look", look);
        b.closest("fieldset").querySelectorAll("[data-act=look]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
        if (b.dataset.k === "jersey") b.closest(".sp-jerseys").querySelectorAll("small").forEach((s, k) => { if (JERSEYS[k].id === look.jersey) s.textContent = "Wearing"; else if (s.textContent === "Wearing") s.textContent = "Unlocked"; });
        if (state === "idle") draw(performance.now());
        return;
      }
      case "board-period": boardQ.period = b.dataset.v; panel.querySelectorAll("[data-act=board-period]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); return loadBoard();
      case "start-weekly": settings.mode = "weekly"; store.set("settings", settings); return start({ mode: "weekly" });
      case "save-name": {
        const inp = results.querySelector("[data-name]");
        const v = (inp.value || "").trim();
        if (!v) { inp.focus(); return; }
        store.set("name", v.slice(0, 20));
        return submit(race);
      }
      case "skip-name": results.querySelector("[data-verify]").textContent = "Saved on this device only."; return;
      case "challenge-make": return makeChallenge();
      case "share": return shareResult();
      case "card-size": results.querySelectorAll("[data-act=card-size]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); return renderCard(+b.dataset.v);
      case "card-share": try { await navigator.share({ files: [new File([race.cardBlob], "cyblime-sprint.png", { type: "image/png" })], title: "Cyblime Sprint" }); } catch {} return;
      case "copy": try { await navigator.clipboard.writeText(b.dataset.v); b.textContent = "Copied"; } catch { b.closest(".sp-share-box").querySelector("input").select(); } return;
      case "native-share": try { await navigator.share({ title: "Cyblime Sprint challenge", text: b.dataset.t, url: b.dataset.v }); } catch {} return;
    }
  });
  root.addEventListener("change", (e) => {
    const t = e.target;
    if (t.matches("[data-act=toggle]")) { settings[t.dataset.k] = t.checked; store.set("settings", settings); if (state === "idle") showIntro(); }
    if (t.matches("[data-board-route]")) { boardQ.route = t.value; loadBoard(); }
    if (t.matches("[data-board-assisted]")) { boardQ.assisted = t.checked; loadBoard(); }
    if (t.matches("[data-name-setting]")) store.set("name", t.value.trim().slice(0, 20));
  });

  // pedalling input: one press = one stroke; ignore auto-repeat; only inside the race area
  stage.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, a, input, select, label")) return;
    if (state !== "racing" && state !== "countdown") return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    if (settings.assisted && race) { race.hold = true; race.holdNext = race.step; }
    stroke();
  });
  const release = () => { if (race) race.hold = false; };
  stage.addEventListener("pointerup", release);
  stage.addEventListener("pointercancel", release);
  stage.addEventListener("pointerleave", release);
  stage.addEventListener("contextmenu", (e) => { if (state === "racing") e.preventDefault(); });
  const keyTarget = compact ? stage : document;
  keyTarget.addEventListener("keydown", (e) => {
    if (state !== "racing" && state !== "countdown") {
      if (e.key === "Escape" && !panel.hidden) { panel.hidden = true; }
      return;
    }
    if (!compact && e.target.closest && e.target.closest("input, select, textarea")) return;
    const k = e.key.toLowerCase();
    if (k === "escape" || k === "p") { e.preventDefault(); return pause(); }
    if (k !== " " && k !== "a" && k !== "d" && k !== "enter") return;
    e.preventDefault();
    if (e.repeat) return;
    if (k === "a" || k === "d") { if (race.lastAD === k) return; race.lastAD = k; }
    if (settings.assisted && race && (k === " " || k === "enter")) { race.hold = true; race.holdNext = race.step; }
    stroke();
  });
  keyTarget.addEventListener("keyup", (e) => { if (e.key === " " || e.key === "Enter") release(); });

  // challenge links: /sprint/challenge/CODE
  const m = /^\/sprint\/challenge\/([A-Za-z0-9]{6,12})\/?$/.exec(location.pathname);
  if (m && !compact) {
    api(`/api/sprint/challenge/${m[1]}`).then((d) => {
      challenge = d; settings.mode = "challenge"; showIntro();
    }).catch((e) => {
      intro.querySelector(".sp-lede").textContent = e.status === 404 ? "That challenge link has expired or doesn't exist. Try a quick race instead." : "Couldn't load that challenge. Try a quick race instead.";
      settings.mode = "quick";
    });
  }
  if (!compact) api(`/api/sprint/weekly?pid=${pid}`).then((d) => { weeklyInfo = d; }).catch(() => {});

  setState("idle");
  showIntro();
  const pathPanel = { "/sprint/leaderboard": "board", "/sprint/achievements": "awards" }[location.pathname.replace(/\/$/, "")];
  if (!compact && pathPanel) openPanel(pathPanel);
  const fromHash = () => { const p = { "#leaderboard": "board", "#rider": "rider", "#weekly": "weekly", "#achievements": "awards", "#routes": "race" }[location.hash]; if (p && state !== "racing" && state !== "countdown") openPanel(p); };
  if (!compact) { if (!pathPanel) fromHash(); addEventListener("hashchange", fromHash); }
  resize();
  kick();
  return { start };
}

const OPP_LOOKS = [
  { jersey: "red", frame: "#23262a", helmet: "#23262a", skin: "#dba47c", wheel: "deep", jerseyColor: "#c8302c" },
  { jersey: "water", frame: "#f5c518", helmet: "#f7f7f2", skin: "#6b4127", wheel: "spoked", jerseyColor: "#1d4f91" },
  { jersey: "green", frame: "#f7f7f2", helmet: "#2f6e45", skin: "#f1c7a5", wheel: "spoked", jerseyColor: "#2f6e45" },
];

document.querySelectorAll("[data-sprint]").forEach((el) => {
  try { mountSprint(el); } catch (err) { el.innerHTML = `<p class="sp-error">The race couldn't load (${String(err.message).replace(/[<>&]/g, "")}). The rest of the site still works.</p>`; console.error(err); }
});
