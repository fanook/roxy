import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  newGame, applyAction, recordSay, recordReply, applyEnding,
  type GameState,
} from "./engine/state.js";
import { SHARDS, GAP_ANGLE, GAP_REVEAL, ENDING_BLANK, ENDING_GOLD_PREFIX, MISSING_NOTE } from "./scenes/porcelain/data.js";
import { createSoul, PERSONA_CORE, buildTranscript } from "./soul/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT ?? 3900);

const soul = createSoul();
let game: GameState = newGame();
let asking = false; // 单人单会话，最简并发闸

// 发给前端的碎片静态数据（不含记忆全文——记忆只在拼合事件里按块下发）
const shardsPublic = SHARDS.map((s) => ({ id: s.id, order: s.order, note: s.note, angle: s.angle }));

function publicState(g: GameState) {
  return {
    shards: g.shards,
    fittedOrder: g.fittedOrder,
    wakeStage: g.wakeStage,
    endingChoice: g.endingChoice,
    goldText: g.goldText,
    meta: { shards: shardsPublic, gapAngle: GAP_ANGLE, missingNote: MISSING_NOTE, gapRevealText: GAP_REVEAL },
  };
}

async function readBody(req: http.IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

function json(res: http.ServerResponse, code: number, data: unknown): void {
  res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

async function serveStatic(res: http.ServerResponse, urlPath: string): Promise<void> {
  const rel = urlPath === "/" ? "index.html" : urlPath.slice(1);
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (!file.startsWith(PUBLIC_DIR)) return json(res, 403, { error: "forbidden" });
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      "content-type": MIME[path.extname(file)] ?? "application/octet-stream",
      "cache-control": "no-store", // 开发期禁缓存，避免改完模块浏览器仍跑旧码
    });
    res.end(data);
  } catch {
    json(res, 404, { error: "not found" });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/api/state") {
      return json(res, 200, publicState(game));
    }

    if (url.pathname === "/favicon.ico") { res.writeHead(204); return res.end(); }

    if (req.method === "POST" && url.pathname === "/api/reset") {
      game = newGame();
      return json(res, 200, publicState(game));
    }

    // 操作事件：dig / clean / fit
    if (req.method === "POST" && url.pathname === "/api/event") {
      const { type, shardId } = await readBody(req);
      if (!["dig", "clean", "fit"].includes(type)) return json(res, 400, { error: "bad type" });
      const r = applyAction(game, type, shardId);
      if (!r) return json(res, 409, { error: "illegal transition", state: publicState(game) });
      const { shard, gapRevealed } = r;
      return json(res, 200, {
        state: publicState(game),
        ghost: type === "clean" ? shard.ghost : null,
        murmur: type === "fit" && game.wakeStage !== "silent" ? shard.murmur : null,
        memory: type === "fit" ? shard.memory : null,
        gapReveal: gapRevealed ? GAP_REVEAL : null,
      });
    }

    // 玩家发言：沉默期只记录；半醒后走 LLM
    if (req.method === "POST" && url.pathname === "/api/say") {
      const { text } = await readBody(req);
      if (typeof text !== "string" || !text.trim()) return json(res, 400, { error: "empty" });
      const t = text.trim().slice(0, 500);
      recordSay(game, t);

      const canTalk = game.wakeStage === "halfAwake" || game.wakeStage === "awake";
      if (!canTalk) return json(res, 200, { reply: null, state: publicState(game) });

      if (asking) return json(res, 429, { error: "她还在想上一句" });
      asking = true;
      try {
        const reply = await soul.ask(PERSONA_CORE, buildTranscript(game, t));
        recordReply(game, reply.utterance, reply.ripple);
        return json(res, 200, { reply, state: publicState(game) });
      } catch (err) {
        console.error("[soul]", err);
        return json(res, 502, { error: "她的声音断了一下，再说一次试试" });
      } finally {
        asking = false;
      }
    }

    // 结局
    if (req.method === "POST" && url.pathname === "/api/ending") {
      const { choice, text } = await readBody(req);
      if (choice !== "blank" && choice !== "gold") return json(res, 400, { error: "bad choice" });
      if (game.wakeStage !== "awake") return json(res, 409, { error: "not yet" });
      applyEnding(game, choice, text);
      const line = choice === "blank" ? ENDING_BLANK : `${ENDING_GOLD_PREFIX}\n“${(text ?? "").trim()}”`;
      return json(res, 200, { line, state: publicState(game) });
    }

    if (req.method === "GET") return serveStatic(res, url.pathname);
    return json(res, 404, { error: "not found" });
  } catch (err) {
    console.error(err);
    return json(res, 500, { error: "server error" });
  }
});

server.listen(PORT, () => {
  console.log(`碎瓷 · 阿澄  →  http://localhost:${PORT}   (soul: ${soul.name})`);
});
