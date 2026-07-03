export interface SoulReply {
  utterance: string;
  ripple: string | null; // 命中的碎片 id 或 "gap"；未提及则 null
}

export interface SoulBackend {
  name: string;
  ask(system: string, transcript: string): Promise<SoulReply>;
}

export const REPLY_SCHEMA = {
  type: "object",
  properties: {
    utterance: { type: "string", description: "她说的话，简短，中文" },
    ripple: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description: "若这句话触及了本轮牵引目标，填目标 id（如 s4 或 gap）；否则 null",
    },
  },
  required: ["utterance", "ripple"],
  additionalProperties: false,
} as const;
