// src/ui/ui.js — DOM 覆盖层（HUD / 菜单 / 暂停 / 结算 / 失败 / 引导 / Toast）
// 约定：所有动态文本用 textContent，禁止 innerHTML 拼接；所有玩家文案来自 locales。
import { t, applyI18n } from "core/i18n.js";
import { GAME } from "config/game.config.js";

const $ = (id) => document.getElementById(id);

let H = {};
let introTimer = 0;
let toastTimer = 0;
let lastPct = -1;
let dom = null;

const PANELS = ["menu", "guide", "pause", "clear", "fail"];

export const UI = {
  init(handlers) {
    H = handlers || {};
    dom = {
      boot: $("boot"), bootPct: $("boot-pct"), bootFill: $("boot-fill"), bootTip: $("boot-tip"),
      hud: $("hud"), hudLevel: $("hud-level"), hudScore: $("hud-score"),
      hudSpeed: $("hud-speed"), damageFill: $("damage-fill"),
      goalFill: $("goal-fill"), goalText: $("goal-text"), lives: $("lives"),
      assist: $("btn-assist"), pause: $("btn-pause"), touch: $("touch"),
      padL: $("pad-left"), padR: $("pad-right"), brake: $("btn-handbrake"),
      overlay: $("overlay"), intro: $("intro"), introLevel: $("intro-level"),
      introName: $("intro-name"), introStory: $("intro-story"),
      toast: $("toast"), rotate: $("rotate"), menuBest: $("menu-best"),
      clearStars: $("clear-stars"), clearCoins: $("clear-coins"), clearEgg: $("clear-egg"),
      double: $("btn-double"), revive: $("btn-revive"), sound: $("btn-sound")
    };

    applyI18n(document);

    // 面板按钮
    $("btn-play").addEventListener("click", () => H.onPlay?.());
    $("btn-guide").addEventListener("click", () => UI.showPanel("guide"));
    $("btn-guide-ok").addEventListener("click", () => H.onGuideDone ? H.onGuideDone() : UI.showPanel(null));
    $("btn-resume").addEventListener("click", () => H.onResume?.());
    $("btn-restart").addEventListener("click", () => H.onRestart?.());
    $("btn-home").addEventListener("click", () => H.onHome?.());
    $("btn-next").addEventListener("click", () => H.onNext?.());
    $("btn-replay").addEventListener("click", () => H.onReplay?.());
    $("btn-retry").addEventListener("click", () => H.onRestart?.());
    $("btn-fail-home").addEventListener("click", () => H.onHome?.());
    $("btn-double").addEventListener("click", () => H.onDouble?.());
    $("btn-revive").addEventListener("click", () => H.onRevive?.());
    $("btn-sound").addEventListener("click", () => H.onSound?.());
    dom.pause.addEventListener("click", () => H.onPause?.());
    dom.assist.addEventListener("click", () => H.onAssist?.());

    // 触屏：左右转向（按住）+ 手刹（按住）
    bindHold(dom.padL, "left");
    bindHold(dom.padR, "right");
    bindHold(dom.brake, "handbrake");

    // 画布拖动：按住拖动也能转向（PC 与移动端通用）
    const root = $("game-root");
    root.addEventListener("pointerdown", (e) => H.onPointer?.(e, "down"));
    root.addEventListener("pointermove", (e) => H.onPointer?.(e, "move"));
    window.addEventListener("pointerup", () => H.onPointer?.(null, "up"));
    window.addEventListener("pointercancel", () => H.onPointer?.(null, "up"));

    window.__pipyToast = (msg, ms) => UI.toast(msg, ms);
    applyOrientation();
    window.addEventListener("resize", applyOrientation);
    window.addEventListener("orientationchange", () => setTimeout(applyOrientation, 120));
  },

  lang() { applyI18n(document); if (dom?.assist) UI.setAssist(UI._assist || { left: 0, canRefill: false }); },

  bootProgress(p) {
    const pct = Math.max(0, Math.min(100, Math.round(p * 100)));
    if (!dom) return;
    dom.bootPct.textContent = `${pct}%`;
    dom.bootFill.style.width = `${pct}%`;
    if (pct !== lastPct) {
      lastPct = pct;
      if (window.__smoke) window.__smoke.pct.push(pct);
    }
  },

  bootTip(key) { if (dom?.bootTip) dom.bootTip.textContent = t(key); },

  bootDone() {
    if (!dom) return;
    dom.bootPct.textContent = "100%";
    dom.bootFill.style.width = "100%";
    if (window.__smoke && lastPct !== 100) window.__smoke.pct.push(100);
    dom.boot.classList.add("is-done");
    setTimeout(() => { dom.boot.hidden = true; }, 420);
  },

  showMenu({ best = 0, level = 1, canContinue = false } = {}) {
    UI.hideHud();
    UI.setTouch(false);
    UI.showPanel("menu");
    const play = $("btn-play");
    play.textContent = canContinue && level > 1 ? t("menu.continue", { n: level }) : t("menu.play");
    dom.menuBest.textContent = t("menu.best", { n: best });
  },

  showPanel(name) {
    PANELS.forEach((p) => { const el = $(`panel-${p}`); if (el) el.hidden = p !== name; });
    dom.overlay.hidden = !name;
  },

  hideOverlay() { dom.overlay.hidden = true; PANELS.forEach((p) => { const el = $(`panel-${p}`); if (el) el.hidden = true; }); },

  showHud() { dom.hud.hidden = false; },
  hideHud() { dom.hud.hidden = true; },

  setTouch(on) { dom.touch.hidden = !on; },

  setLevel(level, goal) {
    dom.hudLevel.textContent = t("hud.level", { n: level });
    UI.setGoal(0, goal);
    UI.setSpeed(0);
    UI.setDamage(0);
  },

  setGoal(n, goal) {
    dom.goalFill.style.width = `${Math.min(100, (n / Math.max(1, goal)) * 100)}%`;
    dom.goalText.textContent = t("hud.goal", { n, goal });
  },

  setScore(n) { dom.hudScore.textContent = String(n); },

  setSpeed(kmh) {
    if (!dom.hudSpeed) return;
    dom.hudSpeed.textContent = `${kmh} ${t("hud.speed")}`;
    dom.hudSpeed.classList.toggle("is-fast", kmh >= 120);
  },

  setDamage(pct) {
    if (!dom.damageFill) return;
    dom.damageFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    dom.damageFill.parentElement.classList.toggle("is-hurt", pct >= 60);
  },

  setLives(n, max) {
    if (!dom.lives) return;
    if (dom.lives.childElementCount !== max) {
      dom.lives.textContent = "";
      for (let i = 0; i < max; i += 1) dom.lives.appendChild(document.createElement("i"));
    }
    [...dom.lives.children].forEach((el, i) => el.classList.toggle("is-off", i >= n));
  },

  setAssist({ left = 0, canRefill = false, empty = false } = {}) {
    UI._assist = { left, canRefill, empty };
    const btn = dom.assist;
    btn.classList.remove("is-ad", "is-empty");
    if (left > 0) {
      btn.textContent = t("hud.assistLeft", { n: left });
      btn.disabled = false;
    } else if (canRefill) {
      btn.textContent = t("ad.assistRefill", { n: GAME.ads.assists.refill });
      btn.classList.add("is-ad");
      btn.disabled = false;
    } else {
      btn.textContent = empty ? t("ad.assistEmpty") : t("hud.assistFull");
      btn.classList.add("is-empty");
      btn.disabled = true;
    }
  },

  showIntro(level) {
    clearTimeout(introTimer);
    dom.introLevel.textContent = t("hud.level", { n: level.id });
    dom.introName.textContent = t(level.nameKey);
    dom.introStory.textContent = t(level.storyKey);
    dom.intro.hidden = false;
    introTimer = setTimeout(() => { dom.intro.hidden = true; }, 2400);
  },

  hideIntro() { clearTimeout(introTimer); dom.intro.hidden = true; },

  showPause() { UI.showPanel("pause"); },

  showClear({ stars = 0, coins = 0, eggKey = "", canDouble = false, doubled = false } = {}) {
    dom.clearStars.textContent = t("clear.stars", { n: stars });
    dom.clearCoins.textContent = t("clear.coins", { n: coins });
    if (eggKey) dom.clearEgg.textContent = t("clear.egg", { n: t(eggKey) });
    else dom.clearEgg.textContent = t("clear.noEgg");
    dom.double.hidden = !canDouble || doubled;
    dom.double.disabled = doubled;
    if (doubled) dom.double.textContent = t("clear.doubleDone");
    UI.showPanel("clear");
  },

  showFail({ canRevive = false } = {}) {
    dom.revive.hidden = !canRevive;
    UI.showPanel("fail");
  },

  toast(msg, ms = 1600) {
    if (!dom) return;
    dom.toast.hidden = false;
    dom.toast.textContent = msg;
    requestAnimationFrame(() => dom.toast.classList.add("is-on"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      dom.toast.classList.remove("is-on");
      setTimeout(() => { dom.toast.hidden = true; }, 200);
    }, ms);
  },

  setSound(muted) {
    if (!dom.sound) return;
    // 状态用 CSS 圆点表达，不再往文案里塞字符图标（避免中英混排与 emoji 观感）。
    dom.sound.textContent = t("menu.sound");
    dom.sound.classList.toggle("is-muted", !!muted);
    dom.sound.classList.toggle("is-on", !muted);
  }
};

function bindHold(btn, kind) {
  if (!btn) return;
  const down = (e) => {
    e.preventDefault();
    btn.classList.add("is-down");
    H.onHold?.(kind, true);
    try { btn.setPointerCapture(e.pointerId); } catch { /* noop */ }
  };
  const up = (e) => {
    e.preventDefault();
    btn.classList.remove("is-down");
    H.onHold?.(kind, false);
  };
  btn.addEventListener("pointerdown", down);
  btn.addEventListener("pointerup", up);
  btn.addEventListener("pointerleave", up);
  btn.addEventListener("pointercancel", up);
}

/** 竖屏只显示遮罩，不渲染竖屏布局（画面固定横屏） */
function applyOrientation() {
  if (!dom?.rotate) return;
  const portrait = window.innerHeight > window.innerWidth * (1 / GAME.design.minLandscapeAspect);
  dom.rotate.hidden = !portrait;
  if (portrait) { UI.hideIntro?.(); }
}
