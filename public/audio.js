// 声音层：零素材 Web Audio 合成。设计见 DESIGN.md「声音设计」。
// 碗是乐器：九音、完整度=音色、缺角=缺的那个音。
"use strict";

const Sound = (() => {
  let ctx = null;
  let master, ambientGain, warmOsc1, warmOsc2, warmGain;
  let noiseBuf = null;
  let started = false;

  function ensure() {
    if (ctx) return ctx;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain();
    master.gain.value = 0.9;
    master.connect(ctx.destination);

    // 白噪声源材料（2 秒循环 buffer，各种交互音的原料）
    const len = ctx.sampleRate * 2;
    noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return ctx;
  }

  function noiseSource() {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    src.loop = true;
    return src;
  }

  // ---------- 环境底床：夜 ----------
  function startAmbient() {
    if (started) return;
    ensure();
    started = true;

    // 远风：噪声 → 很低的 lowpass，缓慢 LFO 起伏
    const wind = noiseSource();
    const windLp = ctx.createBiquadFilter();
    windLp.type = "lowpass"; windLp.frequency.value = 220; windLp.Q.value = 0.4;
    ambientGain = ctx.createGain(); ambientGain.gain.value = 0.028;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 90;
    lfo.connect(lfoAmt); lfoAmt.connect(windLp.frequency);
    wind.connect(windLp); windLp.connect(ambientGain); ambientGain.connect(master);
    wind.start(); lfo.start();

    // 她醒后的"暖"：极低的双正弦拍频 hum，初始静音
    warmOsc1 = ctx.createOscillator(); warmOsc1.frequency.value = 73.4;   // D2
    warmOsc2 = ctx.createOscillator(); warmOsc2.frequency.value = 73.9;   // 慢拍频
    warmGain = ctx.createGain(); warmGain.gain.value = 0;
    warmOsc1.connect(warmGain); warmOsc2.connect(warmGain); warmGain.connect(master);
    warmOsc1.start(); warmOsc2.start();

    scheduleCricket();
  }

  // 偶发虫鸣：FM 短颤音，随机间隔
  function scheduleCricket() {
    const wait = 4000 + Math.random() * 9000;
    setTimeout(() => {
      if (!ctx) return;
      const t = ctx.currentTime;
      const car = ctx.createOscillator(); car.frequency.value = 4200 + Math.random() * 600;
      const mod = ctx.createOscillator(); mod.frequency.value = 38;
      const modAmt = ctx.createGain(); modAmt.gain.value = 900;
      mod.connect(modAmt); modAmt.connect(car.frequency);
      const g = ctx.createGain(); g.gain.value = 0;
      car.connect(g); g.connect(master);
      const chirps = 2 + Math.floor(Math.random() * 3);
      for (let i = 0; i < chirps; i++) {
        const s = t + i * 0.18;
        g.gain.setValueAtTime(0, s);
        g.gain.linearRampToValueAtTime(0.012, s + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, s + 0.12);
      }
      car.start(t); mod.start(t);
      car.stop(t + chirps * 0.18 + 0.3); mod.stop(t + chirps * 0.18 + 0.3);
      scheduleCricket();
    }, wait);
  }

  /** 她苏醒后底床悄悄变暖 */
  function setWarm(on) {
    if (!warmGain) return;
    warmGain.gain.linearRampToValueAtTime(on ? 0.008 : 0, ctx.currentTime + 6);
  }

  // ---------- 交互音 ----------
  let digNode = null, digGain = null, digLp = null;
  /** 挖掘：跟手噪声粒子。speed 0..1 */
  function dig(speed) {
    ensure();
    if (!digNode) {
      digNode = noiseSource();
      digLp = ctx.createBiquadFilter(); digLp.type = "lowpass"; digLp.Q.value = 1.2;
      digGain = ctx.createGain(); digGain.gain.value = 0;
      digNode.connect(digLp); digLp.connect(digGain); digGain.connect(master);
      digNode.start();
    }
    const t = ctx.currentTime;
    digLp.frequency.setTargetAtTime(420 + Math.random() * 380, t, 0.02);
    digGain.gain.cancelScheduledValues(t);
    digGain.gain.setTargetAtTime(0.05 + 0.1 * speed, t, 0.015);
    digGain.gain.setTargetAtTime(0, t + 0.06, 0.05);
  }

  let wipeNode = null, wipeGain = null, wipeBp = null;
  /** 擦拭：progress 0..1，越擦净声音越亮 */
  function wipe(speed, progress) {
    ensure();
    if (!wipeNode) {
      wipeNode = noiseSource();
      wipeBp = ctx.createBiquadFilter(); wipeBp.type = "bandpass"; wipeBp.Q.value = 2.2;
      wipeGain = ctx.createGain(); wipeGain.gain.value = 0;
      wipeNode.connect(wipeBp); wipeBp.connect(wipeGain); wipeGain.connect(master);
      wipeNode.start();
    }
    const t = ctx.currentTime;
    wipeBp.frequency.setTargetAtTime(900 + progress * 2600 + Math.random() * 200, t, 0.02);
    wipeGain.gain.cancelScheduledValues(t);
    wipeGain.gain.setTargetAtTime(0.03 + 0.06 * speed, t, 0.012);
    wipeGain.gain.setTargetAtTime(0, t + 0.05, 0.045);
  }

  // ---------- 碗鸣 ----------
  /**
   * 一声碗鸣。freq: 基频；completeness 0..1：完整度（决定音色的哑↔清）
   * 合成：基音双正弦慢拍频 + 非谐泛音列（×2.71, ×4.9），lowpass 与衰减随完整度变化
   */
  function bowlTone(freq, completeness, vol = 0.22) {
    ensure();
    const t = ctx.currentTime;
    const out = ctx.createGain(); out.gain.value = 0;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 600 + completeness * 5400; // 哑 → 清
    lp.Q.value = 0.5;
    out.connect(lp); lp.connect(master);

    const decay = 1.2 + completeness * 3.2; // 破碗余音短，完整碗余音长
    const partials = [
      [1, 1, 0.5],          // [倍率, 音量, 拍频Hz]
      [2.71, 0.28, 0.9],
      [4.9, 0.09, 0],
    ];
    const stopAt = t + decay + 0.5;
    for (const [ratio, amp, beat] of partials) {
      for (const detune of beat ? [-beat / 2, beat / 2] : [0]) {
        const o = ctx.createOscillator();
        o.frequency.value = freq * ratio + detune;
        const g = ctx.createGain(); g.gain.value = amp * (beat ? 0.5 : 1);
        o.connect(g); g.connect(out);
        o.start(t); o.stop(stopAt);
      }
    }
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(vol, t + 0.012);
    out.gain.exponentialRampToValueAtTime(0.0001, t + decay);
  }

  /** 九音旋律。notes 数组按序播放；null 表示缺角处的静默拍 */
  function melody(notes, completeness, gapMs = 340) {
    ensure();
    let i = 0;
    const step = () => {
      if (i >= notes.length) return;
      const n = notes[i++];
      if (n !== null) bowlTone(n, completeness, 0.18);
      setTimeout(step, gapMs);
    };
    step();
  }

  /** 瓷片轻碰（拿起/放下） */
  function clink() {
    ensure();
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.frequency.value = 2400 + Math.random() * 800;
    const g = ctx.createGain();
    o.connect(g); g.connect(master);
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.start(t); o.stop(t + 0.12);
  }

  return { startAmbient, setWarm, dig, wipe, bowlTone, melody, clink };
})();
