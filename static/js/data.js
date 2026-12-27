'use strict';
/* Elven Legacy: Rift Awakening — статические игровые данные (v3 Xaos Edition) */

const BASE_ENERGY = 100;
const ENERGY_PER_ACC_LVL = 2;
const ENERGY_FULL_REGEN_SEC = 7200;
const CAMPAIGN_ENERGY_COST = 10;
const HUNT_ENERGY_COST = 10;

const ELEMENTS = {
  common:   { id: 'common',   name: 'Базовый',  emoji: '🌳', color: '#10b981', mult: 1.0,  strongVs: null,       passive: 'Регенерация леса: +5% HP каждый ход',        fx: { regen: 0.05 } },
  frost:    { id: 'frost',    name: 'Ледяной',  emoji: '❄️', color: '#38bdf8', mult: 1.25, strongVs: 'infernal', passive: 'Мороз: урон −20%, Стойкость +12%',          fx: { dmgReduce: 0.2, resilience: 0.12 } },
  infernal: { id: 'infernal', name: 'Огненный', emoji: '🔥', color: '#f97316', mult: 1.3,  strongVs: 'frost',    passive: 'Пламя: +25% критического урона',             fx: { critDmg: 0.25 } },
  ancient:  { id: 'ancient',  name: 'Древний',  emoji: '☀️', color: '#eab308', mult: 1.35, strongVs: 'void',     passive: 'Свет: лечит раненого союзника при атаке',    fx: { allyHeal: 0.3 } },
  void:     { id: 'void',     name: 'Теневой',  emoji: '🔮', color: '#a855f7', mult: 1.45, strongVs: 'ancient',  passive: 'Бездна: вампиризм 25% от нанесённого урона', fx: { lifesteal: 0.25 } }
};
const ELEMENT_ORDER = ['common', 'frost', 'infernal', 'ancient', 'void'];
const AWAKEN_ORDER = ['frost', 'infernal', 'ancient', 'void'];

const UNITS = [
  { id: 'arc_t1', cls: 'archers', tier: 1, reqChapter: 0,  name: 'Лесной разведчик',       file: 'archers_t1_forest_scout',      hp: 90,   atk: 24,  gold: 50,   cCost: 1 },
  { id: 'arc_t2', cls: 'archers', tier: 2, reqChapter: 1,  name: 'Лесной лучник',          file: 'archers_t2_sylvan_bowman',     hp: 130,  atk: 36,  gold: 120,  cCost: 1 },
  { id: 'arc_t3', cls: 'archers', tier: 3, reqChapter: 4,  name: 'Теневой ассасин',        file: 'archers_t3_shadow_assassin',   hp: 175,  atk: 55,  gold: 260,  cCost: 2 },
  { id: 'arc_t4', cls: 'archers', tier: 4, reqChapter: 7,  name: 'Следопыт ветра',         file: 'archers_t4_wind_ranger',       hp: 240,  atk: 78,  gold: 500,  cCost: 2 },
  { id: 'arc_t5', cls: 'archers', tier: 5, reqChapter: 11, name: 'Лунный стрелок',         file: 'archers_t5_moon_marksman',     hp: 330,  atk: 110, gold: 950,  cCost: 3 },
  { id: 'arc_t6', cls: 'archers', tier: 6, reqChapter: 15, name: 'Снайпер звёзд',          file: 'archers_t6_starlight_sniper',  hp: 450,  atk: 155, gold: 1800, cCost: 4 },
  { id: 'arc_t7', cls: 'archers', tier: 7, reqChapter: 19, name: 'Владыка Вечной Охоты',   file: 'archers_t7_eternal_hunt_lord', hp: 650,  atk: 230, gold: 3500, cCost: 5 },
  { id: 'ent_t1', cls: 'ents',    tier: 1, reqChapter: 0,  name: 'Лесной росток',          file: 'ents_t1_forest_sprout',        hp: 160,  atk: 14,  gold: 60,   cCost: 1 },
  { id: 'ent_t2', cls: 'ents',    tier: 2, reqChapter: 2,  name: 'Шипастый страж',         file: 'ents_t2_thorn_guardian',       hp: 240,  atk: 22,  gold: 140,  cCost: 1 },
  { id: 'ent_t3', cls: 'ents',    tier: 3, reqChapter: 5,  name: 'Мшистый голем',          file: 'ents_t3_moss_golem',           hp: 360,  atk: 32,  gold: 300,  cCost: 2 },
  { id: 'ent_t4', cls: 'ents',    tier: 4, reqChapter: 9,  name: 'Лозовый охотник',        file: 'ents_t4_vine_stalker',         hp: 510,  atk: 48,  gold: 600,  cCost: 2 },
  { id: 'ent_t5', cls: 'ents',    tier: 5, reqChapter: 13, name: 'Древний дуб',            file: 'ents_t5_ancient_oak',          hp: 750,  atk: 68,  gold: 1100, cCost: 3 },
  { id: 'ent_t6', cls: 'ents',    tier: 6, reqChapter: 17, name: 'Хранитель рощи',         file: 'ents_t6_grove_keeper',         hp: 1080, atk: 95,  gold: 2100, cCost: 4 },
  { id: 'ent_t7', cls: 'ents',    tier: 7, reqChapter: 20, name: 'Владыка Мирового Древа', file: 'ents_t7_worldtree_avatar',     hp: 1600, atk: 140, gold: 4000, cCost: 5 }
];
UNITS.forEach(u => { u.armor = u.cls === 'archers' ? 3 + u.tier * 3 : 8 + u.tier * 6; });

const CLASSES = {
  archers: { name: 'Лучники', icon: 'resources/bow_elven.webp',    building: 'Древо Лучников' },
  ents:    { name: 'Энты',    icon: 'resources/treant_wood.webp',  building: 'Роща Энтов' }
};

