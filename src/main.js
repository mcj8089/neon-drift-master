// src/main.js — 启动：域名锁 → 清单 → Phaser 初始化 → 场景与调试契约
// 引擎是本地 UMD（lib/phaser.4.2.1.min.js），只挂 window.Phaser；禁止 import Phaser from "phaser"。
import { GAME } from "config/game.config.js";
import { LEVELS } from "config/levels.js";
import { UI } from "ui/ui.js";
import { t } from "core/i18n.js";
import { armDomainLock, startDomainRedirect } from "core/domainlock.js";
import { whenReady, rewarded, canShow, bindGamePause } from "core/ads.js";
import { armAudio, armPointerSfx, setMuted, isMuted, muteAll, unmuteAll, suspendForAd, resumeAfterAd, setBgm } from "core/audio.js";
import { store } from "core/storage.js";
import { BootScene } from "game/BootScene.js";
import { MenuScene } from "game/MenuScene.js";
import { GameScene } from "game/GameScene.js";

const Phaser = window.Phaser;
if (!Phaser) throw new Error("Phaser 未加载：检查 lib/phaser.4.2.1.min.js");

const bootTip = (key) => UI.bootTip(key);

/* ------------------------------------------------------------------ 应用控制器 */
const app = {
  game: null,
  scene: null,
  manifest: null,
  levelIndex: 0,
  state: "boot",
  isTouch: ("ontouchstart" in window) || navigator.maxTouchPoints > 0 ||
    (window.matchMedia && window.matchMedia("(pointer: coarse)").matches),
  input: { dir: 0, pointerX: null, pointerDir: null, handbrake: false },

  play(index = 0) {
    const i = Math.max(0, Math.min(LEVELS.length - 1, index));
    this.levelIndex = i;
    const sm = this.game.scene;
    if (sm.isActive("menu")) sm.stop("menu");
    if (sm.isActive("game")) sm.stop("game");
    this.state = "play";
    UI.hideOverlay();
    sm.start("game", { levelIndex: i });
  },

  pause() {
    if (!this.scene || this.scene.state !== "play") return;
    this.scene.state = "pause";
    this.scene.scene.pause();
    this.state = "pause";
    UI.showPause();
  },

  resume() {
    if (!this.scene || this.scene.state !== "pause") return;
    this.scene.state = "play";
    this.scene.scene.resume();
    this.state = "play";
    UI.hideOverlay();
  },

  home() {
    if (this.scene) { this.scene.state = "menu"; this.game.scene.stop("game"); }
    this.scene = null;
    this.state = "menu";
    UI.hideOverlay();
    UI.hideHud();
    UI.setTouch(false);
    setBgm(GAME.audio.bgm);
    this.game.scene.start("menu", { manifest: this.manifest });
  },

  restart() {
    if (this.scene) this.play(this.scene.levelIndex);
    else this.play(Math.max(0, Number(store.get("level", "1")) - 1));
  },

  next() {
    const i = this.scene ? this.scene.levelIndex : this.levelIndex;
    if (i + 1 >= LEVELS.length) {
      this.home();
      return;
    }
    this.play(i + 1);
  },

  useAssist() { this.scene?.useAssist(); },

  async revive() {
    const ok = await rewarded("revive");
    if (ok === true) {
      this.scene?.revive();
      UI.toast(t("ad.rewarded"));
    } else {
      UI.toast(t("ad.failed"));
    }
  },

  async double() {
    const ok = await rewarded("doubleCoins");
    if (ok === true) {
      this.scene?.doubleCoins();
      UI.toast(t("ad.rewarded"));
    } else {
      UI.toast(t("ad.failed"));
    }
  },

  async tryRefillAssist(scene) {
    if (!canShow("assist")) { UI.toast(t("ad.unavailable")); return; }
    if (scene.refills >= GAME.ads.assists.maxRefillPerRun) { UI.toast(t("ad.assistEmpty")); return; }
    UI.toast(t("ad.loading"));
    const ok = await rewarded("assist");
    if (ok !== true) { UI.toast(t("ad.failed")); return; }
    scene.refills += 1;
    scene.assists += GAME.ads.assists.refill;
    UI.setAssist({ left: scene.assists, canRefill: canShow("assist"), empty: false });
    UI.toast(t("ad.rewarded"));
  },

  toggleSound() {
    const next = !isMuted();
    setMuted(next, true);
    UI.setSound(next);
  }
};

