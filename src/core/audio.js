// src/core/audio.js — 音频：音效全部 WebAudio 实时合成，BGM 为 AI 编曲的循环文件
// 设计口径：
//   ① 音效零文件（不允许 assets/audio/sfx_*.wav），全部振荡器 + 噪声 + 包络；
//   ② BGM 与 SFX 分总线，静音只切总输出，不改写用户偏好；
//   ③ 自动播放被拦截后靠后续交互重试起播（监听常驻、幂等），不存在「进游戏永久静音」。
import { GAME } from "config/game.config.js";
import { AUDIO_PACK } from "config/audio-pack.js";
import { store } from "core/storage.js";

// 音效音色基调由 audio_pack.py 按游戏类目生成：同一份配方表，
// 益智类清亮、经营类柔和、恐怖类下沉，不需要每个游戏重写 36 条配方。
const PACK_SFX = (AUDIO_PACK && AUDIO_PACK.sfx) || { rate: 1, peak: 1, cooldownMs: {} };

const MUTE_KEY = "muted"; // 实际键名 = pipy:<slug>:muted

let ctx = null;
let master = null;
let sfxBus = null;
let musicBus = null;
let muted = store.get(MUTE_KEY) === "1";

let bgmSource = null;
let bgmUrl = "";
let bgmBufferCache = new Map();
let bgmToken = 0;
let wantBgm = true;
let suspendedForAd = false;

const lastPlay = Object.create(null);
let _vol = 1;                 // 当前音效的调用音量（tone/burst 统一乘上，避免每个配方重复写）

function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : GAME.audio.master;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -14;
  comp.knee.value = 18;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.22;
  master.connect(comp).connect(ctx.destination);
  sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.9;
  sfxBus.connect(master);
  musicBus = ctx.createGain();
  musicBus.gain.value = 0.34; // BGM 让出低频给音效，别和爆炸抢 60~200Hz
  musicBus.connect(master);
  return ctx;
}

/* ------------------------------------------------------------ 生命周期 */

export function unlock() {
  const c = ensure();
  if (!c) return;
  if (c.state === "suspended") c.resume().catch(() => {});
  if (wantBgm && !muted) startBgm();
}

/** 监听常驻，不做 removeEventListener：一次被自动播放策略拦下就永远无声是头号事故 */
export function armAudio() {
  const events = ["pointerdown", "keydown", "touchstart"];
  events.forEach((ev) => window.addEventListener(ev, unlock, { passive: true }));
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend().catch(() => {});
    else if (!suspendedForAd) ctx.resume().catch(() => {});
  });
}

/**
 * 指针/鼠标操作音：一次接线覆盖整站，不需要给每个按钮单独写 click 监听。
 * 事件全部 passive；hover / dragMove 靠 AUDIO_PACK.sfx.cooldownMs 节流，不会糊成噪声。
 * 只给可交互元素（button / .btn / [data-sfx] / canvas）发 hover，避免背景移动也响。
 */
export function armPointerSfx() {
  let dragging = false;
  let sx = 0, sy = 0, lastMove = 0;
  const hit = (e) => {
    const el = e.target;
    return el && el.closest ? el.closest("button, .btn, [data-sfx], canvas") : null;
  };
  document.addEventListener("pointerover", (e) => {
    if (!dragging && hit(e) && !(e.target && e.target.dataset && e.target.dataset.sfxOff)) sfx("hover");
  }, { passive: true });
  document.addEventListener("pointerdown", (e) => {
    if (!hit(e)) return;
    sfx("pointerDown");
    dragging = true; sx = e.clientX; sy = e.clientY;
  }, { passive: true });
  document.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const now = performance.now();
    if (Math.hypot(e.clientX - sx, e.clientY - sy) > 12 && now - lastMove > 130) {
      lastMove = now; sx = e.clientX; sy = e.clientY;
      sfx("dragMove");
    }
  }, { passive: true });
  document.addEventListener("pointerup", (e) => {
    if (!dragging) return;
    dragging = false;
    sfx(Math.hypot(e.clientX - sx, e.clientY - sy) > 24 ? "drop" : "pointerUp");
  }, { passive: true });
  document.addEventListener("pointercancel", () => {
    if (!dragging) return;
    dragging = false;
    sfx("dragCancel");
  }, { passive: true });
  document.addEventListener("wheel", () => sfx("scroll"), { passive: true });
}

export function isMuted() { return muted; }

export function setMuted(next, persist = true) {
  muted = !!next;
  if (master) master.gain.value = muted ? 0 : GAME.audio.master;
  if (persist) store.set(MUTE_KEY, muted ? "1" : "0");
  if (!muted) unlock();
  return muted;
}