const TALENT_TIERS = [5, 15, 25];
const TALENTS = {
  archers: {
    5:  [ { id: 'a5a',  name: 'Меткий глаз',          desc: '+50% крит. урона',                       fx: { critDmg: 0.5 } },
          { id: 'a5b',  name: 'Двойной выстрел',      desc: '20% шанс выстрелить дважды',             fx: { doubleShot: 0.2 } } ],
    15: [ { id: 'a15a', name: 'Пробитие брони',       desc: 'Игнорирует 40% брони цели',              fx: { armorPen: 0.4 } },
          { id: 'a15b', name: 'Охотничий азарт',      desc: '+20% к атаке',                           fx: { atkPct: 0.2 } } ],
    25: [ { id: 'a25a', name: 'Смертельная точность', desc: '+20% шанс крита и +30% крит. урона',     fx: { critChance: 0.2, critDmg: 0.3 } },
          { id: 'a25b', name: 'Град стрел',           desc: '+25% шанс двойного выстрела',            fx: { doubleShot: 0.25 } } ]
  },
  ents: {
    5:  [ { id: 'e5a',  name: 'Шипастая кора',        desc: 'Отражает 25% полученного урона',         fx: { thorns: 0.25 } },
          { id: 'e5b',  name: 'Крепкая кора',         desc: 'Входящий урон −15%',                     fx: { dmgReduce: 0.15 } } ],
    15: [ { id: 'e15a', name: 'Аура исцеления',       desc: 'Каждый ход лечит союзников на 4% их HP', fx: { healAura: 0.04 } },
          { id: 'e15b', name: 'Живучесть',            desc: '+25% к здоровью',                        fx: { hpPct: 0.25 } } ],
    25: [ { id: 'e25a', name: 'Терновый панцирь',     desc: 'Отражение урона +35%',                   fx: { thorns: 0.35 } },
          { id: 'e25b', name: 'Корни мира',           desc: 'Входящий урон −20%, аура исцеления +3%', fx: { dmgReduce: 0.2, healAura: 0.03 } } ]
  }
};

const MAX_LEVEL = 300;
const CARD_RARITIES = {
  1: { rank: 1, id: 'common',    name: 'Обычная',     short: 'Обычн.',  color: '#22c55e', mult: 1.00, bonusPct: 0,   maxLvl: 50,  starCosts: [2, 3, 4, 5, 6],      breakIngots: 5,   breakGold: 2500 },
  2: { rank: 2, id: 'uncommon',  name: 'Необычная',   short: 'Необыч.', color: '#10b981', mult: 1.18, bonusPct: 18,  maxLvl: 100, starCosts: [3, 5, 7, 9, 11],     breakIngots: 15,  breakGold: 8000 },
  3: { rank: 3, id: 'rare',      name: 'Редкая',      short: 'Редк.',   color: '#38bdf8', mult: 1.40, bonusPct: 40,  maxLvl: 150, starCosts: [5, 8, 11, 14, 17],   breakIngots: 40,  breakGold: 25000 },
  4: { rank: 4, id: 'epic',      name: 'Эпическая',   short: 'Эпич.',   color: '#c084fc', mult: 1.75, bonusPct: 75,  maxLvl: 200, starCosts: [8, 12, 16, 20, 24],  breakIngots: 100, breakGold: 75000 },
  5: { rank: 5, id: 'legendary', name: 'Легендарная', short: 'Легенд.', color: '#facc15', mult: 2.25, bonusPct: 125, maxLvl: 250, starCosts: [12, 18, 24, 30, 36], breakIngots: 250, breakGold: 200000 },
  6: { rank: 6, id: 'mythic',    name: 'Мифическая',  short: 'Миф.',    color: '#fb7185', mult: 3.00, bonusPct: 200, maxLvl: 300, starCosts: [15, 22, 30, 38, 45], breakIngots: 0,   breakGold: 0 }
};
const MAX_RANK = 6;
const MAX_STARS = 5;
const MAX_POLISH = 15;
const MAX_CRIT_TRAINING = 150;
const ARENA_UNLOCK_LVL = 10;
const RIFTS_UNLOCK_LVL = 8;
const SQUAD_SLOT_REQS = [1, 1, 1, 10, 20, 35, 50, 70, 85, 100];

const LEAGUES = [
  { name: 'Бронза',  icon: 'battle/medal_bronze.webp', min: 0,    color: '#cd7f32' },
  { name: 'Серебро', icon: 'battle/medal_silver.webp', min: 300,  color: '#cbd5e1' },
  { name: 'Золото',  icon: 'battle/medal_gold.webp',   min: 700,  color: '#fbbf24' },
  { name: 'Мастер',  icon: 'battle/champion_cup.webp', min: 1200, color: '#c084fc' }
];

