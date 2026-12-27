(function rideGame() {
  const $ = (id) => document.getElementById(id);
  const btn = $("pedal");
  if (!btn) return;
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;

  const LAP_MI = 3.35;
  const TIME_SCALE = 20;
  const MAX_MPH = 34;
  const CLICK_MPH = 2.6;
  const HOLD_MPH_PER_S = 16;
  const DRAG = 0.99;
  const SCENE_W = 600;
  const LANDMARKS = [
    [0.12, "Long Meadow"],
    [0.3, "Bandshell"],
    [0.45, "Park Circle"],
    [0.6, "The Lake"],
    [0.72, "Boathouse"],
    [0.86, "Prospect Park Zoo"],
  ];

  const el = {
    far: $("layer-far"), near: $("layer-near"), road: $("layer-road"),
    rear: document.querySelector("#wheel-rear .spokes"), front: document.querySelector("#wheel-front .spokes"),
    crank: $("crank-arm"), legNear: $("leg-near"), legFar: $("leg-far"),
    sign: $("sign"), signText: $("sign-text"), hint: $("scene-hint"),
    speed: $("speed"), miles: $("miles"), lapNo: $("lap-no"), lapTime: $("lap-time"), best: $("best-time"),
    fill: $("loop-fill"), note: $("odo-note"), share: $("share-lap"), ride: $("odo-ride"), flag: $("flag"),
  };

  const store = {
    get() { try { localStorage.removeItem("cy_best_lap"); return Number(localStorage.getItem("cy_park_lap")) || 0; } catch { return 0; } },
    set(v) { try { localStorage.setItem("cy_park_lap", String(v)); } catch {} },
  };
  const fmt = (sec) => {
    const m = Math.floor(sec / 60);
    const s = sec - m * 60;
    return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
  };

  let mph = 0, miles = 0, laps = 0, crank = 0, wheel = 0, scroll = 0;
  let held = false, raf = 0, lastT = 0, lastKey = 0;
  let lapStart = 0, lastLap = 0, best = store.get(), lastInput = 0;
  let nextMark = 0, signX = 470;
  if (best) el.best.textContent = fmt(best);

  const HIP = [238, 194], BB = [252, 270], THIGH = 46, SHIN = 46, CRANK_LEN = 16;
  function leg(angle) {
    const fx = BB[0] + CRANK_LEN * Math.cos(angle), fy = BB[1] + CRANK_LEN * Math.sin(angle);
    const dx = fx - HIP[0], dy = fy - HIP[1];
    const d = Math.min(Math.hypot(dx, dy), THIGH + SHIN - 0.5);
    const a = Math.atan2(dy, dx);
    const b = Math.acos((THIGH * THIGH + d * d - SHIN * SHIN) / (2 * THIGH * d));
    const kx = HIP[0] + THIGH * Math.cos(a - b), ky = HIP[1] + THIGH * Math.sin(a - b);
    return `M${HIP[0]} ${HIP[1]} L${kx.toFixed(1)} ${ky.toFixed(1)} L${fx.toFixed(1)} ${fy.toFixed(1)} l9 1`;
  }

  function drawBike() {
    const r = (crank * Math.PI) / 180;
    el.crank.setAttribute("d", `M${(-CRANK_LEN * Math.cos(r)).toFixed(1)} ${(-CRANK_LEN * Math.sin(r)).toFixed(1)} L${(CRANK_LEN * Math.cos(r)).toFixed(1)} ${(CRANK_LEN * Math.sin(r)).toFixed(1)}`);
    el.legNear.setAttribute("d", leg(r));
    el.legFar.setAttribute("d", leg(r + Math.PI));
    el.rear.setAttribute("transform", `rotate(${wheel % 360})`);
    el.front.setAttribute("transform", `rotate(${wheel % 360})`);
  }

  function drawScene() {
    el.far.setAttribute("transform", `translate(${-((scroll * 0.18) % SCENE_W)} 0)`);
    el.near.setAttribute("transform", `translate(${-((scroll * 0.55) % SCENE_W)} 0)`);
    el.road.setAttribute("transform", `translate(${-(scroll % 52)} 0)`);
    el.sign.setAttribute("transform", `translate(${signX} 0)`);
  }

  function drawHud() {
    el.speed.textContent = String(Math.round(mph));
    el.miles.textContent = miles.toFixed(2);
    el.fill.style.width = `${(((miles % LAP_MI) / LAP_MI) * 100).toFixed(1)}%`;
    if (lapStart) el.lapTime.textContent = fmt((performance.now() - lapStart) / 1000);
  }

  function showSign(name) {
    el.signText.textContent = name;
    signX = SCENE_W + 90;
  }

  function finishLap() {
    lastLap = (performance.now() - lapStart) / 1000;
    const pb = !best || lastLap < best;
    if (pb) { best = lastLap; store.set(best); el.best.textContent = fmt(best); }
    el.lapTime.textContent = fmt(lastLap);
    lapStart = performance.now();
    el.lapNo.textContent = String(laps + 1);
    el.share.hidden = false;
    const next = $("next-ride");
    if (next) el.ride.href = next.href;
    el.ride.hidden = false;
    el.note.textContent = pb
      ? `New best lap: ${fmt(lastLap)}. The real loop is 3.35 miles. Come ride it with us`
      : `Lap ${laps} in ${fmt(lastLap)}. Your best is ${fmt(best)}`;
    showSign("Grand Army Plaza");
    nextMark = 0;
    if (!still) { el.flag.classList.remove("go"); void el.flag.offsetWidth; el.flag.classList.add("go"); }
  }

  function travel(dMiles) {
    if (dMiles <= 0) return;
    if (!lapStart) lapStart = performance.now();
    miles += dMiles;
    const done = Math.floor(miles / LAP_MI);
    if (done > laps) { laps = done; finishLap(); return; }
    const frac = (miles % LAP_MI) / LAP_MI;
    while (nextMark < LANDMARKS.length && frac >= LANDMARKS[nextMark][0]) {
      const name = LANDMARKS[nextMark][1];
      showSign(name);
      if (laps === 0) el.note.textContent = `Passing ${name === "Prospect Park Zoo" ? "the zoo" : name}`;
      nextMark++;
    }
  }

  function frame(t) {
    const dt = lastT ? Math.min(0.05, (t - lastT) / 1000) : 1 / 60;
    lastT = t;
    if (held) mph = Math.min(MAX_MPH, mph + HOLD_MPH_PER_S * dt);
    mph *= Math.pow(DRAG, dt * 60);
    if (mph < 0.3 && !held) mph = 0;
    const px = mph * dt * 26;
    scroll += px;
    if (signX > -400) signX -= px;
    crank = (crank + mph * dt * 22) % 360;
    wheel += mph * dt * 40;
    travel((mph / 3600) * dt * TIME_SCALE);
    drawBike(); drawScene(); drawHud();
    if (mph > 0 || held) raf = requestAnimationFrame(frame);
    else { raf = 0; lastT = 0; }
  }
  const run = () => { if (!raf) { lastT = 0; raf = requestAnimationFrame(frame); } };

  function stroke() {
    lastInput = performance.now();
    if (el.hint) { el.hint.remove(); el.hint = null; }
    if (still) {
      crank = (crank + 90) % 360;
      wheel += 30;
      mph = Math.max(mph, 14);
      travel(0.06);
      drawBike(); drawHud();
      return;
    }
    mph = Math.min(MAX_MPH, mph + CLICK_MPH);
    run();
  }

  btn.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    stroke();
  });
  btn.addEventListener("click", (e) => { if (e.detail === 0 && performance.now() - lastKey > 600) stroke(); });
  btn.addEventListener("keydown", (e) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    lastKey = performance.now();
    if (e.repeat) return;
    if (still) { stroke(); return; }
    held = true;
    stroke();
  });
  btn.addEventListener("keyup", (e) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    lastKey = performance.now();
    held = false;
  });
  btn.addEventListener("blur", () => { held = false; });

  setInterval(() => {
    if (lapStart && !held && mph === 0 && performance.now() - lastInput > 8000) {
      lapStart = 0;
      el.lapTime.textContent = "0:00.0";
    }
    if (lapStart && still) el.lapTime.textContent = fmt((performance.now() - lapStart) / 1000);
  }, 200);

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

  drawBike();
  drawScene();
})();
