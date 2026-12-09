// src/assets.js — 分包懒加载资源管理器（core / segment1 / segment2 / segment3 / audio）

const IMAGE_PACKS = {
  core: {
    train_engine: './assets/core/train_engine.png',
    train_car_mid: './assets/core/train_car_mid.png',
    train_car_rear: './assets/core/train_car_rear.png',
    turret_rapid: './assets/core/turret_rapid.png',
    turret_scatter: './assets/core/turret_scatter.png',
    turret_aoe: './assets/core/turret_aoe.png',
    turret_base: './assets/core/turret_base.png',
    slot_empty: './assets/core/slot_empty.png',
    slot_hover: './assets/core/slot_hover.png',
    deck_steel: './assets/core/deck_steel.png',
    part_rapid: './assets/core/part_rapid.png',
    part_scatter: './assets/core/part_scatter.png',
    part_aoe: './assets/core/part_aoe.png',
    part_repair: './assets/core/part_repair.png',
    rail_h: './assets/core/rail_h.png',
    rail_h_metal: './assets/core/rail_h_metal.png',
    icon_warning: './assets/core/icon_warning.png',
  },
  segment1: {
    ground_a: './assets/segment1/ground_a.png',
    ground_b: './assets/segment1/ground_b.png',
    rock_1: './assets/segment1/rock_1.png',
    rock_2: './assets/segment1/rock_2.png',
    rock_3: './assets/segment1/rock_3.png',
    bush_1: './assets/segment1/bush_1.png',
    enemy_rammer_1: './assets/segment1/enemy_rammer_1.png',
    enemy_rammer_2: './assets/segment1/enemy_rammer_2.png',
    enemy_grunt_1: './assets/segment1/enemy_grunt_1.png',
    enemy_grunt_2: './assets/segment1/enemy_grunt_2.png',
    enemy_ranged_1: './assets/segment1/enemy_ranged_1.png',
    enemy_ranged_2: './assets/segment1/enemy_ranged_2.png',
    enemy_ranged_bot_1: './assets/segment1/enemy_ranged_bot_1.png',
    enemy_ranged_bot_2: './assets/segment1/enemy_ranged_bot_2.png',
    enemy_flyer_1: './assets/segment1/enemy_flyer_1.png',
    enemy_flyer_2: './assets/segment1/enemy_flyer_2.png',
    enemy_flyer_3: './assets/segment1/enemy_flyer_3.png',
    enemy_jet: './assets/segment1/enemy_jet.png',
    enemy_boss_1: './assets/segment1/enemy_boss_1.png',
  },
  segment2: {
    ground_a: './assets/segment2/ground_a.png',
    ground_b: './assets/segment2/ground_b.png',
    rock_1: './assets/segment2/rock_1.png',
    rock_2: './assets/segment2/rock_2.png',
    enemy_spider: './assets/segment2/enemy_spider.png',
    enemy_bat: './assets/segment2/enemy_bat.png',
    enemy_ghost: './assets/segment2/enemy_ghost.png',
    enemy_boss_2: './assets/segment2/enemy_boss_2.png',
  },
  segment3: {
    ground_a: './assets/segment3/ground_a.png',
    ground_b: './assets/segment3/ground_b.png',
    rock_1: './assets/segment3/rock_1.png',
    rock_2: './assets/segment3/rock_2.png',
    enemy_crawler_1: './assets/segment3/enemy_crawler_1.png',
    enemy_crawler_2: './assets/segment3/enemy_crawler_2.png',
    enemy_frost_truck: './assets/segment3/enemy_frost_truck.png',
    enemy_frost_gunner: './assets/segment3/enemy_frost_gunner.png',
    enemy_boss_3: './assets/segment3/enemy_boss_3.png',
  },
};

export const AUDIO_PACK = {
  shoot_rapid: './assets/audio/shoot_rapid.wav',
  shoot_scatter: './assets/audio/shoot_scatter.wav',
  shoot_aoe: './assets/audio/shoot_aoe.wav',
  enemy_shoot: './assets/audio/enemy_shoot.wav',
  hit: './assets/audio/hit.wav',
  explode_small: './assets/audio/explode_small.wav',
  explode_big: './assets/audio/explode_big.wav',
  hull_hit: './assets/audio/hull_hit.wav',
  pickup: './assets/audio/pickup.wav',
  upgrade: './assets/audio/upgrade.wav',
  alarm: './assets/audio/alarm.wav',
  gameover: './assets/audio/gameover.wav',
  reload: './assets/audio/reload.wav',
  build_clunk: './assets/audio/build_clunk.ogg',
  drag_pick: './assets/audio/drag_pick.ogg',
  drop_part: './assets/audio/drop_part.ogg',
  ui_click: './assets/audio/ui_click.ogg',
  ui_confirm: './assets/audio/ui_confirm.ogg',
  ui_error: './assets/audio/ui_error.ogg',
  ui_pause: './assets/audio/ui_pause.ogg',
};

class AssetManager {
  constructor() {
    this.images = new Map();
    this.loadedPacks = new Set();
    this.loadingPromises = new Map();
  }

  loadImage(key, url) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        this.images.set(key, img);
        resolve(img);
      };
      img.onerror = () => {
        // 不抛未捕获异常，保证降级安全
        resolve(null);
      };
      img.src = url;
    });
  }

  loadPack(packName) {
    if (this.loadedPacks.has(packName)) {
      return Promise.resolve();
    }
    if (this.loadingPromises.has(packName)) {
      return this.loadingPromises.get(packName);
    }
    const manifest = IMAGE_PACKS[packName];
    if (!manifest) return Promise.resolve();

    const tasks = Object.entries(manifest).map(([name, url]) =>
      this.loadImage(`${packName}:${name}`, url)
    );
    const p = Promise.all(tasks).then(() => {
      this.loadedPacks.add(packName);
      this.loadingPromises.delete(packName);
    });
    this.loadingPromises.set(packName, p);
    return p;
  }

  get(key) {
    return this.images.get(key) || null;
  }

  isPackLoaded(packName) {
    return this.loadedPacks.has(packName);
  }
}

export const assets = new AssetManager();
