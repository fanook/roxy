import * as THREE from "../vendor/three.module.js";

/**
 * SoilPatch —— 可挖掘的夜间松土高度场。
 * 局部坐标：几何中心为原点，+y 向上，单位米；顶面基准 y≈0，挖掘下限 y=-0.085。
 */

// 种子随机（项目禁用 Math.random，保证刷新可复现、相邻边一致）
function mulberry(seed){let s=seed>>>0;return()=>{s=(s+0x6D2B79F5)>>>0;let t=Math.imul(s^(s>>>15),1|s);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296;}}

const MAX_DIG_Y = -0.085;  // 挖掘深度下限（米）
const EXPOSED_Y = -0.028;  // exposure 判定：低于此高度视为已挖开
const BASE_R = 42 / 255, BASE_G = 33 / 255, BASE_B = 21 / 255; // 深壤棕 #2a2115

export class SoilPatch {
  constructor(opts = {}) {
    const { width = 1.25, depth = 0.95, segX = 110, segZ = 84, seed = 7 } = opts;
    this.width = width; this.depth = depth;
    this.segX = segX; this.segZ = segZ;
    this.seed = seed >>> 0;
    this._dx = width / segX;
    this._dz = depth / segZ;
    const nx = this._nx = segX + 1;
    const nz = this._nz = segZ + 1;

    const geo = new THREE.PlaneGeometry(width, depth, segX, segZ);
    geo.rotateX(-Math.PI / 2); // XY 立面 → XZ 水平面，+y 向上

    this._pos = geo.attributes.position;

    // 网格点 gi=iz*nx+ix ↔ 顶点索引：按顶点实际坐标取整建立映射，不依赖 three 内部顶点顺序
    this._v = new Uint32Array(nx * nz);
    for (let i = 0; i < this._pos.count; i++) {
      const ix = Math.round((this._pos.getX(i) + width / 2) / this._dx);
      const iz = Math.round((this._pos.getZ(i) + depth / 2) / this._dz);
      this._v[iz * nx + ix] = i;
    }

    this._h = new Float32Array(nx * nz);  // 高度场：dig/heightAt/法线共用的唯一数据源
    this._cn = new Float32Array(nx * nz); // 逐顶点颜色噪声（-1..1），固定不变，挖后复用保持土粒纹理稳定
    const rng = mulberry(this.seed ^ 0x5eed);

    geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(this._pos.count * 3), 3));
    this._col = geo.attributes.color;

    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const gi = iz * nx + ix;
        const x = ix * this._dx - width / 2;
        const z = iz * this._dz - depth / 2;
        // 松土起伏：两个八度的值噪声 + 中部微隆（像埋过东西）；边缘归零 → 顶面基准 y≈0
        // 幅度压到 ±0.005：油灯掠射角下，稍强的起伏就会被照成大片明暗斑
        const n1 = this._noise2(x * 9 + 31.7, z * 9 + 11.3);
        const n2 = this._noise2(x * 23 + 7.1, z * 23 + 3.9);
        const bump = ((n1 * 0.8 + n2 * 0.2) * 2 - 1) * 0.005;
        const rr = Math.min(1, Math.hypot(x / (width * 0.5), z / (depth * 0.5)));
        const k = 1 - rr;
        const dome = 0.008 * k * k * (3 - 2 * k);
        this._h[gi] = bump + dome;
        this._pos.setY(this._v[gi], this._h[gi]);
        this._cn[gi] = rng() * 2 - 1;
        this._recolor(gi);
      }
    }

    this._nrm = geo.attributes.normal;
    this._normalsRange(0, segX, 0, segZ); // 初始法线（与 dig 用同一套差分，避免接缝）

    // 挖掘只向下且不出初始平面范围：包围体一次算好并向下扩到挖掘下限，之后不再重算
    geo.computeBoundingBox();
    geo.boundingBox.min.y = MAX_DIG_Y;
    geo.computeBoundingSphere();
    geo.boundingSphere.radius += -MAX_DIG_Y;

    this.mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 1,
      metalness: 0,
    }));
    this.mesh.receiveShadow = true;
  }

  /** 在局部 (localX, localZ) 处往下压土，smoothstep 圆形衰减；只重算受影响顶点附近的法线 */
  dig(localX, localZ, radius = 0.055, strength = 0.011) {
    const { width, depth, segX, segZ, _nx: nx } = this;
    const ix0 = Math.max(0, Math.floor((localX - radius + width / 2) / this._dx));
    const ix1 = Math.min(segX, Math.ceil((localX + radius + width / 2) / this._dx));
    const iz0 = Math.max(0, Math.floor((localZ - radius + depth / 2) / this._dz));
    const iz1 = Math.min(segZ, Math.ceil((localZ + radius + depth / 2) / this._dz));
    if (ix0 > ix1 || iz0 > iz1) return;
    const r2 = radius * radius;
    let touched = false;
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const x = ix * this._dx - width / 2 - localX;
        const z = iz * this._dz - depth / 2 - localZ;
        const d2 = x * x + z * z;
        if (d2 > r2) continue;
        const s = Math.sqrt(d2) / radius;
        const fall = 1 - s * s * (3 - 2 * s); // 中心 1 → 边缘 0
        const gi = iz * nx + ix;
        const y = Math.max(this._h[gi] - strength * fall, MAX_DIG_Y);
        if (y >= this._h[gi]) continue;
        this._h[gi] = y;
        this._pos.setY(this._v[gi], y);
        this._recolor(gi); // 同步加深顶点色
        touched = true;
      }
    }
    if (!touched) return;
    // 法线依赖相邻高度：受影响范围外扩 1 圈即可全部覆盖，避免全网格 computeVertexNormals
    this._normalsRange(ix0 - 1, ix1 + 1, iz0 - 1, iz1 + 1);
    this._pos.needsUpdate = true;
    this._col.needsUpdate = true;
    this._nrm.needsUpdate = true;
  }

  /** 双线性插值取局部 (x,z) 处表面高度；出界按边缘取值 */
  heightAt(localX, localZ) {
    const { segX, segZ, _nx: nx, _h: h } = this;
    const gx = Math.min(segX, Math.max(0, (localX + this.width / 2) / this._dx));
    const gz = Math.min(segZ, Math.max(0, (localZ + this.depth / 2) / this._dz));
    const ix = Math.min(segX - 1, Math.floor(gx));
    const iz = Math.min(segZ - 1, Math.floor(gz));
    const fx = gx - ix, fz = gz - iz;
    const h00 = h[iz * nx + ix], h10 = h[iz * nx + ix + 1];
    const h01 = h[(iz + 1) * nx + ix], h11 = h[(iz + 1) * nx + ix + 1];
    return (h00 * (1 - fx) + h10 * fx) * (1 - fz) + (h01 * (1 - fx) + h11 * fx) * fz;
  }

  /** 圆内网格采样点中已挖开（低于 -0.028）的比例 0..1；圆内无采样点时返回 0 */
  exposure(localX, localZ, radius) {
    const { width, depth, segX, segZ, _nx: nx, _h: h } = this;
    const ix0 = Math.max(0, Math.floor((localX - radius + width / 2) / this._dx));
    const ix1 = Math.min(segX, Math.ceil((localX + radius + width / 2) / this._dx));
    const iz0 = Math.max(0, Math.floor((localZ - radius + depth / 2) / this._dz));
    const iz1 = Math.min(segZ, Math.ceil((localZ + radius + depth / 2) / this._dz));
    const r2 = radius * radius;
    let total = 0, open = 0;
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const x = ix * this._dx - width / 2 - localX;
        const z = iz * this._dz - depth / 2 - localZ;
        if (x * x + z * z > r2) continue;
        total++;
        if (h[iz * nx + ix] < EXPOSED_Y) open++;
      }
    }
    return total === 0 ? 0 : open / total;
  }

  // ---- 内部 ----

  // 整点格子哈希 → [0,1)：只由 seed 与格点坐标决定，相同 seed 的相邻采样天然一致
  _hash(i, j) {
    const s = (Math.imul(this.seed + 0x9E3779B9, 0x85EBCA6B)
      ^ Math.imul(i, 0xC2B2AE35) ^ Math.imul(j, 0x27D4EB2F)) >>> 0;
    return mulberry(s)();
  }

  // 值噪声：格点哈希 + smoothstep 双线性插值
  _noise2(x, z) {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    const fx = x - x0, fz = z - z0;
    const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
    const a = this._hash(x0, z0), b = this._hash(x0 + 1, z0);
    const c = this._hash(x0, z0 + 1), d = this._hash(x0 + 1, z0 + 1);
    const top = a + (b - a) * sx, bot = c + (d - c) * sx;
    return top + (bot - top) * sz;
  }

  // 高度 → 顶点色：越深越暗、越冷（压红抬蓝）；_cn 提供固定的土粒明暗噪声
  _recolor(gi) {
    const t = Math.min(1, Math.max(0, this._h[gi] / MAX_DIG_Y)); // 0=表面 1=最深
    const v = 1 + 0.2 * this._cn[gi];
    const dark = 1 - 0.62 * t;
    const i3 = this._v[gi] * 3, c = this._col.array;
    c[i3] = BASE_R * v * dark * (1 - 0.28 * t);
    c[i3 + 1] = BASE_G * v * dark * (1 - 0.14 * t);
    c[i3 + 2] = BASE_B * v * dark * (1 + 0.30 * t);
  }

  // 用高度场中心差分重算 [ix0..ix1]×[iz0..iz1] 范围内的法线（边界自动收缩为单侧差分）
  _normalsRange(ix0, ix1, iz0, iz1) {
    const { segX, segZ, _nx: nx, _h: h } = this;
    ix0 = Math.max(0, ix0); ix1 = Math.min(segX, ix1);
    iz0 = Math.max(0, iz0); iz1 = Math.min(segZ, iz1);
    const n = this._nrm.array;
    for (let iz = iz0; iz <= iz1; iz++) {
      for (let ix = ix0; ix <= ix1; ix++) {
        const il = Math.max(0, ix - 1), ir = Math.min(segX, ix + 1);
        const ib = Math.max(0, iz - 1), it = Math.min(segZ, iz + 1);
        const sx = (h[iz * nx + ir] - h[iz * nx + il]) / ((ir - il) * this._dx);
        const sz = (h[it * nx + ix] - h[ib * nx + ix]) / ((it - ib) * this._dz);
        // y=h(x,z) 曲面的法线 ∝ (-∂h/∂x, 1, -∂h/∂z)
        const inv = 1 / Math.sqrt(sx * sx + sz * sz + 1);
        const i3 = this._v[iz * nx + ix] * 3;
        n[i3] = -sx * inv; n[i3 + 1] = inv; n[i3 + 2] = -sz * inv;
      }
    }
  }
}
