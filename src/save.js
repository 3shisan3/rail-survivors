// src/save.js — 最高分、累计击杀、解锁进度与静音设置持久化

const SAVE_KEY = 'rs_rail_survivors_v1';

const DEFAULT_SAVE = {
  bestScore: 0,
  totalKills: 0,
  maxSegmentCleared: -1,
  muted: false,
  seenGuide: false,
  coachDismissed: false,
};

export function loadSave() {
  try {
    const raw = window.localStorage.getItem(SAVE_KEY);
    if (!raw) return { ...DEFAULT_SAVE };
    const parsed = JSON.parse(raw);
    return {
      bestScore: Number.isFinite(parsed.bestScore) ? Math.max(0, Math.floor(parsed.bestScore)) : 0,
      totalKills: Number.isFinite(parsed.totalKills) ? Math.max(0, Math.floor(parsed.totalKills)) : 0,
      maxSegmentCleared: Number.isFinite(parsed.maxSegmentCleared) ? parsed.maxSegmentCleared : -1,
      muted: Boolean(parsed.muted),
      seenGuide: Boolean(parsed.seenGuide),
      coachDismissed: Boolean(parsed.coachDismissed),
    };
  } catch {
    return { ...DEFAULT_SAVE };
  }
}

export function writeSave(data) {
  try {
    window.localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // 隐私模式或禁用存储时静默降级
  }
}