/* Поход Лорда 1 на 1: 20 последовательных глав по 3 этапа (60 этапов), босс в финале каждой главы */
const CAMPAIGN_CHAPTER_DEFS = [
  { name: 'Волчья Тропа',        el: 'common',   m1: 'Молодой Серый Волк',   m2: 'Матёрый Чёрный Варг',   boss: 'Лесной Волк-вожак',        arts: ['ents_t1_forest_sprout', 'ents_t2_thorn_guardian', 'ents_t4_vine_stalker'] },
  { name: 'Терновый Овраг',      el: 'common',   m1: 'Шипастый Ползун',      m2: 'Дикий Древолаз',        boss: 'Старейшина Терновника',    arts: ['ents_t1_forest_sprout', 'ents_t2_thorn_guardian', 'ents_t2_thorn_guardian'] },
  { name: 'Туманная Застава',    el: 'frost',    m1: 'Лазутчик Изгоев',      m2: 'Охотник Тумана',        boss: 'Капитан Браконьеров',      arts: ['archers_t1_forest_scout', 'archers_t2_sylvan_bowman', 'archers_t3_shadow_assassin'] },
  { name: 'Сумеречные Кроны',    el: 'void',     m1: 'Ночной Сталкер',       m2: 'Клинок Теней',          boss: 'Мастер Ночных Ассасинов',  arts: ['archers_t2_sylvan_bowman', 'archers_t3_shadow_assassin', 'archers_t3_shadow_assassin'] },
  { name: 'Каменное Ущелье',     el: 'ancient',  m1: 'Горный Тролль',        m2: 'Скальный Крушитель',    boss: 'Каменный Огр',             arts: ['ents_t2_thorn_guardian', 'ents_t3_moss_golem', 'ents_t3_moss_golem'] },
  { name: 'Забытые Курганы',     el: 'void',     m1: 'Могильный Упырь',      m2: 'Страж Кургана',         boss: 'Повелитель Курганов',      arts: ['ents_t2_thorn_guardian', 'ents_t4_vine_stalker', 'ents_t5_ancient_oak'] },
  { name: 'Ветреное Плато',      el: 'common',   m1: 'Степной Налётчик',     m2: 'Арбалетчик Бури',       boss: 'Вождь Ветрокрылых',        arts: ['archers_t3_shadow_assassin', 'archers_t4_wind_ranger', 'archers_t4_wind_ranger'] },
  { name: 'Склепы Забвения',     el: 'void',     m1: 'Костяной Ловчий',      m2: 'Рыцарь Чёрного Мора',   boss: 'Тёмный Некромант',         arts: ['archers_t3_shadow_assassin', 'archers_t4_wind_ranger', 'archers_t5_moon_marksman'] },
  { name: 'Ядовитые Болота',     el: 'common',   m1: 'Болотная Тварь',       m2: 'Лозовый Душитель',      boss: 'Хозяин Гнилой Топи',       arts: ['ents_t3_moss_golem', 'ents_t4_vine_stalker', 'ents_t4_vine_stalker'] },
  { name: 'Хрустальный Грот',    el: 'frost',    m1: 'Осколочный Страж',     m2: 'Голем Инея',            boss: 'Кристальный Колосс',       arts: ['ents_t3_moss_golem', 'ents_t3_moss_golem', 'ents_t5_ancient_oak'] },
  { name: 'Лунное Святилище',    el: 'ancient',  m1: 'Падший Часовой',       m2: 'Стрелок Затмения',      boss: 'Охотница Кровавой Луны',   arts: ['archers_t4_wind_ranger', 'archers_t5_moon_marksman', 'archers_t5_moon_marksman'] },
  { name: 'Морозный Пик',        el: 'frost',    m1: 'Ледяной Фантом',       m2: 'Страж Вечной Вьюги',    boss: 'Ледяной Вирм',             arts: ['ents_t4_vine_stalker', 'ents_t5_ancient_oak', 'ents_t6_grove_keeper'] },
  { name: 'Вековая Роща',        el: 'common',   m1: 'Одичавший Энт',        m2: 'Страж Корней',          boss: 'Осквернённый Патриарх',    arts: ['ents_t4_vine_stalker', 'ents_t5_ancient_oak', 'ents_t5_ancient_oak'] },
  { name: 'Пылающий Разлом',     el: 'infernal', m1: 'Гончая Пепла',         m2: 'Огненный Разоритель',   boss: 'Вестник Магмы',            arts: ['ents_t2_thorn_guardian', 'ents_t3_moss_golem', 'ents_t6_grove_keeper'] },
  { name: 'Звёздный Мост',       el: 'ancient',  m1: 'Страж Небосвода',      m2: 'Клинок Звёзд',          boss: 'Архонт Падающей Звезды',   arts: ['archers_t5_moon_marksman', 'archers_t6_starlight_sniper', 'archers_t6_starlight_sniper'] },
  { name: 'Пепельная Цитадель',  el: 'infernal', m1: 'Пламенный Палач',      m2: 'Гвардеец Игниса',       boss: 'Инфернальный Демон-Лорд',  arts: ['archers_t5_moon_marksman', 'archers_t6_starlight_sniper', 'archers_t7_eternal_hunt_lord'] },
  { name: 'Изумрудный Алтарь',   el: 'ancient',  m1: 'Золотой Дозорный',     m2: 'Хранитель Сфер',        boss: 'Верховный Друид Зари',     arts: ['ents_t5_ancient_oak', 'ents_t6_grove_keeper', 'ents_t6_grove_keeper'] },
  { name: 'Чертоги Затмения',    el: 'void',     m1: 'Тень Пустоты',         m2: 'Ловчий Разлома',        boss: 'Князь Сумеречного Двора',  arts: ['archers_t6_starlight_sniper', 'archers_t7_eternal_hunt_lord', 'archers_t7_eternal_hunt_lord'] },
  { name: 'Трон Вечной Охоты',   el: 'infernal', m1: 'Чемпион Охоты',        m2: 'Королевский Стрелок',   boss: 'Падший Король Охоты',      arts: ['archers_t6_starlight_sniper', 'archers_t7_eternal_hunt_lord', 'archers_t7_eternal_hunt_lord'] },
  { name: 'Сердце Мирового Древа', el: 'void',   m1: 'Пожиратель Корней',    m2: 'Вестник Конца Времён',  boss: 'Архилич Бездны',           arts: ['ents_t6_grove_keeper', 'ents_t7_worldtree_avatar', 'ents_t7_worldtree_avatar'] }
];

