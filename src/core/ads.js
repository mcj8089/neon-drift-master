// src/core/ads.js — 线上 pipysdk 封装（唯一广告入口）
// 文档：references/pipysdk-developer-guide.md。禁止猜测不存在的方法。
const G = () => window.PipyGames;

export const PLACEMENT = {
  revive: "revive",
  doubleCoins: "doubleCoins",
  assist: "assist",
  stageClear: "stageClear",
  gameOver: "gameOver"
};

/** SDK 异步挂载：最多等 timeoutMs，离线时返回 false（游戏继续，广告按钮隐藏） */
export async function whenReady(timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (!G() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 80));
  }
  const g = G();
  if (!g) return false;
  try {
    await Promise.race([
      g.ready,
      new Promise((_, reject) => setTimeout(() => reject(new Error("sdk timeout")), Math.max(1000, deadline - Date.now())))
    ]);
    return true;
  } catch {
    return false;
  }
}

/** 播激励视频；只有 true 才允许调用方发奖励 */
export async function rewarded(placement) {
  const g = G();
  if (!g || typeof g.showRewarded !== "function") return false;
  try {
    const ok = await g.showRewarded(placement);
    return ok === true;
  } catch {
    return false;
  }
}

export function canShow(placement) {
  const g = G();
  if (!g) return false;
  try {
    return g.canShowAd?.(placement) !== false;
  } catch {
    return false;
  }
}

export function newRun(payload) {
  const g = G();
  if (!g) return;
  try { g.newRun?.(); g.track?.("run_start", payload); } catch { /* noop */ }
}

export function levelCleared(payload) {
  const g = G();
  if (!g) return;
  try {
    g.levelCleared?.(payload);
    g.showInterstitial?.(PLACEMENT.stageClear, payload);
  } catch { /* noop */ }
}

export function gameOver(payload) {
  const g = G();
  if (!g) return;
  try {
    g.gameOver?.(payload);
    g.showInterstitial?.(PLACEMENT.gameOver, payload);
  } catch { /* noop */ }
}

export function track(name, payload) {
  try { G()?.track?.(name, payload); } catch { /* noop */ }
}

/** 广告开始 → 暂停 + 静音；结束 → 恢复。回调由 main.js 注入 */
export function bindGamePause({ onStart, onEnd }) {
  const g = G();
  if (!g) return;
  try {
    g.onAdStart?.(onStart);
    g.onAdEnd?.(onEnd);
  } catch { /* noop */ }
}

export function sdk() { return G() || null; }
