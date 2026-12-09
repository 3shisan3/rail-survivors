// src/builder.js — 局内车顶建造控制器（支持战场直接拖拽、托盘拖拽、炮台换位与点选兜底）

import { PART_META, REPAIR_AMOUNT, TURRET_DEFS } from './config.js';
import { findSlotAt, isPointOnTrainBody } from './train.js';
import { createTurret } from './turrets.js';
import { addPartToDock, consumePartFromDock, findDropAt } from './drops.js';
import { sound } from './audio.js';

export class RoofBuilder {
  constructor(canvas, dockEl, getState, screenToWorld) {
    this.canvas = canvas;
    this.dockEl = dockEl;
    this.getState = getState;
    this.screenToWorld = screenToWorld;

    this.selectedPart = null; // 点选模式当前选中的托盘零件
    this.drag = null; // { source: 'drop'|'dock'|'slot', type, dropRef, fromSlot, wx, wy, hoverSlot, overTrain, pointerId, startX, startY, moved }

    this.bindEvents();
  }

  reset() {
    this.selectedPart = null;
    this.drag = null;
  }

  selectDockPart(partType) {
    const state = this.getState();
    if (!state || state.mode !== 'playing') return;
    if ((state.inventory[partType] || 0) <= 0) {
      sound.play('ui_error', 0.3, 120);
      return;
    }
    if (this.selectedPart === partType) {
      this.selectedPart = null;
    } else {
      this.selectedPart = partType;
      sound.play('drag_pick', 0.32, 80);
    }
    state.uiDirty = true;
  }

