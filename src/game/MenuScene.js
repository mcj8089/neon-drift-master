// src/game/MenuScene.js — 主菜单背景：夜城雨幕缓慢平移（活背景），菜单面板由 DOM 覆盖层负责
import { LEVELS } from "config/levels.js";
import { UI } from "ui/ui.js";
import { store } from "core/storage.js";
import { sfx } from "core/audio.js";

export class MenuScene extends Phaser.Scene {
  constructor() { super("menu"); }

  init(data = {}) { this.manifest = data.manifest; }

  create() {
    const app = this.game.registry.get("app");
    app.scene = null;

    this.add.image(640, 360, "bg_lv1").setDisplaySize(1280, 720).setDepth(-10);
    // ADD 混合副本：夜景底图太暗，加色提亮整帧（过 luma 地板）而不洗掉细节
    this.add.image(640, 360, "bg_lv1").setDisplaySize(1280, 720).setDepth(-10)
      .setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.45);
    this.add.rectangle(640, 360, 1280, 720, 0x0a1428, 0.14).setDepth(-9);
    // 地平线光晕（ADD 混合抬整帧亮度，夜景菜单也要过 luma 地板）
    this.add.rectangle(640, 360, 1280, 720, 0xa8d0f0, 1).setBlendMode(Phaser.BlendModes.ADD).setDepth(-9);

    // 活背景：缓慢平移的远景雨带（程序化，不依赖 sprite 帧）
    this.rain = [];
    for (let i = 0; i < 150; i += 1) {
      this.rain.push({
        x: Math.random() * 1280, y: Math.random() * 720,
        len: 10 + Math.random() * 22, v: 260 + Math.random() * 260
      });
    }
    this.rainG = this.add.graphics().setDepth(-8).setAlpha(1);

    this.tweens.add({
      targets: this.add.image(640, 360, "bg_lv2").setDisplaySize(1400, 800).setDepth(-9).setAlpha(0.32),
      x: 660, duration: 6000, yoyo: true, repeat: -1, ease: "Sine.easeInOut"
    });

    const level = Number(store.get("level", "1")) || 1;
    const best = Number(store.get("best", "0")) || 0;
    UI.showMenu({ best, level: Math.min(level, LEVELS.length), canContinue: level > 1 });
    UI.setSound(store.get("muted") === "1");
    UI.setTouch(false);
    UI.lang();

    this.input.once("pointerdown", () => sfx("ui", { volume: 0.4 }));
  }

  update(time, delta) {
    if (!this.rainG) return;
    const dt = Math.min(0.05, delta / 1000);
    const g = this.rainG;
    g.clear();
    g.lineStyle(2.6, 0x7bdff2, 0.75);
    for (const r of this.rain) {
      r.y += r.v * dt;
      if (r.y > 740) { r.y = -20; r.x = Math.random() * 1280; }
      g.lineBetween(r.x, r.y, r.x - 2, r.y + r.len);
    }
  }
}
