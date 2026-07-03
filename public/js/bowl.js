// bowl.js —— 《碎瓷》：清代民窑青花小碗的程序化几何与贴图
// 参考系：碗轴过原点，+y 向上，单位米；圈足着地面 y=0。
// buildBowlBase 与碎片共用此参考系：碎片 mesh 置于 (0,0,0) 即为拼合到位。
// 碗壁按 36° 分 10 扇区；index 9（324°..360°）是缺角，只有金缮片与之同形。
import * as THREE from "../vendor/three.module.js";

export const BOWL = { rimR: 0.062, footR: 0.030, height: 0.050, wall: 0.0042, sectorDeg: 36, gapIndex: 9 };

// 种子随机（禁 Math.random）：同种子同序列 → 刷新可复现；断口线只由边界索引播种 → 相邻片共用同一条线
function mulberry(seed){let s=seed>>>0;return()=>{s=(s+0x6D2B79F5)>>>0;let t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;}}

const SECTOR_RAD = BOWL.sectorDeg * Math.PI / 180;
const NA = 18, NT = 22;          // 角向 / 剖面网格分辨率（冒烟测试的拼缝比对依赖此顶点布局）
const PAT_W = 2048, PAT_H = 256; // 全周纹样画布：theta 0..360° × t 0..1（t=1 在画布顶部）
const TEX = 256;                 // 每片贴图画布 ≤512²，保证 wipe 重合成流畅

// 无 DOM（node 冒烟测试）时返回 null；几何与擦泥进度逻辑照常工作，仅不产生贴图
function makeCanvas(w, h){
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  return c;
}

// ---------------- 碗壁剖面 ----------------
// 外壁：二次贝塞尔（微凸，控制点外推）；内壁独立端点：底端沿剖面法向内收，
// 口沿处改为纯径向收 → 口沿是宽 wall 的平顶窄环，而不是斜坡。
const R0 = 0.032, Y0 = 0.012;                          // 壁根（接底盘外缘）
const RC = 0.050, YC = 0.028;                          // 外壁控制点
const R0i = R0 - BOWL.wall * 0.66, Y0i = Y0 + BOWL.wall * 0.75;
const RCi = RC - BOWL.wall * 0.90, YCi = YC + BOWL.wall * 0.25;
const R1i = BOWL.rimR - BOWL.wall;
function bez(a, b, c, t){ const s = 1 - t; return s*s*a + 2*s*t*b + t*t*c; }
const outerProfile = t => ({ r: bez(R0,  RC,  BOWL.rimR, t), y: bez(Y0,  YC,  BOWL.height, t) });
const innerProfile = t => ({ r: bez(R0i, RCi, R1i,       t), y: bez(Y0i, YCi, BOWL.height, t) });

// ---------------- 断口折线 ----------------
// 第 k 条断口线（k = 边界索引 mod 10）的抖动只由 k 播种：
// 片 i 的左缘与片 i-1 的右缘取同一条线 → 拼合严丝合缝；金缮片沿用边 9 与边 0。
const _edgeCache = new Map();
function edgeKnots(e){
  const k = ((e % 10) + 10) % 10;
  if (!_edgeCache.has(k)){
    const rnd = mulberry(k * 2654435761 + 1013);
    const nSeg = 2 + (rnd() < 0.5 ? 0 : 1);            // 2~3 段折线
    const ts = [0];
    for (let i = 1; i < nSeg; i++) ts.push(i/nSeg + (rnd() - 0.5) * 0.4/nSeg);
    ts.push(1);
    const AMP = 2.6 * Math.PI / 180;                   // 抖动幅度 ≤ ±3°
    const ds = [];
    for (let i = 0; i <= nSeg; i++) ds.push((rnd()*2 - 1) * AMP);
    _edgeCache.set(k, { ts, ds });
  }
  return _edgeCache.get(k);
}
// e 允许为 10（= 边 0 + 360°，供缺角/金缮片右缘用，三角函数值与边 0 相同）
function edgeTheta(e, t){
  const { ts, ds } = edgeKnots(e);
  let d = ds[ds.length - 1];
  for (let i = 0; i + 1 < ts.length; i++){
    if (t <= ts[i+1]){ d = ds[i] + (ds[i+1] - ds[i]) * ((t - ts[i]) / (ts[i+1] - ts[i])); break; }
  }
  return e * SECTOR_RAD + d;
}

