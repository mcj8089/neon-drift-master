// src/game/BootScene.js — 预载 6 张夜城背景 + 开屏真实进度（progress 递增非假动画）
import { GAME } from "config/game.config.js";
import { UI } from "ui/ui.js";
import { armAudio } from "core/audio.js";

export class BootScene extends Phaser.Scene {
  constructor() { super("boot"); }

  init(data = {}) {
    this.manifest = data.manifest;
  }

  preload() {
    if (!this.manifest) throw new Error("asset-manifest.json 未加载");
    const bgs = Object.keys(this.manifest.backgrounds || {}).length;
    let loaded = 0;
    const total = Math.max(1, bgs);
    const tick = () => {
      loaded += 1;
      UI.bootProgress(loaded / total);
    };
    this.load.on("filecomplete", tick);
    Object.entries(this.manifest.backgrounds || {}).forEach(([id, file]) => {
      this.load.image(`bg_lv${id}`, file);
    });
    // 占位模式（骨架期）：程序化贴图补齐纹理键，保证场景可跑
    if (GAME.art.placeholder) this._placeholderBgs(bgs);
  }

  _placeholderBgs(bgs) {
    for (let id = 1; id <= Math.max(1, bgs); id += 1) {
      if (this.textures.exists(`bg_lv${id}`)) continue;
      const c = this.textures.createCanvas(`bg_lv${id}`, 1280, 720);
      const g = c.getContext();
      const grad = g.createLinearGradient(0, 0, 0, 720);
      grad.addColorStop(0, "#0a1428");
      grad.addColorStop(0.72, "#1b3a5c");
      grad.addColorStop(1, "#f0a34a");
      g.fillStyle = grad;
      g.fillRect(0, 0, 1280, 720);
      c.refresh();
      UI.bootProgress(id / Math.max(1, bgs));
    }
  }

  create() {
    armAudio();
    UI.bootDone();
    this.scene.start("menu", { manifest: this.manifest });
  }
}
