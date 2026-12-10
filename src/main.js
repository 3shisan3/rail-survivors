// src/main.js — 废土列车主循环、波次导演、实时新手引导、性能采样与边界状态加固

import {
  GAME_VERSION,
  MAX_FLOATING_TEXTS,
  MAX_PARTICLES,
  MAX_SHOCKWAVES,
  TRACK_Y,
} from './config.js';
import { assets } from './assets.js';
import { sound } from './audio.js';
import { loadSave, writeSave } from './save.js';
import { SEGMENTS, pickWeightedEnemy } from './levels.js';
import { createTrainState } from './train.js';
import { createTurret, updateTurrets } from './turrets.js';
import { spawnEnemy, updateEnemies } from './enemies.js';
import { addPartToDock, createInventory, spawnDrop, updateDrops } from './drops.js';
import { RoofBuilder } from './builder.js';
import { GameRenderer } from './renderer.js';
import { UIController } from './ui.js';

const canvas = document.getElementById('gameCanvas');
const dockEl = document.getElementById('partsDock');

const saveData = loadSave();
sound.setMuted(saveData.muted);

const renderer = new GameRenderer(canvas);
let selectedSegmentIndex = 0;
let rulesOpenFromStart = false;
let wasPlayingBeforeRules = false;

// 异步启局代次与防连点守卫
let runEpoch = 0;
let isStartingRun = false;
let lastButtonActionMs = 0;

function allowAction(cooldownMs = 180) {
  const now = performance.now();
  if (now - lastButtonActionMs < cooldownMs) return false;
  lastButtonActionMs = now;
  return true;
}

const COACH_TEXTS = {
  1: '引导 1/3：拖动底部零件到下排高亮空炮位，立即建成炮台封锁南翼！',
  2: '引导 2/3：拖同色零件叠升至 Lv.2，或长按炮台查属性 / 双击拆除回收',
  3: '引导 3/3：击杀掉落零件可直接拖上车顶，绿色焊修件拖到车厢回血',
};

// FPS 真实采样缓冲（供性能压测读取）
const fpsProbe = {
  active: false,
  deltas: [],
  longTasks: 0,
  startMs: 0,
};

