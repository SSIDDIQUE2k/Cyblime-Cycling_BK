// Cyblime Sprint sound: small synthesized effects, no audio files. Starts only after a tap.
export function createAudio(store) {
  let ctx = null, master = null, wind = null, windGain = null, crowd = null, crowdGain = null, noiseBuf = null;
  let on = store.get("sound", true) !== false;
  let lastTick = 0;

  function init() {
    if (ctx || !on) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = 0.35; master.connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      // wind: looping low-passed noise, louder with speed
      wind = ctx.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500;
      windGain = ctx.createGain(); windGain.gain.value = 0;
      wind.connect(lp).connect(windGain).connect(master); wind.start();
      // crowd: band-passed noise for the finish straight
      crowd = ctx.createBufferSource(); crowd.buffer = noiseBuf; crowd.loop = true; crowd.playbackRate.value = 0.7;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 900; bp.Q.value = 0.6;
      crowdGain = ctx.createGain(); crowdGain.gain.value = 0;
      crowd.connect(bp).connect(crowdGain).connect(master); crowd.start();
    } catch { ctx = null; }
  }
  const ready = () => { if (!on) return false; init(); if (ctx && ctx.state === "suspended") ctx.resume().catch(() => {}); return !!ctx; };

  function tone(freq, dur, type = "sine", vol = 0.4, when = 0, slide = 0) {
    if (!ready()) return;
    const t = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(freq * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function click(vol = 0.25, freq = 2400, dur = 0.03) {
    if (!ready()) return;
    const t = ctx.currentTime;
    const s = ctx.createBufferSource(); s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = "bandpass"; f.frequency.value = freq; f.Q.value = 3;
    const g = ctx.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(master); s.start(t, Math.random()); s.stop(t + dur + 0.02);
  }

  return {
    get on() { return on; },
    toggle() { on = !on; store.set("sound", on); if (!on && ctx) { windGain.gain.value = 0; crowdGain.gain.value = 0; } else ready(); return on; },
    unlock: ready,
    countdown(n) { tone(n ? 520 : 880, n ? 0.18 : 0.5, "square", 0.18); },
    stroke() { click(0.16, 1800 + Math.random() * 600, 0.025); },
    freewheel(speed, now) {
      if (!on || !ctx || speed < 8) return;
      const gap = 1000 / Math.min(26, speed / 4);
      if (now - lastTick > gap) { lastTick = now; click(0.05, 5200, 0.012); }
    },
    shift() { click(0.25, 700, 0.06); },
    speed(v, finale) {
      if (!ctx || !on) return;
      const t = ctx.currentTime;
      windGain.gain.setTargetAtTime(Math.min(0.22, v / 600), t, 0.15);
      crowdGain.gain.setTargetAtTime(finale ? 0.12 : 0, t, 0.4);
    },
    stop() { if (ctx) { const t = ctx.currentTime; windGain.gain.setTargetAtTime(0, t, 0.3); crowdGain.gain.setTargetAtTime(0, t, 0.8); } },
    finish(first) { tone(1318, 0.9, "sine", 0.22); tone(1976, 0.7, "sine", 0.12, 0.02); if (first) { tone(1568, 0.5, "triangle", 0.14, 0.18); tone(2093, 0.8, "triangle", 0.12, 0.32); } },
    best() { [880, 1108, 1318, 1760].forEach((f, i) => tone(f, 0.3, "triangle", 0.14, i * 0.09)); },
    unlocked() { tone(660, 0.2, "sine", 0.15); tone(990, 0.35, "sine", 0.15, 0.12); },
    ui() { click(0.08, 3000, 0.02); },
  };
}
