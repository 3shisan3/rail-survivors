// src/builder.js — 局内车顶建造控制器（全量触控拖拽、长按查属性、双击拆除、防误触与键鼠混用）

import { MAX_PART_STACK, PART_META, REPAIR_AMOUNT, TURRET_DEFS } from './config.js';
import { findSlotAt, isPointOnTrainBody } from './train.js';
import { createTurret } from './turrets.js';
import { addPartToDock, consumePartFromDock, findDropAt } from './drops.js';
import { sound } from './audio.js';

const LONG_PRESS_MS = 420;
const DOUBLE_TAP_MS = 340;
const DOUBLE_TAP_DIST_PX = 26;

export class RoofBuilder {
  constructor(canvas, dockEl, getState, screenToWorld, callbacks = {}) {
    this.canvas = canvas;
    this.dockEl = dockEl;
    this.getState = getState;
    this.screenToWorld = screenToWorld;
    this.callbacks = callbacks;

    this.selectedPart = null; // 点选模式当前选中的托盘零件
    this.inspectedSlot = null; // 长按/右键查看中的炮位
    this.drag = null; // 当前主指针拖拽状态（多指防误触锁）
    this.longPressTimer = null;
    this.lastTap = null; // { slotId, time, x, y }

    this.bindEvents();
  }

  reset() {
    this.cancelDrag();
    this.selectedPart = null;
    this.clearInspect();
    this.lastTap = null;
  }