const state = {
  mode: 'start', // 'start' | 'playing' | 'paused' | 'segment_clear' | 'victory' | 'gameover'
  segmentIndex: 0,
  segment: SEGMENTS[0],
  waveIndex: 0,
  waveElapsed: 0,
  currentWaveDuration: 14,
  spawnTimer: 0.6,
  bossSpawned: false,
  elapsed: 0,
  trackScroll: 0,
  score: 0,
  kills: 0,
  turretsBuilt: 0,
  comboCount: 0,
  maxCombo: 0,
  comboTimer: 0,
  comboPop: 0,
  shake: 0,
  hitstop: 0,
  hullDamageFlash: 0,
  hullHealFlash: 0,
  flankAlertNorth: 0,
  flankAlertSouth: 0,
  lowHullWarned: false,
  coachStep: 0, // 0=关闭, 1..3=实时交互引导步
  coachTimer: 0,
  uiDirty: true,
  train: createTrainState(),
  inventory: createInventory(),
  enemies: [],
  projectiles: [],
  drops: [],
  particles: [],
  shockwaves: [],
  floatingTexts: [],

  addScore(points) {
    this.score += Math.round(points);
    if (this.score > saveData.bestScore) {
      saveData.bestScore = this.score;
      writeSave(saveData);
    }
    this.uiDirty = true;
  },

  spawnParticles(x, y, color, count = 8, speed = 110) {
    const budget = MAX_PARTICLES - this.particles.length;
    const actual = Math.min(count, Math.max(0, budget));
    for (let i = 0; i < actual; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.3 + Math.random() * 0.7) * speed;
      const life = 0.24 + Math.random() * 0.34;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        color,
        size: 2.2 + Math.random() * 3.0,
        life,
        maxLife: life,
      });
    }
  },

  spawnShockwave(x, y, maxRadius, color) {
    if (this.shockwaves.length >= MAX_SHOCKWAVES) {
      this.shockwaves.shift();
    }
    this.shockwaves.push({
      x,
      y,
      maxRadius,
      radius: 10,
      alpha: 0.9,
      color,
    });
  },

  spawnFloatingText(x, y, text, color = '#fde68a') {
    if (this.floatingTexts.length >= MAX_FLOATING_TEXTS) {
      this.floatingTexts.shift();
    }
    this.floatingTexts.push({
      x,
      y,
      text,
      color,
      life: 1.0,
      maxLife: 1.0,
    });
  },

  damageEnemy(enemy, amount, knockback = 0, dirX = 0, dirY = 0, isAntiAir = false) {
    if (enemy.dead) return;
    enemy.hp -= amount;
    enemy.hitFlash = 0.095;
    if (knockback > 0 && enemy.kind !== 'boss') {
      const len = Math.hypot(dirX, dirY) || 1;
      enemy.x += (dirX / len) * knockback * 0.45;
      enemy.y += (dirY / len) * knockback * 0.45;
    }

    if (isAntiAir && enemy.hp > 0) {
      this.spawnFloatingText(enemy.x, enemy.y - 16, `防空 ${Math.round(amount)}`, '#7dd3fc');
    }

    if (enemy.hp <= 0) {
      enemy.dead = true;
      this.kills += 1;
      saveData.totalKills += 1;
      this.comboCount += 1;
      this.comboTimer = 2.6;
      this.comboPop = 0.65;
      if (this.comboCount > this.maxCombo) this.maxCombo = this.comboCount;

      const comboBonus = this.comboCount >= 5 ? Math.min(25, Math.floor(this.comboCount / 5) * 5) : 0;
      this.addScore(enemy.score + comboBonus);

      const isBoss = enemy.kind === 'boss';
      this.spawnParticles(enemy.x, enemy.y, isBoss ? '#f43f5e' : '#f59e0b', isBoss ? 26 : 10, isBoss ? 220 : 135);
      this.spawnShockwave(enemy.x, enemy.y, isBoss ? 92 : 28, isBoss ? '#f43f5e' : '#fb923c');
      this.spawnFloatingText(
        enemy.x,
        enemy.y - 12,
        comboBonus > 0 ? `+${enemy.score + comboBonus}` : `+${enemy.score}`,
        isBoss ? '#fda4af' : '#fef08a'
      );
      sound.play(isBoss ? 'explode_big' : 'explode_small', isBoss ? 0.55 : 0.3, 70);
      if (isBoss) {
        this.shake = Math.max(this.shake, 10);
        this.hitstop = 0.075; // 首领击杀顿帧强化打击感
      }

      // 掉落零件
      if (Math.random() <= enemy.dropChance) {
        const count = enemy.dropCount || 1;
        for (let k = 0; k < count; k++) {
          spawnDrop(
            this,
            enemy.x + (Math.random() - 0.5) * 28,
            enemy.y + (Math.random() - 0.5) * 28
          );
        }
      }
      writeSave(saveData);
    }
  },

  damageTrain(amount, hx, hy) {
    if (this.mode !== 'playing') return;
    this.train.hp = Math.max(0, this.train.hp - amount);
    this.train.hitFlash = 0.17;
    this.hullDamageFlash = 0.42;
    this.shake = Math.max(this.shake, 4.5);
    this.spawnParticles(hx, hy, '#ef4444', 9, 130);
    this.spawnFloatingText(hx, hy - 14, `-${Math.round(amount)}`, '#fca5a5');
    sound.play('hull_hit', 0.34, 140);
    ui.pulseHull('hit');
    this.uiDirty = true;

    if (!this.lowHullWarned && this.train.hp > 0 && this.train.hp / this.train.maxHp <= 0.3) {
      this.lowHullWarned = true;
      ui.showToast('警告：车体耐久低于 30%！拖入绿色焊修件修复', true, 3.4);
      sound.play('alarm', 0.35, 1000);
    }

    if (this.train.hp <= 0) {
      this.triggerGameOver();
    }
  },

  triggerGameOver() {
    this.mode = 'gameover';
    this.shake = 11;
    this.hullDamageFlash = 0.65;
    for (let i = 0; i < this.train.cars.length; i++) {
      const c = this.train.cars[i];
      this.spawnParticles(c.x, c.y, '#ef4444', 14, 180);
      this.spawnShockwave(c.x, c.y, 64, '#ef4444');
    }
    builder.reset();
    ui.setCoach(false);
    ui.clearToast();
    sound.play('gameover', 0.55, 200);
    writeSave(saveData);
    ui.syncMode(this, saveData);
  },
};

