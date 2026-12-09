// src/main.js — 废土列车主循环、波次导演、状态机与生命周期管理

import { GAME_VERSION, TRACK_Y } from './config.js';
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
  shake: 0,
  lowHullWarned: false,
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
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.3 + Math.random() * 0.7) * speed;
      const life = 0.25 + Math.random() * 0.35;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        color,
        size: 2.2 + Math.random() * 3.2,
        life,
        maxLife: life,
      });
    }
  },

  spawnFloatingText(x, y, text, color = '#fde68a') {
    this.floatingTexts.push({
      x,
      y,
      text,
      color,
      life: 1.05,
      maxLife: 1.05,
    });
  },

  damageEnemy(enemy, amount, knockback = 0, dirX = 0, dirY = 0) {
    if (enemy.dead) return;
    enemy.hp -= amount;
    enemy.hitFlash = 0.09;
    if (knockback > 0 && enemy.kind !== 'boss') {
      const len = Math.hypot(dirX, dirY) || 1;
      enemy.x += (dirX / len) * knockback * 0.45;
      enemy.y += (dirY / len) * knockback * 0.45;
    }

    if (enemy.hp <= 0) {
      enemy.dead = true;
      this.kills += 1;
      saveData.totalKills += 1;
      this.addScore(enemy.score);
      this.spawnParticles(enemy.x, enemy.y, enemy.kind === 'boss' ? '#f43f5e' : '#f59e0b', enemy.kind === 'boss' ? 28 : 12, enemy.kind === 'boss' ? 210 : 135);
      this.spawnFloatingText(enemy.x, enemy.y - 12, `+${enemy.score}`, '#fef08a');
      sound.play(enemy.kind === 'boss' ? 'explode_big' : 'explode_small', enemy.kind === 'boss' ? 0.55 : 0.32, 70);
      if (enemy.kind === 'boss') {
        this.shake = Math.max(this.shake, 9);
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
    this.train.hitFlash = 0.16;
    this.shake = Math.max(this.shake, 4);
    this.spawnParticles(hx, hy, '#ef4444', 9, 130);
    this.spawnFloatingText(hx, hy - 14, `-${Math.round(amount)}`, '#fca5a5');
    sound.play('hull_hit', 0.34, 140);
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
    builder.cancelDrag();
    sound.play('gameover', 0.55, 200);
    writeSave(saveData);
    ui.syncMode(this, saveData);
  },
};

const builder = new RoofBuilder(
  canvas,
  dockEl,
  () => state,
  (cx, cy) => renderer.screenToWorld(cx, cy)
);

const ui = new UIController({
  onStart: () => {
    sound.unlock();
    sound.play('ui_confirm', 0.4, 80);
    startRun(selectedSegmentIndex, false);
  },
  onSelectSegment: (segIdx) => {
    selectedSegmentIndex = segIdx;
    sound.unlock();
    sound.play('ui_click', 0.35, 60);
    // 预懒加载选中区段素材包
    assets.loadPack(SEGMENTS[segIdx].pack);
  },
  onOpenRules: () => {
    sound.unlock();
    sound.play('ui_click', 0.35, 60);
    rulesOpenFromStart = state.mode === 'start';
    wasPlayingBeforeRules = state.mode === 'playing';
    if (wasPlayingBeforeRules) {
      state.mode = 'paused';
      builder.cancelDrag();
    }
    ui.showRules(true);
  },
  onCloseRules: () => {
    sound.unlock();
    sound.play('ui_confirm', 0.35, 60);
    saveData.seenGuide = true;
    writeSave(saveData);
    ui.showRules(false);
    if (wasPlayingBeforeRules) {
      state.mode = 'playing';
      ui.syncMode(state, saveData);
    } else if (rulesOpenFromStart) {
      ui.syncMode(state, saveData);
    }
    wasPlayingBeforeRules = false;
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
    sound.unlock();
    if (state.mode === 'playing') {
      state.mode = 'paused';
      builder.cancelDrag();
      sound.play('ui_pause', 0.35, 80);
      ui.syncMode(state, saveData);
    } else if (state.mode === 'paused') {
      state.mode = 'playing';
      sound.play('ui_click', 0.35, 80);
      ui.syncMode(state, saveData);
    }
  },
  onResume: () => {
    sound.unlock();
    if (state.mode === 'paused') {
      state.mode = 'playing';
      sound.play('ui_click', 0.35, 80);
      ui.syncMode(state, saveData);
    }
  },
  onRestart: () => {
    sound.unlock();
    sound.play('ui_confirm', 0.4, 80);
    startRun(state.segmentIndex, false);
  },
  onNextSegment: () => {
    sound.unlock();
    sound.play('ui_confirm', 0.45, 80);
    const nextIdx = Math.min(SEGMENTS.length - 1, state.segmentIndex + 1);
    startRun(nextIdx, true);
  },
  onGoHome: () => {
    sound.unlock();
    sound.play('ui_click', 0.35, 60);
    builder.reset();
    state.mode = 'start';
    state.enemies.length = 0;
    state.projectiles.length = 0;
    state.drops.length = 0;
    ui.syncMode(state, saveData);
  },
});

ui.setMutedIcon(saveData.muted);

async function startRun(segIdx, carryOver) {
  const seg = SEGMENTS[segIdx] || SEGMENTS[0];
  ui.setLoadStatus(`正在加载 ${seg.name} 资源包...`);
  await assets.loadPack('core');
  await assets.loadPack(seg.pack);
  ui.setLoadStatus('资源包就绪');

  // 后台预加载下一区段素材包
  if (segIdx + 1 < SEGMENTS.length) {
    assets.loadPack(SEGMENTS[segIdx + 1].pack);
  }

  builder.reset();
  state.segmentIndex = seg.index;
  state.segment = seg;
  state.waveIndex = 0;
  state.waveElapsed = 0;
  state.currentWaveDuration = seg.waves[0].duration;
  state.spawnTimer = 0.7;
  state.bossSpawned = false;
  state.elapsed = 0;
  state.shake = 0;
  state.lowHullWarned = false;
  state.enemies = [];
  state.projectiles = [];
  state.drops = [];
  state.particles = [];
  state.shockwaves = [];
  state.floatingTexts = [];

  if (!carryOver) {
    state.score = 0;
    state.kills = 0;
    state.turretsBuilt = 0;
    state.train = createTrainState();
    state.inventory = createInventory();
    // 开局预装 1 座中段北翼速射机炮，确保开局即有火力并引导玩家补防南翼
    const midNorth = state.train.slots.find((s) => s.id === 'mid_n1');
    if (midNorth) {
      midNorth.turret = createTurret('rapid', 'north');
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
  ui.syncMode(state, saveData);
  ui.syncHUD(state, builder, saveData);
  ui.showToast(`${seg.shortName} · 第1波：${seg.waves[0].label}`, false, 3.2);

  // 首次进入自动弹出 1 次简明建造指南，玩家看懂后点关闭立即开战
  if (!saveData.seenGuide && !carryOver) {
    wasPlayingBeforeRules = true;
    state.mode = 'paused';
    ui.showRules(true);
  }
}

function updateWaveDirector(dt) {
  const seg = state.segment;
  const wave = seg.waves[state.waveIndex];
  if (!wave) return;

  state.currentWaveDuration = wave.duration;
  state.waveElapsed += dt;

  // 段末首领波次在 2.2 秒时出场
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
    // 刷怪计时结束：等待当前波次剩余敌人（尤其首领）清空或推进下一波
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
  builder.cancelDrag();
  sound.play('ui_confirm', 0.55, 100);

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
    state.train.smokeTimer = 0.14;
    const eng = state.train.cars[2];
    state.particles.push({
      x: eng.x + 28,
      y: TRACK_Y - 12,
      vx: -95 - Math.random() * 40,
      vy: -24 - Math.random() * 20,
      color: 'rgba(226, 232, 240, 0.55)',
      size: 5 + Math.random() * 5,
      life: 0.75,
      maxLife: 0.75,
    });
  }

  // 车体低耐久冒黑烟
  if (state.train.hp < state.train.maxHp * 0.45 && Math.random() < dt * 8) {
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
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 22);

  for (let i = state.particles.length - 1; i >= 0; i--) {
    const p = state.particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) state.particles.splice(i, 1);
  }

  for (let i = state.shockwaves.length - 1; i >= 0; i--) {
    const sw = state.shockwaves[i];
    sw.radius += (sw.maxRadius - sw.radius) * Math.min(1, dt * 14);
    sw.alpha -= dt * 3.1;
    if (sw.alpha <= 0) state.shockwaves.splice(i, 1);
  }

  for (let i = state.floatingTexts.length - 1; i >= 0; i--) {
    const ft = state.floatingTexts[i];
    ft.y -= 28 * dt;
    ft.life -= dt;
    if (ft.life <= 0) state.floatingTexts.splice(i, 1);
  }
}

// 键盘快捷键与后台自动暂停
window.addEventListener('keydown', (ev) => {
  if (ev.repeat) return;
  const k = ev.key.toLowerCase();
  if (k === 'p' || k === 'escape') {
    if (!ui.screenRules.classList.contains('hidden')) {
      ui.handlers.onCloseRules();
    } else if (state.mode === 'playing' || state.mode === 'paused') {
      ui.handlers.onTogglePause();
    }
  } else if (k === 'm') {
    ui.handlers.onToggleMute();
  } else if (k === 'r' && (state.mode === 'gameover' || state.mode === 'segment_clear' || state.mode === 'victory')) {
    ui.handlers.onRestart();
  } else if (state.mode === 'playing') {
    if (k === '1') builder.selectDockPart('rapid');
    else if (k === '2') builder.selectDockPart('scatter');
    else if (k === '3') builder.selectDockPart('aoe');
    else if (k === '4') builder.selectDockPart('repair');
  }
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.mode === 'playing') {
    state.mode = 'paused';
    builder.cancelDrag();
    ui.syncMode(state, saveData);
  }
});

