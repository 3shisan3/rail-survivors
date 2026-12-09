// src/turrets.js — 炮台拼装、叠升、射界索敌、自动开火与弹幕结算

import { TURRET_DEFS } from './config.js';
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

  for (const slot of train.slots) {
    const t = slot.turret;
    if (!t) continue;

    if (t.recoil > 0) t.recoil = Math.max(0, t.recoil - dt * 18);
    if (t.muzzleFlash > 0) t.muzzleFlash = Math.max(0, t.muzzleFlash - dt);
    if (t.cooldown > 0) t.cooldown -= dt;

    const stats = getTurretStats(slot, t);
    let target = null;
    let bestScore = -Infinity;

    for (const e of enemies) {
      if (e.dead) continue;
      const dist = Math.hypot(e.x - slot.x, e.y - slot.y);
      if (dist > stats.range) continue;
      if (!isPointInSlotArc(slot, e.x, e.y)) continue;

      // 优先打离列车更近的目标；速射机炮偏爱防空，范围炮偏爱重甲/首领
      let prio = -dist;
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

  // 更新玩家炮弹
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
    for (const e of enemies) {
      if (e.dead) continue;
      if (Math.hypot(e.x - p.x, e.y - p.y) <= e.radius + p.radius) {
        hitEnemy = e;
        break;
      }
    }

    if (hitEnemy) {
      if (p.splashRadius > 0) {
        triggerSplash(state, p.x, p.y, p.splashRadius, p.damage, p.color);
      } else {
        const dmg = p.antiAirBonus && hitEnemy.kind === 'flyer' ? p.damage * p.antiAirBonus : p.damage;
        state.damageEnemy(hitEnemy, dmg, p.knockback, p.vx, p.vy);
        state.spawnParticles(p.x, p.y, p.color, 5, 95);
        sound.play('hit', 0.22, 65);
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

  sound.play(def.sfx, t.type === 'aoe' ? 0.38 : 0.25, t.type === 'rapid' ? 80 : 120);
}

function triggerSplash(state, x, y, radius, damage, color) {
  state.shockwaves.push({
    x,
    y,
    maxRadius: radius,
    radius: 10,
    alpha: 0.9,
    color,
  });
  state.spawnParticles(x, y, '#fb923c', 16, 170);
  state.shake = Math.max(state.shake, 4.5);
  sound.play('explode_small', 0.36, 95);

  for (const e of state.enemies) {
    if (e.dead) continue;
    const d = Math.hypot(e.x - x, e.y - y);
    if (d <= radius + e.radius) {
      const falloff = 1 - Math.min(0.45, (d / (radius + e.radius)) * 0.45);
      state.damageEnemy(e, damage * falloff, 16, e.x - x, e.y - y);
    }
  }
}
