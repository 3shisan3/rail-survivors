// src/drops.js — 击杀掉落零件、磁力回收与底部零件托盘管理

import { MAX_PART_STACK, TRACK_Y, WORLD_H, WORLD_W } from './config.js';
import { sound } from './audio.js';

let dropSeq = 1;

export function createInventory() {
  return {
    rapid: 1,
    scatter: 1,
    aoe: 0,
    repair: 0,
  };
}

export function pickRandomPartType(train) {
  const hullRatio = train.hp / train.maxHp;
  const r = Math.random();
  // 血量偏低时提高应急焊修件掉率
  const repairChance = hullRatio < 0.6 ? 0.24 : 0.12;
  if (r < repairChance) return 'repair';
  const rem = (r - repairChance) / (1 - repairChance);
  if (rem < 0.38) return 'rapid';
  if (rem < 0.72) return 'scatter';
  return 'aoe';
}

export function spawnDrop(state, x, y, forcedType = null) {
  const type = forcedType || pickRandomPartType(state.train);
  const clampedX = Math.max(90, Math.min(WORLD_W - 90, x));
  const clampedY = Math.max(66, Math.min(WORLD_H - 66, y));

  state.drops.push({
    id: dropSeq++,
    type,
    x: clampedX,
    y: clampedY,
    vx: (Math.random() - 0.5) * 48,
    vy: (Math.random() - 0.5) * 48,
    age: 0,
    maxAge: 11.5,
    beingDragged: false,
  });
  sound.play('drop_part', 0.24, 90);
}

export function addPartToDock(state, type, amount = 1) {
  const cur = state.inventory[type] || 0;
  if (cur >= MAX_PART_STACK) return false;
  state.inventory[type] = Math.min(MAX_PART_STACK, cur + amount);
  state.uiDirty = true;
  return true;
}

export function consumePartFromDock(state, type) {
  if ((state.inventory[type] || 0) <= 0) return false;
  state.inventory[type] -= 1;
  state.uiDirty = true;
  return true;
}

export function findDropAt(drops, wx, wy, radius = 34) {
  let best = null;
  let bestDist = radius;
  for (const d of drops) {
    if (d.beingDragged) continue;
    const dist = Math.hypot(wx - d.x, wy - d.y);
    if (dist <= bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  return best;
}

export function updateDrops(state, dt) {
  const { drops } = state;

  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i];
    if (d.beingDragged) continue;

    d.age += dt;
    // 阻尼减速
    d.x += d.vx * dt;
    d.y += d.vy * dt;
    d.vx *= Math.pow(0.08, dt);
    d.vy *= Math.pow(0.08, dt);

    // 1.5秒后列车磁力钩缓慢拉向列车边缘；超时前自动收进底部零件托盘，避免白白丢失
    if (d.age > 1.8) {
      const targetX = Math.max(255, Math.min(690, d.x));
      const targetY = d.y < TRACK_Y ? TRACK_Y - 58 : TRACK_Y + 58;
      const dx = targetX - d.x;
      const dy = targetY - d.y;
      const dist = Math.hypot(dx, dy) || 1;
      const pull = d.age > 5.0 ? 150 : 42;
      d.x += (dx / dist) * Math.min(dist, pull * dt);
      d.y += (dy / dist) * Math.min(dist, pull * dt);

      if (dist < 18 && d.age > 3.6) {
        if (addPartToDock(state, d.type, 1)) {
          state.spawnFloatingText(d.x, d.y - 10, '收入托盘', '#fde68a');
          sound.play('pickup', 0.25, 80);
        }
        drops.splice(i, 1);
        continue;
      }
    }

    if (d.age >= d.maxAge) {
      addPartToDock(state, d.type, 1);
      drops.splice(i, 1);
    }
  }
}