window.addEventListener('blur', () => {
  if (state.mode === 'playing') {
    state.mode = 'paused';
    builder.cancelDrag();
    ui.syncMode(state, saveData);
  }
});

window.addEventListener('resize', () => renderer.resize());

// 主循环
let lastTime = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  if (state.mode === 'playing') {
    state.elapsed += dt;
    state.trackScroll += (state.segment ? state.segment.trainSpeed : 155) * dt;
    renderer.updateDecor(state, dt);
    updateWaveDirector(dt);
    updateTurrets(state, dt);
    updateEnemies(state, dt);
    updateDrops(state, dt);
    updateEffects(dt);
    ui.tickToast(dt);
    ui.syncHUD(state, builder, saveData);
    state.uiDirty = false;
  } else if (state.mode === 'start') {
    // 首页背景列车缓慢巡航预览
    state.elapsed += dt;
    state.trackScroll += 95 * dt;
    renderer.updateDecor(state, dt);
    updateEffects(dt);
  }

  renderer.render(state, builder);
  requestAnimationFrame(frame);
}

// 供自动化回归测试读取状态与视口坐标的只读桥接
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
    hullHp: state.train.hp,
    maxHullHp: state.train.maxHp,
    enemyCount: state.enemies.length,
    dropCount: state.drops.length,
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
  // 供回归测试加速推进波次验证从开局到结算全流程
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
    ui.syncHUD(state, builder, saveData);
    renderer.render(state, builder);
  },
  // 供测试验证失败判定与一键重开
  applyTestDamage: (amount) => {
    state.damageTrain(amount, state.train.cars[1].x, TRACK_Y);
  },
};

// 初始化：立即加载 core + segment1，启动渲染循环
renderer.resize();
ui.syncMode(state, saveData);
Promise.all([assets.loadPack('core'), assets.loadPack('segment1')]).then(() => {
  ui.setLoadStatus('核心与第1段资源包就绪（其余区段按需懒加载）');
  // 预展示首页默认列车炮台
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
