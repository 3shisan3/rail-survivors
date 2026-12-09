// src/renderer.js — Canvas 2D 渲染管线（真实贴图精灵 + 车顶射界预览 + 粒子与环境特效）

import { PART_META, TRACK_Y, TURRET_DEFS, WORLD_H, WORLD_W } from './config.js';
import { assets } from './assets.js';
import { getSlotArcAngles, getTurretStats } from './train_bridge.js';

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.viewW = 960;
    this.viewH = 540;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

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

    // 留出顶部 HUD 与底部托盘安全区，确保竖屏 390x844 与横屏 844x390 完整显示列车和双翼战场
    const isShort = this.viewH <= 440;
    const padTop = isShort ? 42 : 58;
    const padBottom = isShort ? 48 : 82;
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

  updateDecor(state, dt) {
    const spd = state.segment ? state.segment.trainSpeed : 150;
    for (const p of this.props) {
      p.x -= spd * dt;
      if (p.x < -80) {
        p.x = WORLD_W + 60 + Math.random() * 120;
        const north = Math.random() < 0.5;
        p.y = north ? 28 + Math.random() * 150 : WORLD_H - 28 - Math.random() * 150;
      }
    }
    if (state.segment && state.segment.snowWeather) {
      for (const f of this.snowflakes) {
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

    // 1. 滚动地砖（扩大绘制范围以填满宽屏/竖屏视口）
    this.drawTerrain(ctx, state, seg);

    // 2. 地貌装饰（岩石/灌木/水晶）
    this.drawProps(ctx, seg);

    // 3. 铁轨与路基
    this.drawRails(ctx, state, seg);

    // 4. 列车车厢与车轮
    this.drawTrain(ctx, state);

    // 5. 车顶炮位槽与射界预览（拖拽/选中零件时亮起结构射界扇区）
    this.drawSlotsAndTurrets(ctx, state, builder);

    // 6. 战场掉落零件
    this.drawDrops(ctx, state);

    // 7. 敌人与首领血条
    this.drawEnemies(ctx, state);

    // 8. 弹幕、冲击波与粒子
    this.drawProjectilesAndFx(ctx, state);

    // 9. 环境光效（隧道大灯 / 暴雪）
    this.drawAtmosphere(ctx, state, seg);

    // 10. 拖拽中的零件幽灵图标
    this.drawDragGhost(ctx, builder);

    // 11. 飘字反馈
    this.drawFloatingTexts(ctx, state);

    ctx.restore();

    // 全屏空间柔和四周暗角（避免宽屏/竖屏出现世界边界接缝）
    if (seg && seg.vignette) {
      ctx.save();
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      const maxR = Math.hypot(this.viewW, this.viewH) * 0.62;
      const vg = ctx.createRadialGradient(this.viewW * 0.5, this.viewH * 0.5, maxR * 0.35, this.viewW * 0.5, this.viewH * 0.5, maxR);
      vg.addColorStop(0, 'rgba(0,0,0,0)');
      vg.addColorStop(1, seg.vignette);
      ctx.fillStyle = vg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.restore();
    }
  }

  drawTerrain(ctx, state, seg) {
    const tileA = seg ? assets.get(seg.groundTiles[0]) : null;
    const tileB = seg ? assets.get(seg.groundTiles[1]) : null;
    const tileSize = 64;
    const scroll = state.trackScroll % tileSize;

    const minX = Math.floor((-this.offsetX / this.scale) / tileSize) * tileSize - tileSize;
    const maxX = Math.ceil(((this.viewW - this.offsetX) / this.scale) / tileSize) * tileSize + tileSize;
    const minY = Math.floor((-this.offsetY / this.scale) / tileSize) * tileSize - tileSize;
    const maxY = Math.ceil(((this.viewH - this.offsetY) / this.scale) / tileSize) * tileSize + tileSize;

    const worldColOffset = Math.floor(state.trackScroll / tileSize);

    for (let y = minY; y <= maxY; y += tileSize) {
      const rowIdx = Math.floor(y / tileSize);
      for (let x = minX; x <= maxX; x += tileSize) {
        const colIdx = Math.floor(x / tileSize) + worldColOffset;
        const useB = ((rowIdx * 31 + colIdx * 17) & 3) === 0;
        const img = (useB && tileB) ? tileB : tileA;
        if (img) {
          ctx.drawImage(img, x - scroll, y, tileSize + 0.5, tileSize + 0.5);
        }
      }
    }
  }

  drawProps(ctx, seg) {
    if (!seg) return;
    for (const p of this.props) {
      const key = seg.propSprites[p.kind % seg.propSprites.length];
      const img = assets.get(key);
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
    const step = 44;
    const offset = state.trackScroll % step;

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (let x = Math.floor(minX / step) * step; x <= maxX + step; x += step) {
      if (railImg) {
        ctx.drawImage(railImg, x - offset, TRACK_Y - 26, step + 1, 52);
      }
    }
    ctx.restore();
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
    for (const car of train.cars) {
      ctx.fillRect(car.x - car.w * 0.5, car.y - car.h * 0.44 + 8, car.w, car.h * 0.92);
    }

    const deckImg = assets.get('core:deck_steel');

    for (const car of train.cars) {
      // 车体装甲底板（使用真实钢板贴图铺设，杜绝纯色方块）
      if (deckImg) {
        ctx.drawImage(deckImg, car.x - car.w * 0.5, car.y - car.h * 0.5, car.w * 0.52, car.h);
        ctx.drawImage(deckImg, car.x - car.w * 0.02, car.y - car.h * 0.5, car.w * 0.52, car.h);
      }
      const carSprite = assets.get(car.sprite);
      if (carSprite) {
        ctx.save();
        ctx.translate(car.x, car.y);
        // 车头朝右行驶
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(carSprite, -car.h * 0.52, -car.w * 0.52, car.h * 1.04, car.w * 1.04);
        ctx.restore();
      }

      // 车顶中央结构脊线（视觉强化“上排/下排射界约束”）
      ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.fillRect(car.x - car.w * 0.46, car.y - 3, car.w * 0.92, 6);
      ctx.fillStyle = car.id === 'engine' ? '#f59e0b' : car.id === 'mid' ? '#38bdf8' : '#94a3b8';
      ctx.fillRect(car.x - car.w * 0.42, car.y - 1.5, car.w * 0.84, 3);

      // 受击闪红
      if (train.hitFlash > 0) {
        ctx.fillStyle = `rgba(239, 68, 68, ${Math.min(0.45, train.hitFlash * 2.2)})`;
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
      (builder.drag && builder.drag.type !== 'repair') ||
      (builder.selectedPart && builder.selectedPart !== 'repair')
    );
    const activeType = builder.drag ? builder.drag.type : builder.selectedPart;
    const hoverSlot = builder.drag ? builder.drag.hoverSlot : null;

    // 若悬停或选中了某个槽位，绘制精确结构射界扇区！
    if (hoverSlot && activeType && TURRET_DEFS[activeType]) {
      this.drawArcPreview(ctx, hoverSlot, activeType);
    } else if (isPlacing) {
      // 轻度高亮所有可用炮位的北/南射界提示
      for (const s of state.train.slots) {
        const valid = !s.turret || (s.turret.type === activeType && s.turret.level < 3);
        if (!valid) continue;
        const { start, end } = getSlotArcAngles(s);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.arc(s.x, s.y, 44, start, end);
        ctx.closePath();
        ctx.fillStyle = s.side === 'north' ? 'rgba(56, 189, 248, 0.14)' : 'rgba(245, 158, 11, 0.14)';
        ctx.fill();
        ctx.restore();
      }
    }

    for (const s of state.train.slots) {
      const isHover = hoverSlot === s;
      const canPlace = isPlacing && (!s.turret || (s.turret.type === activeType && s.turret.level < 3) || (builder.drag && builder.drag.source === 'slot'));

      // 槽位底座贴图
      const bracketImg = (isHover || canPlace) && slotHover ? slotHover : slotEmpty;
      if (bracketImg) {
        ctx.save();
        ctx.globalAlpha = isHover ? 1.0 : canPlace ? 0.92 : 0.72;
        ctx.drawImage(bracketImg, s.x - 22, s.y - 22, 44, 44);
        ctx.restore();
      }

      if (s.turret) {
        const t = s.turret;
        const def = TURRET_DEFS[t.type];
        const spr = assets.get(def.sprite);

        // 被拖起换位中的原槽位半透明
        const dimmed = builder.drag && builder.drag.fromSlot === s;
        ctx.save();
        if (dimmed) ctx.globalAlpha = 0.35;
        if (turretBase) {
          ctx.drawImage(turretBase, s.x - 19, s.y - 19, 38, 38);
        }

        // 旋转炮塔 + 后坐力位移
        ctx.translate(s.x - Math.cos(t.angle) * t.recoil, s.y - Math.sin(t.angle) * t.recoil);
        ctx.rotate(t.angle + Math.PI / 2);
        if (spr) {
          ctx.drawImage(spr, -21, -21, 42, 42);
        }

        // 炮口火光
        if (t.muzzleFlash > 0) {
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(0, -21, 6, 0, Math.PI * 2);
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
  }

  drawArcPreview(ctx, slot, turretType) {
    const mock = slot.turret && slot.turret.type === turretType
      ? { type: turretType, level: Math.min(3, slot.turret.level + 1) }
      : { type: turretType, level: 1 };
    const stats = getTurretStats(slot, mock);
    const { start, end } = getSlotArcAngles(slot);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(slot.x, slot.y);
    ctx.arc(slot.x, slot.y, stats.range, start, end);
    ctx.closePath();
    ctx.fillStyle = 'rgba(250, 204, 21, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // 车厢加成标签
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
    ctx.restore();
  }

  drawDrops(ctx, state) {
    const t = state.elapsed;
    for (const d of state.drops) {
      if (d.beingDragged) continue;
      const meta = PART_META[d.type];
      const img = assets.get(meta.sprite);
      const bob = Math.sin(t * 5 + d.id) * 3;

      ctx.save();
      // 柔和脉冲光环引导抓取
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
      ctx.restore();
    }
  }

  drawEnemies(ctx, state) {
    let boss = null;
    for (const e of state.enemies) {
      if (e.kind === 'boss') boss = e;
      const frameIdx = Math.floor(e.animTime * 6) % e.frames.length;
      const img = assets.get(e.frames[frameIdx]);

      ctx.save();
      // 地面影子（飞行单位影子偏低）
      const shadowOff = e.kind === 'flyer' ? 18 : 8;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + shadowOff, e.radius * 0.85, e.radius * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.translate(e.x, e.y);
      // 朝向列车
      if (e.x > 500) ctx.scale(-1, 1);

      if (e.pixel) ctx.imageSmoothingEnabled = false;
      if (e.hitFlash > 0) {
        ctx.filter = 'brightness(2.0)';
      }
      if (img) {
        ctx.drawImage(img, -e.size * 0.5, -e.size * 0.5, e.size, e.size);
      }
      if (e.hitFlash > 0) {
        ctx.filter = 'none';
        ctx.strokeStyle = 'rgba(254, 240, 138, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(0, 0, e.radius + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();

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
      ctx.save();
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
      ctx.restore();
    }
  }

  drawProjectilesAndFx(ctx, state) {
    // 冲击波
    for (const sw of state.shockwaves) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.radius, 0, Math.PI * 2);
      ctx.strokeStyle = sw.color;
      ctx.globalAlpha = sw.alpha;
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.fillStyle = `${sw.color}28`;
      ctx.fill();
      ctx.restore();
    }

    // 弹丸
    for (const p of state.projectiles) {
      ctx.save();
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 粒子（烟雾/火花/爆炸）
    for (const pt of state.particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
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
      ctx.save();
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(eng.x + 62, TRACK_Y - 18);
      ctx.lineTo(WORLD_W + 40, TRACK_Y - 170);
      ctx.lineTo(WORLD_W + 40, TRACK_Y + 170);
      ctx.lineTo(eng.x + 62, TRACK_Y + 18);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 雪原风雪粒子
    if (seg.snowWeather) {
      ctx.save();
      ctx.fillStyle = 'rgba(240, 249, 255, 0.72)';
      for (const f of this.snowflakes) {
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawDragGhost(ctx, builder) {
    const d = builder.drag;
    if (!d) return;

    const sprKey = d.source === 'slot'
      ? TURRET_DEFS[d.type].sprite
      : PART_META[d.type].sprite;
    const img = assets.get(sprKey);

    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.arc(d.wx, d.wy, 24, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(250, 204, 21, 0.24)';
    ctx.fill();
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (img) {
      ctx.drawImage(img, d.wx - 22, d.wy - 22, 44, 44);
    }
    ctx.restore();
  }

  drawFloatingTexts(ctx, state) {
    ctx.save();
    ctx.font = 'bold 14px sans-serif';
    ctx.textAlign = 'center';
    for (const ft of state.floatingTexts) {
      ctx.globalAlpha = Math.max(0, ft.life / ft.maxLife);
      ctx.fillStyle = '#09090b';
      ctx.fillText(ft.text, ft.x + 1, ft.y + 1);
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.restore();
  }
}
