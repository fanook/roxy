// 引擎：状态机、事件流、渐醒、确定性牵引目标选择
import { SHARDS, WAKE_THRESHOLDS, shardById, type Shard } from "../scenes/porcelain/data.js";

export type ShardState = "buried" | "unearthed" | "cleaned" | "fitted";
export type WakeStage = "silent" | "murmur" | "halfAwake" | "awake" | "ending";

export type GameEvent =
  | { type: "dig"; shardId: string; at: number }
  | { type: "clean"; shardId: string; at: number }
  | { type: "fit"; shardId: string; at: number }
  | { type: "say"; text: string; at: number }
  | { type: "reply"; text: string; ripple: string | null; at: number }
  | { type: "gapRevealed"; at: number }
  | { type: "ending"; choice: "blank" | "gold"; text?: string; at: number };

export interface GameState {
  shards: Record<string, ShardState>;
  fittedOrder: string[];        // 拼合顺序（= 记忆解锁顺序）
  wakeStage: WakeStage;
  events: GameEvent[];
  endingChoice: "blank" | "gold" | null;
  goldText: string | null;
}

export function newGame(): GameState {
  const shards: Record<string, ShardState> = {};
  for (const s of SHARDS) shards[s.id] = "buried";
  return { shards, fittedOrder: [], wakeStage: "silent", events: [], endingChoice: null, goldText: null };
}

function recomputeWake(g: GameState): void {
  if (g.wakeStage === "ending") return;
  const n = g.fittedOrder.length;
  if (n >= WAKE_THRESHOLDS.awake) g.wakeStage = "awake";
  else if (n >= WAKE_THRESHOLDS.halfAwake) g.wakeStage = "halfAwake";
  else if (n >= WAKE_THRESHOLDS.murmur) g.wakeStage = "murmur";
  else g.wakeStage = "silent";
}

const TRANSITIONS: Record<string, [ShardState, ShardState]> = {
  dig: ["buried", "unearthed"],
  clean: ["unearthed", "cleaned"],
  fit: ["cleaned", "fitted"],
};

/** 应用一个玩家操作事件；非法转换返回 null（前端不该发出，防御用） */
export function applyAction(
  g: GameState,
  type: "dig" | "clean" | "fit",
  shardId: string,
): { shard: Shard; gapRevealed: boolean } | null {
  const shard = shardById(shardId);
  if (!shard) return null;
  const [from, to] = TRANSITIONS[type];
  if (g.shards[shardId] !== from) return null;

  g.shards[shardId] = to;
  g.events.push({ type, shardId, at: Date.now() });

  let gapRevealed = false;
  if (type === "fit") {
    g.fittedOrder.push(shardId);
    recomputeWake(g);
    if (g.wakeStage === "awake" && !g.events.some((e) => e.type === "gapRevealed")) {
      g.events.push({ type: "gapRevealed", at: Date.now() });
      gapRevealed = true;
    }
  }
  return { shard, gapRevealed };
}

export function recordSay(g: GameState, text: string): void {
  g.events.push({ type: "say", text, at: Date.now() });
}

export function recordReply(g: GameState, text: string, ripple: string | null): void {
  g.events.push({ type: "reply", text, ripple, at: Date.now() });
}

export function applyEnding(g: GameState, choice: "blank" | "gold", text?: string): void {
  g.endingChoice = choice;
  g.goldText = choice === "gold" ? (text ?? "") : null;
  g.wakeStage = "ending";
  g.events.push({ type: "ending", choice, text, at: Date.now() });
}

/** 她沉默/碎语期听见的玩家发言（半醒后第一句可引用） */
export function overheardBeforeWake(g: GameState): string[] {
  const firstReply = g.events.findIndex((e) => e.type === "reply");
  const before = firstReply === -1 ? g.events : g.events.slice(0, firstReply);
  return before.filter((e): e is Extract<GameEvent, { type: "say" }> => e.type === "say").map((e) => e.text);
}

export interface GuidanceTarget {
  kind: "shard" | "gap" | "none";
  shard?: Shard;
  hint: string; // 给 LLM 的软指令内容
}

/**
 * 确定性牵引目标（v1）：
 * 1. 玩家最近发言命中未解锁碎片的钩子关键词 → 该碎片
 * 2. 否则 → 叙事顺序上最接近「最近拼合碎片」的未解锁碎片
 * 3. 全部拼完 → 缺角
 */
export function pickGuidance(g: GameState, lastPlayerText?: string): GuidanceTarget {
  const locked = SHARDS.filter((s) => g.shards[s.id] !== "fitted").sort((a, b) => a.order - b.order);

  if (locked.length === 0) {
    return {
      kind: "gap",
      hint: "全部记忆已拼合。她心里只剩缺角——她怎么碎的、以及『等我回来』之后没有下文这件事。让对话自然走向接受与告别。",
    };
  }

  if (lastPlayerText) {
    for (const s of locked) {
      if (s.hookKeywords.some((k) => lastPlayerText.includes(k))) {
        return { kind: "shard", shard: s, hint: s.hookText };
      }
    }
  }

  const lastFitted = g.fittedOrder.length ? shardById(g.fittedOrder[g.fittedOrder.length - 1]) : undefined;
  if (lastFitted) {
    let best = locked[0];
    for (const s of locked) {
      if (Math.abs(s.order - lastFitted.order) < Math.abs(best.order - lastFitted.order)) best = s;
    }
    return { kind: "shard", shard: best, hint: best.hookText };
  }
  return { kind: "shard", shard: locked[0], hint: locked[0].hookText };
}
