// src/ui.js — 开始 / 对局 / 暂停 / 引导 / 炮台检视 / 结算界面与脏检查高性能 HUD 同步

import { GAME_VERSION, TURRET_DEFS } from './config.js';
import { countMountedTurrets } from './train.js';
import { getTurretStats } from './turrets.js';

export class UIController {
  constructor(handlers) {
    this.handlers = handlers;

    this.hudTop = document.getElementById('hudTop');
    this.hudHullGroup = document.querySelector('.hud-hull');
    this.partsDock = document.getElementById('partsDock');
    this.bannerToast = document.getElementById('bannerToast');

    this.coachBanner = document.getElementById('coachBanner');
    this.coachText = document.getElementById('coachText');

    this.inspectCard = document.getElementById('inspectCard');
    this.inspectIcon = document.getElementById('inspectIcon');
    this.inspectTitle = document.getElementById('inspectTitle');
    this.inspectSub = document.getElementById('inspectSub');
    this.inspectStats = document.getElementById('inspectStats');
    this.inspectRole = document.getElementById('inspectRole');
    this.btnDismantle = document.getElementById('btnDismantle');

    this.screenStart = document.getElementById('screenStart');
    this.screenRules = document.getElementById('screenRules');
    this.screenPause = document.getElementById('screenPause');
    this.screenResult = document.getElementById('screenResult');
    this.resultCard = document.querySelector('.result-card');

    this.hudHullText = document.getElementById('hudHullText');
    this.hudHullFill = document.getElementById('hudHullFill');
    this.hudSegmentName = document.getElementById('hudSegmentName');
    this.hudWaveText = document.getElementById('hudWaveText');
    this.hudProgressFill = document.getElementById('hudProgressFill');
    this.scoreEl = document.getElementById('score');
    this.bestScoreEl = document.getElementById('bestScore');
    this.hudTurretCount = document.getElementById('hudTurretCount');

    this.iconMute = document.getElementById('iconMute');
    this.iconPause = document.getElementById('iconPause');
    this.loadStatus = document.getElementById('loadStatus');
    this.versionTag = document.getElementById('versionTag');

    this.startBestScore = document.getElementById('startBestScore');
    this.startTotalKills = document.getElementById('startTotalKills');

    this.countEls = {
      rapid: document.getElementById('countRapid'),
      scatter: document.getElementById('countScatter'),
      aoe: document.getElementById('countAoe'),
      repair: document.getElementById('countRepair'),
    };
    this.partCards = Array.from(document.querySelectorAll('.part-card'));
    this.segBtns = Array.from(document.querySelectorAll('.seg-btn'));

    // Result fields
    this.resultBadge = document.getElementById('resultBadge');
    this.resultTitle = document.getElementById('resultTitle');
    this.resultDesc = document.getElementById('resultDesc');
    this.resultTip = document.getElementById('resultTip');
    this.resScore = document.getElementById('resScore');
    this.resBest = document.getElementById('resBest');
    this.resKills = document.getElementById('resKills');
    this.resBuilt = document.getElementById('resBuilt');
    this.resWave = document.getElementById('resWave');
    this.resHull = document.getElementById('resHull');
    this.btnNextSegment = document.getElementById('btnNextSegment');

    this.toastTimer = 0;
    this.resultAnimRaf = 0;
    this.hullPulseTimer = 0;
    this.lastHud = {};
    this.lastHudSyncMs = 0;

    if (this.versionTag) {
      this.versionTag.textContent = `${GAME_VERSION} · 废土铁轨建造版`;
    }
    this.bindButtons();
  }

