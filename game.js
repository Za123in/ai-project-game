import { HandLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

const W = 960, H = 540, GRAVITY = 900, RADIUS = 34, MIN_SLICE_PX = 16;
const COLORS = ["#e4572e", "#f2a93b", "#7bb662", "#c65b7c"];

const video = document.getElementById("cam");
const canvas = document.getElementById("stage");
const ctx = canvas.getContext("2d");
canvas.width = W; canvas.height = H;
const $ = (id) => document.getElementById(id);
const scoreEl = $("score"), livesEl = $("lives"), bestEl = $("best"), startBtn = $("start"), msg = $("msg");

let landmarker = null, looping = false, state = "idle";
let fruits = [], halves = [], trail = [], hand = null, tip = null, prevTip = null;
let score = 0, lives = 3, best = 0, nextSpawn = 0, lastTs = 0, lastVideoTime = -1, flash = 0;

try { best = Number(localStorage.getItem("ungli-best")) || 0; } catch (e) { /* storage blocked */ }
bestEl.textContent = best;

function say(text) { msg.textContent = text; }

function banner(lines) {
  ctx.fillStyle = "#14213d"; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#f3f7f5"; ctx.textAlign = "center";
  ctx.font = "700 44px Georgia, serif"; ctx.fillText(lines[0], W / 2, H / 2 - 10);
  ctx.font = "20px system-ui, sans-serif";
  if (lines[1]) ctx.fillText(lines[1], W / 2, H / 2 + 32);
}
banner(["Ungli", "Press Start and allow camera access"]);

async function start() {
  startBtn.disabled = true;
  say("Loading the hand model. This takes a few seconds the first time.");
  try {
    if (!landmarker) {
      const files = await FilesetResolver.forVisionTasks(WASM_URL);
      landmarker = await HandLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
        runningMode: "VIDEO",
        numHands: 1,
      });
    }
    if (!video.srcObject) {
      video.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720, facingMode: "user" }, audio: false });
      await video.play();
    }
  } catch (err) {
    say("Could not start. Allow camera access in the address bar and press Start again. (" + err.name + ")");
    startBtn.disabled = false;
    return;
  }
  fruits = []; halves = []; trail = []; score = 0; lives = 3; nextSpawn = 0.6; flash = 0;
  scoreEl.textContent = 0; livesEl.textContent = 3;
  state = "play";
  say("Slice fruit. Missing a fruit or hitting a bomb costs a life.");
  if (!looping) { looping = true; requestAnimationFrame(loop); }
}

function spawn() {
  const bomb = Math.random() < 0.16;
  fruits.push({
    x: 120 + Math.random() * (W - 240), y: H + RADIUS,
    vx: (Math.random() - 0.5) * 220, vy: -(830 + Math.random() * 140),
    r: RADIUS, bomb, color: COLORS[Math.floor(Math.random() * COLORS.length)], dead: false,
  });
}

function distToSegment(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  let t = len2 ? ((px - a.x) * dx + (py - a.y) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

function loseLife() {
  lives--; flash = 0.25; livesEl.textContent = Math.max(lives, 0);
  if (lives <= 0) endGame();
}

function endGame() {
  state = "over";
  if (score > best) {
    best = score; bestEl.textContent = best;
    try { localStorage.setItem("ungli-best", String(best)); } catch (e) { /* ignore */ }
  }
  startBtn.textContent = "Play again"; startBtn.disabled = false;
  say("Game over. You sliced " + score + ".");
}

function update(dt) {
  if (state !== "play") return;
  nextSpawn -= dt;
  if (nextSpawn <= 0) { spawn(); nextSpawn = Math.max(0.45, 1.0 - score * 0.012) + Math.random() * 0.3; }

  const fast = prevTip && tip && Math.hypot(tip.x - prevTip.x, tip.y - prevTip.y) > MIN_SLICE_PX;
  for (const f of fruits) {
    f.vy += GRAVITY * dt; f.x += f.vx * dt; f.y += f.vy * dt;
    if (fast && !f.dead && distToSegment(f.x, f.y, prevTip, tip) < f.r + 6) {
      f.dead = true;
      if (f.bomb) { loseLife(); }
      else {
        score++; scoreEl.textContent = score;
        for (const side of [-1, 1]) halves.push({ x: f.x, y: f.y, vx: f.vx + side * 140, vy: f.vy * 0.4, a: 0, spin: side * 4, r: f.r, color: f.color, side, life: 1 });
      }
    } else if (!f.dead && f.y > H + f.r + 20 && f.vy > 0) {
      f.dead = true;
      if (!f.bomb) loseLife();
    }
  }
  fruits = fruits.filter((f) => !(f.dead && f.y > H) && f.y < H + 200 && !(f.dead && f.bomb));
  fruits = fruits.filter((f) => !f.dead || f.y <= H);
  for (const h of halves) { h.vy += GRAVITY * dt; h.x += h.vx * dt; h.y += h.vy * dt; h.a += h.spin * dt; h.life -= dt * 0.8; }
  halves = halves.filter((h) => h.life > 0 && h.y < H + 100);
}

function drawFruit(f) {
  ctx.save(); ctx.translate(f.x, f.y);
  if (f.bomb) {
    ctx.fillStyle = "#14213d"; ctx.beginPath(); ctx.arc(0, 0, f.r, 0, 7); ctx.fill();
    ctx.strokeStyle = "#f3f7f5"; ctx.lineWidth = 4; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(-10, -10); ctx.lineTo(10, 10); ctx.moveTo(10, -10); ctx.lineTo(-10, 10); ctx.stroke();
  } else {
    ctx.fillStyle = f.color; ctx.beginPath(); ctx.arc(0, 0, f.r, 0, 7); ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.55)"; ctx.lineWidth = 5; ctx.lineCap = "round";
    ctx.beginPath(); ctx.arc(0, 0, f.r - 9, Math.PI * 1.15, Math.PI * 1.45); ctx.stroke();
    ctx.strokeStyle = "#3f6b34"; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, -f.r); ctx.lineTo(4, -f.r - 10); ctx.stroke();
  }
  ctx.restore();
}