  clearLongPress() {
    if (this.longPressTimer !== null) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = null;
    }
  }

  clearInspect() {
    if (this.inspectedSlot) {
      this.inspectedSlot = null;
      if (this.callbacks.onInspectChange) {
        this.callbacks.onInspectChange(null, 0, 0);
      }
    }
  }

  inspectSlot(slot, clientX, clientY) {
    this.inspectedSlot = slot;
    sound.play('ui_click', 0.3, 60);
    if (this.callbacks.onInspectChange) {
      this.callbacks.onInspectChange(slot, clientX, clientY);
    }
    if (this.callbacks.onAction) {
      this.callbacks.onAction('inspect', { slotId: slot.id, hasTurret: Boolean(slot.turret) });
    }
  }

  selectDockPart(partType) {
    const state = this.getState();
    if (!state || state.mode !== 'playing') return;
    if ((state.inventory[partType] || 0) <= 0) {
      sound.play('ui_error', 0.3, 120);
      return;
    }
    this.clearInspect();
    if (this.selectedPart === partType) {
      this.selectedPart = null;
    } else {
      this.selectedPart = partType;
      sound.play('drag_pick', 0.32, 80);
    }
    state.uiDirty = true;
  }

  bindEvents() {
    // 禁用画布与托盘右键/长按浏览器默认菜单（桌面右键直接查炮台属性）
    const blockContext = (ev) => {
      ev.preventDefault();
      const state = this.getState();
      if (!state || state.mode !== 'playing') return;
      if (ev.target === this.canvas) {
        const w = this.screenToWorld(ev.clientX, ev.clientY);
        const slot = findSlotAt(state.train, w.x, w.y, 40);
        if (slot) {
          this.cancelDrag();
          this.inspectSlot(slot, ev.clientX, ev.clientY);
        } else {
          this.clearInspect();
        }
      }
    };
    this.canvas.addEventListener('contextmenu', blockContext);
    this.dockEl.addEventListener('contextmenu', (ev) => ev.preventDefault());

    // 1. 底部托盘卡片：按下即可直接拖向画布车顶，轻点则切换点选模式
    this.dockEl.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      if (this.drag) return; // 多指防误触锁：已有主拖拽时忽略其他手指

      const card = ev.target.closest('.part-card');
      if (!card) return;
      const state = this.getState();
      if (!state || state.mode !== 'playing') return;

      sound.unlock();
      this.clearInspect();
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
        pointerType: ev.pointerType || 'mouse',
        startX: ev.clientX,
        startY: ev.clientY,
        moved: false,
        longPressed: false,
      };
      sound.play('drag_pick', 0.3, 60);
    });

    // 2. 画布按下：优先抓取掉落零件 -> 其次点选放置 -> 其次炮台换位/长按查看/双击拆除
    this.canvas.addEventListener('pointerdown', (ev) => {
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      if (this.drag) return; // 多指防误触锁

      const state = this.getState();
      if (!state || state.mode !== 'playing') return;
      sound.unlock();
      ev.preventDefault();

      const w = this.screenToWorld(ev.clientX, ev.clientY);

      // A. 如果点中战场上的掉落零件，直接拖起它！
      const drop = findDropAt(state.drops, w.x, w.y, 40);
      if (drop) {
        this.clearInspect();
        drop.beingDragged = true;
        this.drag = {
          source: 'drop',
          type: drop.type,
          dropRef: drop,
          fromSlot: null,
          wx: w.x,
          wy: w.y,
          hoverSlot: findSlotAt(state.train, w.x, w.y, 44),
          overTrain: isPointOnTrainBody(state.train, w.x, w.y),
          pointerId: ev.pointerId,
          pointerType: ev.pointerType || 'mouse',
          startX: ev.clientX,
          startY: ev.clientY,
          moved: false,
          longPressed: false,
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
        const slot = findSlotAt(state.train, w.x, w.y, 44);
        if (slot && this.selectedPart !== 'repair') {
          if (this.applyPartToSlot(state, this.selectedPart, slot, true)) {
            if ((state.inventory[this.selectedPart] || 0) <= 0) this.selectedPart = null;
            return;
          }
        } else {
          // 点空白处取消点选，防误触
          this.selectedPart = null;
          state.uiDirty = true;
        }
      }

      // C. 点击车顶炮位：已有炮台支持拖拽换位 / 长按查看 / 双击拆除；空炮位支持长按查看车厢加成与射界
      const slot = findSlotAt(state.train, w.x, w.y, 40);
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
          pointerType: ev.pointerType || 'mouse',
          startX: ev.clientX,
          startY: ev.clientY,
          moved: false,
          longPressed: false,
        };
        this.scheduleLongPress(slot, ev.clientX, ev.clientY);
        sound.play('drag_pick', 0.24, 60);
        return;
      }

      if (slot && !slot.turret) {
        this.drag = {
          source: 'empty_slot',
          type: null,
          dropRef: null,
          fromSlot: slot,
          wx: w.x,
          wy: w.y,
          hoverSlot: slot,
          overTrain: true,
          pointerId: ev.pointerId,
          pointerType: ev.pointerType || 'mouse',
          startX: ev.clientX,
          startY: ev.clientY,
          moved: false,
          longPressed: false,
        };
        this.scheduleLongPress(slot, ev.clientX, ev.clientY);
        return;
      }

      // 点击战场空白区域关闭查看浮卡
      this.clearInspect();
    });

    // 3. 全局移动跟踪（跨 DOM 托盘与 Canvas 无缝拖拽）
    window.addEventListener('pointermove', (ev) => {
      if (!this.drag || ev.pointerId !== this.drag.pointerId) return;
      const state = this.getState();
      if (!state || state.mode !== 'playing') {
        this.cancelDrag();
        return;
      }
      const threshold = this.drag.pointerType === 'touch' ? 10 : 6;
      const distPx = Math.hypot(ev.clientX - this.drag.startX, ev.clientY - this.drag.startY);
      if (distPx > threshold) {
        if (!this.drag.moved) {
          this.drag.moved = true;
          this.clearLongPress();
          if (this.drag.source === 'slot' || this.drag.source === 'dock' || this.drag.source === 'drop') {
            this.clearInspect();
          }
        }
      }

      if (this.drag.longPressed || this.drag.source === 'empty_slot') return;

      const w = this.screenToWorld(ev.clientX, ev.clientY);
      this.drag.wx = w.x;
      this.drag.wy = w.y;
      this.drag.hoverSlot = findSlotAt(state.train, w.x, w.y, 44);
      this.drag.overTrain = isPointOnTrainBody(state.train, w.x, w.y);
    });

    // 4. 松手结算建造/升级/换位/双击拆除/回收
    const finishDrag = (ev) => {
      if (!this.drag || ev.pointerId !== this.drag.pointerId) return;
      this.clearLongPress();
      const d = this.drag;
      this.drag = null;
      const state = this.getState();
      if (!state || state.mode !== 'playing') {
        if (d.dropRef) d.dropRef.beingDragged = false;
        return;
      }

      // 长按已弹出查看浮卡：松手不触发其他误操作
      if (d.longPressed) {
        if (d.dropRef) d.dropRef.beingDragged = false;
        return;
      }

      const w = this.screenToWorld(ev.clientX, ev.clientY);
      const targetSlot = findSlotAt(state.train, w.x, w.y, 46);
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
        if (!d.moved && d.fromSlot && d.fromSlot.turret) {
          // 检测双击拆除炮台（防误触：要求未拖动、同槽位、短时间隔且位置接近）
          const now = performance.now();
          if (
            this.lastTap &&
            this.lastTap.slotId === d.fromSlot.id &&
            now - this.lastTap.time <= DOUBLE_TAP_MS &&
            Math.hypot(ev.clientX - this.lastTap.x, ev.clientY - this.lastTap.y) <= DOUBLE_TAP_DIST_PX
          ) {
            this.lastTap = null;
            this.dismantleSlot(d.fromSlot);
            return;
          }
          this.lastTap = {
            slotId: d.fromSlot.id,
            time: now,
            x: ev.clientX,
            y: ev.clientY,
          };
          // 单击已有炮台：若已在看其他炮台则切换/关闭，不误拆
          if (this.inspectedSlot && this.inspectedSlot !== d.fromSlot) {
            this.clearInspect();
          }
          return;
        }

        this.lastTap = null;
        if (d.moved && targetSlot && targetSlot !== d.fromSlot && d.fromSlot.turret) {
          const moving = d.fromSlot.turret;
          const existing = targetSlot.turret;
          if (!existing) {
            targetSlot.turret = moving;
            d.fromSlot.turret = null;
            moving.angle = targetSlot.side === 'north' ? -Math.PI / 2 : Math.PI / 2;
            moving.buildAnim = 0.85;
            state.spawnShockwave(targetSlot.x, targetSlot.y, 34, '#38bdf8');
            state.spawnFloatingText(targetSlot.x, targetSlot.y - 18, '炮台换防!', '#38bdf8');
            sound.play('build_clunk', 0.45, 80);
            if (this.callbacks.onAction) this.callbacks.onAction('move', { toSlotId: targetSlot.id });
          } else if (existing.type === moving.type && existing.level < 3 && moving.level === 1) {
            // 同类 1 级合并升级
            existing.level += 1;
            existing.buildAnim = 1.0;
            d.fromSlot.turret = null;
            state.spawnShockwave(targetSlot.x, targetSlot.y, 46, '#fde047');
            state.spawnFloatingText(targetSlot.x, targetSlot.y - 18, `合并 Lv.${existing.level}!`, '#fde68a');
            state.spawnParticles(targetSlot.x, targetSlot.y, '#fde68a', 14, 130);
            sound.play('upgrade', 0.45, 80);
            if (this.callbacks.onAction) this.callbacks.onAction('upgrade', { slotId: targetSlot.id, level: existing.level });
          } else {
            // 互换位置
            targetSlot.turret = moving;
            d.fromSlot.turret = existing;
            moving.angle = targetSlot.side === 'north' ? -Math.PI / 2 : Math.PI / 2;
            existing.angle = d.fromSlot.side === 'north' ? -Math.PI / 2 : Math.PI / 2;
            moving.buildAnim = 0.7;
            existing.buildAnim = 0.7;
            state.spawnShockwave(targetSlot.x, targetSlot.y, 32, '#38bdf8');
            state.spawnFloatingText(targetSlot.x, targetSlot.y - 18, '炮位互换', '#38bdf8');
            sound.play('build_clunk', 0.4, 80);
            if (this.callbacks.onAction) this.callbacks.onAction('move', { toSlotId: targetSlot.id });
          }
          state.uiDirty = true;
        }
      } else if (d.source === 'empty_slot') {
        if (!d.moved) {
          this.clearInspect();
        }
      }
    };

    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', () => this.cancelDrag());
  }

  scheduleLongPress(slot, clientX, clientY) {
    this.clearLongPress();
    this.longPressTimer = setTimeout(() => {
      this.longPressTimer = null;
      const state = this.getState();
      if (!state || state.mode !== 'playing') return;
      if (!this.drag || this.drag.moved || this.drag.fromSlot !== slot) return;
      this.drag.longPressed = true;
      this.inspectSlot(slot, clientX, clientY);
    }, LONG_PRESS_MS);
  }

  cancelDrag() {
    this.clearLongPress();
    if (this.drag && this.drag.dropRef) {
      this.drag.dropRef.beingDragged = false;
    }
    this.drag = null;
  }

  dismantleSlot(slot) {
    const state = this.getState();
    if (!state || state.mode !== 'playing' || !slot || !slot.turret) return false;

    const t = slot.turret;
    const def = TURRET_DEFS[t.type];
    const refundTotal = Math.max(1, t.level);
    const cur = state.inventory[t.type] || 0;
    const room = Math.max(0, MAX_PART_STACK - cur);
    const added = Math.min(room, refundTotal);
    const overflow = refundTotal - added;

    if (added > 0) {
      addPartToDock(state, t.type, added);
    }
    if (overflow > 0) {
      state.addScore(overflow * 35);
    }

    slot.turret = null;
    if (this.inspectedSlot === slot) {
      this.clearInspect();
    }

    state.spawnParticles(slot.x, slot.y, '#94a3b8', 14, 130);
    state.spawnParticles(slot.x, slot.y, def.color, 8, 95);
    state.spawnShockwave(slot.x, slot.y, 38, '#cbd5e1');
    const msg = added > 0
      ? `拆除回收 +${added} ${def.name}`
      : `拆除折算 +${overflow * 35}分`;
    state.spawnFloatingText(slot.x, slot.y - 20, msg, '#e2e8f0');
    sound.play('build_clunk', 0.42, 60);
    state.uiDirty = true;

    if (this.callbacks.onAction) {
      this.callbacks.onAction('dismantle', { slotId: slot.id, type: t.type, refund: added });
    }
    return true;
  }

  applyPartToSlot(state, partType, slot, fromDock) {
    const def = TURRET_DEFS[partType];
    if (!def) return false;

    if (!slot.turret) {
      if (fromDock && !consumePartFromDock(state, partType)) return false;
      slot.turret = createTurret(partType, slot.side);
      slot.turret.buildAnim = 1.0;
      state.turretsBuilt += 1;
      state.addScore(def.scoreBuild);
      state.spawnParticles(slot.x, slot.y, def.color, 15, 125);
      state.spawnShockwave(slot.x, slot.y, 40, def.color);
      state.spawnFloatingText(slot.x, slot.y - 20, `拼装 ${def.name}!`, def.color);
      sound.play('build_clunk', 0.48, 60);
      sound.play('reload', 0.25, 100);
      state.uiDirty = true;
      if (this.callbacks.onAction) {
        this.callbacks.onAction('build', { slotId: slot.id, side: slot.side, type: partType });
      }
      return true;
    }

    if (slot.turret.type === partType && slot.turret.level < 3) {
      if (fromDock && !consumePartFromDock(state, partType)) return false;
      slot.turret.level += 1;
      slot.turret.buildAnim = 1.0;
      state.turretsBuilt += 1;
      state.addScore(def.scoreBuild + 25);
      state.spawnParticles(slot.x, slot.y, '#fde68a', 18, 150);
      state.spawnShockwave(slot.x, slot.y, 50, '#fde047');
      state.spawnFloatingText(slot.x, slot.y - 20, `${def.name} Lv.${slot.turret.level}!`, '#fde68a');
      sound.play('upgrade', 0.45, 70);
      state.uiDirty = true;
      if (this.callbacks.onAction) {
        this.callbacks.onAction('upgrade', { slotId: slot.id, level: slot.turret.level });
      }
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
    state.hullHealFlash = 0.45;
    state.addScore(30);
    state.spawnParticles(wx, wy, '#22c55e', 16, 130);
    state.spawnShockwave(wx, wy, 54, '#4ade80');
    state.spawnFloatingText(wx, wy - 18, `+${healed} 车体焊修`, '#4ade80');
    sound.play('upgrade', 0.4, 80);
    state.uiDirty = true;
    if (this.callbacks.onAction) {
      this.callbacks.onAction('repair', { healed });
    }
    return true;
  }
}
