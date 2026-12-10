// src/turrets.js — 炮台拼装、叠升、射界索敌、自动开火与高性能弹幕结算

import { MAX_PROJECTILES, TURRET_DEFS } from './config.js';
import { isPointInSlotArc } from './train.js';
import { sound } from './audio.js';

export function createTurret(type, side) {
  return {
    type,
    level: 1,
    angle: side === 'north' ? -Math.PI / 2 : Math.PI / 2,
    cooldown: 0.15,
    recoil: 0,
    muzzleFlash: 0,
    buildAnim: 0,
  };
}

export function getTurretStats(slot, turret) {
  const def = TURRET_DEFS[turret.type];
  const lvDmg = 1 + (turret.level - 1) * 0.42;
  const lvRate = 1 + (turret.level - 1) * 0.18;
  const lvRange = 1 + (turret.level - 1) * 0.08;
  return {
    def,
    damage: def.damage * lvDmg * slot.dmgMult,
    cooldown: def.cooldown / (lvRate * slot.rateMult),
    range: def.range * lvRange * slot.rangeMult,
    splashRadius: def.splashRadius ? def.splashRadius * (1 + (turret.level - 1) * 0.15) : 0,
    pellets: def.pellets + (turret.type === 'scatter' && turret.level >= 3 ? 2 : 0),
  };
}

export function updateTurrets(state, dt) {
  const { train, enemies, projectiles } = state;
  const enemyLen = enemies.length;

  for (let sIdx = 0; sIdx < train.slots.length; sIdx++) {
    const slot = train.slots[sIdx];
    const t = slot.turret;
    if (!t) continue;

    if (t.recoil > 0) t.recoil = Math.max(0, t.recoil - dt * 18);
    if (t.muzzleFlash > 0) t.muzzleFlash = Math.max(0, t.muzzleFlash - dt);
    if (t.buildAnim > 0) t.buildAnim = Math.max(0, t.buildAnim - dt * 3.8);
    if (t.cooldown > 0) t.cooldown -= dt;

    if (enemyLen === 0) continue;

    const stats = getTurretStats(slot, t);
    const rangeSq = stats.range * stats.range;
    let target = null;
    let bestScore = -Infinity;

    for (let i = 0; i < enemyLen; i++) {
      const e = enemies[i];
      if (e.dead) continue;
      const dx = e.x - slot.x;
      const dy = e.y - slot.y;
      const distSq = dx * dx + dy * dy;
      if (distSq > rangeSq) continue;
      if (!isPointInSlotArc(slot, e.x, e.y)) continue;

      // 优先打离列车更近的目标；速射机炮偏爱防空，范围炮偏爱重甲/首领
      let prio = -Math.sqrt(distSq);
      if (t.type === 'rapid' && e.kind === 'flyer') prio += 70;
      if (t.type === 'aoe' && (e.kind === 'ranged' || e.kind === 'boss')) prio += 55;
      if (prio > bestScore) {
        bestScore = prio;
        target = e;
      }
    }

    if (!target) continue;

    const desired = Math.atan2(target.y - slot.y, target.x - slot.x);
    t.angle = desired;

    if (t.cooldown <= 0) {
      fireTurret(state, slot, t, stats, desired);
      t.cooldown = stats.cooldown;
      t.recoil = 5.5;
      t.muzzleFlash = 0.08;
    }
  }

  // 更新玩家炮弹（平方距离碰撞检测，减少 sqrt 开销）
  for (let i = projectiles.length - 1; i >= 0; i--) {
    const p = projectiles[i];
    if (p.fromEnemy) continue;

    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;

    if (p.life <= 0) {
      if (p.splashRadius > 0) {
        triggerSplash(state, p.x, p.y, p.splashRadius, p.damage, p.color);
      }
      projectiles.splice(i, 1);
      continue;
    }

    let hitEnemy = null;
    const pr = p.radius;
    for (let j = 0; j < enemies.length; j++) {
      const e = enemies[j];
      if (e.dead) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const rr = e.radius + pr;
      if (dx * dx + dy * dy <= rr * rr) {
        hitEnemy = e;
        break;
      }
    }

    if (hitEnemy) {
      if (p.splashRadius > 0) {
        triggerSplash(state, p.x, p.y, p.splashRadius, p.damage, p.color);
      } else {
        const isAntiAir = p.antiAirBonus > 1 && hitEnemy.kind === 'flyer';
        const dmg = isAntiAir ? p.damage * p.antiAirBonus : p.damage;
        state.damageEnemy(hitEnemy, dmg, p.knockback, p.vx, p.vy, isAntiAir);
        state.spawnParticles(p.x, p.y, p.color, 4, 95);
        sound.play('hit', 0.2, 65);
      }
      projectiles.splice(i, 1);
    }
  }
}

function fireTurret(state, slot, t, stats, angle) {
  const { def } = stats;
  const count = stats.pellets;
  const muzzleX = slot.x + Math.cos(angle) * 18;
  const muzzleY = slot.y + Math.sin(angle) * 18;

  for (let i = 0; i < count; i++) {
    if (state.projectiles.length >= MAX_PROJECTILES) break;
    const offset =
      count === 1
        ? (Math.random() - 0.5) * def.spread
        : ((i / (count - 1)) - 0.5) * def.spread;
    const a = angle + offset;
    state.projectiles.push({
      fromEnemy: false,
      x: muzzleX,
      y: muzzleY,
      vx: Math.cos(a) * def.projSpeed,
      vy: Math.sin(a) * def.projSpeed,
      damage: stats.damage,
      radius: t.type === 'aoe' ? 7 : t.type === 'scatter' ? 4 : 4.5,
      color: def.color,
      life: (stats.range + 40) / def.projSpeed,
      splashRadius: stats.splashRadius,
      knockback: def.knockback || 0,
      antiAirBonus: def.antiAirBonus || 1,
    });
  }

  sound.play(def.sfx, t.type === 'aoe' ? 0.36 : 0.24, t.type === 'rapid' ? 85 : 120);
}

function triggerSplash(state, x, y, radius, damage, color) {
  state.spawnShockwave(x, y, radius, color);
  state.spawnParticles(x, y, '#fb923c', 12, 165);
  state.shake = Math.max(state.shake, 4.2);
  sound.play('explode_small', 0.34, 95);

  const enemies = state.enemies;
  for (let i = 0; i < enemies.length; i++) {
    const e = enemies[i];
    if (e.dead) continue;
    const dx = e.x - x;
    const dy = e.y - y;
    const maxD = radius + e.radius;
    const dSq = dx * dx + dy * dy;
    if (dSq <= maxD * maxD) {
      const d = Math.sqrt(dSq);
      const falloff = 1 - Math.min(0.45, (d / maxD) * 0.45);
      state.damageEnemy(e, damage * falloff, 16, dx, dy, false);
    }
  }
}
