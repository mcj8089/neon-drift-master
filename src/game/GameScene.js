// src/game/GameScene.js — 玩法主线：夜城驾驶 / 漂移计分 / 测速门 / 飞跃穿环 / 车流穿行
// 关卡数据全部来自 config/levels.js；世界渲染在 src/art/scene3d.js，本文件只做规则与判定。
import { GAME } from "config/game.config.js";
import { LEVELS } from "config/levels.js";
import { UI } from "ui/ui.js";
import { t } from "core/i18n.js";
import { sfx, setBgm } from "core/audio.js";
import { store } from "core/storage.js";
import { canShow, levelCleared as adLevelCleared, gameOver as adGameOver, newRun, track } from "core/ads.js";
import { mountScene3D } from "art/scene3d.js";

const W = GAME.design.width;
const H = GAME.design.height;
const KM_PER_UNIT = 5;          // 单位速度 → km/h
const GOAL_GAP_MIN = 24;        // 目标物最小纵向间距（单位）
const SPAWN_AHEAD = 66;         // 出生点在车前方距离（触屏低速档 bot 也要在 3.6s 内摸到首个目标）
const CATCH_HALF = 2.4;         // 通过判定横向半径（单位）
const COIN_CATCH = 2.0;
const LANES = [-4.6, 0, 4.6];   // 三条车道（与 scene3d 保持一致）
const CRUISE_BY_LEVEL = { 1: 19.2, 2: 19.2, 3: 25.5, 4: 22, 5: 21, 6: 27 }; // 末关 135km/h 保测速门可达

export class GameScene extends Phaser.Scene {
  constructor() { super("game"); }

  init(data = {}) {
    this.levelIndex = Math.max(0, Math.min(LEVELS.length - 1, data.levelIndex || 0));
    this.level = LEVELS[this.levelIndex];
    this.state = "play";
    this.score = 0;
    this.caught = 0;              // 目标完成数（检查点/门/环/送货）
    this.coins = 0;
    this.levelCoins = 0;
    this.combo = 0;               // 漂移连击段数
    this.driftScore = 0;          // 当前漂移链累计分
    this.driftTime = 0;
    this.driftGap = 0;            // 出漂移态计时
    this.speedScore = 0;
    this.speedTime = 0;
    this.lives = this.level.lives;
    this.damage = 0;
    this.assists = GAME.ads.assists.perRun;
    this.refills = 0;
    this.eggSpawned = false;
    this.eggFound = false;
    this.hitTaken = false;
    this.doubled = false;
    this.elapsed = 0;
    this._lastNow = 0;            // 真实时钟 dt 基准
    this.perfSamples = [];

    // 驾驶状态
    this.speed = 0;               // 单位/秒
    this.carX = 0;
    this.carZ = 0;                // 纵向行驶距离（向 -Z 前进，累计为负）
    this.carY = 0;
    this.vy = 0;
    this.airborne = false;
    this.airTime = 0;
    this.spinDeg = 0;
    this.steerInput = 0;
    this.brake = false;
    this.throttle = false;
    this.handbrake = false;
    this.boostLeft = 0;
    this.invuln = 0;
    this.nearMissStreak = 0;
    this.goalGap = Math.max(GOAL_GAP_MIN, 0);
    this.nextGoalDist = 40;
    this.entities = [];           // { handle, type, x, z, passed, dead, extra }
    this.cruise = CRUISE_BY_LEVEL[this.level.id] || 19.2; // 巡航速度（单位/秒）
    this.perfSamples = [];
  }

