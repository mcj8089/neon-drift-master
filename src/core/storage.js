// src/core/storage.js — 存档：命名空间隔离 + 容错（隐私模式下 localStorage 会抛异常）
import { GAME } from "config/game.config.js";

const PREFIX = `${GAME.save.key}:`;

function safe() {
  try {
    const k = "__pipy_probe__";
    localStorage.setItem(k, "1");
    localStorage.removeItem(k);
    return localStorage;
  } catch {
    return null;
  }
}

const LS = safe();

export const store = {
  get(key, fallback = null) {
    if (!LS) return fallback;
    try {
      const v = LS.getItem(PREFIX + key);
      return v === null ? fallback : v;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    if (!LS) return false;
    try {
      LS.setItem(PREFIX + key, String(value));
      return true;
    } catch {
      return false;
    }
  },
  getJSON(key, fallback = null) {
    const raw = this.get(key);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  setJSON(key, value) {
    return this.set(key, JSON.stringify(value));
  },
  remove(key) {
    if (!LS) return;
    try {
      LS.removeItem(PREFIX + key);
    } catch {
      /* ignore */
    }
  }
};