// ---------------- 扇区实体几何 ----------------
// 封闭实体：外面 + 内面 + 两条断口侧面 + 口沿顶面条 + 底缘条。
// UV：u = 断口间归一化（=j/NA，θ 在固定 t 上对 j 线性），v = 剖面参数 t。
function buildSectorGeometry(sector){
  const outer = [], inner = [];
  for (let k = 0; k <= NT; k++){
    const t = k / NT, po = outerProfile(t), pi = innerProfile(t);
    const thA = edgeTheta(sector, t), thB = edgeTheta(sector + 1, t);
    const ro = [], ri = [];
    for (let j = 0; j <= NA; j++){
      const th = thA + (thB - thA) * j / NA;
      const c = Math.cos(th), s = Math.sin(th), u = j / NA;
      ro.push([po.r*c, po.y, po.r*s, u, t]);
      ri.push([pi.r*c, pi.y, pi.r*s, u, t]);
    }
    outer.push(ro); inner.push(ri);
  }
  const pos = [], uv = [], idx = [];
  // 每个面片独立顶点组 → computeVertexNormals 面内平滑、面间保留硬边
  function patch(get, rows, cols, flip){
    const base = pos.length / 3;
    for (let a = 0; a <= rows; a++) for (let b = 0; b <= cols; b++){
      const p = get(a, b); pos.push(p[0], p[1], p[2]); uv.push(p[3], p[4]);
    }
    for (let a = 0; a < rows; a++) for (let b = 0; b < cols; b++){
      const i00 = base + a*(cols+1) + b, i10 = i00 + cols + 1, i11 = i10 + 1, i01 = i00 + 1;
      if (flip) idx.push(i00, i11, i10,  i00, i01, i11);
      else      idx.push(i00, i10, i11,  i00, i11, i01);
    }
  }
  patch((k, j) => outer[k][j], NT, NA, false);                    // 外表面（法线朝外）
  patch((k, j) => inner[k][j], NT, NA, true);                     // 内表面（法线朝碗腔）
  patch((w, j) => (w ? inner[NT][j] : outer[NT][j]), 1, NA, false); // 口沿顶面条（朝上）
  patch((w, j) => (w ? inner[0][j]  : outer[0][j]),  1, NA, true);  // 底缘条（朝下）
  patch((k, w) => (w ? inner[k][0]  : outer[k][0]),  NT, 1, true);  // 断口侧面：θ 小的一侧
  patch((k, w) => (w ? inner[k][NA] : outer[k][NA]), NT, 1, false); // 断口侧面：θ 大的一侧
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------- 全周青花纹样画布（惰性单例） ----------------
let _pattern; // undefined=未生成，null=无 DOM
function getPatternCanvas(){
  if (_pattern !== undefined) return _pattern;
  const cv = makeCanvas(PAT_W, PAT_H);
  if (!cv){ _pattern = null; return null; }
  const g = cv.getContext("2d"), rnd = mulberry(20260702);
  g.fillStyle = "#e9e7e0";                                       // 微暖釉白
  g.fillRect(0, 0, PAT_W, PAT_H);
  for (let i = 0; i < 36; i++){                                  // 釉面暖斑（民窑釉色不匀）
    g.fillStyle = `rgba(213,203,183,${(0.04 + rnd()*0.07).toFixed(3)})`;
    const x = rnd()*PAT_W, y = rnd()*PAT_H, r = 30 + rnd()*90;
    g.beginPath(); g.ellipse(x, y, r, r*(0.3 + rnd()*0.4), rnd()*Math.PI, 0, Math.PI*2); g.fill();
  }
  const line = (t, w, a) => {
    g.strokeStyle = `rgba(47,77,120,${a})`; g.lineWidth = w;
    const y = (1 - t) * PAT_H;
    g.beginPath(); g.moveTo(0, y); g.lineTo(PAT_W, y); g.stroke();
  };
  line(0.94, 3, 0.85); line(0.885, 1.8, 0.65);                   // 口沿双细圈线
  line(0.09, 2.2, 0.55);                                         // 近足一圈
  // 缠枝/流水：节点首尾同值 → 0°/360° 无缝；分段二次曲线，逐段浓淡如笔意
  const K = 12, midY = PAT_H * 0.53, amp = PAT_H * 0.16;
  const wy = []; for (let i = 0; i < K; i++) wy.push(midY + (rnd()*2 - 1)*amp); wy.push(wy[0]);
  const cy = []; for (let i = 0; i < K; i++) cy.push((wy[i] + wy[i+1])/2 + (rnd()*2 - 1)*amp*0.9);
  const alpha = [], width = [];
  for (let i = 0; i < K; i++){ alpha.push(0.45 + rnd()*0.45); width.push(2.4 + rnd()*2.4); }
  const X = i => i / K * PAT_W;
  g.lineCap = "round";
  for (let i = 0; i < K; i++){
    for (const [dw, dy, da] of [[1, 0, 1], [0.5, 4, 0.45]]){     // 主笔 + 淡影
      g.strokeStyle = `rgba(47,77,120,${(alpha[i]*da).toFixed(3)})`;
      g.lineWidth = width[i] * dw;
      g.beginPath(); g.moveTo(X(i), wy[i] + dy);
      g.quadraticCurveTo((X(i) + X(i+1))/2, cy[i] + dy, X(i+1), wy[i+1] + dy);
      g.stroke();
    }
  }
  const waveY = x => { const f = x/PAT_W*K, i = Math.min(K-1, Math.floor(f)); return wy[i] + (wy[i+1]-wy[i])*(f-i); };
  for (let i = 0; i < 30; i++){                                  // 稀疏小叶点，画三份盖 0/360 接缝
    const x = rnd()*PAT_W, y = waveY(x) + (rnd()*2 - 1)*16;
    const rx = 2.5 + rnd()*4.5, ry = 1.2 + rnd()*2.2, rot = rnd()*Math.PI;
    g.fillStyle = `rgba(47,77,120,${(0.3 + rnd()*0.5).toFixed(3)})`;
    for (const off of [-PAT_W, 0, PAT_W]){
      g.beginPath(); g.ellipse(x + off, y, rx, ry, rot, 0, Math.PI*2); g.fill();
    }
  }
  _pattern = cv;
  return cv;
}

// 按行裁剪：断口有抖动 → 每行的裁剪窗随 t 平移，使 u∈[0,1] 恰好对应两条断口之间，
// 且每个像素采样的全周 θ 与几何一致 → 拼合后纹样跨片精确连续。跨 0°/360° 时分两段。
function drawShearedCrop(ctx, sector){
  const pat = getPatternCanvas();
  if (!pat) return;
  for (let y = 0; y < TEX; y++){
    const t = 1 - (y + 0.5) / TEX;
    const a = edgeTheta(sector, t) * 180/Math.PI, b = edgeTheta(sector + 1, t) * 180/Math.PI;
    let sx = a / 360 * PAT_W;
    const sw = (b - a) / 360 * PAT_W;
    sx = ((sx % PAT_W) + PAT_W) % PAT_W;
    const py = Math.min(PAT_H - 1, Math.floor((y + 0.5) / TEX * PAT_H));
    if (sx + sw <= PAT_W){
      ctx.drawImage(pat, sx, py, sw, 1, 0, y, TEX, 1);
    } else {
      const w1 = PAT_W - sx, f = w1 / sw;
      ctx.drawImage(pat, sx, py, w1, 1, 0, y, TEX * f, 1);
      ctx.drawImage(pat, 0, py, sw - w1, 1, TEX * f, y, TEX * (1 - f), 1);
    }
  }
}

// 泥壳：土棕底 + 种子噪点，初始全覆盖
function paintMud(ctx, seed){
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#4a3c2c";
  ctx.fillRect(0, 0, TEX, TEX);
  const rnd = mulberry(seed);
  for (let i = 0; i < 450; i++){
    ctx.fillStyle = rnd() < 0.5
      ? `rgba(56,44,30,${(0.25 + rnd()*0.35).toFixed(3)})`
      : `rgba(96,80,58,${(0.20 + rnd()*0.30).toFixed(3)})`;
    const x = rnd()*TEX, y = rnd()*TEX, r = 0.6 + rnd()*3.4;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI*2); ctx.fill();
  }
}

