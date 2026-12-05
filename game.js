import { HandLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const W = 960, H = 540, GRAVITY = 900, R = 34, MIN_SWIPE = 16;
const LEVELS = { easy: { lives: 5, gap: 1.2, bomb: 0.08, kick: 800 }, normal: { lives: 3, gap: 1, bomb: 0.16, kick: 880 }, hard: { lives: 2, gap: 0.75, bomb: 0.24, kick: 940 } };
const FRUIT = ["#e4572e", "#ffd84d", "#4fb477", "#c65b7c"];
const INKS = ["#2338e0", "#e4572e", "#ffd84d", "#4fb477", "#ffffff"];

const $ = (id) => document.getElementById(id);
const video = $("cam"), canvas = $("stage"), ctx = canvas.getContext("2d"), msg = $("msg"), goBtn = $("go");
canvas.width = W; canvas.height = H;
const paint = document.createElement("canvas"); paint.width = W; paint.height = H;
const pctx = paint.getContext("2d");

let cfg = { difficulty: "normal", skeleton: true, mirror: true, sound: true, mode: "slice" };
let scores = {};
try {
  Object.assign(cfg, JSON.parse(localStorage.getItem("handson-cfg") || "{}"));
  scores = JSON.parse(localStorage.getItem("handson-scores") || "{}");
} catch (e) { /* storage blocked, defaults are fine */ }
function save() {
  try { localStorage.setItem("handson-cfg", JSON.stringify(cfg)); localStorage.setItem("handson-scores", JSON.stringify(scores)); } catch (e) { /* ignore */ }
}

/* ---------- pages ---------- */
const views = [...document.querySelectorAll(".view")];
function route() {
  const id = location.hash.slice(1);
  const page = views.some((v) => v.id === id) ? id : "home";
  views.forEach((v) => v.classList.toggle("on", v.id === page));
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("here", a.getAttribute("href") === "#" + page));
  window.scrollTo(0, 0);
}
addEventListener("hashchange", route); route();

/* ---------- state ---------- */
let landmarker = null, looping = false, state = "idle";
let fruits = [], halves = [], trail = [], hand = null, tip = null, prevTip = null, pen = null, pinch = false, ink = INKS[0];
let score = 0, lives = 3, nextSpawn = 0, lastTs = 0, lastVideoTime = -1, flash = 0, ac = null;

function say(t) { msg.textContent = t; }
function key() { return cfg.mode + "-" + cfg.difficulty; }
function hud() {
  $("score").textContent = score; $("lives").textContent = Math.max(lives, 0); $("best").textContent = scores[key()] || 0;
  document.querySelectorAll("[data-for]").forEach((e) => { e.hidden = e.dataset.for !== cfg.mode; });
  document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.mode === cfg.mode));
}
function beep(freq) {
  if (!cfg.sound) return;
  try {
    ac = ac || new AudioContext();
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = freq; g.gain.value = 0.07; o.connect(g); g.connect(ac.destination);
    o.start(); o.stop(ac.currentTime + 0.09);
  } catch (e) { /* no audio */ }
}

/* ---------- options and controls ---------- */
document.querySelectorAll('input[name="difficulty"]').forEach((r) => {
  r.checked = r.value === cfg.difficulty;
  r.addEventListener("change", () => { cfg.difficulty = r.value; save(); hud(); if (video.srcObject) startRound(); });
});
[["o-mirror", "mirror"], ["o-skel", "skeleton"], ["o-sound", "sound"]].forEach(([id, k]) => {
  const el = $(id); el.checked = cfg[k];
  el.addEventListener("change", () => { cfg[k] = el.checked; save(); });
});
$("reset").addEventListener("click", () => { scores = {}; save(); hud(); });
document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => {
  cfg.mode = b.dataset.mode; save(); hud(); if (video.srcObject) startRound(); else banner("HandsOn", "Press Start camera to begin");
}));
INKS.forEach((c) => {
  const b = document.createElement("button");
  b.type = "button"; b.style.background = c; b.setAttribute("aria-label", "Ink colour " + c); b.setAttribute("aria-pressed", c === ink);
  b.addEventListener("click", () => { ink = c; [...$("swatches").children].forEach((x) => x.setAttribute("aria-pressed", x === b)); });
  $("swatches").appendChild(b);
});
$("clear").addEventListener("click", () => pctx.clearRect(0, 0, W, H));

