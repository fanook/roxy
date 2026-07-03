// 前端主逻辑：三层交互（挖/擦/拼）+ 叙事流 + 对话 + ripple + 结局
"use strict";

// ---------- 工具 ----------
const $ = (id) => document.getElementById(id);
const post = async (path, body) => {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(data.error || r.statusText), { status: r.status, data });
  return data;
};
const rad = (deg) => (deg - 90) * Math.PI / 180; // 0° 指向正上方
// 碎片 id 做种子的伪随机（纹样可复现）
function seeded(seed) {
  let s = seed * 2654435761 % 4294967296;
  return () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
}

// ---------- 全局状态 ----------
let META = null;          // { shards:[{id,order,note,angle}], gapAngle, missingNote }
let S = null;             // 服务端 state
const shardMeta = (id) => META.shards.find((x) => x.id === id);
const completeness = () => (S ? S.fittedOrder.length / 9 : 0);

// ---------- 叙事流 ----------
const stream = $("stream");
function addMsg(cls, text) {
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  div.textContent = text;
  stream.appendChild(div);
  stream.scrollTop = stream.scrollHeight;
  return div;
}

// ---------- 碎片绘制（扇环 + 青花纹样） ----------
const SECTOR = 36;
function drawShardShape(ctx, cx, cy, R, meta, opts = {}) {
  const { dirty = false, gold = false } = opts;
  const a0 = rad(meta.angle), a1 = rad(meta.angle + SECTOR);
  const r0 = R * 0.30;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, R, a0, a1);
  ctx.arc(cx, cy, r0, a1, a0, true);
  ctx.closePath();

  if (gold) {
    const g = ctx.createRadialGradient(cx, cy, r0, cx, cy, R);
    g.addColorStop(0, "#8a6d1d"); g.addColorStop(0.6, "#c9a227"); g.addColorStop(1, "#e6c65a");
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.fillStyle = dirty ? "#5a4a38" : "#e8e6df";
  ctx.fill();
  ctx.clip();

  if (!dirty) {
    // 青花：种子随机的弧线纹样
    const rnd = seeded(meta.order + 7);
    ctx.strokeStyle = "rgba(61,90,128,.75)";
    ctx.lineWidth = Math.max(1.2, R * 0.012);
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      const rr = r0 + (R - r0) * (0.25 + rnd() * 0.65);
      const s = rad(meta.angle + rnd() * SECTOR);
      const e = s + (0.2 + rnd() * 0.5);
      ctx.arc(cx + (rnd() - 0.5) * R * 0.2, cy + (rnd() - 0.5) * R * 0.2, rr, s, e);
      ctx.stroke();
    }
    // 沿口沿一圈的边线
    ctx.strokeStyle = "rgba(61,90,128,.9)";
    ctx.lineWidth = Math.max(1.5, R * 0.02);
    ctx.beginPath(); ctx.arc(cx, cy, R * 0.97, a0, a1); ctx.stroke();
  } else {
    // 泥污噪点
    const rnd = seeded(meta.order + 99);
    ctx.fillStyle = "rgba(30,24,16,.5)";
    for (let i = 0; i < 40; i++) {
      const rr = r0 + rnd() * (R - r0), aa = rad(meta.angle + rnd() * SECTOR);
      ctx.beginPath();
      ctx.arc(cx + rr * Math.cos(aa), cy + rr * Math.sin(aa), 1 + rnd() * 4, 0, 7);
      ctx.fill();
    }
  }
  ctx.restore();
  ctx.strokeStyle = dirty ? "rgba(20,16,10,.8)" : "rgba(120,130,140,.35)";
  ctx.lineWidth = 1;
  ctx.stroke();
}

// ---------- 碗（拼合区） ----------
const bowl = $("bowl"), bctx = bowl.getContext("2d");
const BCX = 190, BCY = 190, BR = 150;
let dragHoverAngleOK = false;
let gapPulse = 0; // >0 时缺角呼吸