  bindButtons() {
    document.getElementById('btnStart').addEventListener('click', () => this.handlers.onStart());
    document.getElementById('btnStartRules').addEventListener('click', () => this.handlers.onOpenRules());
    document.getElementById('btnCloseRules').addEventListener('click', () => this.handlers.onCloseRules());
    document.getElementById('btnGuide').addEventListener('click', () => this.handlers.onOpenRules());
    document.getElementById('btnMute').addEventListener('click', () => this.handlers.onToggleMute());
    document.getElementById('btnPause').addEventListener('click', () => this.handlers.onTogglePause());
    document.getElementById('btnResume').addEventListener('click', () => this.handlers.onResume());
    document.getElementById('btnPauseRestart').addEventListener('click', () => this.handlers.onRestart());
    document.getElementById('btnPauseHome').addEventListener('click', () => this.handlers.onGoHome());
    document.getElementById('btnRestart').addEventListener('click', () => this.handlers.onRestart());
    document.getElementById('btnResultHome').addEventListener('click', () => this.handlers.onGoHome());
    this.btnNextSegment.addEventListener('click', () => this.handlers.onNextSegment());

    const btnSkipCoach = document.getElementById('btnSkipCoach');
    if (btnSkipCoach) {
      btnSkipCoach.addEventListener('click', () => this.handlers.onSkipCoach && this.handlers.onSkipCoach());
    }

    const btnCloseInspect = document.getElementById('btnCloseInspect');
    if (btnCloseInspect) {
      btnCloseInspect.addEventListener('click', () => this.handlers.onCloseInspect && this.handlers.onCloseInspect());
    }
    if (this.btnDismantle) {
      this.btnDismantle.addEventListener('click', () => this.handlers.onDismantleInspected && this.handlers.onDismantleInspected());
    }

    for (const btn of this.segBtns) {
      btn.addEventListener('click', () => {
        const segIdx = Number(btn.dataset.seg) || 0;
        this.setSelectedSegment(segIdx);
        this.handlers.onSelectSegment(segIdx);
      });
    }
  }

  setSelectedSegment(idx) {
    for (const btn of this.segBtns) {
      btn.classList.toggle('active', Number(btn.dataset.seg) === idx);
    }
  }

  setLoadStatus(text) {
    if (this.loadStatus) this.loadStatus.textContent = text;
  }

  setMutedIcon(muted) {
    this.iconMute.src = muted ? './assets/core/icon_audio_off.png' : './assets/core/icon_audio_on.png';
  }

  showToast(text, danger = false, duration = 2.8) {
    this.bannerToast.textContent = text;
    this.bannerToast.classList.toggle('alert-danger', danger);
    this.bannerToast.classList.remove('hidden');
    this.toastTimer = duration;
  }

  clearToast() {
    this.toastTimer = 0;
    this.bannerToast.classList.add('hidden');
    this.bannerToast.classList.remove('alert-danger');
  }