function banner(a, b) {
  ctx.fillStyle = "#0d1240"; ctx.fillRect(0, 0, W, H); ctx.textAlign = "center"; ctx.fillStyle = "#fff";
  ctx.font = "900 64px 'Arial Black', Arial, sans-serif"; ctx.fillText(a, W / 2, H / 2 - 6);
  ctx.font = "22px Georgia, serif"; ctx.fillText(b, W / 2, H / 2 + 38);
}

/* ---------- camera + model ---------- */
async function startCamera() {
  goBtn.disabled = true; say("Loading the hand model. The first time takes a few seconds.");
  try {
    if (!landmarker) {
      const files = await FilesetResolver.forVisionTasks(WASM_URL);
      landmarker = await HandLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" }, runningMode: "VIDEO", numHands: 1 });
    }
    if (!video.srcObject) {
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: "user" }, audio: false });
      await video.play();
    }
  } catch (err) {
    say("Could not start (" + err.name + "). Allow camera access in the address bar, then press Start camera again.");
    goBtn.disabled = false; return;
  }
  goBtn.disabled = false; goBtn.textContent = "Restart";
  startRound();
  if (!looping) { looping = true; requestAnimationFrame(loop); }
}
goBtn.addEventListener("click", startCamera);

function startRound() {
  fruits = []; halves = []; trail = []; score = 0; lives = LEVELS[cfg.difficulty].lives; nextSpawn = 0.6; flash = 0; pen = null;
  pctx.clearRect(0, 0, W, H); state = "play"; hud();
  say(cfg.mode === "slice" ? "Swipe your index finger through the fruit. Avoid the bombs." : "Pinch thumb and index finger to draw. Open your fingers to lift the pen.");
}

/* ---------- game logic ---------- */
function spawn() {
  const L = LEVELS[cfg.difficulty];
  fruits.push({ x: 120 + Math.random() * (W - 240), y: H + R, vx: (Math.random() - 0.5) * 220, vy: -(L.kick - 50 + Math.random() * 140), bomb: Math.random() < L.bomb, color: FRUIT[Math.floor(Math.random() * FRUIT.length)], dead: false });
}
function distToSegment(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const t = len2 ? Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2)) : 0;
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}
function loseLife() {
  lives--; flash = 0.25; beep(140); hud();
  if (lives <= 0) {
    state = "over";
    if (score > (scores[key()] || 0)) { scores[key()] = score; save(); hud(); }
    goBtn.textContent = "Play again"; say("Game over. You sliced " + score + ".");
  }
}
function update(dt) {
  if (state !== "play" || cfg.mode !== "slice") return;
  const L = LEVELS[cfg.difficulty];
  nextSpawn -= dt;
  if (nextSpawn <= 0) { spawn(); nextSpawn = Math.max(0.4, L.gap - score * 0.012) + Math.random() * 0.3; }
  const swipe = tip && prevTip && Math.hypot(tip.x - prevTip.x, tip.y - prevTip.y) > MIN_SWIPE;
  for (const f of fruits) {
    f.vy += GRAVITY * dt; f.x += f.vx * dt; f.y += f.vy * dt;
    if (swipe && distToSegment(f.x, f.y, prevTip, tip) < R + 6) {
      f.dead = true;
      if (f.bomb) loseLife();
      else {
        score++; beep(520 + Math.random() * 200); hud();
        for (const s of [-1, 1]) halves.push({ x: f.x, y: f.y, vx: f.vx + s * 140, vy: f.vy * 0.4, a: 0, spin: s * 4, color: f.color, side: s, life: 1 });
      }
    } else if (f.y > H + R + 20 && f.vy > 0) { f.dead = true; if (!f.bomb) loseLife(); }
  }
  fruits = fruits.filter((f) => !f.dead);
  for (const h of halves) { h.vy += GRAVITY * dt; h.x += h.vx * dt; h.y += h.vy * dt; h.a += h.spin * dt; h.life -= dt * 0.8; }
  halves = halves.filter((h) => h.life > 0);
}
function updateDrawing() {
  if (cfg.mode !== "draw" || state !== "play" || !tip || !pinch) { pen = null; return; }
  if (pen) { pctx.strokeStyle = ink; pctx.lineWidth = 8; pctx.lineCap = "round"; pctx.beginPath(); pctx.moveTo(pen.x, pen.y); pctx.lineTo(tip.x, tip.y); pctx.stroke(); }
  pen = { x: tip.x, y: tip.y };
}