export function muteAll() { setMuted(true, false); }      // 广告/临时静音：不落盘
export function unmuteAll() { setMuted(false, false); }

export function suspendForAd() {
  suspendedForAd = true;
  if (ctx) ctx.suspend().catch(() => {});
}

export function resumeAfterAd() {
  suspendedForAd = false;
  if (ctx) ctx.resume().catch(() => {});
}

/* ------------------------------------------------------------ 音效合成 */

function tone({ freq, to, dur = 0.12, type = "sine", peak = 0.25, attack = 0.005, delay = 0, dest }) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  osc.type = type;
  if (typeof freq === "object") {
    osc.frequency.setValueAtTime(Math.max(20, freq.from), t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq.to), t0 + dur);
  } else {
    osc.frequency.setValueAtTime(Math.max(20, freq), t0);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
  }
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * _vol), t0 + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + Math.max(dur, attack + 0.01));
  osc.connect(g).connect(dest || sfxBus);
  osc.start(t0);
  osc.stop(t0 + dur + 0.04);
}

function burst({ dur = 0.2, peak = 0.2, from = 2600, to = 320, q = 0.8, delay = 0, type = "lowpass" }) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i += 1) data[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.Q.value = q;
  filter.frequency.setValueAtTime(Math.max(40, from), t0);
  filter.frequency.exponentialRampToValueAtTime(Math.max(40, to), t0 + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(peak * _vol, t0);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  src.connect(filter).connect(g).connect(sfxBus);
  src.start(t0);
  src.stop(t0 + dur + 0.02);
}

const RECIPES = {
  ui(r) {
    tone({ freq: { from: 520 * r, to: 360 * r }, dur: 0.06, type: "square", peak: 0.12 });
  },
  catch(r, combo) {
    tone({ freq: { from: 620 * r, to: 980 * r }, dur: 0.11, type: "sine", peak: 0.26 });
    tone({ freq: 1240 * r, dur: 0.16, type: "triangle", peak: 0.12, delay: 0.02 });
    if (combo >= 3) tone({ freq: 1560 * r + combo * 40, dur: 0.2, type: "sine", peak: 0.09, delay: 0.04 });
  },
  coin(r) {
    tone({ freq: 880 * r, dur: 0.06, type: "square", peak: 0.14 });
    tone({ freq: 1174 * r, dur: 0.1, type: "square", peak: 0.11, delay: 0.05 });
  },
  bomb(r) {
    tone({ freq: { from: 150 * r, to: 42 * r }, dur: 0.34, type: "sine", peak: 0.55 });
    burst({ dur: 0.24, peak: 0.28, from: 1800 * r, to: 160, q: 1.1 });
  },
  shield(r) {
    tone({ freq: { from: 240 * r, to: 480 * r }, dur: 0.28, type: "triangle", peak: 0.22 });
    burst({ dur: 0.3, peak: 0.1, from: 900, to: 2400, q: 0.6, type: "bandpass" });
  },
  bounce(r) {
    tone({ freq: { from: 280 * r, to: 860 * r }, dur: 0.16, type: "square", peak: 0.18 });
    burst({ dur: 0.14, peak: 0.16, from: 3200, to: 900 });
  },
  combo(r, n = 3) {
    const base = 440 * Math.pow(2, Math.min(10, n) / 12);
    [0, 4, 7].forEach((semi, i) => tone({
      freq: base * Math.pow(2, semi / 12), dur: 0.16, type: "triangle", peak: 0.16, delay: i * 0.05
    }));
  },
  egg(r) {
    [1046, 1318, 1568, 2093].forEach((f, i) => tone({
      freq: f * r, dur: 0.32, type: "sine", peak: 0.14, delay: i * 0.07
    }));
  },
  slow(r) {
    tone({ freq: { from: 520 * r, to: 140 * r }, dur: 0.5, type: "sine", peak: 0.2 });
    burst({ dur: 0.45, peak: 0.08, from: 3200, to: 500, q: 0.5 });
  },
  fail(r) {
    [392, 311, 233].forEach((f, i) => tone({
      freq: f * r, dur: 0.3, type: "triangle", peak: 0.2, delay: i * 0.14
    }));
    tone({ freq: { from: 98, to: 40 }, dur: 0.8, type: "sine", peak: 0.28, delay: 0.1 });
  },
  win(r) {
    [523, 659, 784, 1046].forEach((f, i) => tone({
      freq: f * r, dur: 0.24, type: "triangle", peak: 0.2, delay: i * 0.09
    }));
    burst({ dur: 0.5, peak: 0.06, from: 4200, to: 1200, type: "bandpass" });
  },

  /* ---- 指针 / 鼠标操作（DOM 层接线见 references/webaudio-sfx.md §3.2）---- */
  hover(r) {                       // 极轻，hover 会高频触发，必须节流
    tone({ freq: 900 * r, dur: 0.028, type: "sine", peak: 0.032 });
  },
  pointerDown(r) {
    tone({ freq: { from: 420 * r, to: 300 * r }, dur: 0.045, type: "square", peak: 0.075 });
  },
  pointerUp(r) {
    tone({ freq: { from: 520 * r, to: 700 * r }, dur: 0.05, type: "sine", peak: 0.07 });
  },
  dragStart(r) {
    tone({ freq: { from: 300 * r, to: 460 * r }, dur: 0.09, type: "triangle", peak: 0.11 });
    burst({ dur: 0.07, peak: 0.045, from: 1200, to: 2600, type: "bandpass" });
  },
  dragMove(r) {                    // 只在移动距离跨过阈值时调，冷却 130ms
    tone({ freq: 660 * r, dur: 0.024, type: "sine", peak: 0.038 });
  },
  drop(r) {
    tone({ freq: { from: 300 * r, to: 620 * r }, dur: 0.09, type: "square", peak: 0.12 });
    burst({ dur: 0.09, peak: 0.06, from: 1800, to: 500 });
  },
  dragCancel(r) {
    tone({ freq: { from: 480 * r, to: 220 * r }, dur: 0.12, type: "sine", peak: 0.09 });
  },
  scroll(r) {
    tone({ freq: 720 * r, dur: 0.03, type: "triangle", peak: 0.05 });
  },
  swipe(r) {
    burst({ dur: 0.13, peak: 0.075, from: 900, to: 2600, type: "bandpass" });
    tone({ freq: { from: 400 * r, to: 760 * r }, dur: 0.11, type: "sine", peak: 0.08 });
  },
  toggleOn(r) {
    tone({ freq: { from: 520 * r, to: 780 * r }, dur: 0.08, type: "sine", peak: 0.1 });
  },
  toggleOff(r) {
    tone({ freq: { from: 700 * r, to: 420 * r }, dur: 0.08, type: "sine", peak: 0.09 });
  },
  disabled(r) {
    tone({ freq: { from: 190 * r, to: 150 * r }, dur: 0.09, type: "square", peak: 0.075 });
  },
  error(r) {
    [220, 165].forEach((f, i) => tone({
      freq: f * r, dur: 0.11, type: "square", peak: 0.1, delay: i * 0.06
    }));
  },

  /* ---- 流程 / 状态 ---- */
  tick(r) {
    tone({ freq: 1200 * r, dur: 0.024, type: "sine", peak: 0.055 });
  },
  countdown(r, n = 3) {
    tone({ freq: (n > 0 ? 880 : 1320) * r, dur: 0.09, type: "triangle", peak: 0.13 });
  },
  go(r) {
    [660, 880, 1320].forEach((f, i) => tone({
      freq: f * r, dur: 0.16, type: "triangle", peak: 0.18, delay: i * 0.055
    }));
  },
  levelStart(r) {
    [392, 523, 659].forEach((f, i) => tone({
      freq: f * r, dur: 0.17, type: "triangle", peak: 0.15, delay: i * 0.08
    }));
  },
  pause(r) {
    tone({ freq: { from: 620 * r, to: 300 * r }, dur: 0.18, type: "sine", peak: 0.12 });
  },
  resume(r) {
    tone({ freq: { from: 300 * r, to: 620 * r }, dur: 0.18, type: "sine", peak: 0.12 });
  },
  nearMiss(r) {
    burst({ dur: 0.14, peak: 0.09, from: 2400, to: 800, type: "bandpass" });
    tone({ freq: { from: 1000 * r, to: 700 * r }, dur: 0.12, type: "sine", peak: 0.07 });
  },
  lifeLost(r) {
    tone({ freq: { from: 330 * r, to: 160 * r }, dur: 0.3, type: "sine", peak: 0.24 });
    burst({ dur: 0.26, peak: 0.1, from: 1400, to: 200 });
  },
  comboBreak(r) {
    tone({ freq: { from: 440 * r, to: 220 * r }, dur: 0.14, type: "square", peak: 0.11 });
  },
  shieldBreak(r) {
    burst({ dur: 0.22, peak: 0.14, from: 3000, to: 300 });
    tone({ freq: { from: 600 * r, to: 180 * r }, dur: 0.2, type: "square", peak: 0.13 });
  },
  powerup(r) {
    [523, 659, 784, 1046].forEach((f, i) => tone({
      freq: f * r, dur: 0.1, type: "square", peak: 0.1, delay: i * 0.045
    }));
  },
  unlock(r) {
    [784, 1046, 1318].forEach((f, i) => tone({
      freq: f * r, dur: 0.26, type: "sine", peak: 0.12, delay: i * 0.09
    }));
    tone({ freq: 196 * r, dur: 0.5, type: "sine", peak: 0.09 });
  },
  adReward(r) {
    [880, 1174, 1568].forEach((f, i) => tone({
      freq: f * r, dur: 0.13, type: "square", peak: 0.12, delay: i * 0.07
    }));
  },
  gameOver(r) {                  // 比 fail 更沉、更长：整局结束才用
    [392, 311, 233, 175].forEach((f, i) => tone({
      freq: f * r, dur: 0.34, type: "triangle", peak: 0.2, delay: i * 0.16
    }));
    tone({ freq: { from: 98, to: 38 }, dur: 1.1, type: "sine", peak: 0.3, delay: 0.12 });
    burst({ dur: 0.9, peak: 0.07, from: 900, to: 120 });
  },
  victory(r) {                   // 比 win 更盛大：通关全章才用
    [523, 659, 784, 1046, 1318].forEach((f, i) => tone({
      freq: f * r, dur: 0.3, type: "triangle", peak: 0.19, delay: i * 0.1
    }));
    [261, 329, 392].forEach((f) => tone({ freq: f * r, dur: 0.9, type: "sine", peak: 0.09, delay: 0.5 }));
    burst({ dur: 0.7, peak: 0.07, from: 5200, to: 1400, type: "bandpass" });
  },
  highScore(r) {
    [1046, 1318, 1568, 2093, 2637].forEach((f, i) => tone({
      freq: f * r, dur: 0.28, type: "sine", peak: 0.12, delay: i * 0.075
    }));
  }
};

export function sfx(name, { volume = 1, rate = 1, combo = 0, force = false } = {}) {
  if (muted) return;
  const c = ensure();
  if (!c) return;
  if (c.state === "suspended") c.resume().catch(() => {});
  const fn = RECIPES[name];
  if (!fn) return;
  const now = performance.now();
  // 冷却优先读类目音色包（覆盖全部指针/状态事件），旧 config 的短表只作兜底
  const cd = PACK_SFX.cooldownMs?.[name] ?? GAME.audio.sfxCooldownMs?.[name] ?? 0;
  if (!force && cd && now - (lastPlay[name] || 0) < cd) return;
  lastPlay[name] = now;
  _vol = Math.max(0, Math.min(1.5, volume * (PACK_SFX.peak ?? 1)));
  fn(Math.max(0.25, Math.min(4, rate * (PACK_SFX.rate ?? 1))), combo, _vol);
  _vol = 1;
}

/* ------------------------------------------------------------ BGM */

export function setBgm(url) {
  wantBgm = true;
  if (!url || url === bgmUrl) {
    if (url && !bgmSource && !muted) startBgm();
    return;
  }
  bgmUrl = url;
  startBgm();
}

export function stopBgm() {
  wantBgm = false;
  if (bgmSource) {
    try { bgmSource.stop(); } catch { /* noop */ }
    bgmSource = null;
  }
}

async function startBgm() {
  if (!wantBgm || muted || !bgmUrl) return;
  if (!ctx) return;                  // 没有用户手势前不创建 AudioContext，避免自动播放警告
  const c = ctx;
  const token = ++bgmToken;
  try {
    let buf = bgmBufferCache.get(bgmUrl);
    if (!buf) {
      const res = await fetch(bgmUrl, { cache: "force-cache" });
      if (!res.ok) return;
      const arr = await res.arrayBuffer();
      buf = await c.decodeAudioData(arr);
      bgmBufferCache.set(bgmUrl, buf);
    }
    if (token !== bgmToken || !wantBgm || muted) return;
    if (bgmSource) {
      try { bgmSource.stop(); } catch { /* noop */ }
      bgmSource = null;
    }
    const src = c.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const fade = c.createGain();
    fade.gain.setValueAtTime(0.0001, c.currentTime);
    fade.gain.exponentialRampToValueAtTime(1, c.currentTime + 0.5);
    src.connect(fade).connect(musicBus);
    src.start();
    bgmSource = src;
    if (c.state === "suspended") c.resume().catch(() => {});
  } catch {
    // 缺文件 / 解码失败：静默降级，不影响玩法（交付前 audio_check 会拦住）
  }
}