const STAGES_PER_CHAPTER = 11;
const STAGE_ELEMENTS = ['common', 'frost', 'infernal', 'ancient', 'void'];
const CAMPAIGN_CHAPTERS = CAMPAIGN_CHAPTER_DEFS.map((d, ch) => {
  /* Плавная кривая роста статов врагов с 1 по 20 главу (11 этапов: 5 обычных + 5 Элита + Босс) */
  const mult = Math.pow(1.22, ch);
  const baseHp = Math.round((250 + ch * 105) * mult);
  const baseAtk = Math.round((30 + ch * 11) * Math.pow(1.19, ch));
  const baseArm = Math.round(9 + ch * 8.5);
  const unlockUnit = UNITS.find(u => u.reqChapter === ch + 1) || null;
  const totalStageCount = CAMPAIGN_CHAPTER_DEFS.length * STAGES_PER_CHAPTER;
  const foes = [];
  for (let s = 0; s < STAGES_PER_CHAPTER; s++) {
    const isBoss = s === STAGES_PER_CHAPTER - 1;
    const isElite = !isBoss && s >= 5;
    const stepScale = 1 + (s % 5) * 0.05 + (isElite ? 0.08 : 0) + (isBoss ? 0.12 : 0);
    const eliteMult = isElite ? 1.30 : 1;
    const el = isBoss ? (d.el || STAGE_ELEMENTS[ch % 5]) : STAGE_ELEMENTS[s % 5];
    const progress = (ch * STAGES_PER_CHAPTER + s) / (totalStageCount - 1);
    const foeTier = Math.min(7, 1 + Math.floor(progress * 6.5));
    const foeRank = Math.min(6, 1 + Math.floor(progress * 5.5) + (isElite ? 1 : 0));
    const clampedRank = Math.min(6, foeRank);
    const cls = (s + ch) % 2 === 0 ? 'ents' : 'archers';
    const unitPool = UNITS.filter(u => u.cls === cls && u.tier === foeTier);
    const art = unitPool.length ? unitPool[0].file : d.arts[s < 5 ? 0 : (s < 10 ? 1 : 2)];
    const fName = isBoss ? d.boss : `${s < 5 ? d.m1 : d.m2} (${s + 1})`;
    foes.push({
      name: fName,
      file: art,
      cls,
      el,
      tier: foeTier,
      rank: clampedRank,
      hp: Math.round(baseHp * stepScale * eliteMult * (isBoss ? 2.7 : 1)),
      atk: Math.round(baseAtk * stepScale * eliteMult * (isBoss ? 1.45 : 1)),
      armor: Math.round((baseArm + s + (isBoss ? 10 : 0)) * (isElite ? 1.25 : 1)),
      elite: isElite,
      boss: isBoss
    });
  }
  const chestType = ch < 6
    ? { name: 'Походный ящик', icon: 'resources/chest_common.webp', color: '#22c55e' }
    : (ch < 14
        ? { name: 'Королевский ящик', icon: 'resources/chest_silver.webp', color: '#38bdf8' }
        : (ch < 18
            ? { name: 'Древний ящик', icon: 'resources/chest_gold.webp', color: '#facc15' }
            : { name: 'Мифический ящик', icon: 'resources/chest_mythic.webp', color: '#fb7185' }));
  return {
    num: ch + 1,
    name: d.name,
    ingots: 3 + Math.floor(ch / 2),
    chestType,
    unlockUnitId: unlockUnit ? unlockUnit.id : null,
    foes
  };
});
const TOTAL_STAGES = CAMPAIGN_CHAPTERS.length * STAGES_PER_CHAPTER;