function setCoachStep(step) {
  state.coachStep = step;
  state.coachTimer = step === 2 ? 12 : step === 3 ? 7 : 0;
  if (step >= 1 && step <= 3 && !saveData.coachDismissed && state.mode === 'playing') {
    ui.setCoach(true, COACH_TEXTS[step]);
  } else {
    state.coachStep = 0;
    ui.setCoach(false);
  }
}

function handleBuilderAction(action) {
  if (action === 'repair') {
    ui.pulseHull('heal');
  }
  if (state.coachStep === 1 && action === 'build') {
    setCoachStep(2);
  } else if (state.coachStep === 2 && (action === 'upgrade' || action === 'move' || action === 'inspect' || action === 'dismantle')) {
    setCoachStep(3);
  }
}

const builder = new RoofBuilder(
  canvas,
  dockEl,
  () => state,
  (cx, cy) => renderer.screenToWorld(cx, cy),
  {
    onInspectChange: (slot, cx, cy) => {
      if (slot && state.mode === 'playing') {
        ui.showInspect(slot, cx, cy);
      } else {
        ui.hideInspect();
      }
    },
    onAction: handleBuilderAction,
  }
);

const ui = new UIController({
  onStart: () => {
    if (!allowAction(200)) return;
    sound.unlock();
    sound.play('ui_confirm', 0.4, 80);
    startRun(selectedSegmentIndex, false);
  },
  onSelectSegment: (segIdx) => {
    selectedSegmentIndex = segIdx;
    sound.unlock();
    sound.play('ui_click', 0.35, 60);
    assets.loadPack(SEGMENTS[segIdx].pack);
  },
  onOpenRules: () => {
    if (!allowAction(150)) return;
    sound.unlock();
    sound.play('ui_click', 0.35, 60);
    rulesOpenFromStart = state.mode === 'start';
    wasPlayingBeforeRules = state.mode === 'playing';
    if (wasPlayingBeforeRules) {
      state.mode = 'paused';
      builder.cancelDrag();
      builder.clearInspect();
    }
    ui.showRules(true);
    ui.syncMode(state, saveData);
  },
  onCloseRules: () => {
    if (!allowAction(150)) return;
    sound.unlock();
    sound.play('ui_confirm', 0.35, 60);
    saveData.seenGuide = true;
    writeSave(saveData);
    ui.showRules(false);
    if (wasPlayingBeforeRules && state.mode === 'paused') {
      state.mode = 'playing';
      lastTime = performance.now();
      ui.syncMode(state, saveData);
      if (state.coachStep > 0 && !saveData.coachDismissed) {
        ui.setCoach(true, COACH_TEXTS[state.coachStep]);
      }
    } else if (rulesOpenFromStart) {
      ui.syncMode(state, saveData);
    } else {
      ui.syncMode(state, saveData);
    }
    wasPlayingBeforeRules = false;
  },
  onSkipCoach: () => {
    sound.unlock();
    sound.play('ui_click', 0.3, 60);
    saveData.coachDismissed = true;
    writeSave(saveData);
    setCoachStep(0);
  },
  onCloseInspect: () => {
    builder.clearInspect();
  },
  onDismantleInspected: () => {
    if (builder.inspectedSlot) {
      builder.dismantleSlot(builder.inspectedSlot);
    }
  },
  onToggleMute: () => {
    sound.unlock();
    const next = !sound.isMuted();
    sound.setMuted(next);
    saveData.muted = next;
    writeSave(saveData);
    ui.setMutedIcon(next);
    if (!next) sound.play('ui_click', 0.35, 60);
  },
  onTogglePause: () => {
    if (!allowAction(140)) return;
    sound.unlock();
    if (state.mode === 'playing') {
      state.mode = 'paused';
      builder.cancelDrag();
      builder.clearInspect();
      ui.setCoach(false);
      sound.play('ui_pause', 0.35, 80);
      ui.syncMode(state, saveData);
    } else if (state.mode === 'paused' && ui.screenRules.classList.contains('hidden')) {
      state.mode = 'playing';
      lastTime = performance.now();
      sound.play('ui_click', 0.35, 80);
      ui.syncMode(state, saveData);
      if (state.coachStep > 0 && !saveData.coachDismissed) {
        ui.setCoach(true, COACH_TEXTS[state.coachStep]);
      }
    }
  },
  onResume: () => {
    if (!allowAction(140)) return;
    sound.unlock();
    if (state.mode === 'paused') {
      ui.showRules(false);
      state.mode = 'playing';
      lastTime = performance.now();
      sound.play('ui_click', 0.35, 80);
      ui.syncMode(state, saveData);
      if (state.coachStep > 0 && !saveData.coachDismissed) {
        ui.setCoach(true, COACH_TEXTS[state.coachStep]);
      }
    }
  },
  onRestart: () => {
    if (!allowAction(200)) return;
    sound.unlock();
    sound.play('ui_confirm', 0.4, 80);
    ui.showRules(false);
    startRun(state.segmentIndex, false);
  },
  onNextSegment: () => {
    if (state.mode !== 'segment_clear') return;
    if (!allowAction(220)) return;
    sound.unlock();
    sound.play('ui_confirm', 0.45, 80);
    const nextIdx = Math.min(SEGMENTS.length - 1, state.segmentIndex + 1);
    startRun(nextIdx, true);
  },
  onGoHome: () => {
    if (!allowAction(180)) return;
    runEpoch += 1;
    isStartingRun = false;
    sound.unlock();
    sound.play('ui_click', 0.35, 60);
    ui.showRules(false);
    ui.setCoach(false);
    ui.clearToast();
    builder.reset();
    state.mode = 'start';
    state.enemies.length = 0;
    state.projectiles.length = 0;
    state.drops.length = 0;
    state.particles.length = 0;
    state.shockwaves.length = 0;
    state.floatingTexts.length = 0;
    state.comboCount = 0;
    state.comboTimer = 0;
    state.hitstop = 0;
    state.hullDamageFlash = 0;
    state.hullHealFlash = 0;
    ui.syncMode(state, saveData);
  },
});