  create() {
    const app = this.game.registry.get("app");
    app.scene = this;
    app.state = "play";

    // 3D 场景层（挂到 #game-root，Phaser canvas 在其上层且透明）
    const root = document.getElementById("game-root");
    if (!app.world) app.world = mountScene3D(root);
    this.world = app.world;
    const bgSrc = this.textures.exists(`bg_lv${this.level.id}`)
      ? this.textures.get(`bg_lv${this.level.id}`).getSourceImage() : null;
    this.world.setEnvironment(this.level.id, bgSrc);
    this.world.setPalette(this.level.palette ? this.level.palette[1] : null);

    // 机制 token → 实现开关（checkpoint/drift 由实体工厂与 updateDrift 直接消费；
    // speedzone=测速门 / airtime=坡台+光环+转体 / dodge=车流+擦身 / gauntlet=全机制终局圈）
    const mech = this.level.mechanic;
    const mods0 = this.level.modifiers;
    if (mech === "speedzone") { mods0.speedGates = true; mods0.gateMinKmh = mods0.gateMinKmh || 120; }
    if (mech === "airtime") { mods0.ramps = true; mods0.airRings = true; mods0.spinScoring = true; }
    if (mech === "dodge") { mods0.traffic = true; mods0.nearMissStreak = true; }
    if (mech === "gauntlet") {
      mods0.speedGates = true; mods0.ramps = true; mods0.airRings = true;
      mods0.spinScoring = true; mods0.traffic = true; mods0.nearMissStreak = true; mods0.finaleSlowMo = true;
    }

    this.popups = this.add.group();
    this.goalGap = Math.max(GOAL_GAP_MIN, this.cruise * (this.level.spawnMs / 1000));
    this._lastSpawnCarZ = this.goalGap; // 首个目标立即生成

    this.keys = this.input.keyboard.addKeys({
      left: "LEFT", right: "RIGHT", up: "UP", down: "DOWN",
      a: "A", d: "D", w: "W", s: "S", space: "SPACE", shift: "SHIFT",
      x: "X", esc: "ESC", p: "P"
    });

    UI.showHud();
    UI.setLevel(this.level.id, this.level.goal);
    UI.setLives(this.lives, this.level.lives);
    UI.setScore(this.score);
    UI.setAssist({ left: this.assists, canRefill: canShow("assist"), empty: false });
    UI.showIntro(this.level);
    UI.setTouch(app.isTouch);

    newRun({ level: this.level.id, scene: this.level.scene });
    setBgm(this.level.id >= 5 ? GAME.audio.bgmTense : GAME.audio.bgm);
    track("level_start", { level: this.level.id, scene: this.level.scene });
    sfx("levelStart", { volume: 0.8 });

    this.events.once("shutdown", () => {
      for (const e of this.entities) if (!e.dead) this.world.dispose(e.handle);
      this.entities = [];
    });
  }

  /* ------------------------------------------------------------ 主循环 */
  update(time, delta) {
    if (this.state !== "play") return;
    const t0 = performance.now();
    // 用真实时钟自算 dt：Phaser 的 deltaSmoothing 会把低帧率下的大帧距抹平成 ~50ms，
    // 导致 10fps 的低端机上游戏时间只有真实时间的 1/6（慢动作）。判定全是区间检查，120ms 步进无隧穿。
    const now = performance.now();
    if (!this._lastNow) this._lastNow = now;
    const dt = Math.min(0.12, Math.max(0.001, (now - this._lastNow) / 1000));
    this._lastNow = now;
    this.elapsed += dt;

    this.readInput(dt);
    this.updateDrive(dt);
    this.updateSpawns(dt);
    this.updateEntities(dt);
    this.updateDrift(dt);
    this.updateSpeedScore(dt);
    this.updateAir(dt);
    this.updateHudThrottled();
    this.checkEgg();
    this.world.update(dt, this._worldState());
    this.world.render();
    // 3D 画布 CSS 尺寸跟随 Phaser FIT（每帧守卫，仅在实际变化时写样式）
    const pc = this.game.canvas;
    if (pc) {
      this.world.syncDisplay(parseFloat(pc.style.width) || GAME.design.width, parseFloat(pc.style.height) || GAME.design.height);
    }

    this.perfSamples.push(performance.now() - t0);
    if (this.perfSamples.length > 180) this.perfSamples.shift();
  }

  _worldState() {
    return {
      speed: this.speed, kmh: this.kmh(), steer: this.steerSmooth || 0,
      drift: this.drifting, carX: this.carX, carY: this.carY, carZ: this.carZ,
      airborne: this.airborne, spin: this.spinRad(), boost: this.boostLeft
    };
  }

  kmh() { return Math.round(this.speed * KM_PER_UNIT); }
  spinRad() { return (this.spinDeg * Math.PI) / 180; }