function drawBowl() {
  bctx.clearRect(0, 0, bowl.width, bowl.height);

  // 碗底（一直都在：她的底和那个小记号）
  bctx.beginPath(); bctx.arc(BCX, BCY, BR * 0.27, 0, 7);
  bctx.fillStyle = "#ded9cd"; bctx.fill();
  bctx.strokeStyle = "rgba(61,90,128,.5)"; bctx.lineWidth = 2; bctx.stroke();
  bctx.beginPath(); bctx.arc(BCX + 6, BCY + 4, 3, 0, 7);
  bctx.strokeStyle = "rgba(61,90,128,.8)"; bctx.lineWidth = 1.2; bctx.stroke(); // 匠人的记号

  // 碗的剪影：只有极淡的外圈与内圈，不画分割线——缺角的位置在拼完之前不暴露
  bctx.beginPath(); bctx.arc(BCX, BCY, BR, 0, 7);
  bctx.strokeStyle = "rgba(120,130,150,.08)"; bctx.lineWidth = 1; bctx.stroke();
  bctx.beginPath(); bctx.arc(BCX, BCY, BR * 0.30, 0, 7);
  bctx.strokeStyle = "rgba(120,130,150,.05)"; bctx.stroke();
  // 已拼合
  for (const id of S.fittedOrder) drawShardShape(bctx, BCX, BCY, BR, shardMeta(id));

  // 缺角
  const allFitted = S.fittedOrder.length === 9;
  if (allFitted) {
    sectorPath(bctx, META.gapAngle);
    if (S.endingChoice === "gold") {
      drawShardShape(bctx, BCX, BCY, BR, { angle: META.gapAngle, order: 10 }, { gold: true });
    } else {
      const pulse = gapPulse > 0 ? 0.22 + 0.18 * Math.sin(Date.now() / 300) : 0.15;
      bctx.strokeStyle = `rgba(180,150,120,${pulse})`;
      bctx.setLineDash([4, 5]); bctx.lineWidth = 1.4; bctx.stroke(); bctx.setLineDash([]);
    }
  }

  if (gapPulse > 0) { gapPulse--; requestAnimationFrame(drawBowl); }
}
function sectorPath(ctx, angle) {
  const a0 = rad(angle), a1 = rad(angle + SECTOR), r0 = BR * 0.30;
  ctx.beginPath();
  ctx.arc(BCX, BCY, BR, a0, a1);
  ctx.arc(BCX, BCY, r0, a1, a0, true);
  ctx.closePath();
}

// ---------- 挖掘区 ----------
const dig = $("dig"), dctx = dig.getContext("2d");
const under = document.createElement("canvas"); // 土下层：埋着的碎片
under.width = dig.width; under.height = dig.height;
const uctx = under.getContext("2d");
const dirt = document.createElement("canvas");  // 土层（被擦除）
dirt.width = dig.width; dirt.height = dig.height;
const dtctx = dirt.getContext("2d", { willReadFrequently: true });

const buriedPos = {}; // id -> {x,y}
function initDigField() {
  // 土：分层棕色 + 噪点
  const g = dtctx.createLinearGradient(0, 0, 0, dirt.height);
  g.addColorStop(0, "#2b2318"); g.addColorStop(1, "#1c1710");
  dtctx.fillStyle = g; dtctx.fillRect(0, 0, dirt.width, dirt.height);
  const rnd = seeded(5);
  for (let i = 0; i < 2000; i++) {
    const r = 44 + rnd() * 34, g = r - 10 - rnd() * 8, b = g - 14 - rnd() * 6;
    dtctx.fillStyle = `rgba(${r},${g},${b},${0.12 + rnd() * 0.25})`;
    dtctx.beginPath();
    dtctx.arc(rnd() * dirt.width, rnd() * dirt.height, 0.4 + rnd() * 1.6, 0, 7);
    dtctx.fill();
  }
  // 埋点散布（3x3 网格抖动，保证不重叠）
  const rnd2 = seeded(11);
  META.shards.forEach((m, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    buriedPos[m.id] = {
      x: 90 + col * 250 + rnd2() * 120,
      y: 55 + row * 72 + rnd2() * 36,
    };
  });
  redrawUnder();
}
function redrawUnder() {
  uctx.clearRect(0, 0, under.width, under.height);
  for (const m of META.shards) {
    if (S.shards[m.id] !== "buried") continue;
    const p = buriedPos[m.id];
    uctx.save();
    uctx.translate(p.x, p.y);
    uctx.rotate((m.order * 47) % 360 * Math.PI / 180);
    uctx.translate(-p.x, -p.y);
    // 小尺寸的脏碎片，圆心偏移使扇环片段落在埋点上
    const fakeCx = p.x - 43 * Math.cos(rad(m.angle + 18));
    const fakeCy = p.y - 43 * Math.sin(rad(m.angle + 18));
    drawShardShape(uctx, fakeCx, fakeCy, 66, m, { dirty: true });
    uctx.restore();
  }
}
function renderDig() {
  dctx.clearRect(0, 0, dig.width, dig.height);
  // 坑底：更深一层的土色（不是黑），挖开处像凹下去而非烧穿
  const pit = dctx.createLinearGradient(0, 0, 0, dig.height);
  pit.addColorStop(0, "#1b150c"); pit.addColorStop(1, "#130e08");
  dctx.fillStyle = pit; dctx.fillRect(0, 0, dig.width, dig.height);
  dctx.drawImage(under, 0, 0);
  dctx.drawImage(dirt, 0, 0);
}

