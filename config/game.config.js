// config/game.config.js — 全局配置（唯一数值入口）
// 换皮项目只改这里与本目录其它 config，逻辑层只读配置。
// 驾驶类数值语义见 .analysis/gameplay-spec.md：speed 单位/秒 ×5 = km/h。
export const GAME = {
  id: "neon-drift-master",
  slug: "neon-drift-master",
  name: "Neon Drift Master",
  nameZh: "夜城漂移",
  version: "1.0.0",

  // 画面固定配置：横屏全屏，禁止 9:16 竖屏
  // fit = Phaser.Scale.FIT：等比铺满 + 居中；minLandscapeAspect 低于此值显示竖屏遮罩
  // 关卡集：一关一世界（anthology），check_delivery 会逐条硬校验
  design: {
    width: 1280,
    height: 720,
    aspect: 16 / 9,
    orientation: "landscape",
    fit: "FIT",
    minLandscapeAspect: 1.2,
    anthology: true
  },

  art: {
    style: "photoreal",               // 用户在 7 种画风里选，全项目只写这一处
    styleLock: "photorealistic render, physically based materials, true-to-life skin and fabric micro-detail, natural directional light, shallow depth of field, 50mm lens, subtle lens breathing, no stylization, no cel shading",
    uiPreset: "candy-pop",
    frames: "assets/images/frames/",
    manifest: "assets/images/asset-manifest.json",
    // 模板用程序化占位贴图，保证脚手架开箱可跑；交付前必须置 false 并放 ComfyUI 真图
    placeholder: false
  },

  audio: {
    bgm: "assets/audio/bgm_main.wav",
    bgmTense: "assets/audio/bgm_tense.wav",
    bgmStyle: "racing",               // 必须是曲风表里的枚举；audio_check 用它校验
    bpm: 150,
    master: 0.85,
    sfxCooldownMs: { hit: 90, catch: 45, coin: 60, ui: 40, fail: 300 }
  },

  ads: {
    // 氮氧（助攻）次数经济：每局初始 / 看一次广告补几次 / 每局最多补几次
    assists: { perRun: 2, refill: 1, maxRefillPerRun: 2 }
  },

  play: {
    kmPerUnit: 5,            // 单位速度 → km/h 换算
    driftChainMs: 900,       // 出漂移态多少毫秒内接回算链（关卡 modifiers 可覆盖）
    driftScoreRate: 24,      // 漂移每秒得分基数（×速度）
    speedScorePerSec: 60,    // 超速每秒得分
    spinBonus: 300,          // 空中转体 720° 奖励
    nearMissBase: 50,        // 擦身基础分（×连续倍率）
    catchRadius: 96,         // 通用通过判定（像素口径的兜底值，实际以场景单位计算）
    playerY: 560,            // snapshot 兜底玩家屏幕位（smoke 用）
    coinPerStar: 1,          // 每枚金币入账
    coinLevelBonus: 10,      // 过关奖金币
    eggBonusCoins: 5,        // 彩蛋奖金币
    invulnMs: 900            // 受击无敌
  },

  save: { key: "pipy:neon-drift-master" }
};
