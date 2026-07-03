// 订阅后端：@anthropic-ai/claude-agent-sdk，走本机 Claude 订阅登录（仅限本人使用）
import { query } from "@anthropic-ai/claude-agent-sdk";
import { REPLY_SCHEMA, type SoulBackend, type SoulReply } from "./types.js";

export function subscriptionBackend(model: string): SoulBackend {
  return {
    name: `subscription(${model})`,
    async ask(system, transcript): Promise<SoulReply> {
      const q = query({
        prompt: transcript,
        options: {
          systemPrompt: system,
          model,
          tools: [],
          maxTurns: 1,
          outputFormat: { type: "json_schema", schema: REPLY_SCHEMA as unknown as Record<string, unknown> },
        },
      });
      for await (const msg of q) {
        if (msg.type === "result") {
          if (msg.subtype === "success" && msg.structured_output) {
            return msg.structured_output as SoulReply;
          }
          throw new Error(`subscription backend failed: ${msg.subtype}`);
        }
      }
      throw new Error("subscription backend: no result message");
    },
  };
}