/* Охотничьи угодья (15 локаций 5 на 5 + Блиц) */
const HUNT_LOCATIONS = [
  { id: 'edge',          icon: 'locations/loc_forest.webp',        name: 'Опушка леса',        reqLvl: 1,  recPower: 600,   tierRange: [1, 1], els: ['common'],                   gold: [120, 170],   xp: 35,  cardXp: 35,  scrolls: [1, 2],  ore: [1, 2],  wood: [18, 28],   ingotChance: 0.08, maxDupTier: 2 },
  { id: 'wolves',        icon: 'locations/loc_wolf_den.webp',      name: 'Волчье логово',      reqLvl: 2,  recPower: 1100,  tierRange: [1, 2], els: ['common', 'frost'],          gold: [190, 260],   xp: 48,  cardXp: 50,  scrolls: [1, 3],  ore: [2, 3],  wood: [26, 40],   ingotChance: 0.10, maxDupTier: 2 },
  { id: 'swamp',         icon: 'locations/loc_swamp.webp',         name: 'Проклятые топи',     reqLvl: 3,  recPower: 1800,  tierRange: [2, 2], els: ['common', 'void'],           gold: [270, 360],   xp: 62,  cardXp: 65,  scrolls: [2, 3],  ore: [2, 4],  wood: [36, 54],   ingotChance: 0.12, maxDupTier: 2 },
  { id: 'bandits',       icon: 'locations/loc_bandits.webp',       name: 'Лагерь разбойников', reqLvl: 4,  recPower: 2600,  tierRange: [2, 3], els: ['common', 'infernal'],       gold: [360, 480],   xp: 78,  cardXp: 82,  scrolls: [2, 4],  ore: [3, 5],  wood: [48, 70],   ingotChance: 0.14, maxDupTier: 2 },
  { id: 'spider_cave',   icon: 'locations/loc_spider_cave.webp',   name: 'Паучья пещера',      reqLvl: 5,  recPower: 3500,  tierRange: [2, 3], els: ['void', 'common'],           gold: [460, 610],   xp: 95,  cardXp: 100, scrolls: [3, 5],  ore: [4, 6],  wood: [60, 88],   ingotChance: 0.15, maxDupTier: 3 },
  { id: 'ruins',         icon: 'locations/loc_ruins.webp',         name: 'Забытые руины',      reqLvl: 6,  recPower: 4600,  tierRange: [3, 4], els: ['ancient', 'common'],        gold: [580, 760],   xp: 115, cardXp: 120, scrolls: [3, 6],  ore: [4, 7],  wood: [75, 105],  ingotChance: 0.16, maxDupTier: 3 },
  { id: 'crypt',         icon: 'locations/loc_crypt.webp',         name: 'Склеп теней',        reqLvl: 8,  recPower: 5800,  tierRange: [3, 4], els: ['void', 'frost'],            gold: [720, 940],   xp: 138, cardXp: 145, scrolls: [4, 7],  ore: [5, 8],  wood: [90, 125],  ingotChance: 0.18, maxDupTier: 3 },
  { id: 'frozen_pass',   icon: 'locations/loc_frozen_pass.webp',   name: 'Ледяной перевал',    reqLvl: 10, recPower: 7200,  tierRange: [4, 5], els: ['frost'],                    gold: [880, 1140],  xp: 162, cardXp: 170, scrolls: [5, 8],  ore: [6, 10], wood: [108, 150], ingotChance: 0.20, maxDupTier: 3 },
  { id: 'crystal_mines', icon: 'locations/loc_crystal_mines.webp', name: 'Кристальные копи',   reqLvl: 12, recPower: 8800,  tierRange: [4, 5], els: ['frost', 'ancient'],         gold: [1060, 1360], xp: 190, cardXp: 200, scrolls: [6, 9],  ore: [7, 12], wood: [128, 175], ingotChance: 0.22, maxDupTier: 4 },
  { id: 'grove',         icon: 'locations/loc_ancient_grove.webp', name: 'Древняя чаща',       reqLvl: 14, recPower: 10500, tierRange: [4, 6], els: ['common', 'ancient'],        gold: [1260, 1620], xp: 220, cardXp: 235, scrolls: [7, 11], ore: [8, 13], wood: [150, 205], ingotChance: 0.24, maxDupTier: 4 },
  { id: 'ash_waste',     icon: 'locations/loc_ash_waste.webp',     name: 'Пепельные пустоши',  reqLvl: 16, recPower: 12500, tierRange: [5, 6], els: ['infernal'],                 gold: [1480, 1900], xp: 255, cardXp: 270, scrolls: [8, 12], ore: [9, 15], wood: [175, 240], ingotChance: 0.26, maxDupTier: 4 },
  { id: 'dragon_peak',   icon: 'locations/loc_dragon_peak.webp',   name: 'Пик дракона',        reqLvl: 19, recPower: 15000, tierRange: [5, 7], els: ['infernal', 'ancient'],      gold: [1750, 2240], xp: 295, cardXp: 315, scrolls: [9, 14], ore: [11, 17],wood: [205, 280], ingotChance: 0.28, maxDupTier: 4 },
  { id: 'dark_citadel',  icon: 'locations/loc_dark_citadel.webp',  name: 'Тёмная цитадель',    reqLvl: 22, recPower: 18000, tierRange: [6, 7], els: ['void', 'infernal'],         gold: [2060, 2640], xp: 340, cardXp: 365, scrolls: [10, 16],ore: [13, 20],wood: [240, 325], ingotChance: 0.30, maxDupTier: 4 },
  { id: 'abyss_gate',    icon: 'locations/loc_abyss_gates.webp',       name: 'Врата Бездны',       reqLvl: 25, recPower: 21500, tierRange: [6, 7], els: ['void'],                     gold: [2420, 3100], xp: 390, cardXp: 420, scrolls: [12, 18],ore: [15, 23],wood: [280, 380], ingotChance: 0.33, maxDupTier: 4 },
  { id: 'ancients_hall', icon: 'locations/loc_ancients_sanctuary.webp', name: 'Обитель Древних',    reqLvl: 28, recPower: 26000, tierRange: [7, 7], els: ['ancient', 'frost', 'void'], gold: [2850, 3650], xp: 450, cardXp: 485, scrolls: [14, 21],ore: [18, 27],wood: [330, 440], ingotChance: 0.36, maxDupTier: 4 }
];

const RIFTS = [
  { key: 'frost',    title: 'Ледяной Разлом',  boss: 'Архонт Хладного Шпиля',     counter: 'infernal' },
  { key: 'infernal', title: 'Огненный Разлом', boss: 'Титан Пылающей Пасти',      counter: 'frost' },
  { key: 'ancient',  title: 'Небесный Разлом', boss: 'Серафим Древнего Света',    counter: 'void' },
  { key: 'void',     title: 'Разлом Бездны',   boss: 'Владыка Безмолвной Пустоты', counter: 'ancient' }
];
const RIFT_LEVELS = [
  { name: 'I',   power: 0.7, contracts: [1, 2], gold: 220, ore: 2 },
  { name: 'II',  power: 1.0, contracts: [2, 3], gold: 440, ore: 3 },
  { name: 'III', power: 1.4, contracts: [3, 5], gold: 760, ore: 5 }
];

const ARENA_KINDS = {
  weak:   { label: 'Слабый',  power: 0.75, ratingOffset: -70, win: 15, lose: 20, tokens: 2, ingots: 1, color: '#10b981' },
  even:   { label: 'Равный',  power: 1.0,  ratingOffset: 0,   win: 25, lose: 15, tokens: 3, ingots: 2, color: '#eab308' },
  strong: { label: 'Сильный', power: 1.3,  ratingOffset: 90,  win: 40, lose: 10, tokens: 5, ingots: 3, color: '#ef4444' }
};
const ARENA_NAMES = ['Лиандрил', 'Тиранел', 'Ашвен', 'Морвейн', 'Сильвара', 'Кеаран', 'Эльдрин', 'Нимриэль', 'Фаэлор', 'Иллидан-тень', 'Веларис', 'Аэриэль'];