ui.setMutedIcon(saveData.muted);

async function startRun(segIdx, carryOver) {
  const myEpoch = ++runEpoch;
  isStartingRun = true;

  const seg = SEGMENTS[segIdx] || SEGMENTS[0];
  ui.setLoadStatus(`正在加载 ${seg.name} 资源包...`);
  await assets.loadPack('core');
  await assets.loadPack(seg.pack);

  // 若在异步加载期间发生了新的重开或返回首页，立即丢弃过期启动任务
  if (myEpoch !== runEpoch) return;
  isStartingRun = false;
  ui.setLoadStatus('资源包就绪');

  // 后台预加载下一区段素材包
  if (segIdx + 1 < SEGMENTS.length) {
    assets.loadPack(SEGMENTS[segIdx + 1].pack);
  }

  builder.reset();
  ui.clearToast();
  ui.showRules(false);
  ui.hideInspect();
  ui.stopResultAnim();

  state.segmentIndex = seg.index;
  state.segment = seg;
  state.waveIndex = 0;
  state.waveElapsed = 0;
  state.currentWaveDuration = seg.waves[0].duration;
  state.spawnTimer = 0.7;
  state.bossSpawned = false;
  state.elapsed = 0;
  state.shake = 0;
  state.hitstop = 0;
  state.hullDamageFlash = 0;
  state.hullHealFlash = 0;
  state.flankAlertNorth = 0;
  state.flankAlertSouth = 0;
  state.lowHullWarned = false;
  state.enemies = [];
  state.projectiles = [];
  state.drops = [];
  state.particles = [];
  state.shockwaves = [];
  state.floatingTexts = [];
  state.comboCount = 0;
  state.comboTimer = 0;
  state.comboPop = 0;

  if (!carryOver) {
    state.score = 0;
    state.kills = 0;
    state.turretsBuilt = 0;
    state.maxCombo = 0;
    state.train = createTrainState();
    state.inventory = createInventory();
    // 开局预装 1 座中段北翼速射机炮，确保开局即有火力并引导玩家补防南翼
    const midNorth = state.train.slots.find((s) => s.id === 'mid_n1');
    if (midNorth) {
      midNorth.turret = createTurret('rapid', 'north');
      midNorth.turret.buildAnim = 0.8;
    }
  } else {
    // 驶入下一段：保留已有炮台，恢复 50% 受损耐久，并补给零件
    const missing = state.train.maxHp - state.train.hp;
    state.train.hp = Math.min(state.train.maxHp, state.train.hp + Math.round(missing * 0.5) + 25);
    addPartToDock(state, 'rapid', 1);
    addPartToDock(state, 'aoe', 1);
  }

  state.mode = 'playing';
  state.uiDirty = true;
  lastTime = performance.now();
  ui.syncMode(state, saveData);
  ui.syncHUD(state, builder, saveData, true);
  ui.showToast(`${seg.shortName} · 第1波：${seg.waves[0].label}`, false, 3.2);

  // 实时交互引导（未手动关闭时在第1段激活，首次游玩同步弹出简要规则卡）
  if (!saveData.coachDismissed && !carryOver) {
    setCoachStep(1);
  } else {
    setCoachStep(0);
  }

  if (!saveData.seenGuide && !carryOver) {
    wasPlayingBeforeRules = true;
    state.mode = 'paused';
    ui.setCoach(false);
    ui.showRules(true);
    ui.syncMode(state, saveData);
  }
}

