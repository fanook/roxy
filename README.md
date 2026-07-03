# 碎瓷 —— 有灵魂的物品 · 场景一

一个交互式叙事作品的垂直切片。深夜院角，你蹲在一片松土前：把一只碎瓷碗（**阿澄**）从土里
一片一片挖出来、擦净、拼回去。她随拼合渐渐苏醒，可以对话——但她只记得你为她拼出的那些记忆。

> 产品总纲（十个场景、选片标尺、PGC 起步）与本场景完整设计见 [DESIGN.md](./DESIGN.md)。
> 项目级决策与当前状态见 [CLAUDE.md](./CLAUDE.md)。**这三份文档是单一事实源，改设计先改文档。**

## 玩法（第一人称固定视角，3D）

| 操作 | 交互 | 反馈 |
|---|---|---|
| 挖 | 在土面按住拖动 | 高度场真实下陷，瓷片露头（刨土沙沙声跟手）|
| 拾 | 点击出土的瓷片 | 飞到膝边布巾上 |
| 擦 | 点布巾上的脏瓷片 → 举到眼前 → 按住搓 | 泥壳擦除露出青花；擦净闪过一帧**残影** |
| 拼 | 点干净瓷片拿起 → 移到左凳碗上 → 再点一下 | 吸附拼合，响一声**碗鸣**，飘出**碎语**，解锁一段记忆 |
| 说 | 右栏输入框（任何阶段都能说）| 半醒前她不回但**听得见**；醒后引用 |

核心机制：

- **渐醒**：第 1 块拼合→碎语；第 3 块→半醒可对话；第 9 块→全醒→发现**缺角**（土里没有第十块）→ 结局二选一（留白 / 写一句话金缮填缺）
- **记忆约束**：她的全部记忆 = 已拼合碎片的记忆文本，system prompt 注入；没拼的她真的想不起来，只能描述"缺口的形状"
- **双通道牵引**：引擎确定性选牵引目标 → 给 LLM 软指令（情感通道）+ 结构化输出 `ripple` 字段驱动场景微光（操作通道）
- **碗是乐器**：九片 = 九个音，完整度 = 音色（哑→清），缺角 = 旋律里永远缺的那个音；全部声音 Web Audio 零素材合成

## 运行

```bash
npm install        # postinstall 自动把 three 的两个 vendor 文件拷进 public/vendor/
cp .env.example .env
npm run dev        # → http://localhost:3900
```

LLM 后端（`.env` 的 `SOUL_BACKEND`）：

| 值 | 说明 |
|---|---|
| `subscription`（默认）| Claude Agent SDK + 本机 Claude 订阅登录（`claude /login`）。**仅限本人使用**，实验期零 API 费用。单轮 ~35s（冷启动）。|
| `api` | `@anthropic-ai/sdk` + `ANTHROPIC_API_KEY`，按量计费。发布给任何第三方前必须切这个。|

开发小抄：`http://localhost:3900/?reset` 重开一局；`/2d.html` 是保留的旧 2D 原型；对局状态在服务进程内存里，重启服务即清零。

## 代码结构

```
src/
  server.ts             HTTP 服务 + /api/state|event|say|ending|reset
  engine/state.ts       状态机（碎片四态/渐醒/事件流）+ 确定性牵引选择
  soul/                 prompt 组装（人格核+铁律+记忆注入）+ subscription/api 双后端
  scenes/porcelain/     九块记忆/碎语/残影/钩子全文（作者手写，故事定稿勿随意改）
public/
  index.html            3D 版入口（左 3D 视口 + 右叙事栏）
  js/game.js            DOM/API 胶水 + bridge（叙事与配乐副作用）
  js/scene.js           Three.js 场景：灯光/土坑/碗/交互状态机（field|inspect|carry）
  js/bowl.js            碗几何：九片封闭实体 + 跨片连续青花贴图 + 可擦泥壳（agent 构建）
  js/terrain.js         可挖高度场：局部法线重算/顶点色随深度（agent 构建）
  audio.js              Web Audio 合成：刨土/擦拭/碗鸣/夜底床
  2d.html + app.js      旧 2D 原型（保留）
```

坑位备忘（改 3D 代码前先读）：

- bowl.js 几何约定 **x=r·cosθ, z=r·sinθ**；scene 侧任何角度→坐标换算都必须同向（曾因 sin/cos 用反出过两个镜像 bug）
- 碎片 geometry 原点在**碗心**（拼合位 = 原点对齐），质心离原点 ~5cm——摆放/点击/采样一律用包围盒中心
- three r180+ 是双文件分发：`three.module.js` + `three.core.js` 缺一不可（postinstall 已处理）
- 客户端与服务端碎片状态失步时以服务端为准（409 响应带回 state，scene.reconcile 对账）
