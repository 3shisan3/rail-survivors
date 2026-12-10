// src/audio.js — 基于真实素材音频包（OGG/WAV）的懒加载音效播放引擎

import { AUDIO_PACK } from './assets.js';

class SoundManager {
  constructor() {
    this.ctx = null;
    this.buffers = new Map();
    this.loading = false;
    this.loaded = false;
    this.muted = false;
    this.lastPlayed = new Map();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  isMuted() {
    return this.muted;
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch {
        return;
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    if (!this.loading && !this.loaded) {
      this.preloadPack();
    }
  }

  async preloadPack() {
    if (!this.ctx || this.loading || this.loaded) return;
    this.loading = true;
    const entries = Object.entries(AUDIO_PACK);
    await Promise.all(
      entries.map(async ([name, url]) => {
        try {
          const res = await fetch(url);
          if (!res.ok) return;
          const arr = await res.arrayBuffer();
          const buf = await this.ctx.decodeAudioData(arr);
          this.buffers.set(name, buf);
        } catch {
          // 忽略单个音频解码异常（例如无声卡无头环境）
        }
      })
    );
    this.loading = false;
    this.loaded = true;
  }

  play(name, volume = 0.45, minGapMs = 55) {
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const buf = this.buffers.get(name);
    if (!buf) return;

    const now = performance.now();
    const prev = this.lastPlayed.get(name) || 0;
    if (now - prev < minGapMs) return;
    this.lastPlayed.set(name, now);

    try {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      const gain = this.ctx.createGain();
      gain.gain.value = Math.max(0, Math.min(1, volume));
      src.connect(gain);
      gain.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // 静默兜底
    }
  }
}

export const sound = new SoundManager();