  readInput(dt) {
    const app = this.game.registry.get("app");
    let dir = app.input.dir || 0;
    if (dir === 0 && app.input.pointerDir !== null) dir = app.input.pointerDir;
    if (this.keys.left.isDown || this.keys.a.isDown) dir = -1;
    if (this.keys.right.isDown || this.keys.d.isDown) dir = 1;
    this.steerInput = dir;
    this.brake = this.keys.down.isDown || this.keys.s.isDown;
    this.throttle = this.keys.up.isDown || this.keys.w.isDown;
    this.handbrake = this.keys.space.isDown || app.input.handbrake === true;
    if (Phaser.Input.Keyboard.JustDown(this.keys.shift) || Phaser.Input.Keyboard.JustDown(this.keys.x)) this.useAssist();
    if (Phaser.Input.Keyboard.JustDown(this.keys.esc) || Phaser.Input.Keyboard.JustDown(this.keys.p)) app.pause();
  }

  updateDrive(dt) {
    const mods = this.level.modifiers;
    // 纵向：巡航 + 油门（默认自动油门）+ 刹车 + 氮氧
    let target = this.cruise;
    if (this.throttle) target = Math.max(target, this.cruise * 1.45); // ↑/W 油门：超巡航提速（过测速门/冲分用）
    if (this.boostLeft > 0) { target = this.cruise * 1.55; this.boostLeft -= dt; }
    if (this.brake) target = this.cruise * 0.4;
    if (this.handbrake && !this.airborne) target = this.cruise * 0.82;
    this.speed += (target - this.speed) * Math.min(1, dt * (this.brake ? 3.4 : 1.5));
    this.speed = Math.max(6, this.speed);

    // 横向：转向角速度随速度变化；漂移时横向滑移加大
    const steerRate = (this.drifting ? 13.5 : 9.5) * Math.min(1.25, 0.6 + this.speed / 24);
    const vx = this.steerInput * steerRate * (this.handbrake ? 1.35 : 1);
    this.carX += vx * dt;
    this.steerSmooth = this.steerInput;
    this.carX = Phaser.Math.Clamp(this.carX, -5.6, 5.6);

    // 腾空抛物线
    if (this.airborne) {
      this.vy -= 22 * dt;
      this.carY += this.vy * dt;
      if (this.carY <= 0) { this.carY = 0; this.vy = 0; this.land(); }
    }

    // 前进
    this.carZ -= this.speed * dt;

    if (this.invuln > 0) this.invuln -= dt;
  }

  land() {
    this.airborne = false;
    const airScore = Math.round(this.airTime * 150);
    if (airScore > 0) {
      this.score += airScore;
      this.popup(t("toast.air", { n: airScore }), "#ffd166");
    }
    if (this.level.modifiers.spinScoring && this.spinDeg >= 720) {
      this.score += 300;
      this.popup(t("toast.spin", { n: 300 }), "#00e5ff");
      sfx("egg", { volume: 0.7 });
    }
    this.airTime = 0;
    this.spinDeg = 0;
    sfx("bounce", { volume: 0.5 });
  }

  /* ------------------------------------------------------------ 目标物生成与判定 */
  updateSpawns(dt) {
    // 以「行驶距离」推进：目标间距 = 巡航速度 × spawnMs（est 估时公式与 level_check 对齐）
    if (this.carZ <= (this._lastSpawnCarZ ?? 0) - this.goalGap) {
      this._lastSpawnCarZ = this.carZ;
      this.spawnGoal();
      // 每 2 个目标间隙补一串金币
      this._coinT = (this._coinT === undefined ? 1 : this._coinT + 1);
      if (this._coinT % 2 === 0) this.spawnCoins();
    }
    // 车流生成（独立节奏）
    if (this.level.modifiers.traffic) this.updateTraffic(dt);
  }

  spawnCoins() {
    const lane = LANES[Phaser.Math.Between(0, 2)];
    const z0 = this.carZ - SPAWN_AHEAD - Math.random() * 20;
    for (let i = 0; i < 5; i++) {
      const h = this.world.make("coin");
      h.grp.position.set(lane, 1.1, z0 - i * 6);
      this.entities.push({ handle: h, type: "coin", x: lane, z: z0 - i * 6, passed: false });
    }
  }