  bindEvents() {
    // 1. 底部托盘卡片：按下即可直接拖向画布车顶，轻点则切换点选模式
    this.dockEl.addEventListener('pointerdown', (ev) => {
      const card = ev.target.closest('.part-card');
      if (!card) return;
      const state = this.getState();
      if (!state || state.mode !== 'playing') return;

      sound.unlock();
      const partType = card.dataset.part;
      if ((state.inventory[partType] || 0) <= 0) {
        sound.play('ui_error', 0.28, 120);
        return;
      }

      ev.preventDefault();
      const w = this.screenToWorld(ev.clientX, ev.clientY);
      this.drag = {
        source: 'dock',
        type: partType,
        dropRef: null,
        fromSlot: null,
        wx: w.x,
        wy: w.y,
        hoverSlot: null,
        overTrain: false,
        pointerId: ev.pointerId,
        startX: ev.clientX,
        startY: ev.clientY,
        moved: false,
      };
      sound.play('drag_pick', 0.3, 60);
    });

    // 2. 画布按下：优先抓取掉落零件 -> 其次点选放置 -> 其次拖拽已有炮台换位
    this.canvas.addEventListener('pointerdown', (ev) => {
      const state = this.getState();
      if (!state || state.mode !== 'playing') return;
      sound.unlock();
      ev.preventDefault();

      const w = this.screenToWorld(ev.clientX, ev.clientY);

      // A. 如果点中战场上的掉落零件，直接拖起它！
      const drop = findDropAt(state.drops, w.x, w.y, 38);
      if (drop) {
        drop.beingDragged = true;
        this.drag = {
          source: 'drop',
          type: drop.type,
          dropRef: drop,
          fromSlot: null,
          wx: w.x,
          wy: w.y,
          hoverSlot: findSlotAt(state.train, w.x, w.y, 36),
          overTrain: isPointOnTrainBody(state.train, w.x, w.y),
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          moved: false,
        };
        sound.play('drag_pick', 0.34, 60);
        return;
      }

      // B. 若处于点选零件模式，点击车顶格/车体立即生效
      if (this.selectedPart) {
        if (this.selectedPart === 'repair' && isPointOnTrainBody(state.train, w.x, w.y)) {
          if (this.applyRepair(state, w.x, w.y, true)) {
            if ((state.inventory.repair || 0) <= 0) this.selectedPart = null;
            return;
          }
        }
        const slot = findSlotAt(state.train, w.x, w.y, 38);
        if (slot && this.selectedPart !== 'repair') {
          if (this.applyPartToSlot(state, this.selectedPart, slot, true)) {
            if ((state.inventory[this.selectedPart] || 0) <= 0) this.selectedPart = null;
            return;
          }
        }
      }

      // C. 按住已有炮台：拖到另一车顶格换防！
      const slot = findSlotAt(state.train, w.x, w.y, 34);
      if (slot && slot.turret) {
        this.drag = {
          source: 'slot',
          type: slot.turret.type,
          dropRef: null,
          fromSlot: slot,
          wx: w.x,
          wy: w.y,
          hoverSlot: slot,
          overTrain: true,
          pointerId: ev.pointerId,
          startX: ev.clientX,
          startY: ev.clientY,
          moved: false,
        };
        sound.play('drag_pick', 0.28, 60);
      }
    });

    // 3. 全局移动跟踪（跨 DOM 托盘与 Canvas 无缝拖拽）
    window.addEventListener('pointermove', (ev) => {
      if (!this.drag || ev.pointerId !== this.drag.pointerId) return;
      const state = this.getState();
      if (!state || state.mode !== 'playing') {
        this.cancelDrag();
        return;
      }
      const distPx = Math.hypot(ev.clientX - this.drag.startX, ev.clientY - this.drag.startY);
      if (distPx > 8) this.drag.moved = true;

      const w = this.screenToWorld(ev.clientX, ev.clientY);
      this.drag.wx = w.x;
      this.drag.wy = w.y;
      this.drag.hoverSlot = findSlotAt(state.train, w.x, w.y, 40);
      this.drag.overTrain = isPointOnTrainBody(state.train, w.x, w.y);
    });

    // 4. 松手结算建造/升级/换位/回收
    const finishDrag = (ev) => {
      if (!this.drag || ev.pointerId !== this.drag.pointerId) return;
      const d = this.drag;
      this.drag = null;
      const state = this.getState();
      if (!state || state.mode !== 'playing') {
        if (d.dropRef) d.dropRef.beingDragged = false;
        return;
      }

      const w = this.screenToWorld(ev.clientX, ev.clientY);
      const targetSlot = findSlotAt(state.train, w.x, w.y, 42);
      const onTrain = isPointOnTrainBody(state.train, w.x, w.y);

      if (d.source === 'dock') {
        if (!d.moved) {
          // 轻点托盘按钮：修复件直接焊修，炮台件进入点选放置态
          if (d.type === 'repair') {
            this.applyRepair(state, state.train.cars[1].x, state.train.cars[1].y, true);
          } else {
            this.selectDockPart(d.type);
          }
          return;
        }
        if (d.type === 'repair') {
          if (onTrain) {
            this.applyRepair(state, w.x, w.y, true);
          } else {
            sound.play('ui_error', 0.25, 100);
          }
        } else if (targetSlot) {
          this.applyPartToSlot(state, d.type, targetSlot, true);
        }
      } else if (d.source === 'drop') {
        const idx = state.drops.indexOf(d.dropRef);
        if (d.type === 'repair' && onTrain) {
          if (this.applyRepair(state, w.x, w.y, false)) {
            if (idx >= 0) state.drops.splice(idx, 1);
            return;
          }
        } else if (d.type !== 'repair' && targetSlot) {
          if (this.applyPartToSlot(state, d.type, targetSlot, false)) {
            if (idx >= 0) state.drops.splice(idx, 1);
            return;
          }
        }
        // 未拖到车顶时：如果只是轻点掉落物，则收入托盘；否则原地放回
        if (!d.moved) {
          if (addPartToDock(state, d.type, 1)) {
            if (idx >= 0) state.drops.splice(idx, 1);
            state.spawnFloatingText(d.dropRef.x, d.dropRef.y - 12, `+1 ${PART_META[d.type].name}`, '#fde68a');
            sound.play('pickup', 0.3, 60);
            return;
          }
        }
        d.dropRef.beingDragged = false;
      } else if (d.source === 'slot') {
        if (targetSlot && targetSlot !== d.fromSlot && d.fromSlot.turret) {
          const moving = d.fromSlot.turret;
          const existing = targetSlot.turret;
          if (!existing) {
            targetSlot.turret = moving;
            d.fromSlot.turret = null;
            moving.angle = targetSlot.side === 'north' ? -Math.PI / 2 : Math.PI / 2;
            state.spawnFloatingText(targetSlot.x, targetSlot.y - 18, '炮台换防!', '#38bdf8');
            sound.play('build_clunk', 0.45, 80);
          } else if (existing.type === moving.type && existing.level < 3 && moving.level === 1) {
            // 同类 1 级合并升级
            existing.level += 1;
            d.fromSlot.turret = null;
            state.spawnFloatingText(targetSlot.x, targetSlot.y - 18, `合并 Lv.${existing.level}!`, '#fde68a');
            state.spawnParticles(targetSlot.x, targetSlot.y, '#fde68a', 14, 130);
            sound.play('upgrade', 0.45, 80);
          } else {
            // 互换位置
            targetSlot.turret = moving;
            d.fromSlot.turret = existing;
            moving.angle = targetSlot.side === 'north' ? -Math.PI / 2 : Math.PI / 2;
            existing.angle = d.fromSlot.side === 'north' ? -Math.PI / 2 : Math.PI / 2;
            state.spawnFloatingText(targetSlot.x, targetSlot.y - 18, '炮位互换', '#38bdf8');
            sound.play('build_clunk', 0.4, 80);
          }
          state.uiDirty = true;
        }
      }
    };

    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', () => this.cancelDrag());
  }

