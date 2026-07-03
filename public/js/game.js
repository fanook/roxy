// 入口与叙事/API 胶水：DOM 侧边栏、对话、结局、以及供 scene 调用的 bridge（含全部叙事与配乐副作用）
// 3D 场景本体在 scene.js；Sound 来自全局 audio.js
import { initScene } from "./scene.js";

const $ = (id) => document.getElementById(id);
const post = async (path, body) => {
  const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (data.state) onServerState(data.state); // 409 带回服务端状态，供前端对账
    throw Object.assign(new Error(data.error || r.statusText), { status: r.status, data });
  }
  return data;
};

const stream = $("stream");
function addMsg(cls, text) {
  const div = document.createElement("div");
  div.className = `msg ${cls}`;
  div.textContent = text;
  stream.appendChild(div);
  stream.scrollTop = stream.scrollHeight;
}

let META = null, S = null, sceneApi = null;
const noteOf = (id) => META.shards.find((m) => m.id === id).note;
const completeness = () => S.fittedOrder.length / 9;
const orderedNotes = () => META.shards.slice().sort((a, b) => a.order - b.order).map((m) => m.note);

let prevStage = "silent";
function onServerState(state) {
  S = state;
  if (S.wakeStage !== prevStage) {
    if (S.wakeStage === "halfAwake") {
      Sound.setWarm(true);
      $("sayInput").placeholder = "她好像能听见了……";
      setTimeout(() => addMsg("sys", "碗身很轻地颤了一下。"), 800);
    }
    if (S.wakeStage === "awake") $("sayInput").placeholder = "对阿澄说……";
    prevStage = S.wakeStage;
  }
}

function onGapReveal(text) {
  Sound.melody([...orderedNotes(), null], 1);
  sceneApi.revealGap();
  setTimeout(() => {
    addMsg("her", text);
    $("endingUI").classList.add("open");
  }, 10 * 340 + 600);
}

// ---------- bridge：scene 的动作 → 服务端 + 叙事副作用 ----------
const bridge = {
  getState: () => S,
  async requestDig(shardId) {
    const res = await post("/api/event", { type: "dig", shardId });
    onServerState(res.state);
    if (S.fittedOrder.length === 0 && Object.values(S.shards).filter((s) => s !== "buried").length === 1) {
      addMsg("sys", "一片瓷。还裹着泥。拿起来，擦擦看。");
    }
    return res;
  },
  async requestClean(shardId) {
    const res = await post("/api/event", { type: "clean", shardId });
    onServerState(res.state);
    if (res.ghost) addMsg("ghost", res.ghost);
    return res;
  },
  async requestFit(shardId) {
    const res = await post("/api/event", { type: "fit", shardId });
    onServerState(res.state);
    Sound.bowlTone(noteOf(shardId), completeness());
    if (res.murmur) setTimeout(() => addMsg("murmur", res.murmur), 500);
    if (res.memory) setTimeout(() => addMsg("memory", res.memory), 1400);
    if (res.gapReveal) setTimeout(() => onGapReveal(res.gapReveal), 3200);
    return res;
  },
  hint(text) {
    const h = $("hint");
    h.textContent = text ?? "";
    h.classList.toggle("show", !!text);
  },
};

// ---------- 对话 ----------
async function say() {
  const input = $("sayInput"), btn = $("sayBtn");
  if (btn.disabled) return; // Enter 路径也要防重入（按钮 disabled 只拦点击）
  const t = input.value.trim();
  if (!t) return;
  input.value = "";
  addMsg("player", t);
  btn.disabled = true;
  try {
    const res = await post("/api/say", { text: t });
    onServerState(res.state);
    if (res.reply) {
      addMsg("her", res.reply.utterance);
      if (res.reply.ripple) sceneApi.ripple(res.reply.ripple);
    }
  } catch (err) {
    if (err.status !== 429) addMsg("sys", err.message);
  } finally {
    btn.disabled = false;
    input.focus();
  }
}
$("sayBtn").addEventListener("click", say);
$("sayInput").addEventListener("keydown", (e) => { if (e.key === "Enter") say(); });

// ---------- 结局 ----------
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
    const notes = orderedNotes();
    if (choice === "gold") {
      Sound.melody([...notes, META.missingNote], 1);
      setTimeout(() => sceneApi.fitGold(), notes.length * 340);
      setTimeout(() => addMsg("gold", res.line), notes.length * 340 + 900);
    } else {
      Sound.melody([...notes, null], 1);
      setTimeout(() => addMsg("her", res.line), (notes.length + 1) * 340 + 600);
    }
  } catch (err) { addMsg("sys", err.message); }
}

// ---------- 启动 ----------
$("boot").addEventListener("click", async () => {
  try { Sound.startAmbient(); } catch (e) { console.warn("audio unavailable", e); }
  $("boot").classList.add("gone");
  if (new URLSearchParams(location.search).has("reset")) await post("/api/reset");
  const state = await (await fetch("/api/state")).json();
  META = state.meta;
  onServerState(state);
  sceneApi = await initScene($("gl"), META, state, bridge);
  window.__cz = { get state() { return S; }, scene: sceneApi }; // E2E 调试钩子
  addMsg("sys", "夜里。院角的这片土，比别处松一点。");
  // 刷新恢复：九块已拼但还没选结局 → 重开结局 UI（否则 fit 事件已耗尽，结局永远打不开）
  if (S.fittedOrder.length === 9 && !S.endingChoice) {
    addMsg("her", META.gapRevealText);
    $("endingUI").classList.add("open");
  }
}, { once: true });
