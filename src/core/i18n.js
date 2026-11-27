// src/core/i18n.js — 双语：默认英文，页面无语言切换按钮；?lang=zh 仅供调试/分享
import { LOCALES, DEFAULT_LANG } from "config/locales.js";

const forced = new URLSearchParams(location.search).get("lang");
export const lang = LOCALES[forced] ? forced : DEFAULT_LANG;
document.documentElement.lang = lang === "zh" ? "zh-CN" : "en";

/** 取文案；缺键回落英文，再缺返回键名（静态检查能立刻发现漏键） */
export function t(key, vars) {
  const table = LOCALES[lang] || LOCALES.en;
  const raw = table[key] ?? LOCALES.en[key] ?? key;
  if (!vars) return raw;
  return String(raw).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}

/** 把 data-i18n 系列属性刷成当前语言 */
export function applyI18n(root = document) {
  root.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n, el.dataset.i18nVars ? JSON.parse(el.dataset.i18nVars) : null);
  });
  root.querySelectorAll("[data-i18n-title]").forEach((el) => {
    el.title = t(el.dataset.i18nTitle);
  });
  root.querySelectorAll("[data-i18n-aria]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nAria));
  });
}