/* ------------------------------------------------------------------ UI 接线 */
UI.init({
  onPlay: () => {
    const saved = Number(store.get("level", "1")) || 1;
    app.play(Math.min(LEVELS.length, saved) - 1);
  },
  onGuideDone: () => { UI.showPanel(app.scene ? null : "menu"); },
  onPause: () => app.pause(),
  onResume: () => app.resume(),
  onRestart: () => app.restart(),
  onHome: () => app.home(),
  onNext: () => app.next(),
  onReplay: () => app.restart(),
  onRevive: () => app.revive(),
  onDouble: () => app.double(),
  onAssist: () => app.useAssist(),
  onSound: () => app.toggleSound(),
  onHold: (kind, down) => {
    if (kind === "handbrake") { app.input.handbrake = down; return; }
    if (down) app.input.dir = kind === "left" ? -1 : 1;
    else if ((kind === "left" && app.input.dir === -1) || (kind === "right" && app.input.dir === 1)) app.input.dir = 0;
  },
  onPointer: (e, phase) => {
    if (phase === "up" || !e) { app.input.pointerX = null; app.input.pointerDir = null; return; }
    if (!app.game) return;
    const r = app.game.canvas.getBoundingClientRect();
    if (r.width < 1) return;
    app.input.pointerX = ((e.clientX - r.left) / r.width) * GAME.design.width;
    // 按住拖动转向：中心线两侧各留 12% 死区
    const dx = app.input.pointerX - GAME.design.width / 2;
    const dead = GAME.design.width * 0.12;
    app.input.pointerDir = dx < -dead ? -1 : dx > dead ? 1 : 0;
  }
});
UI.setSound(store.get("muted") === "1");
UI.lang();
armAudio();
armPointerSfx();                       // hover / 按下 / 拖拽 / 滚轮，全局一次接线

/* ------------------------------------------------------------------ 启动链 */
async function boot() {
  armDomainLock();                       // 只登记，3 秒从 bootDone 起算

  bootTip("boot.tip");
  let manifest;
  try {
    const res = await fetch(GAME.art.manifest, { cache: "no-store" });
    if (!res.ok) throw new Error(`asset-manifest HTTP ${res.status}`);
    manifest = await res.json();
  } catch (err) {
    if (window.__showBootError) window.__showBootError(err.message);
    throw err;
  }
  app.manifest = manifest;

  const game = new Phaser.Game({
    type: Phaser.AUTO,
    parent: "game-root",
    width: GAME.design.width,
    height: GAME.design.height,
    transparent: true, // 3D 层（scene3d）在下面画世界，Phaser 画布只放弹字等 2D 特效
    scale: {
      mode: Phaser.Scale.FIT,
      autoCenter: Phaser.Scale.CENTER_BOTH,
      width: GAME.design.width,
      height: GAME.design.height
    },
    physics: { default: "arcade", arcade: { gravity: { y: 0 }, debug: false } },
    render: { antialias: true, roundPixels: false },
    scene: [BootScene, MenuScene, GameScene]
  });
  app.game = game;
  game.registry.set("app", app);

  // Phaser 4 的 scene.start(key) 即使不传 data 也会清空运行期 data，必须显式传
  game.scene.start("boot", { manifest });

  setBgm(GAME.audio.bgm);
  whenReady().then((ok) => { window.PipyGame.ads.ready = !!ok; });

  bindGamePause({
    onStart: () => { suspendForAd(); app.pause(); },
    onEnd: () => { resumeAfterAd(); UI.hideOverlay(); if (app.scene) { app.scene.state = "play"; app.scene.scene.resume(); } }
  });

  // 广告/切后台：暂停但不改写用户静音偏好
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (app.scene) app.pause(); }
  });
  window.addEventListener("blur", () => { if (app.scene) app.pause(); });

  // 开屏结束（UI.bootDone）后再起 3 秒计时
  const timer = setInterval(() => {
    const bootEl = document.getElementById("boot");
    if (bootEl && bootEl.classList.contains("is-done")) {
      clearInterval(timer);
      startDomainRedirect();
    }
  }, 120);
}

/* ------------------------------------------------------------------ 调试契约（smoke 依赖） */
window.PipyGame = {
  api: 1,
  get game() { return app.game; },
  ads: {
    ready: false,
    canShow: (p) => canShow(p)
  },
  app,
  debug: {
    start: () => app.play(0),
    snapshot: () => (app.scene && app.scene.snapshot ? app.scene.snapshot() : {
      state: app.state, levelIndex: 0, level: 1, score: 0, best: Number(store.get("best", "0")) || 0,
      progress: 0, caught: 0, goal: LEVELS[0].goal, lives: 3, coins: 0,
      player: { x: GAME.design.width / 2, y: GAME.play.playerY }, items: []
    }),
    pause: () => app.pause(),
    resume: () => app.resume(),
    perf: () => (app.scene && app.scene.perf ? app.scene.perf() : { medianMs: 0, frames: 0 }),
    level: (i) => app.play(i)
  }
};

boot().catch((err) => {
  console.error(err);
  if (window.__showBootError) window.__showBootError(err.message || String(err));
});