function updateWaveDirector(dt) {
  const seg = state.segment;
  const wave = seg.waves[state.waveIndex];
  if (!wave) return;

  state.currentWaveDuration = wave.duration;
  state.waveElapsed += dt;

  // 段末首领波次在 2.0 秒时出场
  if (wave.boss && !state.bossSpawned && state.waveElapsed >= 2.0) {
    state.bossSpawned = true;
    spawnEnemy(state, wave.boss, wave.bossFlank || 'south');
    ui.showToast(`警告：${wave.label}`, true, 3.6);
    sound.play('alarm', 0.42, 600);
  }

  // 波次内持续刷怪
  if (state.waveElapsed < wave.duration) {
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      const flank = wave.flanks[Math.floor(Math.random() * wave.flanks.length)];
      const enemyType = pickWeightedEnemy(wave.pool);
      spawnEnemy(state, enemyType, flank);
      state.spawnTimer = wave.interval * (0.85 + Math.random() * 0.3);
    }
  } else {
    const bossAlive = state.enemies.some((e) => e.kind === 'boss');
    const isLastWave = state.waveIndex >= seg.waves.length - 1;

    if ((!isLastWave && state.enemies.length <= 2) || (isLastWave && !bossAlive && state.enemies.length === 0)) {
      if (isLastWave) {
        completeSegment();
      } else {
        state.waveIndex += 1;
        state.waveElapsed = 0;
        state.bossSpawned = false;
        state.spawnTimer = 0.8;
        const nextWave = seg.waves[state.waveIndex];
        state.currentWaveDuration = nextWave.duration;
        state.addScore(100);
        // 每过一波空投 1 个随机零件奖励
        spawnDrop(state, 460 + (Math.random() - 0.5) * 180, TRACK_Y - 82);
        ui.showToast(`第 ${state.waveIndex + 1} / ${seg.waves.length} 波 · ${nextWave.label}`, Boolean(nextWave.boss), 3.0);
        sound.play('upgrade', 0.38, 120);
        state.uiDirty = true;
      }
    }
  }
}

function completeSegment() {
  state.addScore(300);
  if (state.segmentIndex > saveData.maxSegmentCleared) {
    saveData.maxSegmentCleared = state.segmentIndex;
  }
  writeSave(saveData);
  builder.reset();
  ui.setCoach(false);
  ui.clearToast();
  sound.play('ui_confirm', 0.55, 100);

  // 庆祝烟花粒子
  for (let i = 0; i < state.train.cars.length; i++) {
    const c = state.train.cars[i];
    state.spawnParticles(c.x, c.y - 24, '#fde047', 14, 175);
    state.spawnShockwave(c.x, c.y, 70, '#22c55e');
  }

  if (state.segmentIndex >= SEGMENTS.length - 1) {
    state.mode = 'victory';
  } else {
    state.mode = 'segment_clear';
  }
  ui.syncMode(state, saveData);
}

