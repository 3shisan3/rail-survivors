// src/levels.js — 3 个废土铁路区段（荒原 / 隧道 / 雪原），每段 ≥5 波含段末首领战

export const SEGMENTS = [
  {
    id: 'wasteland',
    index: 0,
    pack: 'segment1',
    name: '焦土荒原',
    shortName: '第1段 · 焦土荒原',
    desc: '赤色沙砾与锈蚀铁轨，荒原掠夺者从南北两翼夹击列车。',
    trainSpeed: 155,
    railSprite: 'core:rail_h',
    groundTiles: ['segment1:ground_a', 'segment1:ground_b'],
    propSprites: ['segment1:rock_1', 'segment1:rock_2', 'segment1:rock_3', 'segment1:bush_1'],
    bgFallback: '#8c4e32',
    vignette: 'rgba(42, 18, 8, 0.25)',
    headlight: false,
    snowWeather: false,
    hpScale: 1.0,
    waves: [
      {
        label: '北翼先锋来袭',
        flanks: ['north'],
        duration: 14,
        interval: 1.55,
        pool: [
          { type: 'wasteland_grunt', weight: 6 },
          { type: 'raider_rammer', weight: 4 },
        ],
      },
      {
        label: '双翼夹击！注意下排炮位',
        flanks: ['north', 'south'],
        duration: 16,
        interval: 1.35,
        pool: [
          { type: 'raider_rammer', weight: 5 },
          { type: 'wasteland_grunt', weight: 4 },
          { type: 'wing_drone', weight: 3 },
        ],
      },
      {
        label: '远程炮车与无人机群逼近',
        flanks: ['south', 'north'],
        duration: 18,
        interval: 1.25,
        pool: [
          { type: 'artillery_tank', weight: 4 },
          { type: 'rocket_bot', weight: 4 },
          { type: 'wing_drone', weight: 5 },
        ],
      },
      {
        label: '全翼狂潮：赤红掠袭机加入',
        flanks: ['north', 'south'],
        duration: 20,
        interval: 1.08,
        pool: [
          { type: 'raider_rammer', weight: 4 },
          { type: 'artillery_tank', weight: 3 },
          { type: 'wing_drone', weight: 4 },
          { type: 'raider_jet', weight: 3 },
        ],
      },
      {
        label: '首领警告：焦土钢铁巨兽！',
        flanks: ['south', 'north'],
        duration: 22,
        interval: 1.5,
        boss: 'boss_wasteland',
        bossFlank: 'south',
        pool: [
          { type: 'wasteland_grunt', weight: 4 },
          { type: 'rocket_bot', weight: 3 },
          { type: 'wing_drone', weight: 3 },
        ],
      },
    ],
  },
  {
    id: 'tunnel',
    index: 1,
    pack: 'segment2',
    name: '幽暗隧道',
    shortName: '第2段 · 幽暗隧道',
    desc: '高速穿行地下矿道，视野收缩，毒蛛与暗影翼蝠成群突袭。',
    trainSpeed: 195,
    railSprite: 'core:rail_h_metal',
    groundTiles: ['segment2:ground_a', 'segment2:ground_b'],
    propSprites: ['segment2:rock_1', 'segment2:rock_2'],
    bgFallback: '#2c313c',
    vignette: 'rgba(6, 10, 18, 0.52)',
    headlight: true,
    snowWeather: false,
    hpScale: 1.25,
    waves: [
      {
        label: '隧道毒蛛从南壁涌出',
        flanks: ['south', 'north'],
        duration: 14,
        interval: 1.25,
        pool: [
          { type: 'tunnel_spider', weight: 6 },
          { type: 'cave_bat', weight: 4 },
        ],
      },
      {
        label: '翼蝠群俯冲 + 幽能远程狙击',
        flanks: ['north', 'south'],
        duration: 16,
        interval: 1.12,
        pool: [
          { type: 'cave_bat', weight: 5 },
          { type: 'tunnel_specter', weight: 4 },
          { type: 'tunnel_spider', weight: 3 },
        ],
      },
      {
        label: '矿道两侧重火力封锁',
        flanks: ['north', 'south'],
        duration: 18,
        interval: 1.0,
        pool: [
          { type: 'tunnel_specter', weight: 5 },
          { type: 'tunnel_spider', weight: 5 },
          { type: 'cave_bat', weight: 4 },
        ],
      },
      {
        label: '极速突围：高密度混编敌潮',
        flanks: ['south', 'north'],
        duration: 20,
        interval: 0.92,
        pool: [
          { type: 'tunnel_spider', weight: 5 },
          { type: 'cave_bat', weight: 5 },
          { type: 'tunnel_specter', weight: 4 },
        ],
      },
      {
        label: '首领警告：剧毒掘进重坦！',
        flanks: ['north', 'south'],
        duration: 22,
        interval: 1.35,
        boss: 'boss_tunnel',
        bossFlank: 'north',
        pool: [
          { type: 'tunnel_spider', weight: 4 },
          { type: 'cave_bat', weight: 4 },
          { type: 'tunnel_specter', weight: 3 },
        ],
      },
    ],
  },
  {
    id: 'tundra',
    index: 2,
    pack: 'segment3',
    name: '永冻雪原',
    shortName: '第3段 · 永冻雪原',
    desc: '风雪呼啸的极寒铁道，冰甲重装车队与极寒狙击手发起总攻。',
    trainSpeed: 178,
    railSprite: 'core:rail_h_metal',
    groundTiles: ['segment3:ground_a', 'segment3:ground_b'],
    propSprites: ['segment3:rock_1', 'segment3:rock_2'],
    bgFallback: '#88b4c4',
    vignette: 'rgba(12, 32, 52, 0.28)',
    headlight: true,
    snowWeather: true,
    hpScale: 1.48,
    waves: [
      {
        label: '冰甲爬行机群破雪袭来',
        flanks: ['north', 'south'],
        duration: 15,
        interval: 1.2,
        pool: [
          { type: 'frost_crawler', weight: 6 },
          { type: 'frost_gunner', weight: 3 },
        ],
      },
      {
        label: '雪原突击车高速撞击！',
        flanks: ['south', 'north'],
        duration: 17,
        interval: 1.08,
        pool: [
          { type: 'frost_truck', weight: 5 },
          { type: 'frost_crawler', weight: 4 },
          { type: 'frost_gunner', weight: 4 },
        ],
      },
      {
        label: '暴风雪火力网：远近协同',
        flanks: ['north', 'south'],
        duration: 19,
        interval: 0.96,
        pool: [
          { type: 'frost_gunner', weight: 5 },
          { type: 'frost_truck', weight: 4 },
          { type: 'frost_crawler', weight: 4 },
        ],
      },
      {
        label: '终极冲锋前夜：全军压上',
        flanks: ['north', 'south'],
        duration: 20,
        interval: 0.88,
        pool: [
          { type: 'frost_truck', weight: 5 },
          { type: 'frost_gunner', weight: 5 },
          { type: 'frost_crawler', weight: 4 },
        ],
      },
      {
        label: '终极首领：永冻无畏主战车！',
        flanks: ['south', 'north'],
        duration: 24,
        interval: 1.25,
        boss: 'boss_snow',
        bossFlank: 'south',
        pool: [
          { type: 'frost_crawler', weight: 4 },
          { type: 'frost_gunner', weight: 4 },
          { type: 'frost_truck', weight: 3 },
        ],
      },
    ],
  },
];

export function pickWeightedEnemy(pool) {
  let sum = 0;
  for (const item of pool) sum += item.weight;
  let r = Math.random() * sum;
  for (const item of pool) {
    r -= item.weight;
    if (r <= 0) return item.type;
  }
  return pool[0].type;
}
