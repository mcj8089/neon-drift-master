// src/core/domainlock.js — 域名锁：仅 localhost / pipygames.com 正常运行
// 其它域名：游戏照常加载（便于排查），但「加载完成」后 3 秒跳转 pipygames.com。
import { DOMAINS } from "config/domains.config.js";
import { t } from "core/i18n.js";

let armed = false;
let started = false;

export function isAuthorized(host = location.hostname) {
  if (!host) return true; // file:// 本地直开视为调试
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") return true;
  return DOMAINS.allowed.some((d) => host === d || (DOMAINS.allowSubdomains && host.endsWith("." + d)));
}

/** 启动最前面调用：只登记，不立即跳（3 秒从 bootDone 起算） */
export function armDomainLock() {
  armed = !isAuthorized();
  return armed;
}

/** bootDone() 之后调用一次：提示 + 3 秒后跳转 */
export function startDomainRedirect() {
  if (!armed || started) return false;
  started = true;
  const msg = t(DOMAINS.toastKey || "domain.redirect");
  if (typeof window.__pipyToast === "function") window.__pipyToast(msg, 3000);
  setTimeout(() => {
    location.replace(DOMAINS.redirect);
  }, DOMAINS.delay);
  return true;
}
