// src/renderer.js — 高性能 Canvas 2D 渲染管线（离线缓存地形/暗角、零 ctx.filter、车顶射界预览与全量反馈动效）

import { PART_META, TRACK_Y, TURRET_DEFS, WORLD_H, WORLD_W } from './config.js';
import { assets } from './assets.js';
import { getSlotArcAngles, getTurretStats } from './train_bridge.js';

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.dpr = 1;
    this.viewW = 960;
    this.viewH = 540;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

    // 离线缓存：每区段 256x256 无缝地砖纹理 + 屏幕暗角渐变
    this.terrainPatterns = new Map();
    this.vignetteCache = { key: '', grad: null };

    // 预生成装饰物与雪花池
    this.props = [];
    for (let i = 0; i < 22; i++) {
      const north = i % 2 === 0;
      this.props.push({
        x: Math.random() * (WORLD_W + 160),
        y: north ? 32 + Math.random() * 145 : WORLD_H - 32 - Math.random() * 145,
        kind: i % 4,
        scale: 0.72 + Math.random() * 0.42,
      });
    }
    this.snowflakes = [];
    for (let i = 0; i < 42; i++) {
      this.snowflakes.push({
        x: Math.random() * WORLD_W,
        y: Math.random() * WORLD_H,
        r: 1.4 + Math.random() * 2.2,
        vx: -110 - Math.random() * 90,
        vy: 35 + Math.random() * 55,
      });
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewW = Math.max(1, rect.width);
    this.viewH = Math.max(1, rect.height);
    this.canvas.width = Math.round(this.viewW * this.dpr);
    this.canvas.height = Math.round(this.viewH * this.dpr);
    this.vignetteCache.key = '';

    // 留出顶部 HUD 与底部托盘安全区，确保竖屏 390x844 与横屏 844x390 完整显示列车和双翼战场
    const isShort = this.viewH <= 440;
    const padTop = isShort ? 42 : 58;
    const padBottom = isShort ? 48 : 84;
    const usableW = this.viewW;
    const usableH = Math.max(180, this.viewH - padTop - padBottom);

    // 竖屏下允许世界横向稍紧缩放以便列车炮位足够大、易拖拽
    const isPortrait = this.viewH > this.viewW * 1.15;
    const targetW = isPortrait ? 650 : WORLD_W;
    const scaleX = usableW / targetW;
    const scaleY = usableH / WORLD_H;
    this.scale = Math.min(scaleX, scaleY);
    this.offsetX = (this.viewW - WORLD_W * this.scale) * 0.5;
    this.offsetY = padTop + (usableH - WORLD_H * this.scale) * 0.5;
  }

  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.offsetX) / this.scale,
      y: (sy - this.offsetY) / this.scale,
    };
  }

  getTerrainPattern(seg) {
    if (!seg) return null;
    if (this.terrainPatterns.has(seg.id)) {
      return this.terrainPatterns.get(seg.id);
    }
    const tileA = assets.get(seg.groundTiles[0]);
    const tileB = assets.get(seg.groundTiles[1]);
    if (!tileA) return null;

    const tileSize = 64;
    const cols = 4;
    const rows = 4;
    const off = document.createElement('canvas');
    off.width = tileSize * cols;
    off.height = tileSize * rows;
    const octx = off.getContext('2d');
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const useB = ((r * 31 + c * 17) & 3) === 0;
        const img = (useB && tileB) ? tileB : tileA;
        octx.drawImage(img, c * tileSize, r * tileSize, tileSize, tileSize);
      }
    }
    const pat = this.ctx.createPattern(off, 'repeat');
    if (pat) {
      this.terrainPatterns.set(seg.id, pat);
    }
    return pat;
  }

  updateDecor(state, dt) {
    const spd = state.segment ? state.segment.trainSpeed : 150;
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      p.x -= spd * dt;
      if (p.x < -80) {
        p.x = WORLD_W + 60 + Math.random() * 120;
        const north = Math.random() < 0.5;
        p.y = north ? 28 + Math.random() * 150 : WORLD_H - 28 - Math.random() * 150;
      }
    }
    if (state.segment && state.segment.snowWeather) {
      for (let i = 0; i < this.snowflakes.length; i++) {
        const f = this.snowflakes[i];
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        if (f.x < -10) f.x = WORLD_W + 10;
        if (f.y > WORLD_H + 10) f.y = -10;
      }
    }
  }

  render(state, builder) {
    const ctx = this.ctx;
    const seg = state.segment;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 全屏底色填充（超出逻辑世界外延无黑边）
    ctx.fillStyle = seg ? seg.bgFallback : '#3c2418';
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // 震屏微抖
    const shakeX = state.shake > 0 ? (Math.random() - 0.5) * state.shake * 2 : 0;
    const shakeY = state.shake > 0 ? (Math.random() - 0.5) * state.shake * 2 : 0;

    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);
    ctx.scale(this.scale, this.scale);

    // 1. 滚动地砖（单次 Pattern 填充，极大降低绘制调用）
    this.drawTerrain(ctx, state, seg);

    // 2. 地貌装饰（岩石/灌木/水晶）
    this.drawProps(ctx, seg);

    // 3. 铁轨与路基
    this.drawRails(ctx, state, seg);

    // 4. 列车车厢与车轮
    this.drawTrain(ctx, state);

    // 5. 车顶炮位槽、射界预览与新手引导高亮
    this.drawSlotsAndTurrets(ctx, state, builder);

    // 6. 战场掉落零件
    this.drawDrops(ctx, state);

    // 7. 敌人与首领血条
    this.drawEnemies(ctx, state);

    // 8. 弹幕、冲击波与粒子
    this.drawProjectilesAndFx(ctx, state);

    // 9. 环境光效（隧道大灯 / 暴雪）与南北来向边缘警示
    this.drawAtmosphere(ctx, state, seg);
    this.drawFlankAlerts(ctx, state);

    // 10. 拖拽中的零件幽灵图标与磁吸连线
    this.drawDragGhost(ctx, builder);

    // 11. 飘字反馈与连杀徽章
    this.drawFloatingTexts(ctx, state);
    this.drawComboBadge(ctx, state);

    ctx.restore();

    // 全屏空间柔和四周暗角 + 受击红闪 / 焊修绿闪
    this.drawScreenOverlays(ctx, state, seg);
  }

  drawTerrain(ctx, state, seg) {
    const pat = this.getTerrainPattern(seg);
    const minX = -this.offsetX / this.scale - 64;
    const minY = -this.offsetY / this.scale - 64;
    const width = this.viewW / this.scale + 128;
    const height = this.viewH / this.scale + 128;

    if (pat) {
      const scroll = state.trackScroll % 256;
      ctx.save();
      ctx.translate(-scroll, 0);
      ctx.fillStyle = pat;
      ctx.fillRect(minX + scroll, minY, width, height);
      ctx.restore();
      return;
    }

    // 纹理尚未就绪时的后备单砖平铺
    const tileA = seg ? assets.get(seg.groundTiles[0]) : null;
    if (!tileA) return;
    const tileSize = 64;
    const scroll = state.trackScroll % tileSize;
    for (let y = Math.floor(minY / tileSize) * tileSize; y <= minY + height; y += tileSize) {
      for (let x = Math.floor(minX / tileSize) * tileSize; x <= minX + width; x += tileSize) {
        ctx.drawImage(tileA, x - scroll, y, tileSize + 0.5, tileSize + 0.5);
      }
    }
  }

  drawProps(ctx, seg) {
    if (!seg) return;
    const sprites = seg.propSprites;
    const len = sprites.length;
    for (let i = 0; i < this.props.length; i++) {
      const p = this.props[i];
      const img = assets.get(sprites[p.kind % len]);
      if (!img) continue;
      const sz = 44 * p.scale;
      ctx.drawImage(img, p.x - sz * 0.5, p.y - sz * 0.5, sz, sz);
    }
  }

  drawRails(ctx, state, seg) {
    const minX = -this.offsetX / this.scale - 64;
    const maxX = (this.viewW - this.offsetX) / this.scale + 64;

    // 碎石路基带
    ctx.fillStyle = 'rgba(26, 22, 18, 0.55)';
    ctx.fillRect(minX, TRACK_Y - 38, maxX - minX, 76);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.fillRect(minX, TRACK_Y - 38, maxX - minX, 2);
    ctx.fillRect(minX, TRACK_Y + 36, maxX - minX, 2);

    const railImg = assets.get(seg ? seg.railSprite : 'core:rail_h');
    if (!railImg) return;
    const step = 44;
    const offset = state.trackScroll % step;

    ctx.imageSmoothingEnabled = false;
    for (let x = Math.floor(minX / step) * step; x <= maxX + step; x += step) {
      ctx.drawImage(railImg, x - offset, TRACK_Y - 26, step + 1, 52);
    }
    ctx.imageSmoothingEnabled = true;
  }

  drawTrain(ctx, state) {
    const { train } = state;

    // 车厢连接挂钩
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(train.cars[0].x + 56, TRACK_Y);
    ctx.lineTo(train.cars[2].x - 40, TRACK_Y);
    ctx.stroke();

    // 车底阴影
    ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
    for (let i = 0; i < train.cars.length; i++) {
      const car = train.cars[i];
      ctx.fillRect(car.x - car.w * 0.5, car.y - car.h * 0.44 + 8, car.w, car.h * 0.92);
    }

    const deckImg = assets.get('core:deck_steel');

    for (let i = 0; i < train.cars.length; i++) {
      const car = train.cars[i];
      if (deckImg) {
        ctx.drawImage(deckImg, car.x - car.w * 0.5, car.y - car.h * 0.5, car.w * 0.52, car.h);
        ctx.drawImage(deckImg, car.x - car.w * 0.02, car.y - car.h * 0.5, car.w * 0.52, car.h);
      }
      const carSprite = assets.get(car.sprite);
      if (carSprite) {
        ctx.save();
        ctx.translate(car.x, car.y);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(carSprite, -car.h * 0.52, -car.w * 0.52, car.h * 1.04, car.w * 1.04);
        ctx.restore();
      }

      // 车顶中央结构脊线（视觉强化“上排/下排射界约束”）
      ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.fillRect(car.x - car.w * 0.46, car.y - 3, car.w * 0.92, 6);
      ctx.fillStyle = car.id === 'engine' ? '#f59e0b' : car.id === 'mid' ? '#38bdf8' : '#94a3b8';
      ctx.fillRect(car.x - car.w * 0.42, car.y - 1.5, car.w * 0.84, 3);

      // 受击闪红 / 焊修闪绿
      if (train.hitFlash > 0) {
        ctx.fillStyle = `rgba(239, 68, 68, ${Math.min(0.48, train.hitFlash * 2.4)})`;
        ctx.fillRect(car.x - car.w * 0.5, car.y - car.h * 0.5, car.w, car.h);
      } else if (state.hullHealFlash > 0) {
        ctx.fillStyle = `rgba(34, 197, 94, ${Math.min(0.32, state.hullHealFlash * 0.7)})`;
        ctx.fillRect(car.x - car.w * 0.5, car.y - car.h * 0.5, car.w, car.h);
      }
    }

    // 机车前方排障器高光提示方向
    const eng = train.cars[2];
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(eng.x + eng.w * 0.5 + 14, TRACK_Y);
    ctx.lineTo(eng.x + eng.w * 0.5 - 2, TRACK_Y - 24);
    ctx.lineTo(eng.x + eng.w * 0.5 - 2, TRACK_Y + 24);
    ctx.closePath();
    ctx.fill();
  }

  drawSlotsAndTurrets(ctx, state, builder) {
    const slotEmpty = assets.get('core:slot_empty');
    const slotHover = assets.get('core:slot_hover');
    const turretBase = assets.get('core:turret_base');

    const isPlacing = Boolean(
      (builder.drag && builder.drag.type && builder.drag.type !== 'repair') ||
      (builder.selectedPart && builder.selectedPart !== 'repair')
    );
    const activeType = (builder.drag && builder.drag.type) ? builder.drag.type : builder.selectedPart;
    const hoverSlot = builder.drag && builder.drag.source !== 'empty_slot' ? builder.drag.hoverSlot : null;
    const inspected = builder.inspectedSlot;

    // 若悬停或正在长按查看某个槽位，绘制精确结构射界扇区！
    if (hoverSlot && activeType && TURRET_DEFS[activeType]) {
      this.drawArcPreview(ctx, hoverSlot, activeType, false);
    } else if (inspected) {
      const iType = inspected.turret ? inspected.turret.type : 'rapid';
      this.drawArcPreview(ctx, inspected, iType, true);
    } else if (isPlacing) {
      // 轻度高亮所有可用炮位的北/南射界提示
      for (let i = 0; i < state.train.slots.length; i++) {
        const s = state.train.slots[i];
        const valid = !s.turret || (s.turret.type === activeType && s.turret.level < 3);
        if (!valid) continue;
        const { start, end } = getSlotArcAngles(s);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.arc(s.x, s.y, 44, start, end);
        ctx.closePath();
        ctx.fillStyle = s.side === 'north' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(245, 158, 11, 0.14)';
        ctx.fill();
      }
    }

    for (let i = 0; i < state.train.slots.length; i++) {
      const s = state.train.slots[i];
      const isHover = hoverSlot === s;
      const isInspected = inspected === s;
      const canPlace = isPlacing && (!s.turret || (s.turret.type === activeType && s.turret.level < 3) || (builder.drag && builder.drag.source === 'slot'));

      // 槽位底座贴图
      const bracketImg = (isHover || isInspected || canPlace) && slotHover ? slotHover : slotEmpty;
      if (bracketImg) {
        ctx.globalAlpha = (isHover || isInspected) ? 1.0 : canPlace ? 0.92 : 0.72;
        ctx.drawImage(bracketImg, s.x - 22, s.y - 22, 44, 44);
        ctx.globalAlpha = 1.0;
      }

      if (isHover || isInspected) {
        ctx.strokeStyle = isInspected ? '#38bdf8' : '#facc15';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 25 + Math.sin(state.elapsed * 8) * 1.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (s.turret) {
        const t = s.turret;
        const def = TURRET_DEFS[t.type];
        const spr = assets.get(def.sprite);

        // Lv.3 满级炮台金色辉光环
        if (t.level >= 3) {
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 21 + Math.sin(state.elapsed * 5 + i) * 1.4, 0, Math.PI * 2);
          ctx.stroke();
        }

        // 被拖起换位中的原槽位半透明
        const dimmed = builder.drag && builder.drag.source === 'slot' && builder.drag.moved && builder.drag.fromSlot === s;
        // 弹性拼装缩放动画
        let popScale = 1;
        if (t.buildAnim > 0) {
          popScale = 1 + Math.sin(t.buildAnim * Math.PI) * 0.34;
        }

        ctx.save();
        if (dimmed) ctx.globalAlpha = 0.35;
        ctx.translate(s.x, s.y);
        if (popScale !== 1) ctx.scale(popScale, popScale);

        if (turretBase) {
          ctx.drawImage(turretBase, -19, -19, 38, 38);
        }

        // 旋转炮塔 + 后坐力位移
        ctx.translate(-Math.cos(t.angle) * t.recoil, -Math.sin(t.angle) * t.recoil);
        ctx.rotate(t.angle + Math.PI / 2);
        if (spr) {
          ctx.drawImage(spr, -21, -21, 42, 42);
        }

        // 炮口火光
        if (t.muzzleFlash > 0) {
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(0, -21, 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(0, -21, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();

        // 等级徽记点（Lv1/Lv2/Lv3）
        for (let lv = 0; lv < t.level; lv++) {
          ctx.fillStyle = lv === 2 ? '#f43f5e' : '#fde047';
          ctx.beginPath();
          ctx.arc(s.x - 8 + lv * 8, s.y + 18, 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#18181b';
          ctx.lineWidth = 1;
          ctx.stroke();
        }
      }
    }

    // 实时引导 1/3：脉冲高亮推荐南翼空炮位（mid_s1），3秒看懂往哪拖
    if (state.mode === 'playing' && state.coachStep === 1) {
      const targetSlot = state.train.slots.find((s) => s.side === 'south' && !s.turret);
      if (targetSlot) {
        const pulse = Math.sin(state.elapsed * 6.5);
        ctx.save();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.arc(targetSlot.x, targetSlot.y, 26 + pulse * 4, 0, Math.PI * 2);
        ctx.stroke();

        // 向上跳动的引导箭头
        const ay = targetSlot.y + 44 + pulse * 5;
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.moveTo(targetSlot.x, ay - 12);
        ctx.lineTo(targetSlot.x - 9, ay + 3);
        ctx.lineTo(targetSlot.x + 9, ay + 3);
        ctx.closePath();
        ctx.fill();
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = '#fef3c7';
        ctx.fillText('拖到此处建炮台', targetSlot.x, ay + 18);
        ctx.restore();
      }
    }
  }

  drawArcPreview(ctx, slot, turretType, isInspect) {
    const mock = slot.turret && slot.turret.type === turretType
      ? { type: turretType, level: isInspect ? slot.turret.level : Math.min(3, slot.turret.level + 1) }
      : { type: turretType, level: 1 };
    const stats = getTurretStats(slot, mock);
    const { start, end } = getSlotArcAngles(slot);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(slot.x, slot.y);
    ctx.arc(slot.x, slot.y, stats.range, start, end);
    ctx.closePath();
    ctx.fillStyle = isInspect ? 'rgba(56, 189, 248, 0.14)' : 'rgba(250, 204, 21, 0.16)';
    ctx.fill();
    ctx.strokeStyle = isInspect ? 'rgba(56, 189, 248, 0.78)' : 'rgba(250, 204, 21, 0.72)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    if (!isInspect) {
      const tag = slot.turret && slot.turret.type === turretType && slot.turret.level < 3
        ? `叠升 Lv.${slot.turret.level + 1} · ${slot.side === 'north' ? '北翼射界' : '南翼射界'}`
        : `${slot.carName} (${slot.bonusText}) · ${slot.side === 'north' ? '北翼射界' : '南翼射界'}`;

      ctx.font = 'bold 12px sans-serif';
      const tw = ctx.measureText(tag).width + 16;
      const tx = Math.max(20, Math.min(WORLD_W - tw - 20, slot.x - tw * 0.5));
      const ty = slot.side === 'north' ? slot.y - 48 : slot.y + 30;
      ctx.fillStyle = 'rgba(15, 12, 10, 0.9)';
      ctx.fillRect(tx, ty, tw, 22);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(tx, ty, tw, 22);
      ctx.fillStyle = '#fde68a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tag, tx + tw * 0.5, ty + 11);
    }
    ctx.restore();
  }

  drawDrops(ctx, state) {
    const t = state.elapsed;
    const drops = state.drops;
    for (let i = 0; i < drops.length; i++) {
      const d = drops[i];
      if (d.beingDragged) continue;
      const meta = PART_META[d.type];
      const img = assets.get(meta.sprite);
      const bob = Math.sin(t * 5 + d.id) * 3;

      ctx.beginPath();
      ctx.arc(d.x, d.y + bob, 20 + Math.sin(t * 6 + d.id) * 2.5, 0, Math.PI * 2);
      ctx.fillStyle = `${meta.color}33`;
      ctx.fill();
      ctx.strokeStyle = meta.color;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      if (img) {
        ctx.drawImage(img, d.x - 18, d.y - 18 + bob, 36, 36);
      }
    }
  }

  drawEnemies(ctx, state) {
    let boss = null;
    const enemies = state.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (e.kind === 'boss') boss = e;
      const frameIdx = ((e.animTime * 6) | 0) % e.frames.length;
      const img = assets.get(e.frames[frameIdx]);

      // 地面影子
      const shadowOff = e.kind === 'flyer' ? 18 : 8;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + shadowOff, e.radius * 0.85, e.radius * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      // 零 ctx.filter 受击反馈：轻度弹跳缩放 + 高亮冲击环，避免 GPU 滤镜管线刷新掉帧
      const flip = e.x > 500;
      const hitScale = e.hitFlash > 0 ? 1 + e.hitFlash * 1.45 : 1;

      if (e.pixel) ctx.imageSmoothingEnabled = false;
      if (flip || hitScale !== 1) {
        ctx.save();
        ctx.translate(e.x, e.y);
        ctx.scale(flip ? -hitScale : hitScale, hitScale);
        if (img) {
          ctx.drawImage(img, -e.size * 0.5, -e.size * 0.5, e.size, e.size);
        }
        ctx.restore();
      } else if (img) {
        ctx.drawImage(img, e.x - e.size * 0.5, e.y - e.size * 0.5, e.size, e.size);
      }
      if (e.pixel) ctx.imageSmoothingEnabled = true;

      if (e.hitFlash > 0) {
        ctx.fillStyle = 'rgba(255, 251, 235, 0.38)';
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius * 0.92, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.92)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y, e.radius + 3, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 血条（受损或首领显示）
      if (e.hp < e.maxHp || e.kind === 'boss') {
        const bw = e.kind === 'boss' ? 62 : 28;
        const bh = e.kind === 'boss' ? 6 : 4;
        const bx = e.x - bw * 0.5;
        const by = e.y - e.size * 0.5 - 9;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = e.kind === 'boss' ? '#f43f5e' : '#ef4444';
        ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), bh);
      }
    }

    // 首领顶部专属血条
    if (boss) {
      const bw = 280;
      const bx = (WORLD_W - bw) * 0.5;
      const by = 22;
      ctx.fillStyle = 'rgba(20, 12, 12, 0.88)';
      ctx.fillRect(bx - 6, by - 4, bw + 12, 26);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(bx - 6, by - 4, bw + 12, 26);

      ctx.fillStyle = '#3f1d1d';
      ctx.fillRect(bx, by + 10, bw, 8);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(bx, by + 10, bw * Math.max(0, boss.hp / boss.maxHp), 8);

      ctx.fillStyle = '#fecaca';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`首领 · ${boss.name} (${Math.ceil(boss.hp)}/${boss.maxHp})`, WORLD_W * 0.5, by + 6);
    }
  }

  drawProjectilesAndFx(ctx, state) {
    // 冲击波（无逐项 save/restore）
    const waves = state.shockwaves;
    if (waves.length > 0) {
      ctx.lineWidth = 3.5;
      for (let i = 0; i < waves.length; i++) {
        const sw = waves[i];
        ctx.globalAlpha = Math.max(0, sw.alpha);
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
        ctx.strokeStyle = sw.color;
        ctx.stroke();
        ctx.globalAlpha = Math.max(0, sw.alpha * 0.22);
        ctx.fillStyle = sw.color;
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    // 弹丸 + 速度尾迹（批量轻量绘制）
    const projs = state.projectiles;
    if (projs.length > 0) {
      ctx.lineCap = 'round';
      for (let i = 0; i < projs.length; i++) {
        const p = projs[i];
        // 短尾迹增强打击感与可读性
        ctx.strokeStyle = p.color;
        ctx.lineWidth = p.radius * 1.15;
        ctx.globalAlpha = 0.45;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.022, p.y - p.vy * 0.022);
        ctx.stroke();

        ctx.globalAlpha = 1;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * 0.45, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 粒子（烟雾/火花/爆炸，无逐项 save/restore）
    const parts = state.particles;
    if (parts.length > 0) {
      for (let i = 0; i < parts.length; i++) {
        const pt = parts[i];
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  drawAtmosphere(ctx, state, seg) {
    if (!seg) return;

    // 隧道大灯光束
    if (seg.headlight) {
      const eng = state.train.cars[2];
      const grad = ctx.createRadialGradient(
        eng.x + 70, TRACK_Y, 12,
        eng.x + 260, TRACK_Y, 260
      );
      grad.addColorStop(0, 'rgba(254, 240, 138, 0.34)');
      grad.addColorStop(1, 'rgba(254, 240, 138, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(eng.x + 62, TRACK_Y - 18);
      ctx.lineTo(WORLD_W + 40, TRACK_Y - 170);
      ctx.lineTo(WORLD_W + 40, TRACK_Y + 170);
      ctx.lineTo(eng.x + 62, TRACK_Y + 18);
      ctx.closePath();
      ctx.fill();
    }

    // 雪原风雪粒子
    if (seg.snowWeather) {
      ctx.fillStyle = 'rgba(240, 249, 255, 0.72)';
      ctx.beginPath();
      for (let i = 0; i < this.snowflakes.length; i++) {
        const f = this.snowflakes[i];
        ctx.moveTo(f.x + f.r, f.y);
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }

  drawFlankAlerts(ctx, state) {
    if (state.mode !== 'playing') return;
    const pulse = 0.55 + Math.sin(state.elapsed * 12) * 0.35;

    if (state.flankAlertNorth > 0) {
      ctx.globalAlpha = Math.min(1, state.flankAlertNorth) * pulse;
      ctx.fillStyle = '#f59e0b';
      for (let k = -1; k <= 1; k++) {
        const cx = WORLD_W * 0.5 + k * 140;
        ctx.beginPath();
        ctx.moveTo(cx, 20);
        ctx.lineTo(cx - 10, 8);
        ctx.lineTo(cx + 10, 8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    if (state.flankAlertSouth > 0) {
      ctx.globalAlpha = Math.min(1, state.flankAlertSouth) * pulse;
      ctx.fillStyle = '#ef4444';
      for (let k = -1; k <= 1; k++) {
        const cx = WORLD_W * 0.5 + k * 140;
        ctx.beginPath();
        ctx.moveTo(cx, WORLD_H - 20);
        ctx.lineTo(cx - 10, WORLD_H - 8);
        ctx.lineTo(cx + 10, WORLD_H - 8);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
  }

  drawDragGhost(ctx, builder) {
    const d = builder.drag;
    if (!d || d.source === 'empty_slot' || d.longPressed) return;
    if (d.source === 'slot' && !d.moved) return;

    const sprKey = d.source === 'slot'
      ? TURRET_DEFS[d.type].sprite
      : PART_META[d.type].sprite;
    const img = assets.get(sprKey);

    // 磁吸连线：明确指示当前松手会吸附到哪个炮位
    if (d.hoverSlot && d.type !== 'repair') {
      ctx.save();
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(d.wx, d.wy);
      ctx.lineTo(d.hoverSlot.x, d.hoverSlot.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    ctx.save();
    ctx.globalAlpha = 0.94;
    ctx.beginPath();
    ctx.arc(d.wx, d.wy, 25, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.26)';
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    if (img) {
      ctx.drawImage(img, d.wx - 22, d.wy - 22, 44, 44);
    }
    ctx.restore();
  }

  drawFloatingTexts(ctx, state) {
    const list = state.floatingTexts;
    if (list.length === 0) return;
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    for (let i = 0; i < list.length; i++) {
      const ft = list[i];
      ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
      ctx.fillStyle = '#09090b';
      ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.globalAlpha = 1;
  }

  drawComboBadge(ctx, state) {
    if (state.mode !== 'playing' || state.comboCount < 3 || state.comboTimer <= 0) return;
    const alpha = Math.min(1, state.comboTimer * 1.2);
    const scale = 1 + Math.min(0.25, state.comboPop * 0.4);
    ctx.save();
    ctx.translate(WORLD_W - 102, 74);
    ctx.scale(scale, scale);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = 'rgba(24, 16, 10, 0.86)';
    ctx.fillRect(-58, -15, 116, 30);
    ctx.strokeStyle = state.comboCount >= 10 ? '#f43f5e' : '#f59e0b';
    ctx.lineWidth = 2;
    ctx.strokeRect(-58, -15, 116, 30);
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = state.comboCount >= 10 ? '#fda4af' : '#fde047';
    ctx.fillText(`连杀 ×${state.comboCount}`, 0, 1);
    ctx.restore();
  }

  drawScreenOverlays(ctx, state, seg) {
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 缓存区段暗角渐变
    if (seg && seg.vignette) {
      const cacheKey = `${seg.id}:${this.viewW}x${this.viewH}`;
      if (this.vignetteCache.key !== cacheKey) {
        const maxR = Math.hypot(this.viewW, this.viewH) * 0.62;
        const vg = ctx.createRadialGradient(
          this.viewW * 0.5, this.viewH * 0.5, maxR * 0.35,
          this.viewW * 0.5, this.viewH * 0.5, maxR
        );
        vg.addColorStop(0, 'rgba(0,0,0,0)');
        vg.addColorStop(1, seg.vignette);
        this.vignetteCache = { key: cacheKey, grad: vg };
      }
      ctx.fillStyle = this.vignetteCache.grad;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    // 列车受击红色边沿警报闪光
    if (state.hullDamageFlash > 0) {
      const a = Math.min(0.42, state.hullDamageFlash * 1.15);
      const maxR = Math.hypot(this.viewW, this.viewH) * 0.6;
      const rg = ctx.createRadialGradient(
        this.viewW * 0.5, this.viewH * 0.5, maxR * 0.4,
        this.viewW * 0.5, this.viewH * 0.5, maxR
      );
      rg.addColorStop(0, 'rgba(239, 68, 68, 0)');
      rg.addColorStop(1, `rgba(239, 68, 68, ${a.toFixed(3)})`);
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    // 应急焊修绿色边沿反馈光
    if (state.hullHealFlash > 0) {
      const a = Math.min(0.28, state.hullHealFlash * 0.65);
      const maxR = Math.hypot(this.viewW, this.viewH) * 0.6;
      const gg = ctx.createRadialGradient(
        this.viewW * 0.5, this.viewH * 0.5, maxR * 0.45,
        this.viewW * 0.5, this.viewH * 0.5, maxR
      );
      gg.addColorStop(0, 'rgba(34, 197, 94, 0)');
      gg.addColorStop(1, `rgba(34, 197, 94, ${a.toFixed(3)})`);
      ctx.fillStyle = gg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    ctx.restore();
  }
}