  spawnGoal() {
    const lv = this.level;
    const mods = lv.modifiers;
    const z = this.carZ - SPAWN_AHEAD;
    const kinds = [];
    if (lv.id === 1 || lv.id === 6) kinds.push("checkpoint");
    if (mods.speedGates) kinds.push("gate");
    if (mods.ramps && lv.id >= 4) kinds.push("ramp");
    if (mods.traffic && lv.id >= 5) kinds.push("deliver");
    const type = kinds.length ? kinds[(this._kindTick = (this._kindTick || 0) + 1) % kinds.length] : "checkpoint";

    if (type === "ramp") {
      const x = Phaser.Math.Between(-2, 2);
      const h = this.world.make("ramp");
      this.push({ handle: h, type: "ramp", x, z, passed: false });
      // 坡道后接 1~2 个光环（腾空路径上）
      const ringZ = z - 16 - Math.random() * 6;
      const rx = x + Phaser.Math.Between(-1, 1);
      const h2 = this.world.make("ring", { golden: false });
      h2.grp.position.set(rx, 4.6, ringZ);
      this.push({ handle: h2, type: "ring", x: rx, z: ringZ, y: 4.6, passed: false });
      this._lastGoalZ = ringZ;
      return;
    }
    if (type === "deliver") {
      // 送货：前方一个取货点（检查点形态），到达即送货 +1
      const h = this.world.make("checkpoint", { golden: false });
      h.beamMat.emissive.setHex(0x39d353);
      this.push({ handle: h, type: "deliver", x: 0, z, passed: false });
    } else {
      const golden = false;
      const h = this.world.make(type, { golden });
      this.push({ handle: h, type, x: 0, z, passed: false });
    }
  }

  push(e) {
    // ring/traffic/coin 已在 make 时摆好位置；其余按 (x, 0, z) 落位
    if (e.type !== "ring" && e.type !== "coin" && e.type !== "traffic") {
      e.handle.grp.position.set(e.x || 0, 0, e.z);
    }
    this.entities.push(e);
  }

  updateEntities(dt) {
    const mods = this.level.modifiers;
    for (const e of this.entities) {
      if (e.dead) continue;

      // 车流实体：独立慢速前进
      if (e.type === "traffic") {
        e.z += e.v * dt;
        e.handle.grp.position.z = e.z;
        if (e.z > this.carZ + 24) { this.kill(e); continue; }
        // 碰撞 / 近距
        const dz = Math.abs(e.z - this.carZ), dx = Math.abs(e.x - this.carX);
        if (!this.airborne && dz < 2.6 && dx < 2.2 && this.invuln <= 0) { this.crash(e); continue; }
        if (mods.nearMissStreak && !e.nearMissed && dz < 2.6 && dx < 3.4 && dx >= 2.2 && this.speed > 14) {
          e.nearMissed = true;
          this.nearMissStreak += 1;
          const bonus = 50 * Math.min(4, this.nearMissStreak);
          this.score += bonus;
          sfx("nearMiss", { volume: 0.8 });
          this.popup(t("toast.nearMiss", { n: bonus }), "#ff8c1a");
          if (this.level.egg?.combo && this.level.id === 5 && this.nearMissStreak >= this.level.egg.combo) this.foundEgg();
        }
        continue;
      }

      // 金币串
      if (e.type === "coin") {
        e.handle.grp.position.y = 1.1 + Math.sin(this.elapsed * 3 + e.z) * 0.12;
        const spin = e.handle.spin;
        if (spin) spin.rotation.y += dt * 3;
        const dz = Math.abs(e.z - this.carZ);
        if (dz < 2.2 && Math.abs(e.x - this.carX) < COIN_CATCH && !this.airborne) {
          this.kill(e);
          this.coins += 1; this.levelCoins += GAME.play.coinPerStar;
          this.score += 5;
          sfx("coin", { volume: 0.5 });
        } else if (e.z > this.carZ + 12) this.kill(e);
        continue;
      }

      // 静态目标：检查点 / 测速门 / 光环 / 坡道
      if (e.z > this.carZ + 14 && e.type !== "ring") { if (!e.keep) this.kill(e); continue; }
      if (e.type === "ring" && e.z > this.carZ + 14) { this.kill(e); continue; }

      const dz = e.z - this.carZ;
      // 到达判定：目标越过车头
      if (!e.passed && dz > -0.5) {
        if (e.type === "checkpoint" || e.type === "deliver") {
          e.passed = true;
          this.passCheckpoint(e);
        } else if (e.type === "gate") {
          e.passed = true;
          const ok = this.kmh() >= (this.level.modifiers.gateMinKmh || 120);
          if (ok) this.passCheckpoint(e);
          else {
            e.handle.beamMat.emissive.setHex(0xff2a22);
            this.popup(t("toast.cooling"), "#ff4a3d");
            sfx("disabled", { volume: 0.6 });
            e.missed = true;
          }
        } else if (e.type === "ring") {
          if (this.airborne && Math.abs(e.x - this.carX) < 2.6 && Math.abs(this.carY - (e.y || 4.6)) < 2.4) {
            e.passed = true;
            this.passCheckpoint(e);
          }
        } else if (e.type === "ramp") {
          // 冲坡：速度足够就腾空
          if (!this.airborne && Math.abs(e.x - this.carX) < 2.4 && this.speed > 13) {
            this.airborne = true;
            this.vy = Math.min(9.5, this.speed * 0.42);
            this.airTime = 0;
            sfx("swipe", { volume: 0.9 });
          }
        }
      }
    }
    // 清理已死
    if (this.entities.some((e) => e.dead)) this.entities = this.entities.filter((e) => !e.dead);
  }

