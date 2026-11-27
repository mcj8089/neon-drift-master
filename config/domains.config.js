// config/domains.config.js — 域名锁唯一配置（不可改名、不可省字段）
// 仅 localhost / pipygames.com 正常运行；其它域名加载完成后 3 秒跳转 pipygames.com。
export const DOMAINS = {
  allowed: ["pipygames.com", "localhost", "127.0.0.1"],
  redirect: "https://pipygames.com/",
  delay: 3000,                 // 从「加载完成」起算，不是从 DNS 解析起算
  allowSubdomains: true,
  toastKey: "domain.redirect"  // 跳转前的提示文案键（config/locales.js）
};