function updateEffects(dt) {
  // 机车蒸汽烟雾
  state.train.smokeTimer -= dt;
  if (state.train.smokeTimer <= 0) {
    state.train.smokeTimer = 0.15;
    if (state.particles.length < MAX_PARTICLES) {
      const eng = state.train.cars[2];
      state.particles.push({
        x: eng.x + 28,
        y: TRACK_Y - 12,
        vx: -95 - Math.random() * 40,
        vy: -24 - Math.random() * 20,
        color: 'rgba(226, 232, 240, 0.55)',
        size: 5 + Math.random() * 4.5,
        life: 0.72,
        maxLife: 0.72,
      });
    }
  }

  // 车体低耐久冒黑烟
  if (state.train.hp < state.train.maxHp * 0.45 && Math.random() < dt * 7 && state.particles.length < MAX_PARTICLES) {
    const car = state.train.cars[Math.floor(Math.random() * state.train.cars.length)];
    state.particles.push({
      x: car.x + (Math.random() - 0.5) * 80,
      y: TRACK_Y + (Math.random() - 0.5) * 30,
      vx: -70,
      vy: -30,
      color: '#475569',
      size: 6,
      life: 0.55,
      maxLife: 0.55,
    });
  }

  if (state.train.hitFlash > 0) state.train.hitFlash = Math.max(0, state.train.hitFlash - dt);
  if (state.hullDamageFlash > 0) state.hullDamageFlash = Math.max(0, state.hullDamageFlash - dt);
  if (state.hullHealFlash > 0) state.hullHealFlash = Math.max(0, state.hullHealFlash - dt);
  if (state.flankAlertNorth > 0) state.flankAlertNorth = Math.max(0, state.flankAlertNorth - dt);
  if (state.flankAlertSouth > 0) state.flankAlertSouth = Math.max(0, state.flankAlertSouth - dt);
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 22);

  if (state.comboTimer > 0) {
    state.comboTimer = Math.max(0, state.comboTimer - dt);
    if (state.comboTimer === 0) state.comboCount = 0;
  }
  if (state.comboPop > 0) {
    state.comboPop = Math.max(0, state.comboPop - dt * 3);
  }

  // 引导自动推进计时（避免长时间滞留）
  if (state.coachStep >= 2 && state.coachTimer > 0) {
    state.coachTimer -= dt;
    if (state.coachTimer <= 0) {
      if (state.coachStep === 2) setCoachStep(3);
      else setCoachStep(0);
    }
  }

  const parts = state.particles;
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) parts.splice(i, 1);
  }

  const waves = state.shockwaves;
  for (let i = waves.length - 1; i >= 0; i--) {
    const sw = waves[i];
    sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dt * 14);
    sw.alpha -= dt * 3.1;
    if (sw.alpha <= 0) waves.splice(i, 1);
  }

  const texts = state.floatingTexts;
  for (let i = texts.length - 1; i >= 0; i--) {
    const ft = texts[i];
    ft.y -= 28 * dt;
    ft.life -= dt;
    if (ft.life <= 0) texts.splice(i, 1);
  }
}

// 键盘 + 鼠标 + 触控混合输入快捷键（带严格优先级与防误触）
window.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  const k = ev.key.toLowerCase();
  const isBtnFocus = ev.target && ev.target.tagName === 'BUTTON';

  if (k === 'escape') {
    ev.preventDefault();
    if (!ui.screenRules.classList.contains('hidden')) {
      ui.handlers.onCloseRules();
    } else if (state.mode === 'paused') {
      ui.handlers.onTogglePause();
    } else if (state.mode === 'playing') {
      if (builder.drag) {
        builder.cancelDrag();
      } else if (builder.inspectedSlot) {
        builder.clearInspect();
      } else if (builder.selectedPart) {
        builder.selectedPart = null;
        state.uiDirty = true;
      } else {
        ui.handlers.onTogglePause();
      }
    }
    return;
  }

  if (k === 'p') {
    if (!ui.screenRules.classList.contains('hidden')) {
      ui.handlers.onCloseRules();
    } else if (state.mode === 'playing' || state.mode === 'paused') {
      ui.handlers.onTogglePause();
    }
  } else if (k === 'm') {
    ui.handlers.onToggleMute();
  } else if (k === 'r' && (state.mode === 'gameover' || state.mode === 'segment_clear' || state.mode === 'victory')) {
    ui.handlers.onRestart();
  } else if ((k === 'delete' || k === 'backspace') && state.mode === 'playing' && builder.inspectedSlot && builder.inspectedSlot.turret) {
    ev.preventDefault();
    builder.dismantleSlot(builder.inspectedSlot);
  } else if ((k === ' ' || k === 'enter') && !isBtnFocus) {
    if (state.mode === 'start' && ui.screenRules.classList.contains('hidden')) {
      ev.preventDefault();
      ui.handlers.onStart();
    } else if (state.mode === 'paused' && ui.screenRules.classList.contains('hidden')) {
      ev.preventDefault();
      ui.handlers.onResume();
    }
  } else if (state.mode === 'playing') {
    if (k === '1') builder.selectDockPart('rapid');
    else if (k === '2') builder.selectDockPart('scatter');
    else if (k === '3') builder.selectDockPart('aoe');
    else if (k === '4') builder.selectDockPart('repair');
  }
});

