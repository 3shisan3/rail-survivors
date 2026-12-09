// src/ui.js — 开始 / 对局 / 暂停 / 引导 / 结算三态界面与 HUD 实时同步

import { GAME_VERSION } from './config.js';
import { countMountedTurrets } from './train.js';

export class UIController {
  constructor(handlers) {
    this.handlers = handlers;

    this.hudTop = document.getElementById('hudTop');
    this.partsDock = document.getElementById('partsDock');
    this.bannerToast = document.getElementById('bannerToast');

    this.screenStart = document.getElementById('screenStart');
    this.screenRules = document.getElementById('screenRules');
    this.screenPause = document.getElementById('screenPause');
    this.screenResult = document.getElementById('screenResult');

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
    this.resScore = document.getElementById('resScore');
    this.resBest = document.getElementById('resBest');
    this.resKills = document.getElementById('resKills');
    this.resBuilt = document.getElementById('resBuilt');
    this.resWave = document.getElementById('resWave');
    this.resHull = document.getElementById('resHull');
    this.btnNextSegment = document.getElementById('btnNextSegment');

    this.toastTimer = 0;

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

  tickToast(dt) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.bannerToast.classList.add('hidden');
      }
    }
  }

  showRules(visible) {
    this.screenRules.classList.toggle('hidden', !visible);
  }

  syncMode(state, saveData) {
    const m = state.mode;
    const inGame = m === 'playing' || m === 'paused';

    this.hudTop.classList.toggle('hidden', !inGame);
    this.partsDock.classList.toggle('hidden', !inGame);
    this.screenStart.classList.toggle('hidden', m !== 'start');
    this.screenPause.classList.toggle('hidden', m !== 'paused');
    this.screenResult.classList.toggle('hidden', m !== 'gameover' && m !== 'segment_clear' && m !== 'victory');

    this.iconPause.src = m === 'paused' ? './assets/core/icon_play.png' : './assets/core/icon_pause.png';

    this.startBestScore.textContent = String(saveData.bestScore);
    this.startTotalKills.textContent = String(saveData.totalKills);
    this.bestScoreEl.textContent = String(Math.max(saveData.bestScore, state.score));

    if (m === 'gameover' || m === 'segment_clear' || m === 'victory') {
      this.renderResult(state, saveData);
    }
  }

  syncHUD(state, builder, saveData) {
    const hp = Math.max(0, Math.ceil(state.train.hp));
    const maxHp = state.train.maxHp;
    const pct = Math.max(0, Math.min(100, (hp / maxHp) * 100));

    this.hudHullText.textContent = `${hp} / ${maxHp}`;
    this.hudHullFill.style.width = `${pct.toFixed(1)}%`;

    if (state.segment) {
      const totalWaves = state.segment.waves.length;
      const curWave = Math.min(totalWaves, state.waveIndex + 1);
      this.hudSegmentName.textContent = state.segment.shortName;
      this.hudWaveText.textContent = `第 ${curWave} / ${totalWaves} 波`;

      const segProg = Math.min(
        100,
        ((state.waveIndex + Math.min(1, state.waveElapsed / state.currentWaveDuration)) / totalWaves) * 100
      );
      this.hudProgressFill.style.width = `${segProg.toFixed(1)}%`;
    }

    this.scoreEl.textContent = String(state.score);
    this.bestScoreEl.textContent = String(Math.max(saveData.bestScore, state.score));
    this.hudTurretCount.textContent = `${countMountedTurrets(state.train)}/${state.train.slots.length}`;

    for (const card of this.partCards) {
      const key = card.dataset.part;
      const cnt = state.inventory[key] || 0;
      if (this.countEls[key]) this.countEls[key].textContent = String(cnt);
      card.classList.toggle('empty', cnt <= 0);
      card.classList.toggle('selected', builder.selectedPart === key);
    }
  }

  renderResult(state, saveData) {
    const totalWaves = state.segment ? state.segment.waves.length : 5;
    const hullPct = Math.round((Math.max(0, state.train.hp) / state.train.maxHp) * 100);
    this.resScore.textContent = String(state.score);
    this.resBest.textContent = String(Math.max(saveData.bestScore, state.score));
    this.resKills.textContent = String(state.kills);
    this.resBuilt.textContent = String(state.turretsBuilt);
    this.resWave.textContent = `${Math.min(totalWaves, state.waveIndex + 1)}/${totalWaves}`;
    this.resHull.textContent = `${hullPct}%`;

    if (state.mode === 'segment_clear') {
      this.resultBadge.textContent = '区段突围成功';
      this.resultTitle.textContent = `${state.segment.shortName} · 通关！`;
      this.resultDesc.textContent = '列车已冲破封锁！车顶炮台将保留至下一铁路区段，并获得应急车体补给。';
      this.btnNextSegment.classList.remove('hidden');
    } else if (state.mode === 'victory') {
      this.resultBadge.textContent = '全线贯通 · 胜利';
      this.resultTitle.textContent = '废土铁道全线突围！';
      this.resultDesc.textContent = '你指挥装甲列车穿越焦土荒原、幽暗隧道与永冻雪原，粉碎了全部追击军团！';
      this.btnNextSegment.classList.add('hidden');
    } else {
      this.resultBadge.textContent = '护送失败';
      this.resultTitle.textContent = '车体损毁 · 列车停摆';
      this.resultDesc.textContent = '敌军攻破了列车装甲。调整南北两翼炮台布局，利用同类叠升与应急焊修再次突围！';
      this.btnNextSegment.classList.add('hidden');
    }
  }
}
