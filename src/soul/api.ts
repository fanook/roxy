// API 后端：@anthropic-ai/sdk + ANTHROPIC_API_KEY，发布给第三方时用
import Anthropic from "@anthropic-ai/sdk";
import { REPLY_SCHEMA, type SoulBackend, type SoulReply } from "./types.js";

export function apiBackend(model: string): SoulBackend {
  const client = new Anthropic();
  return {
    name: `api(${model})`,
    async ask(system, transcript): Promise<SoulReply> {
      const res = await client.messages.create({
        model,
        max_tokens: 1024,
        output_config: {
          effort: "low",
          format: { type: "json_schema", schema: REPLY_SCHEMA as unknown as Record<string, unknown> },
        },
        cache_control: { type: "ephemeral" },
        system,
        messages: [{ role: "user", content: transcript }],
      });
      if (res.stop_reason === "refusal") {
        return { utterance: "……（她沉默了一会儿）", ripple: null };
      }
      const text = res.content.find((b) => b.type === "text");
      if (!text || text.type !== "text") throw new Error("api backend: no text block");
      return JSON.parse(text.text) as SoulReply;
    },
  };
}