function drawHalf(h) {
  ctx.save(); ctx.translate(h.x, h.y); ctx.rotate(h.a); ctx.globalAlpha = Math.max(h.life, 0);
  ctx.fillStyle = h.color; ctx.beginPath();
  ctx.arc(0, 0, h.r, h.side < 0 ? Math.PI / 2 : -Math.PI / 2, h.side < 0 ? Math.PI * 1.5 : Math.PI / 2); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#f6e7c8"; ctx.beginPath(); ctx.ellipse(0, 0, 5, h.r - 4, 0, 0, 7); ctx.fill();
  ctx.restore();
}

function drawHand(now) {
  if (!hand) return;
  ctx.strokeStyle = "rgba(242,169,59,.8)"; ctx.lineWidth = 2;
  for (const c of HandLandmarker.HAND_CONNECTIONS) {
    const a = hand[c.start], b = hand[c.end];
    ctx.beginPath(); ctx.moveTo((1 - a.x) * W, a.y * H); ctx.lineTo((1 - b.x) * W, b.y * H); ctx.stroke();
  }
  ctx.fillStyle = "#f3f7f5";
  for (const p of hand) { ctx.beginPath(); ctx.arc((1 - p.x) * W, p.y * H, 3, 0, 7); ctx.fill(); }
  trail = trail.filter((t) => now - t.t < 220);
  if (trail.length > 1) {
    for (let i = 1; i < trail.length; i++) {
      ctx.strokeStyle = "rgba(243,247,245," + (i / trail.length) + ")"; ctx.lineWidth = 2 + (i / trail.length) * 9; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(trail[i - 1].x, trail[i - 1].y); ctx.lineTo(trail[i].x, trail[i].y); ctx.stroke();
    }
  }
}

function loop(now) {
  const dt = Math.min((now - lastTs) / 1000 || 0.016, 0.05); lastTs = now;

  if (video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const result = landmarker.detectForVideo(video, now);
    hand = result.landmarks[0] || null;
    prevTip = tip;
    if (hand) {
      const raw = { x: (1 - hand[8].x) * W, y: hand[8].y * H };
      tip = tip ? { x: tip.x + (raw.x - tip.x) * 0.7, y: tip.y + (raw.y - tip.y) * 0.7 } : raw;
      trail.push({ x: tip.x, y: tip.y, t: now });
    } else { tip = null; prevTip = null; }
  }

  update(dt);

  ctx.save(); ctx.translate(W, 0); ctx.scale(-1, 1); ctx.drawImage(video, 0, 0, W, H); ctx.restore();
  ctx.fillStyle = "rgba(20,33,61,.35)"; ctx.fillRect(0, 0, W, H);
  for (const f of fruits) if (!f.dead) drawFruit(f);
  for (const h of halves) drawHalf(h);
  drawHand(now);

  if (flash > 0) { ctx.fillStyle = "rgba(184,68,95," + flash * 2 + ")"; ctx.fillRect(0, 0, W, H); flash -= dt; }
  if (!hand && state === "play") {
    ctx.fillStyle = "#f3f7f5"; ctx.textAlign = "center"; ctx.font = "20px system-ui, sans-serif";
    ctx.fillText("Show your hand to the camera", W / 2, H - 28);
  }
  if (state === "over") {
    ctx.fillStyle = "rgba(20,33,61,.7)"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#f3f7f5"; ctx.textAlign = "center";
    ctx.font = "700 52px Georgia, serif"; ctx.fillText("Sliced " + score, W / 2, H / 2);
    ctx.font = "20px system-ui, sans-serif"; ctx.fillText("Best: " + best, W / 2, H / 2 + 36);
  }
  requestAnimationFrame(loop);
}

startBtn.addEventListener("click", start);