// 给碎片挂贴图与 userData（wipe / setMud / cleanProgress）
function attachSkin(mesh, sector){
  const G = 24;                                  // 擦净进度统计网格（与画布擦除近似同步）
  const cells = new Float32Array(G * G).fill(1);
  let mudOn = true;
  const patCv = makeCanvas(TEX, TEX), mudCv = makeCanvas(TEX, TEX), outCv = makeCanvas(TEX, TEX);
  let tex = null, octx = null, mctx = null;
  if (patCv && mudCv && outCv){
    drawShearedCrop(patCv.getContext("2d"), sector);
    mctx = mudCv.getContext("2d");
    paintMud(mctx, 900 + sector);
    octx = outCv.getContext("2d");
    tex = new THREE.CanvasTexture(outCv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    mesh.material.map = tex;
    mesh.material.needsUpdate = true;
  }
  const compose = () => {
    if (!octx) return;
    octx.drawImage(patCv, 0, 0);                 // 纹样不透明，无需先清空
    if (mudOn) octx.drawImage(mudCv, 0, 0);
    tex.needsUpdate = true;
  };
  compose();
  const cleanProgress = () => {
    if (!mudOn) return 1;
    let s = 0;
    for (let i = 0; i < cells.length; i++) s += cells[i];
    return Math.min(1, Math.max(0, 1 - s / cells.length));
  };
  mesh.userData = {
    index: sector,
    // 在 uv=(u,v) 处以 radius（0..1 相对宽度）擦泥；返回当前擦净进度 0..1
    wipe(u, v, radius){
      if (mudOn && radius > 0){
        if (mctx){
          const px = u * TEX, py = (1 - v) * TEX, pr = Math.max(2, radius * TEX);
          const grad = mctx.createRadialGradient(px, py, 0, px, py, pr);
          grad.addColorStop(0, "rgba(0,0,0,1)");
          grad.addColorStop(0.55, "rgba(0,0,0,0.85)");
          grad.addColorStop(1, "rgba(0,0,0,0)");
          mctx.globalCompositeOperation = "destination-out";
          mctx.fillStyle = grad;
          mctx.beginPath(); mctx.arc(px, py, pr, 0, Math.PI*2); mctx.fill();
          mctx.globalCompositeOperation = "source-over";
          compose();
        }
        for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++){
          const d = Math.hypot((gx + 0.5)/G - u, (gy + 0.5)/G - v);
          if (d < radius){
            const w = 1 - (d/radius)*(d/radius);
            cells[gy*G + gx] *= Math.max(0, 1 - w*1.25);
          }
        }
      }
      return cleanProgress();
    },
    // 整片泥壳开/关：on=埋藏态满泥；off=已擦净（存档恢复）
    setMud(on){
      mudOn = !!on;
      if (mudOn){ cells.fill(1); if (mctx) paintMud(mctx, 900 + sector); }
      else cells.fill(0);
      compose();
    },
    cleanProgress
  };
}