// 切后台 / 失焦 / 页面挂起自动安全暂停
function handleBackgroundPause() {
  builder.cancelDrag();
  builder.clearInspect();
  builder.selectedPart = null;
  sound.suspend();
  if (state.mode === 'playing') {
    state.mode = 'paused';
    ui.setCoach(false);
    ui.syncMode(state, saveData);
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    handleBackgroundPause();
  }
});
window.addEventListener('blur', handleBackgroundPause);
window.addEventListener('pagehide', handleBackgroundPause);

// 横竖屏旋转与视口变化自适应
function handleViewportResize() {
  builder.cancelDrag();
  builder.clearInspect();
  renderer.resize();
  renderer.render(state, builder);
}

window.addEventListener('resize', handleViewportResize);
window.addEventListener('orientationchange', () => {
  setTimeout(handleViewportResize, 60);
});
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', handleViewportResize);
}

// 主循环
let lastTime = performance.now();
function frame(now) {
  const rawDeltaMs = now - lastTime;
  lastTime = now;

  if (fpsProbe.active && rawDeltaMs > 0 && rawDeltaMs < 500) {
    fpsProbe.deltas.push(rawDeltaMs);
    if (rawDeltaMs > 50) fpsProbe.longTasks += 1;
  }

  const dt = Math.min(0.05, Math.max(0.001, rawDeltaMs / 1000));

  if (state.mode === 'playing') {
    if (state.hitstop > 0) {
      state.hitstop = Math.max(0, state.hitstop - dt);
      updateEffects(dt * 0.35);
    } else {
      state.elapsed += dt;
      state.trackScroll += (state.segment ? state.segment.trainSpeed : 155) * dt;
      renderer.updateDecor(state, dt);
      updateWaveDirector(dt);
      updateTurrets(state, dt);
      updateEnemies(state, dt);
      updateDrops(state, dt);
      updateEffects(dt);
    }
    ui.tickToast(dt);
    ui.syncHUD(state, builder, saveData);
    state.uiDirty = false;
  } else if (state.mode === 'start') {
    state.elapsed += dt;
    state.trackScroll += 95 * dt;
    renderer.updateDecor(state, dt);
    updateEffects(dt);
  } else if (state.mode === 'gameover' || state.mode === 'segment_clear' || state.mode === 'victory') {
    // 结算页保留余烬/庆祝粒子缓动，提升转场质感
    updateEffects(dt * 0.65);
  }

  renderer.render(state, builder);
  requestAnimationFrame(frame);
}