  updateTraffic(dt) {
    this._trafficT = (this._trafficT || 0) - dt;
    if (this._trafficT <= 0) {
      this._trafficT = 2.6 / (this.level.modifiers.trafficDensity || 0.5);
      const lane = LANES[Phaser.Math.Between(0, 2)];
      const z = this.carZ - SPAWN_AHEAD - Math.random() * 30;
      const h = this.world.make("traffic");
      h.grp.position.set(lane, 0, z);
      const v = this.cruise * (0.36 + Math.random() * 0.2); // 同向慢车
      this.entities.push({ handle: h, type: "traffic", x: lane, z, v, passed: false });
    }
  }

  passCheckpoint(e) {
    this.kill(e);
    this.caught += 1;
    this.coins += 1;
    this.score += 100;
    sfx("catch", { volume: 0.85, combo: this.caught });
    sfx("coin", { volume: 0.45 });
    this.popup(t("toast.checkpoint", { n: this.caught }), "#39d353");
    if (e.golden) {
      this.coins += GAME.play.eggBonusCoins;
      this.levelCoins += GAME.play.eggBonusCoins;
      sfx("egg", { volume: 0.9 });
      this.foundEgg();
    }
    UI.setGoal(this.caught, this.level.goal);
    UI.setScore(this.score);
    if (this.caught >= this.level.goal) this.clear();
  }

  kill(e) {
    e.dead = true;
    this.world.dispose(e.handle);
  }

  crash(e) {
    this.kill(e);
    this.lives -= 1;
    this.hitTaken = true;
    this.invuln = 0.9;
    this.nearMissStreak = 0;
    this.damage = Math.round(((this.level.lives - this.lives) / this.level.lives) * 100);
    if (this.level.modifiers.nearMissStreak) this.damage = Math.min(100, this.damage + 6);
    this.speed *= 0.4;
    this.combo = 0; this.driftScore = 0;
    sfx("bomb", { volume: 0.9 });
    sfx("lifeLost", { volume: 0.7 });
    this.cameras.main.shake(180, 0.008);
    UI.setLives(this.lives, this.level.lives);
    UI.setDamage(this.damage);
    if (this.lives <= 0) this.fail();
  }

