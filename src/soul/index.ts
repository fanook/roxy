import { subscriptionBackend } from "./subscription.js";
import { apiBackend } from "./api.js";
import type { SoulBackend } from "./types.js";

export function createSoul(): SoulBackend {
  const backend = process.env.SOUL_BACKEND ?? "subscription";
  const model = process.env.SOUL_MODEL ?? (backend === "api" ? "claude-opus-4-8" : "opus");
  if (backend === "api") return apiBackend(model);
  if (backend === "subscription") return subscriptionBackend(model);
  throw new Error(`unknown SOUL_BACKEND: ${backend}`);
}

export type { SoulBackend, SoulReply } from "./types.js";
export { PERSONA_CORE, buildTranscript } from "./prompt.js";
