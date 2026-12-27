// Cyblime Sprint result cards: PNG images in four social sizes.
import { drawRider } from "./rider.js";
import { layout, drawBackdrop, drawForeground } from "./scene.js";
import qrcode from "./vendor/qrcode.js";

export const CARD_SIZES = [
  { label: "Square 1080×1080", w: 1080, h: 1080 },
  { label: "Story 1080×1920", w: 1080, h: 1920 },
  { label: "Portrait 1080×1350", w: 1080, h: 1350 },
  { label: "Landscape 1200×630", w: 1200, h: 630 },
];

const fmt = (s) => { const m = Math.floor(s / 60), r = s - m * 60; return m ? `${m}:${r < 10 ? "0" : ""}${r.toFixed(3)}` : r.toFixed(3); };
const ORD = ["", "1ST", "2ND", "3RD", "4TH"];

let logo = null;
function loadLogo() {
  if (logo) return logo;
  logo = new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = "/img/logo.png"; });
  return logo;
}

export async function makeCard(size, r) {
  const { w, h } = size;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  try { await document.fonts.ready; } catch {}
  const wide = w / h > 1.3;
  // scenery band with the finish arch
  const sceneH = wide ? h : Math.round(h * 0.46);
  const sceneW = wide ? Math.round(w * 0.55) : w;
  const sceneX = wide ? w - sceneW : 0, sceneY = wide ? 0 : h - sceneH;
  g.save();
  g.translate(sceneX, sceneY);
  g.beginPath(); g.rect(0, 0, sceneW, sceneH); g.clip();
  const L = layout(sceneW, sceneH);
  const cam = r.route.length - 8;
  drawBackdrop(g, L, r.routeId, r.route, cam, 0, true);
  const s = L.scales[3];
  drawRider(g, L.anchor - 100 * s, L.lanes[3] - 34 * s, s, { crank: 0.6, wheel: 1, lean: 0.9, look: r.look });
  drawForeground(g, L, r.routeId, r.route, cam, 0, true);
  g.restore();
  // text panel
  const px = wide ? 0 : 0, py = 0, pw = wide ? w - sceneW : w, ph = wide ? h : h - sceneH;
  g.fillStyle = "#2a2e33"; g.fillRect(px, py, pw, ph);
  g.fillStyle = "#f5c518";
  for (let y = 0; y < ph; y += 60) g.fillRect(px + pw - 18, py + y + 10, 6, 32);
  const pad = Math.round(Math.min(pw, ph) * 0.08), x = px + pad;
  const unit = Math.min(pw / 1080, ph / 700) * (wide ? 1.35 : 1);
  let y = py + pad;
  const img = await loadLogo();
  if (img) { const sz = 120 * unit; g.drawImage(img, x, y, sz, sz); }
  g.textBaseline = "top";
  const maxW = pw - pad * 2 - 24;
  const fill = g.fillText.bind(g);
  g.fillText = (t, tx, ty) => {
    const m = g.measureText(t).width, room = maxW - (tx - x);
    if (m > room) { const f = g.font; g.font = f.replace(/([\d.]+)px/, (_, n) => `${(n * room) / m}px`); fill(t, tx, ty); g.font = f; } else fill(t, tx, ty);
  };
  g.fillStyle = "#f7f7f2"; g.font = `${46 * unit}px Bungee, 'Arial Black', sans-serif`;
  g.fillText("CYBLIME SPRINT", x + 140 * unit, y + 18 * unit);
  g.fillStyle = "#c6cac3"; g.font = `600 ${30 * unit}px Archivo, Arial, sans-serif`;
  g.fillText(`${r.route.name.toUpperCase()} · ${r.route.place.toUpperCase()}`, x + 140 * unit, y + 74 * unit);
  y += 170 * unit;
  g.fillStyle = "#f5c518"; g.font = `${150 * unit}px Bungee, 'Arial Black', sans-serif`;
  g.fillText(`${fmt(r.time)}`, x, y);
  g.fillStyle = "#f7f7f2"; g.font = `${40 * unit}px Bungee, 'Arial Black', sans-serif`;
  g.fillText("SECONDS", x, y + 160 * unit);
  y += 220 * unit;
  g.font = `700 ${38 * unit}px Archivo, Arial, sans-serif`; g.fillStyle = "#f7f7f2";
  const line = [r.place ? `${ORD[r.place]} PLACE` : "TIME TRIAL", `${r.avg.toFixed(1)} AVG CPS`, `${r.route.miles} VIRTUAL MI`].join("   ");
  g.fillText(line, x, y);
  y += 80 * unit;
  g.fillStyle = "#f2642d"; g.font = `${46 * unit}px Bungee, 'Arial Black', sans-serif`;
  g.fillText("CAN YOU BEAT MY TIME?", x, y);
  y += 64 * unit;
  g.fillStyle = "#c6cac3"; g.font = `600 ${28 * unit}px Archivo, Arial, sans-serif`;
  g.fillText(`${r.name ? `${r.name} · ` : ""}Cyblime Cycling Club · ${r.url}`, x, y);
  // QR code that opens the challenge (or the game)
  if (r.link) {
    try {
      const q = qrcode(0, "M"); q.addData(r.link); q.make();
      const n = q.getModuleCount(), cell = Math.max(3, Math.floor(Math.min(190 * unit, pw * 0.26) / (n + 8))), qs = cell * (n + 8);
      const qx = px + pw - pad - qs - 18, qy = wide ? py + ph - pad - qs - 30 * unit : py + pad;
      g.fillStyle = "#ffffff"; g.fillRect(qx, qy, qs, qs);
      g.fillStyle = "#16181b";
      for (let rr = 0; rr < n; rr++) for (let cc = 0; cc < n; cc++) if (q.isDark(rr, cc)) g.fillRect(Math.round(qx) + (cc + 4) * cell, Math.round(qy) + (rr + 4) * cell, cell, cell);
      g.fillStyle = "#c6cac3"; g.font = `700 ${Math.max(14, 22 * unit)}px Archivo, Arial, sans-serif`; g.textAlign = "center";
      fill("SCAN TO RACE", qx + qs / 2, qy + qs + 10 * unit);
      g.textAlign = "left";
    } catch {}
  }
  return new Promise((res) => c.toBlob(res, "image/png"));
}