/* Нижняя панель: ровно 4 крупные вкладки */
const NAV = [
  { id: 'citadel', icon: 'battle/bld_castle.webp',  label: 'Главная' },
  { id: 'hero',    icon: 'resources/lord_crown.webp', label: 'Герой' },
  { id: 'city',    icon: 'battle/bld_market.webp',  label: 'Город' },
  { id: 'clans',   icon: 'resources/guild_badge.webp', label: 'Кланы' }
];

const TRAINING_STATS = [
  { key: 'stamina', icon: '⚡', name: 'Выносливость (Энергия)', cap: Infinity, baseGold: 130, stepGold: 52, desc: '+3 к макс. энергии, плавно ускоряет регенерацию и сразу даёт +3 ⚡ (на 5-м ур. за 🟨 — ×2 прирост: +6 ⚡)' },
  { key: 'hp',      icon: '❤️', name: 'Здоровье Лорда',        cap: Infinity, baseGold: 118, stepGold: 46, desc: '+65 HP Лорду и +20 HP отряду за ур. (каждый 5-й ур. за 🟨 даёт ×2 прирост)' },
  { key: 'atk',     icon: '⚔️', name: 'Атака Лорда',           cap: Infinity, baseGold: 124, stepGold: 50, desc: '+12 Атаки Лорду и +4 Атаки отряду за ур. (каждый 5-й ур. за 🟨 даёт ×2 прирост)' },
  { key: 'armor',   icon: '🛡️', name: 'Защита Лорда',          cap: Infinity, baseGold: 110, stepGold: 42, desc: '+5 Защиты Лорду и +2 Брони отряду за ур. (каждый 5-й ур. за 🟨 даёт ×2 прирост)' },
  { key: 'crit',    icon: '🎯', name: 'Дар Древних (Крит)',     cap: MAX_CRIT_TRAINING, baseGold: 182, stepGold: 65, desc: 'Лорд: +0.2% Крита и +1% К.урона · Армия: +0.35% Крита и +1.5% К.урона (каждый 5-й ур. ×2 К.урон)' }
];

const LORD_TALENT_MAX_LVL = 20;
const LORD_TALENT_NODES = [
  { key: 'resilience', icon: 'battle/shield_defense.webp',      name: 'Стойкость',      maxRank: LORD_TALENT_MAX_LVL, desc: '+2% Стойкости Лорду и +1% Армии за ур. (антикрит)' },
  { key: 'armor',      icon: 'battle/defense.webp',             name: 'Стальной щит',   maxRank: LORD_TALENT_MAX_LVL, desc: '+8 Брони Лорду и +4 Брони Армии за ур.' },
  { key: 'armor_pen',  icon: 'talents/effect_armor_break.webp', name: 'Пробитие брони', maxRank: LORD_TALENT_MAX_LVL, desc: '+2.5% Пробития брони Лорду и +1.5% Армии за ур.' },
  { key: 'crit_dmg',   icon: 'battle/crit_spark.webp',          name: 'Крит. урон',     maxRank: LORD_TALENT_MAX_LVL, desc: '+6% Крит. урона Лорду и +3% Армии за ур.' },
  { key: 'army_boost', icon: 'battle/war_banner.webp',          name: 'Усиление Армии', maxRank: LORD_TALENT_MAX_LVL, desc: '+3% HP и +3% Атаки всем воинам отряда за ур.' }
];

/* Кланы */
const PRESET_CLANS = [
  { id: 'sylvan', icon: 'resources/guild_badge.webp', name: 'Стражи Вечного Леса',      level: 2, members: 18, motto: 'Хранители древних троп и изумрудных крон' },
  { id: 'ash',    icon: 'battle/guild_banner.webp',   name: 'Клинки Расколотого Пепла', level: 3, members: 22, motto: 'Пламя и сталь — первые в рейдах и на Арене' },
  { id: 'void',   icon: 'battle/alliance_seal.webp',  name: 'Орден Звёздной Бездны',    level: 1, members: 9,  motto: 'Тайные знания Разломов и магия Теней' }
];
const CLAN_EMBLEMS = [
  'resources/guild_badge.webp',
  'battle/guild_banner.webp',
  'battle/alliance_seal.webp',
  'companions/mount_wolf.webp',
  'companions/mount_dragon.webp',
  'companions/pet_phoenix.webp'
];
const CLAN_MAX_DAILY_DONATIONS = 3;
const CLAN_DONATIONS = [
  { key: 'gold',   title: 'Взнос Золотом',    costText: '300 🪙',          clanXp: 45,  contrib: 15, rewardText: '+15 ⚡ Энергии' },
  { key: 'wood',   title: 'Поставка Рощи',    costText: '120 🌲 + 15 ⛏️',  clanXp: 80,  contrib: 25, rewardText: '+3 📜 Свитка' },
  { key: 'ingots', title: 'Королевский Дар',  costText: '2 🟨',            clanXp: 180, contrib: 60, rewardText: '+30 ⚡ и +1 🗝️' }
];

/* Алхимические реагенты из Патрулирования */
const REAGENT_DEFS = [
  { key: 'herb',          name: 'Травы рощи',        emoji: '🌿', icon: 'reagents/herb.webp' },
  { key: 'ash_dust',      name: 'Огненная пыль',     emoji: '🔥', icon: 'reagents/ash_dust.webp' },
  { key: 'stone_essence', name: 'Каменная эссенция', emoji: '🪨', icon: 'reagents/stone_essence.webp' },
  { key: 'rune_powder',   name: 'Рунический порошок',emoji: '✨', icon: 'reagents/rune_powder.webp' }
];
const REAGENT_MAP = Object.fromEntries(REAGENT_DEFS.map(r => [r.key, r]));