let digging = false, lastPt = null, sampleCounter = 0;
dig.addEventListener("pointerdown", (e) => { digging = true; lastPt = null; scrub(e); });
window.addEventListener("pointerup", () => { digging = false; lastPt = null; });
dig.addEventListener("pointermove", (e) => { if (digging) scrub(e); });

function scrub(e) {
  const r = dig.getBoundingClientRect();
  const x = (e.clientX - r.left) * dig.width / r.width;
  const y = (e.clientY - r.top) * dig.height / r.height;
  const speed = lastPt ? Math.min(1, Math.hypot(x - lastPt.x, y - lastPt.y) / 40) : 0.3;
  lastPt = { x, y };

  dtctx.save();
  dtctx.globalCompositeOperation = "destination-out";
  const brush = dtctx.createRadialGradient(x, y, 2, x, y, 26);
  brush.addColorStop(0, "rgba(0,0,0,.5)");
  brush.addColorStop(1, "rgba(0,0,0,0)");
  dtctx.fillStyle = brush;
  dtctx.beginPath(); dtctx.arc(x, y, 26, 0, 7); dtctx.fill();
  dtctx.restore();

  Sound.dig(speed);
  renderDig();
  $("digHint").style.opacity = "0";

  if (++sampleCounter % 6 === 0) checkExposure();
}

async function checkExposure() {
  for (const m of META.shards) {
    if (S.shards[m.id] !== "buried") continue;
    const p = buriedPos[m.id];
    const img = dtctx.getImageData(Math.max(0, p.x - 24), Math.max(0, p.y - 24), 48, 48).data;
    let clear = 0, total = 0;
    for (let i = 3; i < img.length; i += 16) { total++; if (img[i] < 60) clear++; }
    if (total && clear / total > 0.55) {
      try {
        const res = await post("/api/event", { type: "dig", shardId: m.id });
        onServerState(res.state);
        Sound.clink();
        redrawUnder(); renderDig();
        addTrayShard(m.id, "unearthed");
        if (Object.keys(trayEls).length === 1 && S.fittedOrder.length === 0) {
          addMsg("sys", "一片瓷。还裹着泥。点一点它，擦擦看。");
        }
      } catch { /* 竞态重复触发：忽略 */ }
    }
  }
}

// ---------- 托盘 ----------
const tray = $("tray");
const trayEls = {};
function addTrayShard(id, state) {
  if (trayEls[id]) { updateTrayShard(id, state); return; }
  const m = shardMeta(id);
  const el = document.createElement("canvas");
  el.className = "trayShard";
  el.width = 64; el.height = 64;
  el.dataset.id = id;
  tray.appendChild(el);
  trayEls[id] = el;
  updateTrayShard(id, state);

  el.addEventListener("pointerdown", (e) => {
    const st = S.shards[id];
    if (st === "unearthed") openFocus(id);
    else if (st === "cleaned") startDrag(id, e);
  });
}
function updateTrayShard(id, state) {
  const el = trayEls[id]; if (!el) return;
  if (state === "fitted") { el.remove(); delete trayEls[id]; return; }
  const m = shardMeta(id);
  const c = el.getContext("2d");
  c.clearRect(0, 0, 64, 64);
  const fakeCx = 32 - 30 * Math.cos(rad(m.angle + 18));
  const fakeCy = 32 - 30 * Math.sin(rad(m.angle + 18));
  drawShardShape(c, fakeCx, fakeCy, 42, m, { dirty: state === "unearthed" });
}

// ---------- 擦拭浮层 ----------
const focus = $("focus"), fc = $("focusCanvas"), fctx = fc.getContext("2d");
const mud = document.createElement("canvas"); mud.width = 300; mud.height = 300;
const mctx = mud.getContext("2d", { willReadFrequently: true });
let focusId = null, wiping = false, wipeLast = null, wipeSample = 0, focusDone = false;

