// Cyblime Sprint: articulated road cyclist drawn on canvas.
// Local units: rear axle at (0,0), front axle at (100,0), ground at y = 34.

export const JERSEYS = [
  { id: "original", name: "Cyblime Original", base: "#1e9db0", trim: "#f2642d", accent: "#f5c518", pattern: "band", need: "Unlocked from the start" },
  { id: "black", name: "Brooklyn Black", base: "#23262a", trim: "#f5c518", accent: "#f7f7f2", pattern: "pinstripe", need: "Finish 5 races" },
  { id: "green", name: "Prospect Green", base: "#2f6e45", trim: "#f7f7f2", accent: "#a5d36a", pattern: "chevron", need: "Win 3 Prospect Park races" },
  { id: "sunset", name: "Sunset Orange", base: "#f2642d", trim: "#5a2a6e", accent: "#f5c518", pattern: "fade", need: "Finish 10 races" },
  { id: "water", name: "Waterfront Blue", base: "#1d4f91", trim: "#7fd0e0", accent: "#f7f7f2", pattern: "waves", need: "Finish the Brooklyn Waterfront route" },
  { id: "night", name: "Night Rider", base: "#141a2b", trim: "#7b8cff", accent: "#f5c518", pattern: "split", need: "Finish the Night Ride" },
  { id: "red", name: "Sprint Red", base: "#c8302c", trim: "#f7f7f2", accent: "#23262a", pattern: "hoops", need: "Hit a peak of 10 strokes per second" },
  { id: "gold", name: "Champion Gold", base: "#e0b11c", trim: "#23262a", accent: "#f7f7f2", pattern: "sash", need: "Win 25 races" },
  { id: "weekly", name: "Weekly Winner", base: "#f7f7f2", trim: "#1e9db0", accent: "#f2642d", pattern: "podium", need: "Top a weekly challenge" },
  { id: "elite", name: "Cyblime Elite", base: "#2a2e33", trim: "#1e9db0", accent: "#f2642d", pattern: "elite", need: "Win on every route" },
];
export const FRAMES = ["#f7f7f2", "#23262a", "#f2642d", "#1e9db0", "#f5c518", "#c8302c"];
export const HELMETS = ["#f7f7f2", "#23262a", "#1e9db0", "#f2642d", "#f5c518"];
export const SKINS = ["#f1c7a5", "#dba47c", "#c68a5e", "#9a633d", "#6b4127", "#4a2c1b"];
export const WHEELS = ["spoked", "deep"];

const BB = [38, 6], RW = [0, 0], FW = [100, 0], R = 34, CRANK = 15;

function ik(a, b, l1, l2, flip) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  let d = Math.hypot(dx, dy);
  const max = l1 + l2 - 0.01;
  let bx = b[0], by = b[1];
  if (d > max) { bx = a[0] + (dx / d) * max; by = a[1] + (dy / d) * max; d = max; }
  const ang = Math.atan2(by - a[1], bx - a[0]);
  const c = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
  const k = ang + (flip ? c : -c);
  return [[a[0] + l1 * Math.cos(k), a[1] + l1 * Math.sin(k)], [bx, by]];
}