  cancelDrag() {
    if (this.drag && this.drag.dropRef) {
      this.drag.dropRef.beingDragged = false;
    }
    this.drag = null;
  }

  applyPartToSlot(state, partType, slot, fromDock) {
    const def = TURRET_DEFS[partType];
    if (!def) return false;

    if (!slot.turret) {
      if (fromDock && !consumePartFromDock(state, partType)) return false;
      slot.turret = createTurret(partType, slot.side);
      state.turretsBuilt += 1;
      state.addScore(def.scoreBuild);
      state.spawnParticles(slot.x, slot.y, def.color, 14, 120);
      state.spawnFloatingText(slot.x, slot.y - 20, `拼装 ${def.name}!`, def.color);
      sound.play('build_clunk', 0.48, 60);
      sound.play('reload', 0.25, 100);
      state.uiDirty = true;
      return true;
    }

    if (slot.turret.type === partType && slot.turret.level < 3) {
      if (fromDock && !consumePartFromDock(state, partType)) return false;
      slot.turret.level += 1;
      state.turretsBuilt += 1;
      state.addScore(def.scoreBuild + 25);
      state.spawnParticles(slot.x, slot.y, '#fde68a', 18, 150);
      state.spawnFloatingText(slot.x, slot.y - 20, `${def.name} Lv.${slot.turret.level}!`, '#fde68a');
      sound.play('upgrade', 0.45, 70);
      state.uiDirty = true;
      return true;
    }

    state.spawnFloatingText(slot.x, slot.y - 18, slot.turret.level >= 3 ? '已满级 Lv.3' : '类型不同', '#fca5a5');
    sound.play('ui_error', 0.3, 120);
    return false;
  }

  applyRepair(state, wx, wy, fromDock) {
    if (state.train.hp >= state.train.maxHp) {
      state.spawnFloatingText(wx, wy - 16, '耐久已满', '#86efac');
      sound.play('ui_error', 0.25, 120);
      return false;
    }
    if (fromDock && !consumePartFromDock(state, 'repair')) return false;
    const before = state.train.hp;
    state.train.hp = Math.min(state.train.maxHp, state.train.hp + REPAIR_AMOUNT);
    const healed = Math.round(state.train.hp - before);
    state.addScore(30);
    state.spawnParticles(wx, wy, '#22c55e', 16, 130);
    state.spawnFloatingText(wx, wy - 18, `+${healed} 车体焊修`, '#4ade80');
    sound.play('upgrade', 0.4, 80);
    state.uiDirty = true;
    return true;
  }
}