  /* ------------------------------------------------------------ 漂移 / 超速 / 腾空计分 */
  updateDrift(dt) {
    const mods = this.level.modifiers;
    // 漂移判定：手刹 + 落地 + 有速度 + 本关开漂移计分（L1 mods.driftScore=false 天然关闭）
    this.drifting = this.handbrake && !this.airborne && this.speed > 10 && mods.driftScore === true;

    if (this.drifting) {
      this.driftTime += dt;
      this.driftGap = 0;
      this.driftScore += this.speed * 2.4 * dt * 10;
      if (this.driftTime > 0.25 && (this._driftSfxT = (this._driftSfxT || 0) - dt) <= 0) {
        this._driftSfxT = 0.5;
        sfx("swipe", { volume: 0.35 });
      }
      if (mods.driftMultiplier) {
        const mult = Math.min(3, 1 + Math.floor(this.combo));
        this.driftScore += this.speed * 2.4 * dt * 10 * (mult - 1) * 0.5;
      }
    } else if (this.driftScore > 0) {
      this.driftGap += dt;
      if (this.driftGap > (mods.driftChainMs || 900) / 1000) {
        // 结算一条漂移链
        const pts = Math.round(this.driftScore / 10) * 10;
        this.score += pts;
        this.combo += 1;
        this.popup(t("toast.drift", { n: pts }), "#ff4a3d");
        sfx("combo", { volume: 0.7, combo: this.combo });
        if (this.level.egg?.combo && this.level.id === 2 && this.combo >= this.level.egg.combo) this.foundEgg();
        if (this.level.egg?.combo && this.level.id === 5 && this.nearMissStreak >= this.level.egg.combo) this.foundEgg();
        this.driftScore = 0;
        this.driftTime = 0;
      }
    }
  }

  updateSpeedScore(dt) {
    if (!this.level.modifiers.speedGates) return;
    if (this.kmh() >= 120) {
      this.speedTime += dt;
      this.speedScore += 60 * dt;
      if (this.speedTime >= 1) {
        this.speedTime = 0;
        const pts = Math.round(this.speedScore / 10) * 10;
        this.score += pts;
        this.speedScore = 0;
        this.popup(t("toast.speeding", { n: pts }), "#00e5ff");
      }
    } else { this.speedTime = 0; this.speedScore = 0; }
  }

  updateAir(dt) {
    if (!this.airborne) return;
    this.airTime += dt;
    // 空中转向累计转体
    if (this.level.modifiers.spinScoring) this.spinDeg += Math.abs(this.steerInput) * 480 * dt;
  }

  /* ------------------------------------------------------------ HUD / 弹字 */
  updateHudThrottled() {
    this._hudT = (this._hudT || 0) + 1;
    if (this._hudT % 6 === 0) {
      UI.setSpeed(this.kmh());
      UI.setDamage(this.damage);
      UI.setScore(this.score);
    }
  }

  popup(text, color = "#ffd166") {
    const pr = this.world.project(this.carX, this.carY + 2.4, this.carZ - 6);
    if (pr.behind) return;
    const label = this.add.text(pr.x, Math.min(pr.y, H * 0.42), text, {
      fontFamily: "Rajdhani, Orbitron, Arial, sans-serif", fontSize: "40px", fontStyle: "bold",
      color, stroke: "#0a0f1e", strokeThickness: 6, align: "center"
    }).setOrigin(0.5).setDepth(50);
    this.tweens.add({
      targets: label, y: label.y - 64, alpha: 0, scale: 1.18,
      duration: 1100, ease: "Quad.easeOut", onComplete: () => label.destroy()
    });
  }

  checkEgg() {
    const egg = this.level.egg;
    if (!egg || this.eggSpawned || !egg.atSec) return;
    if (this.elapsed < egg.atSec) return;
    this.eggSpawned = true;
    // 金色检查点/金环入场
    const z = this.carZ - SPAWN_AHEAD;
    if (this.level.id === 4) {
      const h = this.world.make("ring", { golden: true });
      h.grp.position.set(0, 4.6, z);
      this.push({ handle: h, type: "ring", x: 0, z, y: 4.6, passed: false, golden: true });
    } else {
      const h = this.world.make("checkpoint", { golden: true });
      this.push({ handle: h, type: "checkpoint", x: 0, z, passed: false, golden: true });
    }
  }

  foundEgg() {
    if (this.eggFound) return;
    this.eggFound = true;
    this.coins += GAME.play.eggBonusCoins;
    this.levelCoins += GAME.play.eggBonusCoins;
    sfx("egg", { volume: 1 });
    UI.toast(t("toast.egg", { n: GAME.play.eggBonusCoins }), 1800);
    track("easter_egg", { level: this.level.id, egg: this.level.eggKey });
  }

  /* ------------------------------------------------------------ 技能 */
  useAssist() {
    if (this.state !== "play") return;
    if (this.assists > 0) {
      this.assists -= 1;
      this.activateBoost();
      return;
    }
    const app = this.game.registry.get("app");
    app.tryRefillAssist(this);
  }

