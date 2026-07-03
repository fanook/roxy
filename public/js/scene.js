// 3D 场景与交互：第一人称固定视角（跪在院角土坑前），鼠标视差环顾。
// 依赖 bowl.js（碗几何/贴图）与 terrain.js（可挖土层）；叙事与 API 副作用全部经 bridge 回调 game.js。
import * as THREE from "../vendor/three.module.js";
import { BOWL, buildBowlBase, buildFragment, buildGoldFragment } from "./bowl.js";
import { SoilPatch } from "./terrain.js";

function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------- 布局常量（米） ----------
// 摆位原则：土坑正前，凳在左前、布巾在右前（膝边）、灯在右侧土坑外——三者都不得压进土坑范围
const SOIL_POS = new THREE.Vector3(0, 0, -1.02);
const SOIL_SIZE = { w: 0.95, d: 0.72 };
const CAM_POS = new THREE.Vector3(0, 0.92, 0.10);
const CAM_TARGET = new THREE.Vector3(0, 0.0, -0.95);
const STOOL_POS = new THREE.Vector3(-0.52, 0.15, -0.55);
const STOOL_H = 0.30;
const CLOTH_POS = new THREE.Vector3(0.36, 0.002, -0.50);
const LAMP_POS = new THREE.Vector3(0.55, 0, -0.95);
const EXPOSE_Y = -0.030;      // 埋深：碎片顶点最高处
const EXPOSE_THRESHOLD = 0.5; // exposure 比例 → 触发 dig 事件