// ---------------- 导出 ----------------

// 完整无损的碗底：圈足 + 底盘（旋成体），顶面约 y=0.012；底盘上表面有极小的青花匠人记号
export function buildBowlBase(){
  const group = new THREE.Group();
  group.name = "bowlBase";
  const pts = [                                  // 剖面 (r, y)：底心 → 圈足着地 → 外缘 → 折回内底
    new THREE.Vector2(0.0002, 0.0045),
    new THREE.Vector2(0.0230, 0.0045),
    new THREE.Vector2(0.0262, 0.0000),
    new THREE.Vector2(BOWL.footR, 0.0000),
    new THREE.Vector2(0.0318, 0.0060),
    new THREE.Vector2(R0, Y0),                   // 底盘外缘 = 碗壁根部，与碎片衔接
    new THREE.Vector2(0.0298, 0.0120),
    new THREE.Vector2(0.0240, 0.0116),
    new THREE.Vector2(0.0150, 0.0114),
    new THREE.Vector2(0.0002, 0.0114)
  ];
  const body = new THREE.Mesh(
    new THREE.LatheGeometry(pts, 64),
    new THREE.MeshStandardMaterial({ color: 0xe9e7e0, roughness: 0.38, metalness: 0.02 })
  );
  body.name = "baseBody";
  group.add(body);

  // 匠人记号：一个不闭合的小圈 + 一点（剧情线索），微偏心更像手绘
  const markMat = new THREE.MeshStandardMaterial({ roughness: 0.38, metalness: 0.02, transparent: true });
  const cv = makeCanvas(64, 64);
  if (cv){
    const g = cv.getContext("2d");
    g.strokeStyle = "rgba(47,77,120,0.85)"; g.lineWidth = 5; g.lineCap = "round";
    g.beginPath(); g.arc(32, 32, 16, 0.4, 5.9); g.stroke();
    g.fillStyle = "rgba(47,77,120,0.8)";
    g.beginPath(); g.arc(38, 29, 4, 0, Math.PI*2); g.fill();
    markMat.map = new THREE.CanvasTexture(cv);
    markMat.map.colorSpace = THREE.SRGBColorSpace;
  } else {
    markMat.color.set(0x2f4d78);
  }
  const mark = new THREE.Mesh(new THREE.CircleGeometry(0.0065, 32), markMat);
  mark.name = "makerMark";
  mark.rotation.x = -Math.PI / 2;
  mark.position.set(0.0045, 0.01155, 0.0035);    // 贴在内底上方 0.15mm，避免 z-fighting
  group.add(mark);
  return group;
}

// 碎片 index 0..8（index 9 是缺角，不生成）
export function buildFragment(index){
  if (!Number.isInteger(index) || index < 0 || index > 8){
    throw new Error("buildFragment: index 必须是 0..8 的整数（9 是缺角）");
  }
  const mesh = new THREE.Mesh(
    buildSectorGeometry(index),
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.03 })
  );
  mesh.name = "shard-" + index;
  attachSkin(mesh, index);
  return { mesh, index };
}

// 金缮片：与缺角扇区（324°..360°）同形，断口沿用边 9 与边 0（+360°）→ 与两侧碎片严丝合缝
export function buildGoldFragment(){
  const mesh = new THREE.Mesh(
    buildSectorGeometry(BOWL.gapIndex),
    new THREE.MeshStandardMaterial({
      color: 0xd4af37, metalness: 0.92, roughness: 0.28,
      emissive: 0x3a2a08, emissiveIntensity: 0.4
    })
  );
  mesh.name = "goldShard";
  return mesh;
}