  activateBoost() {
    this.boostLeft = 1.4;
    sfx("drop", { volume: 0.9 });
    UI.toast(t("toast.speeding", { n: this.kmh() }), 800);
    UI.setAssist({ left: this.assists, canRefill: canShow("assist"), empty: false });
  }

  revive() {
    this.lives = 1;
    this.damage = Math.round(((this.level.lives - this.lives) / this.level.lives) * 100);
    this.invuln = 2.5;
    this.state = "play";
    UI.setLives(this.lives, this.level.lives);
    UI.setDamage(this.damage);
    UI.hideOverlay();
    sfx("win", { volume: 0.4 });
  }

  doubleCoins() {
    if (this.doubled) return false;
    this.doubled = true;
    const extra = this.levelCoins;
    this.levelCoins *= 2;
    store.set("coins", (Number(store.get("coins", "0")) || 0) + extra);
    this.save();
    UI.showClear({
      stars: this.caught, coins: this.levelCoins, eggKey: this.eggFound ? this.level.eggKey : "",
      canDouble: false, doubled: true
    });
    return true;
  }

  /* ------------------------------------------------------------ 结算 */
  clear() {
    if (this.state !== "play") return;
    if (this.level.egg?.noHit && !this.hitTaken) this.foundEgg();
    if (this.level.modifiers.finaleSlowMo) {
      this.time.timeScale = 0.35;
      this.time.delayedCall(900, () => { this.time.timeScale = 1; });
    }
    this.state = "clear";
    this.levelCoins += GAME.play.coinLevelBonus;
    this.coins += this.levelCoins;
    this.score += 100;
    this.commitCoins();
    this.save(true);
    sfx("win", { volume: 0.9 });
    adLevelCleared({ level: this.level.id, score: this.score, progress: 1, durationMs: Math.round(this.elapsed * 1000) });
    UI.setScore(this.score);
    UI.showClear({
      stars: this.caught,
      coins: this.levelCoins,
      eggKey: this.eggFound ? this.level.eggKey : "",
      canDouble: canShow("doubleCoins"),
      doubled: false
    });
    track("level_clear", { level: this.level.id, score: this.score, coins: this.levelCoins });
  }

  fail() {
    if (this.state !== "play") return;
    this.state = "over";
    this.combo = 0;
    sfx("fail", { volume: 0.9 });
    adGameOver({ level: this.level.id, score: this.score, progress: this.caught / this.level.goal });
    UI.showFail({ canRevive: canShow("revive") });
    track("level_fail", { level: this.level.id, progress: this.caught / this.level.goal });
  }

  commitCoins() {
    if (this._committed) return;
    this._committed = true;
    store.set("coins", (Number(store.get("coins", "0")) || 0) + this.levelCoins);
  }

  save(advance = false) {
    const best = Math.max(Number(store.get("best", "0")) || 0, this.score);
    store.set("best", best);
    if (advance) store.set("level", Math.min(LEVELS.length, this.levelIndex + 2));
    UI.toast(t("toast.saved"), 700);
  }

  /* ------------------------------------------------------------ 调试契约 */
  snapshot() {
    const items = [];
    const p = this.world.project(this.carX, 1.2, this.carZ);
    for (const e of this.entities) {
      if (e.dead || e.type === "traffic") continue;
      const pr = this.world.project(e.x, e.y || 1.4, e.z);
      if (pr.behind) continue;
      items.push({
        x: Math.round(pr.x), y: Math.round(pr.y),
        kind: e.golden ? "golden" : e.type
      });
      if (items.length >= 24) break;
    }
    return {
      state: this.state,
      levelIndex: this.levelIndex,
      level: this.level.id,
      score: this.score,
      best: Number(store.get("best", "0")) || 0,
      progress: Math.min(1, this.caught / this.level.goal),
      caught: this.caught,
      goal: this.level.goal,
      lives: this.lives,
      coins: this.coins,
      combo: this.combo,
      assists: this.assists,
      speed: this.kmh(),
      player: { x: Math.round(p.x), y: Math.round(p.y), speed: this.kmh() },
      items
    };
  }

  perf() {
    const arr = [...this.perfSamples].sort((a, b) => a - b);
    const medianMs = arr.length ? arr[Math.floor(arr.length / 2)] : 0;
    return { medianMs, frames: arr.length };
  }
}