function openFocus(id) {
  focusId = id; focusDone = false;
  // 泥层
  mctx.globalCompositeOperation = "source-over";
  mctx.clearRect(0, 0, 300, 300);
  mctx.fillStyle = "#4a3c2c"; mctx.fillRect(0, 0, 300, 300);
  const rnd = seeded(shardMeta(id).order + 31);
  for (let i = 0; i < 700; i++) {
    mctx.fillStyle = `rgba(${30 + rnd() * 40},${24 + rnd() * 30},${14 + rnd() * 20},${0.3 + rnd() * 0.5})`;
    mctx.beginPath(); mctx.arc(rnd() * 300, rnd() * 300, 1 + rnd() * 3.5, 0, 7); mctx.fill();
  }
  renderFocus();
  focus.classList.add("open");
}
function renderFocus() {
  const m = shardMeta(focusId);
  fctx.clearRect(0, 0, 300, 300);
  // 干净碎片（放大居中）
  const fakeCx = 150 - 128 * Math.cos(rad(m.angle + 18));
  const fakeCy = 150 - 128 * Math.sin(rad(m.angle + 18));
  drawShardShape(fctx, fakeCx, fakeCy, 190, m);
  // 泥层叠加（只盖碎片形状之上也行，v1 全盖）
  fctx.drawImage(mud, 0, 0);
}
fc.addEventListener("pointerdown", (e) => { wiping = true; wipeLast = null; doWipe(e); });
fc.addEventListener("pointermove", (e) => { if (wiping) doWipe(e); });
window.addEventListener("pointerup", () => { wiping = false; wipeLast = null; });
focus.addEventListener("click", (e) => { if (e.target === focus) focus.classList.remove("open"); });

async function doWipe(e) {
  if (focusDone) return;
  const r = fc.getBoundingClientRect();
  const x = (e.clientX - r.left) * 300 / r.width;
  const y = (e.clientY - r.top) * 300 / r.height;
  const speed = wipeLast ? Math.min(1, Math.hypot(x - wipeLast.x, y - wipeLast.y) / 30) : 0.3;
  wipeLast = { x, y };

  mctx.save();
  mctx.globalCompositeOperation = "destination-out";
  const brush = mctx.createRadialGradient(x, y, 2, x, y, 22);
  brush.addColorStop(0, "rgba(0,0,0,.45)"); brush.addColorStop(1, "rgba(0,0,0,0)");
  mctx.fillStyle = brush;
  mctx.beginPath(); mctx.arc(x, y, 22, 0, 7); mctx.fill();
  mctx.restore();

  // 进度：泥层透明比例
  let progress = 0;
  if (++wipeSample % 5 === 0 || true) {
    const img = mctx.getImageData(0, 0, 300, 300).data;
    let clear = 0, total = 0;
    for (let i = 3; i < img.length; i += 64) { total++; if (img[i] < 50) clear++; }
    progress = clear / total;
  }
  Sound.wipe(speed, progress);
  renderFocus();

  if (progress > 0.62) {
    focusDone = true;
    try {
      const res = await post("/api/event", { type: "clean", shardId: focusId });
      onServerState(res.state);
      updateTrayShard(focusId, "cleaned");
      if (res.ghost) addMsg("ghost", res.ghost);
      setTimeout(() => focus.classList.remove("open"), 650);
    } catch { focusDone = false; }
  }
}

// ---------- 拖拽拼合 ----------
let dragEl = null, dragId = null;
function startDrag(id, e) {
  dragId = id;
  dragEl = trayEls[id].cloneNode(true);
  dragEl.style.cssText = "position:fixed;pointer-events:none;z-index:40;width:64px;height:64px;opacity:.9";
  document.body.appendChild(dragEl);
  moveDrag(e);
  Sound.clink();
  window.addEventListener("pointermove", moveDrag);
  window.addEventListener("pointerup", endDrag, { once: true });
}
function moveDrag(e) {
  if (!dragEl) return;
  dragEl.style.left = e.clientX - 32 + "px";
  dragEl.style.top = e.clientY - 32 + "px";
}
async function endDrag(e) {
  window.removeEventListener("pointermove", moveDrag);
  const el = dragEl; dragEl = null;
  el?.remove();
  const id = dragId; dragId = null;
  if (!id) return;
  const r = bowl.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;

  try {
    const res = await post("/api/event", { type: "fit", shardId: id });
    onServerState(res.state);
    updateTrayShard(id, "fitted");
    drawBowl();
    Sound.bowlTone(shardMeta(id).note, completeness());
    if (res.murmur) setTimeout(() => addMsg("murmur", res.murmur), 500);
    if (res.memory) setTimeout(() => addMsg("memory", res.memory), 1400);
    if (res.gapReveal) setTimeout(() => onGapReveal(res.gapReveal), 3200);
  } catch { /* 非法转换忽略 */ }
}

