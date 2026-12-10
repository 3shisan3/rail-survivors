// src/enemies.js — 近战冲撞 / 远程射击 / 飞行单位 / 段末首领生成与 AI

import { ENEMY_ARCHETYPES, MAX_PROJECTILES, TRACK_Y, WORLD_H, WORLD_W } from './config.js';
import { getNearestCarPoint } from './train.js';
import { sound } from './audio.js';

let enemySeq = 1;

export function spawnEnemy(state, type, flankOverride = null) {
  const def = ENEMY_ARCHETYPES[type];
  if (!def) return null;

  const flank = flankOverride || (Math.random() < 0.5 ? 'north' : 'south');
  const spawnX = 150 + Math.random() * (WORLD_W - 220);
  const spawnY = flank === 'north' ? -28 : WORLD_H + 28;
  const seg = state.segment;
  const hp = Math.round(def.hp * (seg ? seg.hpScale : 1));

  // 触发边缘来向警示脉冲
  if (flank === 'north') {
    state.flankAlertNorth = Math.max(state.flankAlertNorth || 0, def.kind === 'boss' ? 3.5 : 1.1);
  } else {
    state.flankAlertSouth = Math.max(state.flankAlertSouth || 0, def.kind === 'boss' ? 3.5 : 1.1);
  }

  const enemy = {
    id: enemySeq++,
    type,
    name: def.name,
    kind: def.kind,
    flank,
    x: spawnX,
    y: spawnY,
    vx: 0,
    vy: 0,
    hp,
    maxHp: hp,
    speed: def.speed,
    radius: def.radius,
    damage: def.damage,
    attackCd: def.attackCd,
    timer: 0.45 + Math.random() * 0.4,
    stopDist: def.stopDist || 0,
    projSpeed: def.projSpeed || 220,
    rangedFlyer: Boolean(def.rangedFlyer),
    score: def.score,
    dropChance: def.dropChance,
    dropCount: def.dropCount || 1,
    frames: def.frames,
    pixel: def.pixel,
    size: def.size,
    animTime: Math.random() * 2,
    hitFlash: 0,
    weavePhase: Math.random() * Math.PI * 2,
    targetCarX: 290 + Math.random() * 380,
    dead: false,
  };

  state.enemies.push(enemy);
  return enemy;
}

export function updateEnemies(state, dt) {
  const { enemies, train, projectiles } = state;

  for (let i = enemies.length - 1; i >= 0; i--) {
    const e = enemies[i];
    if (e.dead) {
      enemies.splice(i, 1);
      continue;
    }

    e.animTime += dt;
    if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
    if (e.timer > 0) e.timer -= dt;

    const nearest = getNearestCarPoint(train, e.x, e.y);
    const dx = nearest.x - e.x;
    const dy = nearest.y - e.y;
    const distSq = dx * dx + dy * dy;
    const dist = Math.sqrt(distSq) || 1;

    if (e.kind === 'melee') {
      // 近战冲撞：直扑最近车厢侧壁并撞击
      if (dist > e.radius + 8) {
        const inv = (e.speed * dt) / dist;
        e.x += dx * inv;
        e.y += dy * inv;
      } else if (e.timer <= 0) {
        state.damageTrain(e.damage, nearest.x, nearest.y);
        e.timer = e.attackCd;
        // 撞击后小幅回弹
        e.x -= (dx / dist) * 10;
        e.y -= (dy / dist) * 10;
      }
    } else if (e.kind === 'ranged' || e.kind === 'boss') {
      // 远程炮兵 / 重装首领：推进到射程线后伴随列车横向游走并炮击
      const desiredY = e.flank === 'north' ? TRACK_Y - e.stopDist : TRACK_Y + e.stopDist;
      const toY = desiredY - e.y;
      if (Math.abs(toY) > 10) {
        e.y += Math.sign(toY) * Math.min(Math.abs(toY), e.speed * dt);
      }
      // 保持在列车可见横向区间内缓慢伴行
      const desiredX = Math.max(190, Math.min(760, e.targetCarX + Math.sin(e.animTime * 0.9 + e.weavePhase) * 70));
      const toX = desiredX - e.x;
      if (Math.abs(toX) > 6) {
        e.x += Math.sign(toX) * Math.min(Math.abs(toX), e.speed * 0.85 * dt);
      }

      if (Math.abs(toY) <= 34 && e.timer <= 0) {
        fireEnemyShot(state, e, nearest.x, nearest.y);
        e.timer = e.attackCd;
      }
    } else if (e.kind === 'flyer') {
      // 飞行单位：蛇形高速俯冲，可从远侧斜切车顶
      const weave = Math.cos(e.animTime * 4.4 + e.weavePhase) * 65;
      const desiredDist = e.rangedFlyer ? 120 : e.radius + 8;
      if (dist > desiredDist) {
        const inv = (e.speed * dt) / dist;
        e.x += dx * inv + weave * dt;
        e.y += dy * inv;
      } else if (e.timer <= 0) {
        if (e.rangedFlyer) {
          fireEnemyShot(state, e, nearest.x, nearest.y);
        } else {
          state.damageTrain(e.damage, nearest.x, nearest.y);
        }
        e.timer = e.attackCd;
      }
    }

    // 限制在合理战场边界内
    if (e.x < 36) e.x = 36;
    else if (e.x > WORLD_W - 36) e.x = WORLD_W - 36;
  }

  // 更新敌方炮弹
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    if (!p.fromEnemy) continue;

    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;

    if (p.life <= 0) {
      projectiles.splice(i, 1);
      continue;
    }

    const hit = getNearestCarPoint(train, p.x, p.y);
    if (hit.dist <= 16) {
      state.damageTrain(p.damage, p.x, p.y);
      projectiles.splice(i, 1);
    }
  }
}

function fireEnemyShot(state, e, tx, ty) {
  if (state.projectiles.length >= MAX_PROJECTILES) return;
  const baseAngle = Math.atan2(ty - e.y, tx - e.x);
  const shots = e.kind === 'boss' ? [-0.14, 0.14] : [0];
  for (const off of shots) {
    if (state.projectiles.length >= MAX_PROJECTILES) break;
    const a = baseAngle + off;
    state.projectiles.push({
      fromEnemy: true,
      x: e.x,
      y: e.y,
      vx: Math.cos(a) * e.projSpeed,
      vy: Math.sin(a) * e.projSpeed,
      damage: e.damage,
      radius: e.kind === 'boss' ? 7 : 5,
      color: e.kind === 'boss' ? '#f43f5e' : '#fb7185',
      life: 2.6,
    });
  }
  sound.play('enemy_shoot', 0.2, 110);
}