// 供自动化回归测试与性能压测读取状态/视口坐标的桥接
window.__RAIL_GAME__ = {
  version: GAME_VERSION,
  getSnapshot: () => ({
    mode: state.mode,
    segmentIndex: state.segmentIndex,
    waveIndex: state.waveIndex,
    score: state.score,
    bestScore: saveData.bestScore,
    kills: state.kills,
    turretsBuilt: state.turretsBuilt,
    comboCount: state.comboCount,
    maxCombo: state.maxCombo,
    hullHp: state.train.hp,
    maxHullHp: state.train.maxHp,
    enemyCount: state.enemies.length,
    projectileCount: state.projectiles.length,
    particleCount: state.particles.length,
    dropCount: state.drops.length,
    coachStep: state.coachStep,
    selectedPart: builder.selectedPart,
    inspectedSlotId: builder.inspectedSlot ? builder.inspectedSlot.id : null,
    isStartingRun,
    inventory: { ...state.inventory },
    mountedTurrets: state.train.slots.filter((s) => s.turret).map((s) => ({
      id: s.id,
      type: s.turret.type,
      level: s.turret.level,
      side: s.side,
    })),
    loadedPacks: Array.from(assets.loadedPacks),
  }),
  worldToScreen: (wx, wy) => {
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + renderer.offsetX + wx * renderer.scale,
      y: rect.top + renderer.offsetY + wy * renderer.scale,
    };
  },
  getSlotScreenPos: (slotId) => {
    const s = state.train.slots.find((item) => item.id === slotId);
    if (!s) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: rect.left + renderer.offsetX + s.x * renderer.scale,
      y: rect.top + renderer.offsetY + s.y * renderer.scale,
    };
  },
  giveParts: (rapid = 2, scatter = 2, aoe = 2, repair = 1) => {
    addPartToDock(state, 'rapid', rapid);
    addPartToDock(state, 'scatter', scatter);
    addPartToDock(state, 'aoe', aoe);
    addPartToDock(state, 'repair', repair);
    ui.syncHUD(state, builder, saveData, true);
  },
  // 同屏 ≥50 敌人 + 满编 10 炮台弹幕性能压测注入
  spawnStressWave: (count = 56) => {
    const types = ['wasteland_grunt', 'raider_rammer', 'artillery_tank', 'rocket_bot', 'wing_drone', 'raider_jet'];
    const turretTypes = ['rapid', 'scatter', 'aoe'];
    // 满配 10 座 Lv.2 炮台产生高密度弹幕
    state.train.slots.forEach((s, idx) => {
      s.turret = createTurret(turretTypes[idx % turretTypes.length], s.side);
      s.turret.level = 2;
    });
    state.train.hp = 9999;
    state.train.maxHp = 9999;
    for (let i = 0; i < count; i++) {
      const flank = i % 2 === 0 ? 'north' : 'south';
      const e = spawnEnemy(state, types[i % types.length], flank);
      if (e) {
        e.hp = Math.max(e.hp * 6, 400);
        e.maxHp = e.hp;
        e.x = 120 + ((i * 73) % (720));
        e.y = flank === 'north' ? 40 + (i % 6) * 24 : 500 - (i % 6) * 24;
      }
    }
    ui.syncHUD(state, builder, saveData, true);
  },
  startFpsSample: () => {
    fpsProbe.active = true;
    fpsProbe.deltas = [];
    fpsProbe.longTasks = 0;
    fpsProbe.startMs = performance.now();
  },
  getFpsSample: () => {
    fpsProbe.active = false;
    const ds = fpsProbe.deltas.slice().sort((a, b) => a - b);
    const n = ds.length;
    if (n === 0) return { samples: 0, avgFps: 0, p50Fps: 0, p95FrameMs: 0, minFps: 0, longTasks: 0 };
    const sum = ds.reduce((acc, v) => acc + v, 0);
    const avgMs = sum / n;
    const p50Ms = ds[Math.floor(n * 0.5)];
    const p95Ms = ds[Math.min(n - 1, Math.floor(n * 0.95))];
    const maxMs = ds[n - 1];
    return {
      samples: n,
      avgFps: Number((1000 / avgMs).toFixed(1)),
      p50Fps: Number((1000 / p50Ms).toFixed(1)),
      p95Fps: Number((1000 / p95Ms).toFixed(1)),
      minFps: Number((1000 / maxMs).toFixed(1)),
      avgFrameMs: Number(avgMs.toFixed(2)),
      p95FrameMs: Number(p95Ms.toFixed(2)),
      maxFrameMs: Number(maxMs.toFixed(2)),
      longTasks: fpsProbe.longTasks,
      enemiesNow: state.enemies.length,
      projectilesNow: state.projectiles.length,
      particlesNow: state.particles.length,
    };
  },
  stepSimulation: (seconds) => {
    const step = 0.05;
    let rem = seconds;
    while (rem > 0 && state.mode === 'playing') {
      const dt = Math.min(step, rem);
      rem -= dt;
      state.elapsed += dt;
      state.trackScroll += (state.segment ? state.segment.trainSpeed : 155) * dt;
      renderer.updateDecor(state, dt);
      updateWaveDirector(dt);
      updateTurrets(state, dt);
      updateEnemies(state, dt);
      updateDrops(state, dt);
      updateEffects(dt);
    }
    ui.syncHUD(state, builder, saveData, true);
    renderer.render(state, builder);
  },
  applyTestDamage: (amount) => {
    state.damageTrain(amount, state.train.cars[1].x, TRACK_Y);
  },
};

// 初始化：立即加载 core + segment1，启动渲染循环
renderer.resize();
ui.syncMode(state, saveData);
Promise.all([assets.loadPack('core'), assets.loadPack('segment1')]).then(() => {
  ui.setLoadStatus('核心与第1段资源包就绪（其余区段按需懒加载）');
  const midNorth = state.train.slots.find((s) => s.id === 'mid_n1');
  if (midNorth && !midNorth.turret) {
    midNorth.turret = createTurret('rapid', 'north');
  }
  const midSouth = state.train.slots.find((s) => s.id === 'mid_s2');
  if (midSouth && !midSouth.turret) {
    midSouth.turret = createTurret('scatter', 'south');
  }
});

requestAnimationFrame(frame);
