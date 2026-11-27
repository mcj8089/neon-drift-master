// src/art/scene3d.js — cinematic-real 3D 场景层（夜城漂移）
// 规范：references/render-quality.md §2 十项硬清单 —— ACES / sRGB / 大气雾 / Hemisphere+Directional 两光 /
// castShadow + PCFSoft / PBR 材质 / PMREM IBL / 分辨率分档。禁 EffectComposer 全屏后处理，禁背景 blur。
// Phaser 只管玩法与 DOM UI；本文件 owns 世界坐标（车向 -Z 前进）。
import * as THREE from "three";
import { RENDER } from "config/render.config.js";

const DESIGN_W = 1280;
const DESIGN_H = 720;
const ROAD_HALF = 7;          // 路面半宽（单位≈米）
const LANES = [-4.6, 0, 4.6]; // 三条车道

/* ------------------------------------------------------------------ 程序化贴图 */
function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function asphaltTexture() {
  return canvasTex(512, 1024, (g, w, h) => {
    g.fillStyle = "#464e58"; // 湿沥青（夜色下偏亮的中灰蓝，保 luma 地板）
    g.fillRect(0, 0, w, h);
    // 沥青颗粒
    for (let i = 0; i < 2600; i++) {
      const v = 68 + Math.random() * 30;
      g.fillStyle = `rgba(${v},${v},${v + 8},${0.5 + Math.random() * 0.4})`;
      g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
    }
    // 湿地反光斑
    for (let i = 0; i < 26; i++) {
      g.fillStyle = `rgba(120,140,170,${0.08 + Math.random() * 0.1})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 30 + Math.random() * 70, 14 + Math.random() * 30, Math.random() * 3, 0, 7);
      g.fill();
    }
    // 车道虚线（三车道两条分隔线）
    g.fillStyle = "rgba(210,214,224,0.85)";
    for (const fx of [1 / 3, 2 / 3]) {
      for (let y = 0; y < h; y += 160) g.fillRect(fx * w - 4, y, 8, 86);
    }
    // 边线
    g.fillStyle = "rgba(240,163,74,0.9)";
    g.fillRect(10, 0, 8, h);
    g.fillRect(w - 18, 0, 8, h);
  });
}

function windowTexture(baseHex, warm) {
  return canvasTex(256, 512, (g, w, h) => {
    g.fillStyle = baseHex;
    g.fillRect(0, 0, w, h);
    for (let y = 10; y < h - 10; y += 26) {
      for (let x = 10; x < w - 10; x += 22) {
        const lit = Math.random() < 0.42;
        if (!lit) continue;
        const cool = Math.random() < (warm ? 0.25 : 0.6);
        g.fillStyle = cool ? "rgba(120,200,235,0.85)" : "rgba(255,196,120,0.9)";
        g.fillRect(x, y, 12, 15);
      }
    }
  });
}

/* ------------------------------------------------------------------ 环境 IBL */
function createEnvironment(renderer) {
  const envScene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(50, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      top: { value: new THREE.Color(RENDER.skyZenith) },
      mid: { value: new THREE.Color(RENDER.horizon) },
      bottom: { value: new THREE.Color(0x05070c) }
    },
    vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
    fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 mid; uniform vec3 bottom;
      void main(){ float hgt = normalize(vP).y; vec3 c = hgt > 0.0 ? mix(mid, top, pow(hgt, 0.7)) : mix(mid, bottom, pow(-hgt, 0.5)); gl_FragColor = vec4(c, 1.0); }`
  });
  envScene.add(new THREE.Mesh(geo, mat));
  // 霓虹光带（让 PBR 车漆有城市反射）
  for (const [x, y, z, col, it] of [
    [-30, 10, -30, 0x00e5ff, 60], [30, 14, -20, 0xff4a3d, 50], [0, 24, -40, 0xf0a34a, 40]
  ]) {
    const q = new THREE.Mesh(new THREE.PlaneGeometry(26, 5),
      new THREE.MeshBasicMaterial({ color: col }));
    q.position.set(x, y, z);
    q.lookAt(0, 4, 0);
    envScene.add(q);
  }
  const pmrem = new THREE.PMREMGenerator(renderer);
  const rt = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  return rt;
}

/* ------------------------------------------------------------------ 场景层 */
export class Scene3D {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    const r = this.renderer;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = RENDER.exposure;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, RENDER.maxPixelRatio));
    r.setSize(DESIGN_W, DESIGN_H, false);
    const canvas = r.domElement;
    canvas.className = "canvas-3d";
    container.insertBefore(canvas, container.firstChild);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(RENDER.horizon, RENDER.fogDensity);
    this.scene.environment = createEnvironment(r).texture;
    this.scene.environmentIntensity = RENDER.envIntensity;

    this.camera = new THREE.PerspectiveCamera(58, DESIGN_W / DESIGN_H, 0.1, 900);

    // state 先建（_resetCar/_layoutStatic 会写入 carZ/carX）
    this.state = {
      speed: 0, kmh: 0, steer: 0, drift: false, carX: 0, carZ: 0, airborne: false,
      carY: 0, spin: 0, boost: 0, envIndex: 1, trafficSpeed: 0
    };

    this._buildLights();
    this._buildWorld();
    this._resetCar();

    // 动态分辨率（fps<26 → ×0.75，下限 0.5）
    this._fpsAcc = 0; this._fpsN = 0; this._resScale = 1;
  }

  _buildLights() {
    const hemi = new THREE.HemisphereLight(RENDER.hemiSky, RENDER.hemiGround, RENDER.hemiIntensity);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(RENDER.keyColor, RENDER.keyIntensity);
    key.position.set(-38, 52, -26);
    key.castShadow = true;
    key.shadow.mapSize.set(RENDER.shadowMapSize, RENDER.shadowMapSize);
    key.shadow.camera.left = -40; key.shadow.camera.right = 40;
    key.shadow.camera.top = 60; key.shadow.camera.bottom = -60;
    key.shadow.camera.near = 5; key.shadow.camera.far = 220;
    key.shadow.bias = -0.0008;
    this.scene.add(key);
    this.keyLight = key;
  }

  _buildWorld() {
    const S = this.scene;

    // 天空穹顶（BackSide 渐变，MeshBasicMaterial 仅用于天空层）
    this.sky = new THREE.Mesh(
      new THREE.SphereGeometry(760, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.62),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, fog: false,
        uniforms: {
          top: { value: new THREE.Color(RENDER.skyZenith) },
          hor: { value: new THREE.Color(RENDER.horizon) }
        },
        vertexShader: "varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }",
        fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 hor;
          void main(){ float t = clamp(normalize(vP).y * 1.6, 0.0, 1.0); gl_FragColor = vec4(mix(hor, top, pow(t, 0.65)), 1.0); }`
      })
    );
    S.add(this.sky);

    // 远景城市 backdrop（bg plate 贴在弧面上，背景层允许 MeshBasicMaterial）
    this.bgMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    this.bg = new THREE.Mesh(new THREE.CylinderGeometry(420, 420, 190, 40, 1, true, Math.PI * 0.72, Math.PI * 0.56), this.bgMat);
    this.bg.position.y = 76;
    S.add(this.bg);

    // 路面（PBR + 湿地粗糙度）
    this.roadTex = asphaltTexture();
    this.roadTex.repeat.set(1, 24);
    const road = new THREE.Mesh(
      new THREE.PlaneGeometry(ROAD_HALF * 2, 1200),
      new THREE.MeshStandardMaterial({ map: this.roadTex, roughness: 0.34, metalness: 0.16, envMapIntensity: 0.8 })
    );
    road.rotation.x = -Math.PI / 2;
    road.position.set(0, 0, -420);
    road.receiveShadow = true;
    S.add(road);
    this.road = road;

    // 路侧地面
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 1200),
      new THREE.MeshStandardMaterial({ color: 0x353c46, roughness: 0.9, metalness: 0.05 })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.05, -420);
    ground.receiveShadow = true;
    S.add(ground);

    // 路灯池（发光贴地圆盘，伪造光池不增加灯数）
    this.pools = [];
    const poolMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false });
    for (let i = 0; i < 14; i++) {
      const pool = new THREE.Mesh(new THREE.CircleGeometry(5.6, 20), poolMat.clone());
      pool.rotation.x = -Math.PI / 2;
      pool.position.y = 0.02;
      S.add(pool);
      this.pools.push(pool);
    }

    // 路灯杆 + 灯头
    this.lamps = [];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x39404d, roughness: 0.6, metalness: 0.7 });
    const lampMat = new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xffc36b, emissiveIntensity: 3.4 });
    const poleGeo = new THREE.CylinderGeometry(0.16, 0.2, 9, 6);
    const headGeo = new THREE.BoxGeometry(1.7, 0.24, 0.5);
    for (let i = 0; i < 14; i++) {
      const grp = new THREE.Group();
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.y = 4.5;
      pole.castShadow = true;
      const head = new THREE.Mesh(headGeo, lampMat);
      head.position.set(i % 2 ? -1.2 : 1.2, 8.9, 0);
      grp.add(pole, head);
      S.add(grp);
      this.lamps.push(grp);
    }

    // 楼体（双侧，程序化窗户贴图，回收复用）
    this.buildings = [];
    for (let i = 0; i < 16; i++) {
      const warm = i % 3 === 0;
      const tex = windowTexture(i % 2 ? "#3d4a63" : "#33405a", warm);
      tex.repeat.set(2, 4);
      const hgt = 16 + Math.random() * 30;
      const wdt = 10 + Math.random() * 14;
      const b = new THREE.Mesh(
        new THREE.BoxGeometry(wdt, hgt, 16),
        new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.85, roughness: 0.85, metalness: 0.1 })
      );
      b.castShadow = false;
      S.add(b);
      this.buildings.push(b);
    }

    this._buildCar();
    this._layoutStatic(0);
  }

  _buildCar() {
    const grp = new THREE.Group();
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0xd42b1f, roughness: 0.32, metalness: 0.65,
      clearcoat: 1.0, clearcoatRoughness: 0.14, envMapIntensity: 1.2
    });
    const glass = new THREE.MeshStandardMaterial({ color: 0x0a0e14, roughness: 0.12, metalness: 0.9 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x14161a, roughness: 0.55, metalness: 0.5 });
    const tire = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.92 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.62, 4.6), paint);
    body.position.y = 0.72; body.castShadow = true;
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.34, 1.5), paint);
    hood.position.set(0, 1.14, 1.2); hood.castShadow = true;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.56, 2.0), glass);
    cabin.position.set(0, 1.28, -0.2); cabin.castShadow = true;
    const spoiler = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.1, 0.5), trim);
    spoiler.position.set(0, 1.24, -2.2);
    const headL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.1),
      new THREE.MeshStandardMaterial({ color: 0x111111, emissive: 0xeaf6ff, emissiveIntensity: 3.2 }));
    headL.position.set(-0.66, 0.82, 2.32);
    const headR = headL.clone(); headR.position.x = 0.66;
    const tailMat = new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0xff2a22, emissiveIntensity: 2.6 });
    const tailL = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.08), tailMat);
    tailL.position.set(-0.7, 0.88, -2.32);
    const tailR = tailL.clone(); tailR.position.x = 0.7;

    this.wheels = [];
    const wGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.34, 14);
    for (const [x, z] of [[-1.02, 1.5], [1.02, 1.5], [-1.02, -1.55], [1.02, -1.55]]) {
      const w = new THREE.Mesh(wGeo, tire);
      w.rotation.z = Math.PI / 2;
      w.position.set(x, 0.42, z);
      w.castShadow = true;
      grp.add(w);
      this.wheels.push(w);
    }

    grp.add(body, hood, cabin, spoiler, headL, headR, tailL, tailR);
    this.car = grp;
    this.carPaint = paint;
    this.scene.add(grp);
  }

  _layoutStatic(carZ) {
    // 路灯：每 42u 交替两侧；光池跟着灯；楼体两侧每 34u 一栋
    this.lamps.forEach((grp, i) => {
      const side = i % 2 ? 1 : -1;
      grp.position.set(side * (ROAD_HALF + 1.6), 0, carZ - 24 - i * 42);
      grp.scale.x = side;
      const pool = this.pools[i];
      pool.position.set(side * (ROAD_HALF - 1.6), 0.02, carZ - 32 - i * 42);
      pool.material.color.setHex(0xf7c069);
    });
    this.buildings.forEach((b, i) => {
      const side = i % 2 ? 1 : -1;
      const row = Math.floor(i / 2);
      b.position.set(side * (ROAD_HALF + 12 + (row % 3) * 9), b.geometry.parameters.height / 2 - 0.5, carZ - 30 - row * 34);
    });
  }

  _resetCar() {
    this.state.carZ = 0;
    this.state.carX = 0;
    this.car.position.set(0, 0, 0);
    this.car.rotation.set(0, 0, 0);
    this.camera.position.set(0, 6.4, 11.5);
    this.camera.lookAt(0, 1.6, -14);
    this.keyLight.target.position.set(0, 0, -30);
    this.keyLight.position.set(-38, 52, -4);
    this.scene.add(this.keyLight.target);
  }

  /* ------------------------------------------------ 每关配置 */
  setEnvironment(envIndex, bgSource) {
    // bgSource: bg_lv*.png 的 HTMLImageElement/Canvas（BootScene 预载后由 GameScene 传入）
    if (bgSource) {
      if (!this._bgTex || this._bgSrc !== bgSource) {
        const tex = new THREE.CanvasTexture(bgSource);
        tex.colorSpace = THREE.SRGBColorSpace;
        this._bgTex = tex;
        this._bgSrc = bgSource;
      }
      this.bgMat.map = this._bgTex;
      this.bgMat.needsUpdate = true;
    }
    this._resetCar();
    this._layoutStatic(0);
  }

  setPalette(hex) {
    // 一关一世界：用关卡色板微调雾色与地平线（只改色相 = 换皮）
    if (!hex) return;
    try {
      const col = new THREE.Color(hex);
      this.scene.fog.color.copy(col);
      this.sky.material.uniforms.hor.value.copy(col);
    } catch { /* 色板异常不致命 */ }
  }

  /* ------------------------------------------------ 实体工厂（GameScene 管逻辑，这里管形状） */
  make(kind, opts = {}) {
    const S = this.scene;
    const grp = new THREE.Group();
    let data = { kind, grp };

    if (kind === "checkpoint" || kind === "gate") {
      const gold = opts.golden;
      const col = kind === "gate" ? 0x00e5ff : (gold ? 0xffd166 : 0x39d353);
      const pill = new THREE.MeshStandardMaterial({ color: 0x101418, emissive: col, emissiveIntensity: 1.6, roughness: 0.4 });
      const geo = new THREE.CylinderGeometry(0.34, 0.42, 5.2, 8);
      const l = new THREE.Mesh(geo, pill); l.position.set(-ROAD_HALF + 0.5, 2.6, 0); l.castShadow = true;
      const r = l.clone(); r.position.x = ROAD_HALF - 0.5;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(ROAD_HALF * 2 - 1, 0.3, 0.24), pill);
      beam.position.y = 5.0;
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2 - 1, 1.4),
        new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.35, depthWrite: false }));
      glow.position.y = 1.4;
      glow.rotation.x = -Math.PI / 2;
      grp.add(l, r, beam, glow);
      data.col = col;
      data.beamMat = pill;
      if (kind === "gate") { l.scale.y = r.scale.y = 1.25; beam.position.y = 6.2; }
    } else if (kind === "ring") {
      const col = opts.golden ? 0xffd166 : 0x00e5ff;
      const torus = new THREE.Mesh(
        new THREE.TorusGeometry(2.6, 0.22, 10, 28),
        new THREE.MeshStandardMaterial({ color: 0x111111, emissive: col, emissiveIntensity: 2.4, roughness: 0.35 })
      );
      grp.add(torus);
      data.col = col;
    } else if (kind === "ramp") {
      const rampMat = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.5, metalness: 0.6 });
      const wedge = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.5, 7), rampMat);
      wedge.rotation.x = 0.16;
      wedge.position.y = 0.34;
      wedge.castShadow = true;
      const stripe = new THREE.Mesh(new THREE.PlaneGeometry(4.0, 6.4),
        new THREE.MeshBasicMaterial({ color: 0xffd166, transparent: true, opacity: 0.5 }));
      stripe.rotation.x = -Math.PI / 2 + 0.16;
      stripe.position.set(0, 0.86, 0.4);
      grp.add(wedge, stripe);
    } else if (kind === "coin") {
      const c = new THREE.Mesh(
        new THREE.CylinderGeometry(0.55, 0.55, 0.1, 18),
        new THREE.MeshStandardMaterial({ color: 0x442c08, emissive: 0xffc94d, emissiveIntensity: 1.9, roughness: 0.3, metalness: 0.8 })
      );
      c.rotation.x = Math.PI / 2;
      c.position.y = 1.1;
      grp.add(c);
      data.spin = c;
    } else if (kind === "traffic") {
      const hue = Math.random();
      const bodyCol = new THREE.Color().setHSL(hue, 0.32, 0.24 + Math.random() * 0.2);
      const body = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.9, 4.4),
        new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.4, metalness: 0.55, envMapIntensity: 0.7 }));
      body.position.y = 0.85; body.castShadow = true;
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.6, 2.0),
        new THREE.MeshStandardMaterial({ color: 0x0a0e14, roughness: 0.15, metalness: 0.85 }));
      cab.position.set(0, 1.5, 0.1);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.1),
        new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2a22, emissiveIntensity: 2.2 }));
      tail.position.set(0, 0.95, 2.24);
      grp.add(body, cab, tail);
    }
    S.add(grp);
    return data;
  }

  dispose(handle) {
    this.scene.remove(handle.grp);
    handle.grp.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material && o.material.dispose && !o.material._shared) o.material.dispose();
    });
  }

  /* ------------------------------------------------ 主更新（GameScene 每帧调） */
  update(dt, st) {
    const s = this.state;
    Object.assign(s, {
      speed: st.speed, kmh: st.kmh, steer: st.steer, drift: st.drift,
      carX: st.carX, airborne: st.airborne, carY: st.carY, spin: st.spin, boost: st.boost,
      carZ: st.carZ // 行驶距离驱动整条世界链（相机/贴图滚动/静态件模重排）
    });

    const z = s.carZ;
    // 车姿态：漂移时车头偏航 + 轻侧倾；腾空时俯仰
    this.car.position.set(s.carX, s.carY, z);
    const targetYaw = (s.drift ? -s.steer * 0.55 : -s.steer * 0.16) + (s.spin || 0);
    this.car.rotation.y += (targetYaw - this.car.rotation.y) * Math.min(1, dt * 9);
    const roll = (s.drift ? s.steer * 0.1 : 0) + (s.airborne ? Math.sin(z * 2) * 0.02 : 0);
    this.car.rotation.z += (roll - this.car.rotation.z) * Math.min(1, dt * 8);
    this.car.rotation.x += ((s.airborne ? -0.08 : 0) - this.car.rotation.x) * Math.min(1, dt * 6);
    for (const w of this.wheels) w.rotation.x -= s.speed * dt * 2.2;
    this.carPaint.emissive.setHex(s.boost > 0 ? 0x331205 : 0x000000);

    // 世界跟随：静态件按模 42/34 重排，路面用贴图滚动
    this.road.position.z = z - 420;
    this.roadTex.offset.y = -(z / 50) % 1;
    this.road.position.x = 0;
    this._layoutStatic(z);
    this.sky.position.set(s.carX * 0.3, 0, z);
    this.bg.position.set(s.carX * 0.6, 76, z);

    // 相机追尾
    const camX = s.carX * 0.72 + (s.drift ? s.steer * 1.3 : 0);
    const camY = 6.4 + (s.airborne ? 1.6 : 0) + (s.boost > 0 ? 0.4 : 0);
    const camZ = z + 11.5 + Math.min(4, s.speed * 0.1);
    this.camera.position.x += (camX - this.camera.position.x) * Math.min(1, dt * 5);
    this.camera.position.y += (camY - this.camera.position.y) * Math.min(1, dt * 4);
    this.camera.position.z = camZ;
    this.camera.lookAt(s.carX * 0.9, 1.7 + s.carY * 0.5, z - 16);
    this.keyLight.position.set(s.carX - 38, 52, z - 8);
    this.keyLight.target.position.set(s.carX, 0, z - 26);

    // 动态分辨率（真实时钟采样：游戏 dt 被 50ms 截断，低帧率下会低估帧间隔导致降档/升档全失灵）
    this._fpsN += 1;
    const nowMs = performance.now();
    if (this._fpsT0 === undefined) this._fpsT0 = nowMs;
    if (nowMs - this._fpsT0 >= 1200) {
      const fps = (this._fpsN * 1000) / (nowMs - this._fpsT0);
      if (fps < 26 && this._resScale > 0.5) this._resScale = Math.max(0.5, this._resScale * 0.75);
      else if (fps > 55 && this._resScale < 1) this._resScale = Math.min(1, this._resScale / 0.75);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, RENDER.maxPixelRatio) * this._resScale);
      this._fpsT0 = nowMs; this._fpsN = 0;
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  resize(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /** 把 three 画布 CSS 尺寸同步到 Phaser FIT 画布（three 不走 Scale Manager，不同步会以缓冲区原始尺寸居中、四周露出深色舞台底） */
  syncDisplay(cssW, cssH) {
    const c = this.renderer.domElement;
    const w = `${Math.round(cssW)}px`;
    const h = `${Math.round(cssH)}px`;
    if (c.style.width !== w || c.style.height !== h) {
      c.style.width = w;
      c.style.height = h;
    }
  }

  /** 世界坐标 → 设计坐标（1280×720）屏幕投影，供 Phaser 弹字与 snapshot 用 */
  project(x, y, z) {
    const v = new THREE.Vector3(x, y, z).project(this.camera);
    return {
      x: (v.x * 0.5 + 0.5) * DESIGN_W,
      y: (-v.y * 0.5 + 0.5) * DESIGN_H,
      behind: v.z > 1
    };
  }
}

export function mountScene3D(container) {
  return new Scene3D(container);
}