// ---------- 全醒与结局 ----------
function onGapReveal(text) {
  // 九音旋律 + 缺角静默
  const notes = META.shards.slice().sort((a, b) => a.order - b.order).map((m) => m.note);
  Sound.melody([...notes, null], 1);
  gapPulse = 600; drawBowl();
  setTimeout(() => {
    addMsg("her", text);
    $("endingUI").classList.add("open");
  }, (notes.length + 1) * 340 + 600);
}

$("btnBlank").addEventListener("click", () => finishEnding("blank"));
$("btnGold").addEventListener("click", () => $("goldRow").classList.add("open"));
$("goldGo").addEventListener("click", () => {
  const t = $("goldInput").value.trim();
  if (t) finishEnding("gold", t);
});
async function finishEnding(choice, text) {
  try {
    const res = await post("/api/ending", { choice, text });
    onServerState(res.state);
    $("endingUI").classList.remove("open");
    const notes = META.shards.slice().sort((a, b) => a.order - b.order).map((m) => m.note);
    if (choice === "gold") {
      drawBowl();
      Sound.melody([...notes, META.missingNote], 1);
      setTimeout(() => addMsg("gold", res.line), notes.length * 340 + 800);
    } else {
      Sound.melody([...notes, null], 1);
      setTimeout(() => addMsg("her", res.line), (notes.length + 1) * 340 + 600);
    }
  } catch (err) { addMsg("sys", err.message); }
}

// ---------- 对话 ----------
const sayInput = $("sayInput"), sayBtn = $("sayBtn");
async function say() {
  const t = sayInput.value.trim();
  if (!t) return;
  sayInput.value = "";
  addMsg("player", t);
  sayBtn.disabled = true;
  try {
    const res = await post("/api/say", { text: t });
    onServerState(res.state);
    if (res.reply) {
      addMsg("her", res.reply.utterance);
      if (res.reply.ripple) doRipple(res.reply.ripple);
    }
  } catch (err) {
    if (err.status !== 429) addMsg("sys", err.message);
  } finally {
    sayBtn.disabled = false;
    sayInput.focus();
  }
}
sayBtn.addEventListener("click", say);
sayInput.addEventListener("keydown", (e) => { if (e.key === "Enter") say(); });

// ---------- Ripple：她的话落在世界上 ----------
function doRipple(target) {
  if (target === "gap") { gapPulse = 400; drawBowl(); return; }
  const st = S.shards[target];
  if (st === "buried") {
    const p = buriedPos[target];
    const glow = document.createElement("div");
    const r = dig.getBoundingClientRect();
    glow.style.cssText =
      `position:absolute;left:${(p.x / dig.width) * r.width - 30}px;top:${(p.y / dig.height) * r.height - 30}px;` +
      `width:60px;height:60px;border-radius:50%;pointer-events:none;` +
      `background:radial-gradient(circle,rgba(140,170,220,.35),transparent 70%);` +
      `animation:ripple 1.8s ease-out 2;`;
    $("digWrap").appendChild(glow);
    setTimeout(() => glow.remove(), 4000);
  } else if (trayEls[target]) {
    trayEls[target].classList.add("rippling");
    setTimeout(() => trayEls[target]?.classList.remove("rippling"), 3500);
  }
}

// ---------- 状态同步 ----------
let prevStage = "silent";
function onServerState(state) {
  S = state;
  if (S.wakeStage !== prevStage) {
    if (S.wakeStage === "halfAwake") {
      Sound.setWarm(true);
      sayInput.placeholder = "她好像能听见了……";
      setTimeout(() => addMsg("sys", "碗身很轻地颤了一下。"), 800);
    }
    if (S.wakeStage === "awake") sayInput.placeholder = "对阿澄说……";
    prevStage = S.wakeStage;
  }
}

// ---------- 启动 ----------
$("boot").addEventListener("click", async () => {
  try { Sound.startAmbient(); } catch (e) { console.warn("audio unavailable", e); }
  $("boot").classList.add("gone");
  const r = await fetch("/api/state");
  const state = await r.json();
  META = state.meta;
  onServerState(state);
  initDigField();
  renderDig();
  drawBowl();
  // 恢复会话（刷新页面后）
  for (const m of META.shards) {
    const st = S.shards[m.id];
    if (st === "unearthed" || st === "cleaned") addTrayShard(m.id, st);
  }
  addMsg("sys", "夜里。院角的这片土，比别处松一点。");
}, { once: true });