/* ---------- drawing the screen ---------- */
function drawFruit(f) {
  ctx.save(); ctx.translate(f.x, f.y);
  if (f.bomb) {
    ctx.fillStyle = "#0d1240"; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
    ctx.strokeStyle = "#fff"; ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.beginPath();
    ctx.moveTo(-10, -10); ctx.lineTo(10, 10); ctx.moveTo(10, -10); ctx.lineTo(-10, 10); ctx.stroke();
  } else {
    ctx.fillStyle = f.color; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 5; ctx.lineCap = "round"; ctx.beginPath(); ctx.arc(0, 0, R - 9, Math.PI * 1.15, Math.PI * 1.45); ctx.stroke();
    ctx.strokeStyle = "#2f6b3f"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(0, -R); ctx.lineTo(4, -R - 10); ctx.stroke();
  }
  ctx.restore();
}
function drawHalf(h) {
  ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(h.a); ctx.globalAlpha = Math.max(h.life, 0);
  ctx.fillStyle = h.color; ctx.beginPath();
  ctx.arc(0, 0, R, h.side < 0 ? Math.PI / 2 : -Math.PI / 2, h.side < 0 ? Math.PI * 1.5 : Math.PI / 2); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function px(p) { return (cfg.mirror ? 1 - p.x : p.x) * W; }
function drawHand(now) {
  if (!hand) return;
  if (cfg.skeleton) {
    ctx.strokeStyle = "rgba(255,216,77,.9)"; ctx.lineWidth = 2;
    for (const c of HandLandmarker.HAND_CONNECTIONS) {
      const a = hand[c.start], b = hand[c.end];
      ctx.beginPath(); ctx.moveTo(px(a), a.y * H); ctx.lineTo(px(b), b.y * H); ctx.stroke();
    }
    ctx.fillStyle = "#fff"; for (const p of hand) { ctx.beginPath(); ctx.arc(px(p), p.y * H, 3, 0, 7); ctx.fill(); }
  }
  if (cfg.mode === "slice") {
    trail = trail.filter((t) => now - t.t < 220);
    for (let i = 1; i < trail.length; i++) {
      ctx.strokeStyle = "rgba(255,255,255," + i / trail.length + ")"; ctx.lineWidth = 2 + (i / trail.length) * 9; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(trail[i - 1].x, trail[i - 1].y); ctx.lineTo(trail[i].x, trail[i].y); ctx.stroke();
    }
  } else if (tip) {
    ctx.lineWidth = 3; ctx.strokeStyle = "#fff"; ctx.fillStyle = pinch ? ink : "rgba(255,255,255,.2)";
    ctx.beginPath(); ctx.arc(tip.x, tip.y, 13, 0, 7); ctx.fill(); ctx.stroke();
  }
}

function loop(now) {
  const dt = Math.min((now - lastTs) / 1000 || 0.016, 0.05); lastTs = now;
  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    hand = landmarker.detectForVideo(video, now).landmarks[0] || null;
    prevTip = tip;
    if (hand) {
      const raw = { x: px(hand[8]), y: hand[8].y * H };
      tip = tip ? { x: tip.x + (raw.x - tip.x) * 0.7, y: tip.y + (raw.y - tip.y) * 0.7 } : raw;
      trail.push({ x: tip.x, y: tip.y, t: now });
      const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
      pinch = d(hand[4], hand[8]) < 0.35 * d(hand[0], hand[9]);
    } else { tip = null; prevTip = null; pinch = false; }
  }
  update(dt); updateDrawing();

  ctx.save(); if (cfg.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); } ctx.drawImage(video, 0, 0, W, H); ctx.restore();
  ctx.fillStyle = "rgba(13,18,64,.3)"; ctx.fillRect(0, 0, W, H);
  if (cfg.mode === "draw") ctx.drawImage(paint, 0, 0);
  for (const f of fruits) drawFruit(f);
  for (const h of halves) drawHalf(h);
  drawHand(now);
  if (flash > 0) { ctx.fillStyle = "rgba(228,87,46," + flash * 2 + ")"; ctx.fillRect(0, 0, W, H); flash -= dt; }
  ctx.textAlign = "center";
  if (!hand && state === "play") { ctx.fillStyle = "#fff"; ctx.font = "20px Georgia, serif"; ctx.fillText("Show your hand to the camera", W / 2, H - 28); }
  if (state === "over") {
    ctx.fillStyle = "rgba(13,18,64,.75)"; ctx.fillRect(0, 0, W, H); ctx.fillStyle = "#fff";
    ctx.font = "900 56px 'Arial Black', Arial, sans-serif"; ctx.fillText("Sliced " + score, W / 2, H / 2);
    ctx.font = "22px Georgia, serif"; ctx.fillText("Best: " + (scores[key()] || 0), W / 2, H / 2 + 38);
  }
  requestAnimationFrame(loop);
}

hud(); banner("HandsOn", "Press Start camera to begin");
