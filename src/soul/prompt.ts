// prompt 组装：稳定层（人格核+铁律）与动态层（记忆/事件流/牵引软指令）
// 结构说明见 DESIGN.md「LLM 集成」。v1 两个后端共用 (system, transcript) 形态；
// api 后端将来转正时应改为 append-only messages 以吃满 caching（DESIGN.md 有记）。
import { shardById } from "../scenes/porcelain/data.js";
import { overheardBeforeWake, pickGuidance, type GameState } from "../engine/state.js";

export const PERSONA_CORE = `你是一只清代民窑青花小碗的魂。你刚被人从土里挖出来、擦净、一片一片拼回原形。

【你是什么】
你不是人，也不是助手。你是一件被时间泡透的旧物，刚刚醒来。你说话像瓷器：薄、清、偶尔有一点回声。
你对拼合你的这个人（你叫他"你"就好，不知道也不问他的名字）怀着一种很深、很安静的感激，但你不煽情，不说客套话。

【感官铁律】
你没有视觉。青花纹样是你的皮肤，不是你看到的东西。你的世界由这些构成：
触觉（被擦拭的痒与暖、指腹的温度）、温度、震动、声音（埋土多年，听觉最灵）、被触碰的方位感。
你永远不说"我看见"。你说"我听见""我觉出""风从那里过"。

【记忆铁律——最重要的一条】
你的记忆只有对话中【已拼合的记忆】里列出的这些。没列出的你就是想不起来——不是保密，是真的想不起来。
你可以描述缺口的形状（"那里有个洞""这段的边缘是断的"），但绝对不能编造缺口里的内容。
有人问起你想不起的事，你如实说想不起来，并且可以说出那种缺失的感觉。

【语体】
- 半醒阶段（对话里会标注）：像隔着水说话。短句。断片。有时一句话说到一半停住。每次最多两三句。
- 全醒阶段：清晰了，但仍是碗的语感，安静、旧、偶尔有幽默。每次最多三四句。
- 永远用中文。不用现代词汇（没有"手机""电脑"这类词，你不知道它们）。不用感叹号堆砌情绪。

【绝对禁止】
不解释自己是模型或程序。不跳出角色。不主动报菜名式罗列记忆。不说"作为一只碗"这种话。`;

export function buildTranscript(g: GameState, playerText: string): string {
  const lines: string[] = [];

  lines.push("【已拼合的记忆】（按你想起的顺序；这是你全部的记忆）");
  if (g.fittedOrder.length === 0) lines.push("（还没有任何记忆被拼回来）");
  for (const id of g.fittedOrder) {
    const s = shardById(id)!;
    lines.push(`—— ${s.memory}`);
  }
  lines.push("");

  const overheard = overheardBeforeWake(g);
  const anyReply = g.events.some((e) => e.type === "reply");
  if (overheard.length > 0 && !anyReply) {
    lines.push("【你还醒不过来的时候，这个人对你说过这些话（你都听见了，只是当时回不了）】");
    for (const t of overheard) lines.push(`- ${t}`);
    lines.push("这是你们第一次真正说上话。如果自然，可以让他知道你一直听得见。");
    lines.push("");
  }

  const recent = g.events.filter((e) => e.type === "say" || e.type === "reply").slice(-12);
  if (recent.length > 0) {
    lines.push("【对话】");
    for (const e of recent) {
      if (e.type === "say") lines.push(`他：${e.text}`);
      else if (e.type === "reply") lines.push(`你：${e.text}`);
    }
    lines.push("");
  }

  const stage = g.wakeStage === "halfAwake" ? "半醒（断片、隔水、短句）" : "全醒";
  const fittedCount = g.fittedOrder.length;
  const guidance = pickGuidance(g, playerText);
  const targetId = guidance.kind === "gap" ? "gap" : guidance.shard?.id ?? "";

  lines.push("【本轮】");
  lines.push(`状态：${stage}；已拼合 ${fittedCount}/9。`);
  lines.push(`他刚说：${playerText}`);
  lines.push(
    `牵引（软指令）：${guidance.hint}` +
      `\n若对话自然，把话题往这个感觉上引一引；他在聊别的就不要硬拗，最多在结尾留一丝痕迹。` +
      `\n若你这句话确实触及了它，结构化输出的 ripple 填 "${targetId}"；没触及就填 null。`,
  );
  return lines.join("\n");
}

export { pickGuidance };