/* Боевые расходники (Поход 1v1 тратит ход; Отряд 5v5) */
const POTIONS = {
  heal: { name: 'Зелье исцеления', short: '+35% HP Лорду (ход) / +30% отряду', gold: 60,  reagent: 'herb',          reagentCost: 2, token: '🧪', modes: ['lord', 'squad'] },
  bomb: { name: 'Огненная бомба',  short: '145% АТК в обход брони (тратит ход)', gold: 80,  reagent: 'ash_dust',      reagentCost: 2, token: '💣', modes: ['lord'] },
  skin: { name: 'Каменная кожа',   short: '−50% урона врага (тратит ход)',      gold: 75,  reagent: 'stone_essence', reagentCost: 2, token: '🪨', modes: ['lord'] },
  rage: { name: 'Эликсир ярости',  short: '+35% урона отряда на ход',           gold: 100, reagent: 'rune_powder',   reagentCost: 2, token: '⚗️', modes: ['squad'] }
};

/* Встроенные SVG-иконки ресурсов (viewBox 24x24) */
const ICON_NAMES = {
  energy: 'Энергия (+1 каждые 15 сек.)',
  gold: 'Золото',
  gem: 'Самоцветы',
  ingot: 'Золотые слитки (премиум-валюта)',
  wood: 'Древесина',
  scroll: 'Свитки опыта',
  ore: 'Руда ламинирования',
  heal: 'Зелье исцеления',
  bomb: 'Огненная бомба',
  skin: 'Каменная кожа',
  rage: 'Эликсир ярости',
  key: 'Золотой ключ (открывает сундуки)',
  riftstone: 'Камень Разлома (вход в Разлом)',
  token: 'Билеты Арены',
  medal: 'Медали Арены',
  trophy: 'Кубки рейтинга',
  frost: 'Ледяная печать',
  infernal: 'Огненная печать',
  ancient: 'Древняя печать',
  void: 'Теневая печать'
};

const ICONS = {
  energy: '<path d="M13.5 2 5 13.5h6L9.5 22 19 10.2h-6z" fill="#38bdf8" stroke="#0284c7" stroke-width="1.2" stroke-linejoin="round"/>',
  ingot: '<path d="M4 16.5 7 9h10l3 7.5z" fill="#fbbf24" stroke="#b45309" stroke-width="1.3" stroke-linejoin="round"/><path d="M7 9l2-3h6l2 3z" fill="#fde68a" stroke="#b45309" stroke-width="1.1" stroke-linejoin="round"/><path d="M6.5 13.5h11" stroke="#fef3c7" stroke-width="1.1" stroke-linecap="round"/>',
  gem: '<path d="M7 3h10l5 6-10 13L2 9z" fill="#38bdf8" stroke="#0369a1" stroke-width="1.3" stroke-linejoin="round"/><path d="M2 9h20M7 3l2 6 3 13 3-13 2-6" fill="none" stroke="#bae6fd" stroke-width="1"/>',
  gold: '<circle cx="12" cy="12" r="10" fill="#f59e0b" stroke="#b45309" stroke-width="1.5"/><circle cx="12" cy="12" r="6.8" fill="none" stroke="#fde68a" stroke-width="1.4"/><path d="M12 7.6v8.8M9.6 10c0-1 1-1.6 2.4-1.6s2.4.6 2.4 1.6-1 1.4-2.4 1.9-2.4.8-2.4 1.9 1 1.6 2.4 1.6 2.4-.6 2.4-1.6" fill="none" stroke="#92400e" stroke-width="1.3" stroke-linecap="round"/>',
  wood: '<rect x="10.4" y="17.5" width="3.2" height="4.5" rx=".6" fill="#92400e"/><path d="M12 2 17 9h-2.6L19 15.8H5L9.6 9H7z" fill="#22c55e" stroke="#14532d" stroke-width="1.1" stroke-linejoin="round"/><path d="M12 2l5 7h-2.6L19 15.8h-7z" fill="#15803d" opacity=".55"/>',
  scroll: '<rect x="5" y="3" width="14" height="18" rx="2" fill="#fef3c7" stroke="#b45309" stroke-width="1.4"/><path d="M8 8h8M8 12h8M8 16h5" stroke="#b45309" stroke-width="1.4" stroke-linecap="round"/><circle cx="5" cy="3.8" r="2" fill="#d97706"/><circle cx="19" cy="20.2" r="2" fill="#d97706"/>',
  ore: '<path d="M3 17l4-9 5-3.5 6 4 3 8.5-5 4H8z" fill="#64748b" stroke="#1e293b" stroke-width="1.2" stroke-linejoin="round"/><path d="M7 8l5 4 6-3.5M12 12v9" stroke="#cbd5e1" stroke-width="1" fill="none"/><path d="M14.5 15l3.4.6-1.2 2.4z" fill="#fb923c"/>',
  heal: '<path d="M9 3.5h6V8l4 8.2A4 4 0 0 1 15.4 22H8.6A4 4 0 0 1 5 16.2L9 8z" fill="#22c55e" stroke="#14532d" stroke-width="1.3" stroke-linejoin="round"/><rect x="8.4" y="2" width="7.2" height="2.6" rx="1" fill="#d6d3d1" stroke="#57534e" stroke-width=".8"/><path d="M12 12.2v5.6M9.2 15h5.6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
  bomb: '<circle cx="11" cy="14" r="7" fill="#334155" stroke="#0f172a" stroke-width="1.4"/><circle cx="8.8" cy="11.8" r="2" fill="#94a3b8" opacity=".6"/><path d="M14.5 8.5 16.5 6c1.5-1.5 3.5-1 4 .5" fill="none" stroke="#d97706" stroke-width="1.6" stroke-linecap="round"/><circle cx="20.5" cy="6.5" r="2.2" fill="#f97316"/><circle cx="20.5" cy="6.5" r="1" fill="#fde047"/>',
  skin: '<path d="M12 2.5 19.5 6v6c0 5-3.4 8.3-7.5 9.8C7.9 20.3 4.5 17 4.5 12V6z" fill="#94a3b8" stroke="#334155" stroke-width="1.4" stroke-linejoin="round"/><path d="M12 4.5v15c3-1.3 5.5-4 5.5-7.5V7.2z" fill="#64748b" opacity=".55"/>',
  rage: '<path d="M9 3.5h6V8l4 8.2A4 4 0 0 1 15.4 22H8.6A4 4 0 0 1 5 16.2L9 8z" fill="#ea580c" stroke="#7c2d12" stroke-width="1.3" stroke-linejoin="round"/><rect x="8.4" y="2" width="7.2" height="2.6" rx="1" fill="#d6d3d1" stroke="#57534e" stroke-width=".8"/><path d="M12 11.2c1.6 1.7 2.7 2.9 2.7 4.5a2.7 2.7 0 0 1-5.4 0c0-1 .6-1.9 1.3-2.5.1 1 .6 1.3 1 1.3 0-1.4 0-2.3.4-3.3z" fill="#fde047"/>',
  key: '<circle cx="8" cy="8" r="4.5" fill="none" stroke="#fbbf24" stroke-width="2.6"/><path d="M11.5 11.5 21 21M16.5 16.5l2.5-2.5M19 19l2.2-2.2" stroke="#fbbf24" stroke-width="2.6" stroke-linecap="round"/>',
  token: '<path d="M7.5 2l4.5 7 4.5-7z" fill="#ef4444" stroke="#7f1d1d" stroke-width="1" stroke-linejoin="round"/><circle cx="12" cy="14.5" r="6.5" fill="#94a3b8" stroke="#334155" stroke-width="1.3"/><path d="M12 11l1 2.1 2.3.3-1.7 1.6.4 2.3-2-1.1-2 1.1.4-2.3-1.7-1.6 2.3-.3z" fill="#f8fafc"/>',
  trophy: '<path d="M7 3h10v6a5 5 0 0 1-10 0z" fill="#fbbf24" stroke="#92400e" stroke-width="1.2"/><path d="M7 5H3.5c0 3 1.5 4.5 3.7 4.8M17 5h3.5c0 3-1.5 4.5-3.7 4.8" fill="none" stroke="#f59e0b" stroke-width="1.5"/><rect x="10.5" y="14" width="3" height="4" fill="#d97706"/><rect x="7" y="18" width="10" height="3" rx="1" fill="#92400e"/>',
  frost: '<g stroke="#38bdf8" stroke-width="2" stroke-linecap="round" fill="none"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7"/><path d="M9.5 3.8 12 6.3l2.5-2.5M9.5 20.2 12 17.7l2.5 2.5" stroke-width="1.5"/></g>',
  infernal: '<path d="M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 1.5-4.5 3-6 0 2 1 3 2 3 .5-3 0-6 1-9z" fill="#f97316" stroke="#9a3412" stroke-width="1" stroke-linejoin="round"/><path d="M12 12c1.6 1.8 2.6 2.8 2.6 4.5a2.6 2.6 0 0 1-5.2 0c0-1.6 1.4-2.6 2.6-4.5z" fill="#fde047"/>',
  ancient: '<circle cx="12" cy="12" r="4.8" fill="#facc15" stroke="#a16207" stroke-width="1.2"/><g stroke="#eab308" stroke-width="2" stroke-linecap="round"><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/></g>',
  void: '<path d="M12 2l6 7-6 13L6 9z" fill="#a855f7" stroke="#581c87" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 9h12M12 2 9.8 9 12 22l2.2-13z" fill="none" stroke="#e9d5ff" stroke-width=".9"/>'
};