export async function initScene(container, meta, state, bridge) {
  // ---------- renderer / scene / camera ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x090b0f);
  scene.fog = new THREE.Fog(0x090b0f, 2.0, 6.5);

  const camera = new THREE.PerspectiveCamera(60, container.clientWidth / container.clientHeight, 0.05, 40);
  camera.position.copy(CAM_POS);
  camera.lookAt(CAM_TARGET);
  const baseQuat = camera.quaternion.clone();

  new ResizeObserver(() => {
    camera.aspect = container.clientWidth / container.clientHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(container.clientWidth, container.clientHeight);
  }).observe(container);

  // ---------- 灯光 ----------
  scene.add(new THREE.HemisphereLight(0x1f2733, 0x0f0c08, 0.5));
  const moon = new THREE.DirectionalLight(0x7f93b8, 0.28);
  moon.position.set(2.5, 4, 1.5);
  scene.add(moon);

  const lampGroup = new THREE.Group();
  lampGroup.position.copy(LAMP_POS);
  const lampHolder = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.035, 0.10, 10),
    new THREE.MeshStandardMaterial({ color: 0x1c1610, roughness: 0.9 }),
  );
  lampHolder.position.y = 0.05;
  const flame = new THREE.Mesh(
    new THREE.SphereGeometry(0.011, 10, 8),
    new THREE.MeshStandardMaterial({ color: 0xffc27a, emissive: 0xff9a3d, emissiveIntensity: 3.2 }),
  );
  flame.position.y = 0.106;
  const lamp = new THREE.PointLight(0xff9a3d, 2.4, 3.2, 2);
  lamp.position.y = 0.24; // 稍抬离地：掠射角越低，土面噪声起伏的明暗对比越剧烈
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.bias = -0.0004;
  lamp.shadow.normalBias = 0.03; // 高度场斜面上的 acne 主要靠这个压
  lamp.shadow.camera.near = 0.05;
  lampGroup.add(lampHolder, flame, lamp);
  scene.add(lampGroup);

  // ---------- 环境：地面 / 院墙 ----------
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(8, 40),
    new THREE.MeshStandardMaterial({ color: 0x15110c, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.016; // 低于土面噪声下限，避免土坑边缘与地面穿插成斑
  ground.receiveShadow = true;
  scene.add(ground);

  const wallMat = new THREE.MeshStandardMaterial({ color: 0x17130e, roughness: 1 });
  const wall1 = new THREE.Mesh(new THREE.BoxGeometry(6, 2.2, 0.1), wallMat);
  wall1.position.set(-0.5, 1.1, -2.6);
  const wall2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 2.2, 6), wallMat);
  wall2.position.set(-2.2, 1.1, -0.8);
  scene.add(wall1, wall2);

  // 星子（极稀疏）
  {
    const rnd = mulberry(3);
    const pts = [];
    for (let i = 0; i < 140; i++) {
      const a = rnd() * Math.PI * 2, r = 12 + rnd() * 18;
      pts.push(Math.cos(a) * r, 6 + rnd() * 14, Math.sin(a) * r);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x5a6a86, size: 0.02, sizeAttenuation: true, transparent: true, opacity: 0.7 })));
  }

  // ---------- 土坑 ----------
  const soil = new SoilPatch({ width: SOIL_SIZE.w, depth: SOIL_SIZE.d, seed: 7 });
  soil.mesh.receiveShadow = true;
  const soilGroup = new THREE.Group();
  soilGroup.position.copy(SOIL_POS);
  soilGroup.add(soil.mesh);
  scene.add(soilGroup);
  const soilLocal = (worldPt) => soilGroup.worldToLocal(worldPt.clone());

  // ---------- 凳子与碗 ----------
  const stool = new THREE.Mesh(
    new THREE.CylinderGeometry(0.115, 0.10, STOOL_H, 14),
    new THREE.MeshStandardMaterial({ color: 0x221a11, roughness: 0.85 }),
  );
  stool.position.copy(STOOL_POS);
  stool.castShadow = stool.receiveShadow = true;
  scene.add(stool);

  const bowlGroup = new THREE.Group();
  bowlGroup.position.set(STOOL_POS.x, STOOL_POS.y + STOOL_H / 2 + 0.001, STOOL_POS.z);
  bowlGroup.add(buildBowlBase());
  scene.add(bowlGroup);

  // 碗区补光：不然油灯离得远，拼上的青花在暗处看不清（E2E 观察）
  const bowlFill = new THREE.PointLight(0xffb070, 0.5, 0.9, 2);
  bowlFill.position.set(STOOL_POS.x + 0.10, STOOL_POS.y + STOOL_H / 2 + 0.22, STOOL_POS.z + 0.12);
  scene.add(bowlFill);

  // carry 模式的悬停靶面：碗口沿高度的一块不可见圆盘，
  // 否则鼠标指向碗的远侧时射线越过凳面落到远处地面，碎片永远凑不进吸附距离（E2E 实测）
  const bowlHover = new THREE.Mesh(
    new THREE.CircleGeometry(0.17, 24),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
  );
  bowlHover.rotation.x = -Math.PI / 2;
  bowlHover.position.set(STOOL_POS.x, STOOL_POS.y + STOOL_H / 2 + BOWL.height + 0.005, STOOL_POS.z);
  scene.add(bowlHover);

  // 缺角微光：口沿处的一段弧线
  const gapGlow = (() => {
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const a = THREE.MathUtils.degToRad(meta.gapAngle + (i / 24) * BOWL.sectorDeg);
      // bowl.js 几何约定：x = r·cosθ, z = r·sinθ（评审曾抓出 sin/cos 用反导致弧线画错扇区）
      pts.push(new THREE.Vector3(Math.cos(a) * (BOWL.rimR + 0.002), BOWL.height, Math.sin(a) * (BOWL.rimR + 0.002)));
    }
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(pts),
      new THREE.LineBasicMaterial({ color: 0xb09678, transparent: true, opacity: 0 }),
    );
    line.visible = false;
    bowlGroup.add(line);
    return line;
  })();

  // ---------- 布巾（托盘） ----------
  const cloth = new THREE.Mesh(
    new THREE.PlaneGeometry(0.42, 0.30),
    new THREE.MeshStandardMaterial({ color: 0x262019, roughness: 1 }),
  );
  cloth.rotation.x = -Math.PI / 2;
  cloth.position.copy(CLOTH_POS);
  cloth.receiveShadow = true;
  scene.add(cloth);
  const clothSlot = (i) => new THREE.Vector3(
    CLOTH_POS.x - 0.13 + (i % 3) * 0.13,
    CLOTH_POS.y,
    CLOTH_POS.z - 0.09 + Math.floor(i / 3) * 0.09,
  );

  // ---------- 碎片 ----------
  /** id -> { mesh, meta, mode, soilLocalPos, slot, fittedWorld() } */
  const frags = {};
  const rnd = mulberry(21);
  const soilSpots = [];
  meta.shards.forEach((m, i) => {
    const col = i % 3, row = Math.floor(i / 3);
    soilSpots.push(new THREE.Vector3(
      -SOIL_SIZE.w / 2 + 0.17 + col * ((SOIL_SIZE.w - 0.34) / 2) + (rnd() - 0.5) * 0.12,
      0,
      -SOIL_SIZE.d / 2 + 0.15 + row * ((SOIL_SIZE.d - 0.30) / 2) + (rnd() - 0.5) * 0.07,
    ));
  });

  let slotCounter = 0;
  const bbox = new THREE.Box3();
  function settleOn(mesh, targetY, mode /* 'top'|'bottom' */) {
    // 旋转后按包围盒贴地/定深，姿态任意时都稳
    mesh.updateMatrixWorld(true);
    bbox.setFromObject(mesh);
    mesh.position.y += targetY - (mode === "top" ? bbox.max.y : bbox.min.y);
  }

  for (const m of meta.shards) {
    const { mesh } = buildFragment(m.order - 1);
    mesh.castShadow = true;
    mesh.userData.shardId = m.id;
    const f = frags[m.id] = {
      mesh, meta: m, mode: "hidden", slot: -1,
      soilLocalPos: soilSpots[m.order - 1],
      fittedWorld: () => {
        mesh.geometry.computeBoundingSphere();
        return bowlGroup.localToWorld(mesh.geometry.boundingSphere.center.clone());
      },
    };
    scene.add(mesh);
    applyFragState(f, state.shards[m.id], true);
  }

  function placeBuried(f) {
    const world = soilGroup.localToWorld(f.soilLocalPos.clone());
    f.mesh.rotation.set(rnd() * 0.9 + 0.9, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.8);
    f.mesh.position.set(world.x, 0, world.z);
    settleOn(f.mesh, EXPOSE_Y, "top");
    // 几何原点在碗心，质心偏离原点 ~4-5cm：把包围盒中心平移到埋点上，
    // 否则 exposure 采样圆与玩家看到的瓷片位置错开，挖开了也不触发出土
    f.mesh.updateMatrixWorld(true);
    bbox.setFromObject(f.mesh);
    const c = bbox.getCenter(new THREE.Vector3());
    f.mesh.position.x += world.x - c.x;
    f.mesh.position.z += world.z - c.z;
    f.mesh.userData.setMud(true);
  }
  function placeOnCloth(f, clean) {
    if (f.slot < 0) f.slot = slotCounter++;
    const p = clothSlot(f.slot);
    f.mesh.rotation.set(-Math.PI / 2 + 0.35, rnd() * Math.PI * 2, 0);
    f.mesh.position.set(p.x, 0, p.z);
    settleOn(f.mesh, CLOTH_POS.y + 0.001, "bottom");
    if (clean) f.mesh.userData.setMud(false);
  }
  function placeFitted(f) {
    bowlGroup.add(f.mesh);
    f.mesh.position.set(0, 0, 0);
    f.mesh.rotation.set(0, 0, 0);
    f.mesh.userData.setMud(false);
  }
  function applyFragState(f, serverState, initial) {
    if (serverState === "buried") { f.mode = "buried"; placeBuried(f); }
    else if (serverState === "unearthed") { f.mode = "cloth-dirty"; placeOnCloth(f, false); }
    else if (serverState === "cleaned") { f.mode = "cloth-clean"; placeOnCloth(f, true); }
    else if (serverState === "fitted") { f.mode = "fitted"; placeFitted(f); }
  }
  /** 客户端与服务端失步时（请求失败/409）以服务端为准重摆该碎片，杜绝永久卡死与重试风暴 */
  function reconcile(f) {
    const server = bridge.getState().shards[f.meta.id];
    const clientEquiv =
      f.mode === "buried" || f.mode === "insoil" ? "buried"
      : f.mode === "cloth-dirty" || f.mode === "inspect" ? "unearthed"
      : f.mode === "cloth-clean" || f.mode === "carry" ? "cleaned"
      : f.mode === "fitted" ? "fitted" : null;
    if (server !== clientEquiv) applyFragState(f, server);
  }
  /** 平滑放回布巾（inspect 退出 / carry 取消 / fit 失败共用） */
  function returnToCloth(f, clean, onDone) {
    f.mode = "moving";
    const { pos, quat } = clothPose(f, clean);
    tween(f.mesh, pos, quat, 0.4, () => {
      f.mode = clean ? "cloth-clean" : "cloth-dirty";
      onDone?.();
    });
  }
  if (state.endingChoice === "gold") addGold(false);
  else if (state.fittedOrder.length === 9) { gapGlow.visible = true; }

  // ---------- 简易补间 ----------
  const tweens = [];
  function tween(mesh, toPos, toQuat, dur, onDone) {
    tweens.push({
      mesh, t: 0, dur,
      fromPos: mesh.position.clone(), toPos,
      fromQuat: mesh.quaternion.clone(), toQuat,
      onDone,
    });
  }
  function tickTweens(dt) {
    for (let i = tweens.length - 1; i >= 0; i--) {
      const tw = tweens[i];
      tw.t += dt;
      const k = Math.min(1, tw.t / tw.dur);
      const e = 1 - (1 - k) * (1 - k); // easeOutQuad
      tw.mesh.position.lerpVectors(tw.fromPos, tw.toPos, e);
      tw.mesh.quaternion.slerpQuaternions(tw.fromQuat, tw.toQuat, e);
      if (k >= 1) { tweens.splice(i, 1); tw.onDone?.(); }
    }
  }
  // 计算“放到布上”的目标位姿（用影子物体摆好再读数）
  const probe = new THREE.Object3D();
  function clothPose(f, clean) {
    const keepPos = f.mesh.position.clone(), keepQuat = f.mesh.quaternion.clone();
    placeOnCloth(f, false);
    if (clean) f.mesh.userData.setMud(false);
    const pos = f.mesh.position.clone(), quat = f.mesh.quaternion.clone();
    f.mesh.position.copy(keepPos); f.mesh.quaternion.copy(keepQuat);
    return { pos, quat };
  }

  // ---------- 交互 ----------
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let mode = "field"; // field | inspect | carry
  let digging = false, rubbing = false;
  let inspectId = null, carryId = null;
  let lastDigPt = null, digStrokes = 0;
  const inFlight = new Set();
  let parallax = { x: 0, y: 0 };

  function setPointer(e) {
    const r = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -((e.clientY - r.top) / r.height) * 2 + 1;
  }
  function cast(objects) {
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(objects, false)[0] ?? null;
  }
  const pickables = () => Object.values(frags)
    .filter((f) => f.mode === "insoil" || f.mode === "cloth-dirty" || f.mode === "cloth-clean")
    .map((f) => f.mesh);

  renderer.domElement.addEventListener("pointermove", (e) => {
    setPointer(e);
    if (mode !== "inspect") {
      parallax.x = pointer.x; parallax.y = pointer.y;
    }
    if (digging && mode === "field") doDig(e);
    if (rubbing && mode === "inspect") doRub(e);
    updateCursor();
  });

  renderer.domElement.addEventListener("pointerdown", (e) => {
    setPointer(e);
    if (mode === "inspect") {
      const f = frags[inspectId];
      if (cast([f.mesh])) { rubbing = true; doRub(e); }
      else exitInspect();
      return;
    }
    if (mode === "carry") { tryPlace(); return; }
    // field
    const hit = cast(pickables());
    if (hit) {
      const f = frags[hit.object.userData.shardId];
      if (f.mode === "insoil") pickUp(f);
      else if (f.mode === "cloth-dirty") enterInspect(f);
      else if (f.mode === "cloth-clean") enterCarry(f);
      return;
    }
    if (cast([soil.mesh])) { digging = true; doDig(e); }
  });
  window.addEventListener("pointerup", () => { digging = false; rubbing = false; lastDigPt = null; });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (mode === "inspect") exitInspect();
      else if (mode === "carry") cancelCarry();
    }
  });

  function updateCursor() {
    let c = "default";
    if (mode === "inspect") c = "grab";
    else if (mode === "carry") c = "grabbing";
    else if (cast(pickables())) c = "grab";
    else if (cast([soil.mesh])) c = "crosshair";
    renderer.domElement.style.cursor = c;
  }

  // ---- 挖 ----
  function doDig(e) {
    const hit = cast([soil.mesh]);
    if (!hit) return;
    const local = soilLocal(hit.point);
    const speed = lastDigPt ? Math.min(1, hit.point.distanceTo(lastDigPt) / 0.06) : 0.4;
    lastDigPt = hit.point.clone();
    soil.dig(local.x, local.z);
    Sound.dig(speed);
    if (++digStrokes % 5 === 0) checkExposure();
  }
  async function checkExposure() {
    for (const f of Object.values(frags)) {
      if (f.mode !== "buried" || inFlight.has(f.meta.id)) continue;
      const exp = soil.exposure(f.soilLocalPos.x, f.soilLocalPos.z, 0.07);
      if (exp > EXPOSE_THRESHOLD) {
        inFlight.add(f.meta.id);
        try {
          await bridge.requestDig(f.meta.id);
          f.mode = "insoil";
          bridge.hint("点 击 · 拾 起");
        } catch { reconcile(f); }
        finally { inFlight.delete(f.meta.id); }
      }
    }
  }

  // ---- 拾起 ----
  function pickUp(f) {
    f.mode = "moving";
    Sound.clink();
    const { pos, quat } = clothPose(f, false);
    tween(f.mesh, pos, quat, 0.4, () => { f.mode = "cloth-dirty"; bridge.hint("点 它 · 擦 擦 看"); });
  }

  // ---- 擦（inspect） ----
  const INSPECT_OFFSET = new THREE.Vector3(0.02, -0.03, -0.26);
  function enterInspect(f) {
    mode = "inspect"; inspectId = f.meta.id; f.mode = "inspect";
    bridge.hint("按 住 · 擦 泥 · 空 处 点 击 放 回");
    // 目标位姿：碎片外侧面朝向相机
    const θm = THREE.MathUtils.degToRad(f.meta.angle + BOWL.sectorDeg / 2);
    const outDir = new THREE.Vector3(Math.cos(θm), 0.4, Math.sin(θm)).normalize(); // 同 bowl.js: x=cos, z=sin
    const toCam = new THREE.Quaternion().setFromUnitVectors(outDir, new THREE.Vector3(0, 0, 1));
    const worldQuat = camera.quaternion.clone().multiply(toCam);
    const worldPos = camera.localToWorld(INSPECT_OFFSET.clone());
    tween(f.mesh, worldPos, worldQuat, 0.45);
  }
  let cleanFired = false;
  async function doRub(e) {
    const f = frags[inspectId];
    const hit = cast([f.mesh]);
    if (!hit || !hit.uv) return;
    const progress = f.mesh.userData.wipe(hit.uv.x, hit.uv.y, 0.09);
    Sound.wipe(0.6, progress);
    // 阈值 0.45：检视视角只能擦到可见面，UV 全域进度收敛在 ~0.57，0.62 真人擦不满（E2E 实测）
    if (progress > 0.45 && !cleanFired && !inFlight.has(f.meta.id)) {
      cleanFired = true;
      inFlight.add(f.meta.id);
      const id = f.meta.id;
      try {
        await bridge.requestClean(id);
        f.mesh.userData.setMud(false);
        // 过期闭包防护：650ms 后仍在检视同一片才代为退出
        setTimeout(() => { if (inspectId === id) exitInspect(true); }, 650);
      } catch { reconcile(f); }
      finally { inFlight.delete(f.meta.id); cleanFired = false; }
    }
  }
  function exitInspect(cleaned = false) {
    const f = frags[inspectId];
    mode = "field"; inspectId = null; rubbing = false;
    if (!f) return;
    const isClean = cleaned || bridge.getState().shards[f.meta.id] === "cleaned";
    returnToCloth(f, isClean, () => bridge.hint(isClean ? "拿 起 · 放 到 碗 上" : null));
  }

  // ---- 拼（carry） ----
  let slotGhost = null;
  function enterCarry(f) {
    mode = "carry"; carryId = f.meta.id; f.mode = "carry";
    Sound.clink();
    bridge.hint("对 到 碗 上 · 再 点 一 下");
    slotGhost = new THREE.LineSegments(
      new THREE.EdgesGeometry(f.mesh.geometry, 25),
      new THREE.LineBasicMaterial({ color: 0x5a7290, transparent: true, opacity: 0 }),
    );
    bowlGroup.add(slotGhost);
  }
  function carryFollow() {
    const f = frags[carryId];
    const hit = cast([bowlHover, soil.mesh, ground, cloth, stool]);
    const target = hit
      ? hit.point.clone().add(new THREE.Vector3(0, 0.07, 0.02))
      : camera.localToWorld(new THREE.Vector3(pointer.x * 0.3, pointer.y * 0.2 - 0.05, -0.5));
    f.mesh.position.lerp(target, 0.25);
    const nearBowl = f.mesh.position.distanceTo(f.fittedWorld()) < 0.22;
    if (slotGhost) slotGhost.material.opacity += ((nearBowl ? 0.3 : 0) - slotGhost.material.opacity) * 0.1;
    const targetQuat = nearBowl ? bowlGroup.quaternion : new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.0, 0, 0));
    f.mesh.quaternion.slerp(targetQuat, 0.12);
  }
  async function tryPlace() {
    const f = frags[carryId];
    if (!f) return;
    if (f.mesh.position.distanceTo(f.fittedWorld()) < 0.16) {
      if (inFlight.has(f.meta.id)) return;
      inFlight.add(f.meta.id);
      // 先退出 carry 再 await：挂起期间的 Escape/再次点击不会再打到本片（评审 blocker）
      endCarry();
      f.mode = "moving";
      try {
        await bridge.requestFit(f.meta.id);
        // 世界系补到拼合位，再挂进 bowlGroup 归零
        const fittedQuat = bowlGroup.getWorldQuaternion(new THREE.Quaternion());
        const fittedPos = new THREE.Vector3();
        bowlGroup.getWorldPosition(fittedPos);
        tween(f.mesh, fittedPos, fittedQuat, 0.3, () => {
          placeFitted(f);
          f.mode = "fitted";
          bridge.hint(null);
        });
      } catch {
        reconcile(f);
        if (f.mode !== "fitted") returnToCloth(f, true);
      }
      finally { inFlight.delete(f.meta.id); }
    } else {
      cancelCarry();
    }
  }
  function cancelCarry() {
    if (!carryId) return;
    const f = frags[carryId];
    endCarry();
    returnToCloth(f, true);
  }
  function endCarry() {
    mode = "field"; carryId = null;
    if (slotGhost) { bowlGroup.remove(slotGhost); slotGhost.geometry.dispose(); slotGhost = null; }
  }

  // ---------- 金缮 / 缺角 / ripple ----------
  function addGold(animated) {
    const gold = buildGoldFragment();
    gold.castShadow = true;
    bowlGroup.add(gold);
    gapGlow.visible = false;
    if (animated) {
      const finalPos = gold.position.clone();
      gold.position.y += 0.14;
      tween(gold, finalPos, gold.quaternion.clone(), 1.2);
      const flash = new THREE.PointLight(0xc9a227, 0, 0.6);
      flash.position.copy(bowlGroup.position).add(new THREE.Vector3(0, 0.08, 0));
      scene.add(flash);
      tempLights.push({ light: flash, t: 0, dur: 2.4, peak: 1.6 });
    }
  }
  const tempLights = [];
  function ripple(target) {
    if (target === "gap") { gapBoost = 3.5; return; }
    const f = frags[target];
    if (!f) return;
    if (f.mode === "buried" || f.mode === "insoil") {
      const world = soilGroup.localToWorld(f.soilLocalPos.clone());
      const l = new THREE.PointLight(0x8fb4e8, 0, 0.45);
      l.position.set(world.x, 0.12, world.z);
      scene.add(l);
      tempLights.push({ light: l, t: 0, dur: 3.5, peak: 0.9 });
    } else if (f.mode.startsWith("cloth")) {
      f.rippleT = 3.0;
    }
  }

  // ---------- 帧循环 ----------
  const clock = new THREE.Clock();
  let gapBoost = 0;
  const eu = new THREE.Euler();
  const pq = new THREE.Quaternion();
  function frame() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;

    // 视差环顾
    eu.set(parallax.y * 0.035, -parallax.x * 0.055, 0, "YXZ");
    pq.setFromEuler(eu);
    camera.quaternion.copy(baseQuat).multiply(pq);

    // 油灯呼吸
    lamp.intensity = 2.3 + 0.35 * (Math.sin(t * 11) * 0.4 + Math.sin(t * 6.7) * 0.35 + Math.sin(t * 2.3) * 0.25);
    flame.material.emissiveIntensity = 2.8 + lamp.intensity * 0.4;

    // 出土未拾起的碎片微光
    for (const f of Object.values(frags)) {
      if (f.mode === "insoil") {
        f.mesh.material.emissive.setHex(0x2a3c55);
        f.mesh.material.emissiveIntensity = 0.35 + 0.3 * Math.sin(t * 3 + f.meta.order);
      } else if (f.rippleT > 0) {
        f.rippleT -= dt;
        f.mesh.material.emissive.setHex(0x3a5a8c);
        f.mesh.material.emissiveIntensity = Math.max(0, f.rippleT / 3) * (0.5 + 0.4 * Math.sin(t * 5));
        if (f.rippleT <= 0) f.mesh.material.emissiveIntensity = 0;
      } else if (f.mode !== "insoil" && f.mesh.material.emissiveIntensity > 0 && !f.rippleT) {
        f.mesh.material.emissiveIntensity = 0;
      }
    }

    // 缺角呼吸
    if (gapGlow.visible) {
      const amp = 1 + (gapBoost > 0 ? gapBoost : 0);
      gapGlow.material.opacity = (0.25 + 0.2 * Math.sin(t * 1.8)) * amp * 0.5;
      if (gapBoost > 0) gapBoost -= dt;
    }

    // 临时光衰减
    for (let i = tempLights.length - 1; i >= 0; i--) {
      const tl = tempLights[i];
      tl.t += dt;
      const k = tl.t / tl.dur;
      tl.light.intensity = k >= 1 ? 0 : tl.peak * Math.sin(Math.min(1, k) * Math.PI);
      if (k >= 1) { scene.remove(tl.light); tempLights.splice(i, 1); }
    }

    if (mode === "carry") carryFollow();
    tickTweens(dt);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  frame();
  bridge.hint("按 住 · 刨 土");

  // ---------- 对外 API ----------
  return {
    ripple,
    revealGap() { gapGlow.visible = true; },
    fitGold() { addGold(true); },
    debug: {
      buriedWorld: Object.fromEntries(Object.entries(frags).map(([id, f]) => {
        const w = soilGroup.localToWorld(f.soilLocalPos.clone());
        return [id, { x: w.x, y: w.y, z: w.z }];
      })),
      frags, camera, renderer,
      project(worldVec3) {
        const v = new THREE.Vector3(worldVec3.x, worldVec3.y, worldVec3.z).project(camera);
        const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
      },
    },
  };
}
