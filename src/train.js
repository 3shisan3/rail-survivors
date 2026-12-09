// src/train.js — 列车车体、3 节装甲车厢、10 个车顶炮位及射界结构约束

import { MAX_HULL_HP, TRACK_Y, TRAIN_CARS } from './config.js';

export function createTrainState() {
  const slots = [];
  for (const car of TRAIN_CARS) {
    for (const s of car.slots) {
      slots.push({
        id: s.id,
        carId: car.id,
        carName: car.name,
        bonusText: car.bonusText,
        x: car.x + s.lx,
        y: TRACK_Y + s.ly,
        side: s.side, // 'north' | 'south'
        forwardBias: Boolean(s.forwardBias),
        rangeMult: car.rangeMult,
        rateMult: car.rateMult,
        dmgMult: car.dmgMult,
        turret: null, // { type, level, angle, cooldown, recoil, flash }
      });
    }
  }

  return {
    hp: MAX_HULL_HP,
    maxHp: MAX_HULL_HP,
    hitFlash: 0,
    wheelPhase: 0,
    smokeTimer: 0,
    cars: TRAIN_CARS.map((c) => ({ ...c, y: TRACK_Y })),
    slots,
  };
}

/**
 * 车厢结构射界约束：
 * - 上侧炮位（north）：主覆盖北方及前后斜角（-190° ~ +10°），受车顶脊线阻挡无法向下射击紧贴南侧的敌军。
 * - 下侧炮位（south）：主覆盖南方及前后斜角（-10° ~ +190°），无法向上穿越车脊射击北侧敌军。
 * - 前导机车（forwardBias）：射界向前方倾斜 20°，专克前方拦截与侧翼包抄。
 */
export function getSlotArcAngles(slot) {
  const deg = Math.PI / 180;
  if (slot.side === 'north') {
    return slot.forwardBias
      ? { start: -170 * deg, end: 35 * deg }
      : { start: -192 * deg, end: 12 * deg };
  }
  return slot.forwardBias
    ? { start: -35 * deg, end: 170 * deg }
    : { start: -12 * deg, end: 192 * deg };
}

export function isPointInSlotArc(slot, tx, ty) {
  const angle = Math.atan2(ty - slot.y, tx - slot.x);
  const { start, end } = getSlotArcAngles(slot);
  // 归一化角度差到 [start, start + 2PI)
  let a = angle;
  while (a < start) a += Math.PI * 2;
  while (a >= start + Math.PI * 2) a -= Math.PI * 2;
  return a <= end;
}

export function findSlotAt(train, wx, wy, hitRadius = 30) {
  let best = null;
  let bestDist = hitRadius;
  for (const s of train.slots) {
    const d = Math.hypot(wx - s.x, wy - s.y);
    if (d <= bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

export function isPointOnTrainBody(train, wx, wy) {
  for (const car of train.cars) {
    if (
      wx >= car.x - car.w * 0.55 &&
      wx <= car.x + car.w * 0.55 &&
      wy >= car.y - car.h * 0.62 &&
      wy <= car.y + car.h * 0.62
    ) {
      return true;
    }
  }
  return false;
}

export function getNearestCarPoint(train, wx, wy) {
  let bestX = train.cars[1].x;
  let bestY = TRACK_Y;
  let bestD = Infinity;
  for (const car of train.cars) {
    const cx = Math.max(car.x - car.w * 0.45, Math.min(car.x + car.w * 0.45, wx));
    const cy = wy < car.y ? car.y - car.h * 0.44 : car.y + car.h * 0.44;
    const d = Math.hypot(wx - cx, wy - cy);
    if (d < bestD) {
      bestD = d;
      bestX = cx;
      bestY = cy;
    }
  }
  return { x: bestX, y: bestY, dist: bestD };
}

export function countMountedTurrets(train) {
  let n = 0;
  for (const s of train.slots) {
    if (s.turret) n++;
  }
  return n;
}