function limb(ctx, a, j, b, w1, w2, color) {
  ctx.strokeStyle = color; ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.lineWidth = w1; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(j[0], j[1]); ctx.stroke();
  ctx.lineWidth = w2; ctx.beginPath(); ctx.moveTo(j[0], j[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
}

function wheel(ctx, c, angle, kind, frame, ghost) {
  ctx.save();
  ctx.translate(c[0], c[1]);
  ctx.lineWidth = 5.5; ctx.strokeStyle = "#16181b";
  ctx.beginPath(); ctx.arc(0, 0, R - 2.5, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = 1.2; ctx.strokeStyle = ghost ? "#cfd3cc" : "#3a3f45";
  ctx.beginPath(); ctx.arc(0, 0, R - 0.5, 0, Math.PI * 2); ctx.stroke();
  if (kind === "deep") {
    ctx.lineWidth = 8; ctx.strokeStyle = "#2a2e33";
    ctx.beginPath(); ctx.arc(0, 0, R - 9, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 2; ctx.strokeStyle = frame;
    ctx.beginPath(); ctx.arc(0, 0, R - 9, angle, angle + 1.1); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, 0, R - 9, angle + Math.PI, angle + Math.PI + 1.1); ctx.stroke();
    ctx.lineWidth = 0.8; ctx.strokeStyle = "#b9bdb6";
    for (let i = 0; i < 12; i++) { const a = angle + (i * Math.PI) / 6; ctx.beginPath(); ctx.moveTo(Math.cos(a) * 3, Math.sin(a) * 3); ctx.lineTo(Math.cos(a) * (R - 13), Math.sin(a) * (R - 13)); ctx.stroke(); }
  } else {
    ctx.lineWidth = 1.6; ctx.strokeStyle = "#c4c8c1";
    ctx.beginPath(); ctx.arc(0, 0, R - 6, 0, Math.PI * 2); ctx.stroke();
    ctx.lineWidth = 0.7; ctx.strokeStyle = "#d9dcd5";
    for (let i = 0; i < 16; i++) {
      const a = angle + (i * Math.PI) / 8, off = i % 2 ? 0.5 : -0.5;
      ctx.beginPath(); ctx.moveTo(Math.cos(a + off) * 3.5, Math.sin(a + off) * 3.5); ctx.lineTo(Math.cos(a) * (R - 6.5), Math.sin(a) * (R - 6.5)); ctx.stroke();
    }
  }
  ctx.fillStyle = "#8d928b"; ctx.beginPath(); ctx.arc(0, 0, 3.6, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

function jerseyFill(ctx, j, box) {
  const [x0, y0, x1, y1] = box;
  ctx.fillStyle = j.base; ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
  const w = x1 - x0, h = y1 - y0;
  switch (j.pattern) {
    case "band": ctx.fillStyle = j.trim; ctx.fillRect(x0, y0 + h * 0.38, w, h * 0.2); ctx.fillStyle = j.accent; ctx.fillRect(x0, y0 + h * 0.6, w, h * 0.05); break;
    case "pinstripe": ctx.fillStyle = j.trim; for (let x = x0; x < x1; x += 7) ctx.fillRect(x, y0, 1.4, h); ctx.fillStyle = j.accent; ctx.fillRect(x0, y0 + h * 0.45, w, h * 0.06); break;
    case "chevron": ctx.strokeStyle = j.trim; ctx.lineWidth = 4; for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(x0, y0 + h * (0.25 + k * 0.18)); ctx.lineTo(x0 + w / 2, y0 + h * (0.4 + k * 0.18)); ctx.lineTo(x1, y0 + h * (0.25 + k * 0.18)); ctx.stroke(); } break;
    case "fade": { const g = ctx.createLinearGradient(0, y0, 0, y1); g.addColorStop(0, j.accent); g.addColorStop(0.55, j.base); g.addColorStop(1, j.trim); ctx.fillStyle = g; ctx.fillRect(x0, y0, w, h); break; }
    case "waves": ctx.strokeStyle = j.trim; ctx.lineWidth = 2.5; for (let k = 0; k < 4; k++) { ctx.beginPath(); for (let x = x0; x <= x1; x += 4) ctx.lineTo(x, y0 + h * (0.2 + k * 0.2) + Math.sin(x / 5) * 2); ctx.stroke(); } break;
    case "split": ctx.fillStyle = j.trim; ctx.beginPath(); ctx.moveTo(x0, y1); ctx.lineTo(x1, y0); ctx.lineTo(x1, y1); ctx.fill(); ctx.fillStyle = j.accent; ctx.fillRect(x0, y0 + h * 0.48, w, 2); break;
    case "hoops": ctx.fillStyle = j.trim; for (let k = 0; k < 4; k++) ctx.fillRect(x0, y0 + h * (0.12 + k * 0.24), w, h * 0.08); break;
    case "sash": ctx.strokeStyle = j.trim; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); ctx.strokeStyle = j.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(x0 + 6, y0); ctx.lineTo(x1 + 6, y1); ctx.stroke(); break;
    case "podium": ctx.fillStyle = j.trim; ctx.fillRect(x0, y0 + h * 0.55, w, h * 0.45); ctx.fillStyle = j.accent; ctx.fillRect(x0 + w * 0.35, y0 + h * 0.4, w * 0.3, h * 0.15); break;
    case "elite": ctx.fillStyle = j.trim; ctx.fillRect(x0, y0, w * 0.5, h); ctx.fillStyle = j.accent; ctx.fillRect(x0 + w * 0.48, y0, w * 0.06, h); break;
  }
}

/**
 * opts: crank (radians), wheel (radians), lean 0..1, look {jersey, frame, helmet, skin, wheel},
 *       ghost (bool), bob (px), label (string above head), labelColor
 */
export function drawRider(ctx, x, y, scale, o) {
  const look = o.look || {};
  const j = JERSEYS.find((k) => k.id === look.jersey) || JERSEYS[0];
  const frame = look.frame || "#f7f7f2", helmet = look.helmet || "#f7f7f2", skin = look.skin || "#c68a5e";
  const lean = Math.max(0, Math.min(1, o.lean || 0));
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (o.ghost) ctx.globalAlpha = 0.34;

  // ground shadow
  if (!o.ghost) {
    ctx.fillStyle = "rgba(10,12,14,.28)";
    ctx.beginPath(); ctx.ellipse(50, 35, 70, 5, 0, 0, Math.PI * 2); ctx.fill();
  }
  ctx.translate(0, o.bob || 0);

  const hip = [33 + lean * 2, -57];
  const shoulder = [76 + lean * 6, -80 + lean * 10];
  const head = [shoulder[0] + 12, shoulder[1] - 11];
  const hands = lean > 0.6 ? [101, -36] : [103, -47];

  const pa = o.crank || 0;
  const pedNear = [BB[0] + CRANK * Math.cos(pa), BB[1] + CRANK * Math.sin(pa)];
  const pedFar = [BB[0] - CRANK * Math.cos(pa), BB[1] - CRANK * Math.sin(pa)];

  // far leg (shaded)
  const farLeg = ik(hip, [pedFar[0] - 3, pedFar[1] - 3], 39, 40, false);
  limb(ctx, hip, farLeg[0], farLeg[1], 11, 8.5, o.ghost ? "#9aa" : shade(skin, -0.25));
  ctx.fillStyle = "#1b1d20"; roundShoe(ctx, farLeg[1], pa + Math.PI);
  // far arm
  const farArm = ik([shoulder[0] - 3, shoulder[1] + 1], [hands[0] - 4, hands[1] + 1], 23, 23, true);
  limb(ctx, [shoulder[0] - 3, shoulder[1] + 1], farArm[0], farArm[1], 7, 6, shade(skin, -0.25));

  wheel(ctx, RW, o.wheel || 0, look.wheel, frame, o.ghost);
  wheel(ctx, FW, o.wheel || 0, look.wheel, frame, o.ghost);

  // drivetrain
  ctx.strokeStyle = "#5b6168"; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.moveTo(BB[0], BB[1] - 9); ctx.lineTo(RW[0], RW[1] - 4.5); ctx.moveTo(BB[0], BB[1] + 9); ctx.lineTo(RW[0], RW[1] + 4.5); ctx.stroke();
  ctx.fillStyle = "#3a3f45"; ctx.beginPath(); ctx.arc(RW[0], RW[1], 5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#8d928b"; ctx.lineWidth = 2.4; ctx.beginPath(); ctx.arc(BB[0], BB[1], 9, 0, Math.PI * 2); ctx.stroke();

  // frame
  ctx.strokeStyle = frame; ctx.lineCap = "round"; ctx.lineJoin = "round";
  const seatTop = [29, -43], headTop = [88, -45], headBot = [91, -31];
  ctx.lineWidth = 5.2;
  ctx.beginPath();
  ctx.moveTo(RW[0], RW[1]); ctx.lineTo(BB[0], BB[1]); ctx.lineTo(seatTop[0], seatTop[1]); ctx.closePath();
  ctx.moveTo(seatTop[0], seatTop[1]); ctx.lineTo(headTop[0], headTop[1]);
  ctx.moveTo(BB[0], BB[1]); ctx.lineTo(headBot[0], headBot[1]);
  ctx.stroke();
  ctx.lineWidth = 6.5; ctx.beginPath(); ctx.moveTo(headTop[0], headTop[1]); ctx.lineTo(headBot[0], headBot[1]); ctx.stroke();
  ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(headBot[0], headBot[1]); ctx.quadraticCurveTo(95, -12, FW[0], FW[1]); ctx.stroke();
  // seatpost, saddle, stem and drop bars
  ctx.strokeStyle = "#2a2e33"; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(seatTop[0], seatTop[1]); ctx.lineTo(27, -51); ctx.stroke();
  ctx.fillStyle = "#16181b"; ctx.beginPath(); ctx.moveTo(18, -53); ctx.quadraticCurveTo(28, -57, 40, -53); ctx.lineTo(39, -50); ctx.quadraticCurveTo(28, -52, 19, -50); ctx.fill();
  ctx.lineWidth = 3.2; ctx.beginPath(); ctx.moveTo(87, -48); ctx.lineTo(97, -50); ctx.stroke();
  ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(97, -50); ctx.quadraticCurveTo(106, -50, 105, -41); ctx.quadraticCurveTo(104, -32, 97, -33); ctx.stroke();
  ctx.fillStyle = "#16181b"; ctx.beginPath(); ctx.ellipse(102, -48, 3.5, 2.4, 0.3, 0, Math.PI * 2); ctx.fill();
  // chainring + near crank
  ctx.fillStyle = "#2a2e33"; ctx.beginPath(); ctx.arc(BB[0], BB[1], 8, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#c4c8c1"; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.arc(BB[0], BB[1], 8, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "#b9bdb6"; ctx.lineWidth = 3.4; ctx.beginPath(); ctx.moveTo(BB[0], BB[1]); ctx.lineTo(pedNear[0], pedNear[1]); ctx.stroke();

  // shorts + torso
  ctx.fillStyle = "#17191c";
  ctx.beginPath(); ctx.ellipse(hip[0] + 4, hip[1] + 2, 12, 9, -0.4, 0, Math.PI * 2); ctx.fill();
  const ang = Math.atan2(shoulder[1] - hip[1], shoulder[0] - hip[0]);
  const len = Math.hypot(shoulder[0] - hip[0], shoulder[1] - hip[1]);
  ctx.save();
  ctx.translate(hip[0], hip[1]); ctx.rotate(ang);
  ctx.beginPath();
  ctx.moveTo(-6, 9); ctx.quadraticCurveTo(len * 0.5, 15, len + 4, 9); ctx.quadraticCurveTo(len + 10, 0, len + 3, -9);
  ctx.quadraticCurveTo(len * 0.5, -14, -4, -10); ctx.quadraticCurveTo(-11, 0, -6, 9); ctx.closePath();
  ctx.save(); ctx.clip();
  jerseyFill(ctx, j, [-12, -16, len + 12, 16]);
  ctx.fillStyle = "rgba(0,0,0,.16)"; ctx.fillRect(-12, 5, len + 24, 12);
  ctx.restore();
  // club mark on the jersey
  if (!o.ghost && scale > 0.5) { ctx.fillStyle = j.id === "weekly" ? "#2a2e33" : "#f7f7f2"; ctx.font = "700 6px Archivo, Arial, sans-serif"; ctx.fillText("CYBLIME", len * 0.28, 2.5); }
  ctx.restore();

  // near leg: thigh in shorts, calf in skin, sock, shoe on pedal
  const nearLeg = ik(hip, [pedNear[0] - 3, pedNear[1] - 3], 39, 40, false);
  limb(ctx, hip, nearLeg[0], nearLeg[1], 12.5, 9.5, skin);
  ctx.strokeStyle = "#17191c"; ctx.lineWidth = 12.5; ctx.lineCap = "butt";
  ctx.beginPath(); ctx.moveTo(hip[0] - 2, hip[1] - 1); ctx.lineTo(hip[0] + (nearLeg[0][0] - hip[0]) * 0.62, hip[1] + (nearLeg[0][1] - hip[1]) * 0.62); ctx.stroke();
  ctx.lineCap = "round";
  ctx.strokeStyle = "#f7f7f2"; ctx.lineWidth = 8.5;
  const sx = nearLeg[0][0] + (nearLeg[1][0] - nearLeg[0][0]) * 0.78, sy = nearLeg[0][1] + (nearLeg[1][1] - nearLeg[0][1]) * 0.78;
  ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(nearLeg[1][0], nearLeg[1][1]); ctx.stroke();
  ctx.fillStyle = "#1b1d20"; roundShoe(ctx, nearLeg[1], pa);
  ctx.fillStyle = "#5b6168"; ctx.fillRect(pedNear[0] - 4, pedNear[1] - 1, 8, 2.4);

  // near arm: sleeve, forearm, glove on the hoods
  const arm = ik(shoulder, hands, 23, 23, true);
  limb(ctx, shoulder, arm[0], arm[1], 9, 7, skin);
  ctx.strokeStyle = j.base; ctx.lineWidth = 10; ctx.beginPath(); ctx.moveTo(shoulder[0], shoulder[1]);
  ctx.lineTo(shoulder[0] + (arm[0][0] - shoulder[0]) * 0.55, shoulder[1] + (arm[0][1] - shoulder[1]) * 0.55); ctx.stroke();
  ctx.strokeStyle = j.trim; ctx.lineWidth = 2; ctx.beginPath();
  const cx = shoulder[0] + (arm[0][0] - shoulder[0]) * 0.55, cy = shoulder[1] + (arm[0][1] - shoulder[1]) * 0.55;
  ctx.moveTo(cx - 3, cy - 3); ctx.lineTo(cx + 3, cy + 3); ctx.stroke();
  ctx.fillStyle = "#17191c"; ctx.beginPath(); ctx.arc(arm[1][0], arm[1][1], 4.2, 0, Math.PI * 2); ctx.fill();

  // head: neck, face, helmet with vents, glasses
  ctx.strokeStyle = skin; ctx.lineWidth = 7; ctx.beginPath(); ctx.moveTo(shoulder[0] + 2, shoulder[1] - 2); ctx.lineTo(head[0] - 3, head[1] + 4); ctx.stroke();
  ctx.fillStyle = skin; ctx.beginPath(); ctx.ellipse(head[0], head[1], 8.5, 9.5, 0.2, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = helmet;
  ctx.beginPath(); ctx.moveTo(head[0] - 13, head[1] - 1); ctx.quadraticCurveTo(head[0] - 9, head[1] - 15, head[0] + 4, head[1] - 13);
  ctx.quadraticCurveTo(head[0] + 13, head[1] - 10, head[0] + 12, head[1] - 3); ctx.lineTo(head[0] - 6, head[1] - 4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(0,0,0,.35)";
  for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.ellipse(head[0] - 6 + k * 6, head[1] - 10 + (k === 1 ? -1 : 0), 2.2, 1, 0.1, 0, Math.PI * 2); ctx.fill(); }
  ctx.fillStyle = "#101214"; ctx.beginPath(); ctx.moveTo(head[0] + 2, head[1] - 3); ctx.lineTo(head[0] + 11, head[1] - 2.5); ctx.quadraticCurveTo(head[0] + 10, head[1] + 2, head[0] + 4, head[1] + 1.5); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "rgba(120,200,230,.55)"; ctx.fillRect(head[0] + 5, head[1] - 2, 4, 1.3);

  ctx.restore();

  if (o.label) {
    ctx.save();
    ctx.translate(x + (head[0]) * scale, y + (head[1] - 30 + (o.bob || 0)) * scale);
    ctx.font = `700 ${Math.max(10, 12 * scale)}px Archivo, Arial, sans-serif`;
    const w = ctx.measureText(o.label).width + 12;
    ctx.fillStyle = o.labelColor || "#f5c518";
    roundRect(ctx, -w / 2, -11 * scale - 6, w, 14 * scale + 6, 4); ctx.fill();
    ctx.beginPath(); ctx.moveTo(-5, 3 * scale + 0); ctx.lineTo(5, 3 * scale); ctx.lineTo(0, 9 * scale); ctx.fill();
    ctx.fillStyle = "#2a2e33"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(o.label, 0, -4 * scale + 4);
    ctx.restore();
  }
}

function roundShoe(ctx, p, a) {
  ctx.save(); ctx.translate(p[0], p[1]); ctx.rotate(Math.sin(a) * 0.15);
  ctx.beginPath(); ctx.moveTo(-5, -3); ctx.quadraticCurveTo(8, -5, 12, 1); ctx.lineTo(-5, 3); ctx.closePath(); ctx.fill();
  ctx.restore();
}

export function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const f = (c) => Math.max(0, Math.min(255, Math.round(c + (amt < 0 ? c * amt : (255 - c) * amt))));
  const r = f(n >> 16), g = f((n >> 8) & 255), b = f(n & 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

// a jersey swatch for menus and cards
export function drawJerseyIcon(ctx, j, w, h) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(w * 0.3, h * 0.05); ctx.lineTo(w * 0.7, h * 0.05); ctx.lineTo(w * 0.98, h * 0.25); ctx.lineTo(w * 0.86, h * 0.45);
  ctx.lineTo(w * 0.76, h * 0.38); ctx.lineTo(w * 0.76, h * 0.96); ctx.lineTo(w * 0.24, h * 0.96); ctx.lineTo(w * 0.24, h * 0.38);
  ctx.lineTo(w * 0.14, h * 0.45); ctx.lineTo(w * 0.02, h * 0.25); ctx.closePath();
  ctx.save(); ctx.clip(); jerseyFill(ctx, j, [0, 0, w, h]); ctx.restore();
  ctx.lineWidth = 1.5; ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.stroke();
  ctx.fillStyle = "rgba(0,0,0,.25)"; ctx.beginPath(); ctx.ellipse(w / 2, h * 0.07, w * 0.12, h * 0.05, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}
