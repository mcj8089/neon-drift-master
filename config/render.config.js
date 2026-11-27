// config/render.config.js — 渲染档唯一入口（Step 0 用户拍板：cinematic-real + engine3d，见 .analysis/decisions.md）
// 权威规范：references/render-quality.md（场景） + references/ui-design-system.md（UI）
export const RENDER = {
  tier: "cinematic-real",          // photoreal 画风强制 cinematic-real
  engine3d: true,                  // 夜城驾驶为 3D 载具类：本地 lib/three.module.js + §2 十项
  style: "photoreal",              // 必须与 game.config.js 的 art.style 一致

  // ---- src/art/scene3d.js 读取（夜城参数：单一主光 = 钠灯暖光从左上，冷天空补光）----
  exposure: 1.6,                   // ACESFilmicToneMapping 曝光（画布铺满后实测回调：142→~70）
  maxPixelRatio: 1.5,              // 分端封顶（高 DPR 手机减半像素量；动态分辨率 fps<26 → ×0.75，下限 0.5）
  skyZenith: 0x142a45,             // 夜空顶色（深蓝，略提亮保对比度）
  horizon: 0x4a86b5,               // 地平线色 = 雾色（湿气夜光青蓝，提亮后雾不再拖黑画面）
  fogDensity: 0.0058,              // FogExp2 夜雾（降密度，远楼不要糊成死黑）
  keyColor: 0xffc36b,              // 钠灯暖色单一主光（金色时刻方向感）
  keyIntensity: 2.6,
  shadowMapSize: 2048,             // 移动端可降 1024，不许关
  envIntensity: 0.7,               // PMREM IBL 强度
  hemiSky: 0x31497a,               // 夜空补光（冷）
  hemiGround: 0x6b5438,            // 路面反光（暖）
  hemiIntensity: 1.0,

  // ---- 视觉客观验收阈值（visual_check.py 读取，别凭肉眼判画质）----
  thresholds: {
    meanLuma: 55,                  // 玩法矩形平均亮度地板（夜城靠霓虹+路面高光过线，不改阈值）
    contrast: 28,                  // 亮度标准差
    uniqueColors: 1500,            // 200px 采样唯一色数（扁平插画会低于此值）
    edgeDensity: 0.06,             // 细节量；背景被 blur 掉会挂
    saturation: 0.12
  },

  // UI 强调色来源：poster.jpg / levels palette 取色（#ff4a3d 车漆红 / #00e5ff 霓虹青），全屏只此一个饱和色
  accentFrom: "levels.palette",
  uiTokens: "styles.css :root"     // design tokens 唯一落点
};