/* Профиль Лорда: аватары (на базе существующих .webp), рамки и титулы */
const LORD_AVATARS = [
  { id: 'lord_gold',   name: 'Владыка Света',    file: 'archers_t7_eternal_hunt_lord', el: 'ancient',  cls: 'archers' },
  { id: 'lord_frost',  name: 'Хладный Страж',    file: 'archers_t7_eternal_hunt_lord', el: 'frost',    cls: 'archers' },
  { id: 'lord_void',   name: 'Тень Бездны',      file: 'archers_t7_eternal_hunt_lord', el: 'void',     cls: 'archers' },
  { id: 'lord_fire',   name: 'Пламенный Лук',    file: 'archers_t7_eternal_hunt_lord', el: 'infernal', cls: 'archers' },
  { id: 'sniper_star', name: 'Звёздная Дева',    file: 'archers_t6_starlight_sniper',  el: 'common',   cls: 'archers' },
  { id: 'shadow_elf',  name: 'Ночной Клинок',    file: 'archers_t3_shadow_assassin',   el: 'void',     cls: 'archers' },
  { id: 'world_ent',   name: 'Дух Миродрева',    file: 'ents_t7_worldtree_avatar',     el: 'common',   cls: 'ents' },
  { id: 'oak_elder',   name: 'Древний Патриарх', file: 'ents_t5_ancient_oak',          el: 'ancient',  cls: 'ents' }
];
const LORD_FRAMES = [
  { id: 'emerald', name: 'Изумруд',  color: '#10b981' },
  { id: 'frost',   name: 'Лёд',      color: '#38bdf8' },
  { id: 'fire',    name: 'Пламя',    color: '#f97316' },
  { id: 'gold',    name: 'Золото',   color: '#facc15' },
  { id: 'mythic',  name: 'Рубин',    color: '#fb7185' }
];
const LORD_TITLES = [
  { id: 'scout',   name: 'Следопыт Пограничья', reqLvl: 1 },
  { id: 'warden',  name: 'Страж Рощи',           reqLvl: 10 },
  { id: 'ancient', name: 'Повелитель Древних',   reqLvl: 25 },
  { id: 'supreme', name: 'Верховный Лорд',       reqLvl: 50 }
];