  tickToast(dt) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.bannerToast.classList.add('hidden');
      }
    }
    if (this.hullPulseTimer > 0) {
      this.hullPulseTimer -= dt;
      if (this.hullPulseTimer <= 0 && this.hudHullGroup) {
        this.hudHullGroup.classList.remove('hull-hit', 'hull-heal');
      }
    }
  }

  pulseHull(kind) {
    if (!this.hudHullGroup) return;
    this.hudHullGroup.classList.remove('hull-hit', 'hull-heal');
    this.hudHullGroup.classList.add(kind === 'heal' ? 'hull-heal' : 'hull-hit');
    this.hullPulseTimer = 0.28;
  }

  setCoach(visible, text = '') {
    if (!this.coachBanner) return;
    if (!visible) {
      this.coachBanner.classList.add('hidden');
      return;
    }
    this.coachText.textContent = text;
    this.coachBanner.classList.remove('hidden');
  }

  showInspect(slot, clientX, clientY) {
    if (!this.inspectCard || !slot) {
      this.hideInspect();
      return;
    }

    const sideLabel = slot.side === 'north' ? '北翼射界（上方）' : '南翼射界（下方）';

    if (slot.turret) {
      const t = slot.turret;
      const def = TURRET_DEFS[t.type];
      const stats = getTurretStats(slot, t);
      const fireRate = (1 / stats.cooldown).toFixed(1);
      const dps = Math.round((stats.damage * stats.pellets) / stats.cooldown);

      this.inspectIcon.src = `./assets/core/turret_${t.type}.png`;
      this.inspectTitle.textContent = `${def.name} · Lv.${t.level}`;
      this.inspectSub.textContent = `${slot.carName} · ${sideLabel}`;
      this.inspectStats.innerHTML =
        `<span>单发伤害：<b>${Math.round(stats.damage)}</b>${stats.pellets > 1 ? `×${stats.pellets}` : ''}</span>` +
        `<span>射速：<b>${fireRate}/秒</b></span>` +
        `<span>理论秒伤：<b>${dps}</b></span>` +
        `<span>有效射程：<b>${Math.round(stats.range)}</b></span>`;
      this.inspectRole.textContent = `${def.role} ｜ ${slot.bonusText}`;
      this.btnDismantle.textContent = `拆除回收 (+${t.level} 零件 / 也可双击拆除)`;
      this.btnDismantle.classList.remove('hidden');
    } else {
      this.inspectIcon.src = './assets/core/slot_empty.png';
      this.inspectTitle.textContent = `${slot.carName} · 空炮位`;
      this.inspectSub.textContent = sideLabel;
      this.inspectStats.innerHTML =
        `<span>射程倍率：<b>${Math.round(slot.rangeMult * 100)}%</b></span>` +
        `<span>射速倍率：<b>${Math.round(slot.rateMult * 100)}%</b></span>` +
        `<span>伤害倍率：<b>${Math.round(slot.dmgMult * 100)}%</b></span>` +
        `<span>射界方向：<b>${slot.side === 'north' ? '北翼' : '南翼'}</b></span>`;
      this.inspectRole.textContent = `${slot.bonusText} · 拖入底部或战场零件即可建成炮台`;
      this.btnDismantle.classList.add('hidden');
    }

    this.inspectCard.classList.remove('hidden');

    // 严格限制在当前视口内（390x844 与 844x390 均零溢出；横屏侧置避让列车与引导条）
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = this.inspectCard.offsetWidth || 248;
    const cardH = this.inspectCard.offsetHeight || 168;
    const margin = 10;
    const topSafe = vh <= 440 ? 44 : 58;
    const bottomSafe = vh <= 440 ? 52 : 94;

    let left;
    let top;
    if (vh <= 440) {
      // 横屏矮视口：优先放于炮位右侧或左侧，不遮挡炮台和下方引导条
      left = clientX + 34 + cardW <= vw - margin
        ? clientX + 34
        : Math.max(margin, clientX - cardW - 34);
      top = Math.max(topSafe, Math.min(vh - bottomSafe - cardH, (vh - cardH) * 0.45));
    } else {
      left = Math.max(margin, Math.min(vw - cardW - margin, clientX - cardW * 0.5));
      top = clientY - cardH - 18;
      if (top < topSafe) {
        top = clientY + 24;
      }
      if (top + cardH > vh - bottomSafe) {
        top = Math.max(topSafe, vh - bottomSafe - cardH);
      }
    }

    this.inspectCard.style.left = `${Math.round(left)}px`;
    this.inspectCard.style.top = `${Math.round(top)}px`;
  }

  hideInspect() {
    if (this.inspectCard) {
      this.inspectCard.classList.add('hidden');
    }
  }

  showRules(visible) {
    this.screenRules.classList.toggle('hidden', !visible);
  }

  stopResultAnim() {
    if (this.resultAnimRaf) {
      cancelAnimationFrame(this.resultAnimRaf);
      this.resultAnimRaf = 0;
    }
  }

  syncMode(state, saveData) {
    const m = state.mode;
    const inGame = m === 'playing' || m === 'paused';
    const isResult = m === 'gameover' || m === 'segment_clear' || m === 'victory';

    if (!isResult) this.stopResultAnim();
    if (m !== 'playing') this.hideInspect();

    this.hudTop.classList.toggle('hidden', !inGame);
    this.partsDock.classList.toggle('hidden', !inGame);
    this.screenStart.classList.toggle('hidden', m !== 'start');
    // 若规则弹窗正在打开，不叠加显示暂停弹窗，防止双层遮罩冲突
    const rulesOpen = !this.screenRules.classList.contains('hidden');
    this.screenPause.classList.toggle('hidden', m !== 'paused' || rulesOpen);
    this.screenResult.classList.toggle('hidden', !isResult);

    this.iconPause.src = m === 'paused' ? './assets/core/icon_play.png' : './assets/core/icon_pause.png';

    this.startBestScore.textContent = String(saveData.bestScore);
    this.startTotalKills.textContent = String(saveData.totalKills);
    this.bestScoreEl.textContent = String(Math.max(saveData.bestScore, state.score));

    // 切模式时清空 HUD 缓存以保证首次同步必刷新
    this.lastHud = {};

    if (isResult) {
      this.renderResult(state, saveData);
    }
  }

  syncHUD(state, builder, saveData, force = false) {
    const now = performance.now();
    if (!force && !state.uiDirty && now - this.lastHudSyncMs < 65) {
      return;
    }
    this.lastHudSyncMs = now;

    const hp = Math.max(0, Math.ceil(state.train.hp));
    const maxHp = state.train.maxHp;
    const hullText = `${hp} / ${maxHp}`;
    const hullPct = `${Math.max(0, Math.min(100, (hp / maxHp) * 100)).toFixed(1)}%`;

    if (this.lastHud.hullText !== hullText) {
      this.lastHud.hullText = hullText;
      this.hudHullText.textContent = hullText;
      this.hudHullFill.style.width = hullPct;
      if (this.hudHullGroup) {
        this.hudHullGroup.classList.toggle('hull-low', hp > 0 && hp / maxHp <= 0.3);
      }
    }

    if (state.segment) {
      const totalWaves = state.segment.waves.length;
      const curWave = Math.min(totalWaves, state.waveIndex + 1);
      const segName = state.segment.shortName;
      const waveText = `第 ${curWave} / ${totalWaves} 波`;
      const segProg = `${Math.min(
        100,
        ((state.waveIndex + Math.min(1, state.waveElapsed / state.currentWaveDuration)) / totalWaves) * 100
      ).toFixed(1)}%`;

      if (this.lastHud.segName !== segName) {
        this.lastHud.segName = segName;
        this.hudSegmentName.textContent = segName;
      }
      if (this.lastHud.waveText !== waveText) {
        this.lastHud.waveText = waveText;
        this.hudWaveText.textContent = waveText;
      }
      if (this.lastHud.segProg !== segProg) {
        this.lastHud.segProg = segProg;
        this.hudProgressFill.style.width = segProg;
      }
    }

    const scoreStr = String(state.score);
    if (this.lastHud.score !== scoreStr) {
      this.lastHud.score = scoreStr;
      this.scoreEl.textContent = scoreStr;
    }

    const bestStr = String(Math.max(saveData.bestScore, state.score));
    if (this.lastHud.best !== bestStr) {
      this.lastHud.best = bestStr;
      this.bestScoreEl.textContent = bestStr;
    }

    const turretStr = `${countMountedTurrets(state.train)}/${state.train.slots.length}`;
    if (this.lastHud.turret !== turretStr) {
      this.lastHud.turret = turretStr;
      this.hudTurretCount.textContent = turretStr;
    }

    for (let i = 0; i < this.partCards.length; i++) {
      const card = this.partCards[i];
      const key = card.dataset.part;
      const cnt = state.inventory[key] || 0;
      const sel = builder.selectedPart === key;
      const cacheKey = `card_${key}`;
      const val = `${cnt}:${sel ? 1 : 0}`;
      if (this.lastHud[cacheKey] !== val) {
        this.lastHud[cacheKey] = val;
        if (this.countEls[key]) this.countEls[key].textContent = String(cnt);
        card.classList.toggle('empty', cnt <= 0);
        card.classList.toggle('selected', sel);
      }
    }
  }

  renderResult(state, saveData) {
    this.stopResultAnim();

    const totalWaves = state.segment ? state.segment.waves.length : 5;
    const hullPct = Math.round((Math.max(0, state.train.hp) / state.train.maxHp) * 100);
    const finalScore = state.score;
    const finalBest = Math.max(saveData.bestScore, finalScore);

    this.resScore.textContent = String(finalScore);
    this.resBest.textContent = String(finalBest);
    this.resKills.textContent = String(state.kills);
    this.resBuilt.textContent = String(state.turretsBuilt);
    this.resWave.textContent = `${Math.min(totalWaves, state.waveIndex + 1)}/${totalWaves}`;
    this.resHull.textContent = `${hullPct}%`;

    const isWin = state.mode === 'segment_clear' || state.mode === 'victory';
    if (this.resultCard) {
      this.resultCard.classList.toggle('result-victory', isWin);
      this.resultCard.classList.toggle('result-defeat', !isWin);
    }

    // 根据局内实际炮台布置给出针对性战术提示
    let tip = '';
    if (state.mode === 'segment_clear') {
      this.resultBadge.textContent = '区段突围成功';
      this.resultTitle.textContent = `${state.segment.shortName} · 通关！`;
      this.resultDesc.textContent = '列车已冲破封锁！车顶炮台将保留至下一铁路区段，并获得应急车体补给。';
      this.btnNextSegment.classList.remove('hidden');
      tip = `战术简报：本段最高连杀 ×${state.maxCombo}，下段敌军速度与装甲将提升，建议同类叠升至 Lv.2+。`;
    } else if (state.mode === 'victory') {
      this.resultBadge.textContent = '全线贯通 · 胜利';
      this.resultTitle.textContent = '废土铁道全线突围！';
      this.resultDesc.textContent = '你指挥装甲列车穿越焦土荒原、幽暗隧道与永冻雪原，粉碎了全部追击军团！';
      this.btnNextSegment.classList.add('hidden');
      tip = `指挥官战绩：最高连杀 ×${state.maxCombo}，累计拼装升级 ${state.turretsBuilt} 次！`;
    } else {
      this.resultBadge.textContent = '护送失败';
      this.resultTitle.textContent = '车体损毁 · 列车停摆';
      this.resultDesc.textContent = '敌军攻破了列车装甲。调整南北两翼炮台布局，利用同类叠升与应急焊修再次突围！';
      this.btnNextSegment.classList.add('hidden');

      const northCnt = state.train.slots.filter((s) => s.side === 'north' && s.turret).length;
      const southCnt = state.train.slots.filter((s) => s.side === 'south' && s.turret).length;
      if (southCnt === 0) {
        tip = '战术提示：下排（南翼）尚未布置炮台，南侧来敌会直接撞击车体！开局优先在南翼补防。';
      } else if (northCnt === 0) {
        tip = '战术提示：上排（北翼）防御空虚，长按炮台可查射界，拖动炮台可随时跨翼换防。';
      } else {
        tip = '战术提示：双击闲置炮台可拆除回收零件，及时把同类零件叠升到 Lv.2/Lv.3 并拖入焊修件。';
      }
    }

    if (this.resultTip) {
      this.resultTip.textContent = tip;
      this.resultTip.classList.toggle('hidden', !tip);
    }

    // 结算得分流畅滚动动效（420ms，重开时自动取消）
    if (finalScore > 0) {
      const startTs = performance.now();
      const duration = 420;
      const step = (now) => {
        const t = Math.min(1, (now - startTs) / duration);
        const eased = 1 - Math.pow(1 - t, 3);
        this.resScore.textContent = String(Math.round(finalScore * eased));
        if (t < 1) {
          this.resultAnimRaf = requestAnimationFrame(step);
        } else {
          this.resultAnimRaf = 0;
        }
      };
      this.resultAnimRaf = requestAnimationFrame(step);
    }
  }
}
