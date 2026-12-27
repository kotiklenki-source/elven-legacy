'use strict';
/* Elven Legacy: Rift Awakening — игровая логика (v3 Xaos Edition) */

const SAVE_KEY = 'elven_legacy_v3';
const TOKEN_KEY = 'elven_auth_token';
let authToken = localStorage.getItem(TOKEN_KEY) || '';
let currentUser = null;
let currentUserId = null;
let routeInitialized = false;
let serverOffsetMs = 0;
let saveDebounceTimer = null;
let isSavingServer = false;
let isOfflineMode = false;
let pushSavePromise = null;
const serverNow = () => Date.now() + serverOffsetMs;
function syncServerTime(ms) {
  if (typeof ms === 'number' && ms > 0) serverOffsetMs = ms - Date.now();
}
const $ = id => document.getElementById(id);
const escHtml = s => String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const fmt = n => Math.floor(n).toLocaleString('ru-RU');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const UNIT = id => UNITS.find(u => u.id === id);
const rndInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/* ============ СОСТОЯНИЕ ============ */
let state;
let lordEquip = { items: [], totals: { hp: 0, atk: 0, armor: 0, crit_pct: 0 } };
let equipBusy = false;
let patrolData = null;
let patrolBusy = false;
let lastPatrolLoot = null;
let minesData = null;
let mineBusy = false;
let lastDigLoot = null;
let lordTalents = { max_level: 20, talent_cap: 1, next_limit_lvl: 10, ranks: {}, costs: {}, bonuses: {} };
let talentBusy = false;
let adBusy = false;
let arenaBusy = false;
let towerData = null;
let towerBoard = null;
let towerBusy = false;
let towerSubTab = 'climb';
let towerBattleSpeed = 1;
let runesData = null;
let runeBusy = false;
let enchantsData = null;
let enchantBusy = false;
let openEnchantSlot = null;
let lordShowcase = null;
let companionsData = null;
let companionBusy = false;
let runeModalSocket = 1;
let openRuneModalId = null;
let runeMergeMaxRarity = 'ancient';
const RUNE_RAR_SEQ = ['common', 'rare', 'epic', 'legendary', 'mythic', 'ancient'];
const RUNE_RAR_SHORT = { common: 'Обыч.', rare: 'Редк.', epic: 'Эпич.', legendary: 'Лег.', mythic: 'Миф.', ancient: 'Древ.' };
const RUNE_RAR_FULL = { common: 'Обычная', rare: 'Редкая', epic: 'Эпическая', legendary: 'Легендарная', mythic: 'Мифическая', ancient: 'Древняя' };
let runeSort = 'rarity';
let runeRarityFilter = 'all';
const ui = {
  tab: 'citadel',
  heroSub: 'equip',
  citySub: null,
  trainSub: 'stats',
  forgeTab: 'polish',
  shopTierIdx: null,
  equipSlot: null,
  clanEmblem: 'resources/guild_badge.webp',
  chapter: 0,
  cityFilter: 'all',
  armyFilter: 'all',
  cardId: null,
  swapSlot: null,
  trainMult: 1,
  huntLootHtml: '',
  riftLevel: { frost: 0, infernal: 0, ancient: 0, void: 0 }
};

function newCard() {
  return { level: 1, xp: 0, rank: 1, stars: 0, dupes: 0, polish: 0, talents: {}, element: 'common', awakened: ['common'] };
}

function defaultState() {
  return {
    player: { level: 1, xp: 0 },
    energy: BASE_ENERGY,
    energyTs: serverNow(),
    gold: 1600,
    gems: 20,
    ingots: 15,
    wood: 180,
    scrolls: 12,
    ore: 12,
    keys: 5,
    rift_stones: 5,
    tokens: 0,
    trophies: 0,
    arena_tickets: 5,
    arena_ticket_day: '',
    ad_ticket_claims: 0,
    ad_ticket_day: '',
    inventory: { chests: [] },
    potions: { heal: 3, bomb: 2, skin: 2, rage: 2 },
    training: { stamina: 0, hp: 0, atk: 0, armor: 0, crit: 0 },
    profile: { lord_name: '', avatar_id: 'lord_gold', avatar_url: '', frame_id: 'gold', title_id: 'scout' },
    stats: { wins: 0 },
    clan: null,
    contracts: { frost: 2, infernal: 2, ancient: 2, void: 2 },
    buildings: { archers: 2, ents: 2 },
    cards: { arc_t1: newCard(), ent_t1: newCard() },
    squad: ['ent_t1', 'arc_t1'],
    campaign: { cleared: 0, v11: true },
    hunt: { cleared: {} },
    arena: { opponents: null, wins: 0, losses: 0 }
  };
}

function normalizeSaveObj(p) {
  try {
    if (!p || typeof p !== 'object') return defaultState();
    const d = defaultState();
    const s = Object.assign(d, p);
    s.player = Object.assign(defaultState().player, p.player);
    s.contracts = Object.assign(defaultState().contracts, p.contracts);
    s.buildings = Object.assign(defaultState().buildings, p.buildings);
    s.campaign = Object.assign(defaultState().campaign, p.campaign);
    if (!s.campaign.v11) {
      const oldCleared = Math.max(0, Number(s.campaign.cleared) || 0);
      if (oldCleared > 0) {
        const oldCh = Math.floor(oldCleared / 10);
        const oldSt = oldCleared % 10;
        s.campaign.cleared = Math.min(TOTAL_STAGES, oldCh * STAGES_PER_CHAPTER + oldSt);
      }
      s.campaign.v11 = true;
    }
    s.hunt = Object.assign(defaultState().hunt, p.hunt);
    s.hunt.cleared = Object.assign({}, (p.hunt && p.hunt.cleared) || {});
    s.arena = Object.assign(defaultState().arena, p.arena);
    s.inventory = Object.assign(defaultState().inventory, p.inventory);
    if (!Array.isArray(s.inventory.chests)) s.inventory.chests = [];
    s.arena_tickets = typeof p.arena_tickets === 'number' ? p.arena_tickets : 5;
    s.arena_ticket_day = p.arena_ticket_day || '';
    s.ad_ticket_claims = typeof p.ad_ticket_claims === 'number' ? p.ad_ticket_claims : 0;
    s.ad_ticket_day = p.ad_ticket_day || '';
    s.potions = Object.assign(defaultState().potions, p.potions);
    s.training = Object.assign(defaultState().training, p.training);
    s.lord_talents = Object.assign({}, p.lord_talents || {});
    s.profile = Object.assign(defaultState().profile, p.profile);
    s.stats = Object.assign(defaultState().stats, p.stats);
    s.training.crit = clamp(s.training.crit || 0, 0, MAX_CRIT_TRAINING);
    s.wood = typeof p.wood === 'number' ? p.wood : 180;
    s.gems = typeof p.gems === 'number' ? p.gems : 20;
    s.ingots = typeof p.ingots === 'number' ? p.ingots : 15;
    s.rift_stones = typeof p.rift_stones === 'number' ? p.rift_stones : 5;
    s.clan = p.clan ? Object.assign({ level: 1, xp: 0, contrib: 0, donatedToday: 0, lastDay: '' }, p.clan) : null;
    const maxEn = maxEnergyAt(s.player.level, s.training.stamina || 0);
    s.energy = typeof p.energy === 'number' ? clamp(p.energy, 0, maxEn) : maxEn;
    s.energyTs = typeof p.energyTs === 'number' ? p.energyTs : serverNow();
    const clearedCh = Math.floor(((s.campaign && s.campaign.cleared) || 0) / STAGES_PER_CHAPTER);
    s.cards = {};
    Object.keys(p.cards || {}).forEach(k => {
      const u = UNIT(k);
      if (u && clearedCh >= (u.reqChapter || 0)) { const nc = Object.assign(newCard(), p.cards[k]); nc.rank = clamp(nc.rank || 1, 1, MAX_RANK); nc.stars = clamp(nc.stars != null ? nc.stars : 0, 0, MAX_STARS); s.cards[k] = nc; }
    });
    if (!s.cards.arc_t1) s.cards.arc_t1 = newCard();
    if (!s.cards.ent_t1) s.cards.ent_t1 = newCard();
    s.squad = (p.squad || []).slice(0, maxSquadSlots(s.player.level)).map(id => (id && s.cards[id]) ? id : null);
    if (!s.squad.some(Boolean)) s.squad = ['ent_t1', 'arc_t1'];
    return s;
  } catch (e) {
    return defaultState();
  }
}

function getLocalSaveRaw() {
  for (const k of [SAVE_KEY, 'elven_legacy_v2']) {
    try {
      const raw = localStorage.getItem(k);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (e) { }
  }
  return null;
}

function loadState() {
  return normalizeSaveObj(getLocalSaveRaw());
}

async function pushSaveToServer(keepalive, force) {
  if (!authToken || !state || isOfflineMode) return;
  isSavingServer = true;
  const run = (async () => {
    try {
      const res = await fetch('/api/save', {
        method: 'POST',
        keepalive: !!keepalive,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
        body: JSON.stringify({
          save_json: state,
          lord_level: state.player.level,
          total_power: lordPower() + squadPower(),
          force: !!force
        })
      });
      if (res.status === 401) {
        logout(true);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        syncServerTime(data.server_time_ms);
        if (data.stale && data.save_json) {
          state = normalizeSaveObj(data.save_json);
          try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
          render();
        } else if (typeof data._rev === 'number') {
          state._rev = data._rev;
          try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
        }
      }
    } catch (e) {
      console.warn('Server save failed:', e);
    } finally {
      isSavingServer = false;
      pushSavePromise = null;
    }
  })();
  pushSavePromise = run;
  return run;
}

function save(immediate, force) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
  if (!authToken || isOfflineMode) return;
  clearTimeout(saveDebounceTimer);
  saveDebounceTimer = null;
  if (immediate) {
    pushSaveToServer(false, !!force);
  } else {
    saveDebounceTimer = setTimeout(() => { saveDebounceTimer = null; pushSaveToServer(false, false); }, 2200);
  }
}

/* ============ ЭНЕРГИЯ (полный бак ровно за 2 часа = 7200с, без среза оверкапа) ============ */
function maxEnergyAt(accLvl, stamLvl) {
  return BASE_ENERGY + Math.max(0, (accLvl || 1) - 1) * ENERGY_PER_ACC_LVL + (effLevels(stamLvl || 0) * 3);
}
function getMaxEnergy() {
  return maxEnergyAt(state.player.level, (state.training && state.training.stamina) || 0);
}
function getEnergyRegenSec() {
  return ENERGY_FULL_REGEN_SEC / Math.max(1, getMaxEnergy());
}
function syncEnergy() {
  if (!state) return 0;
  const now = serverNow(), maxEn = getMaxEnergy();
  if (state.energy >= maxEn) {
    state.energyTs = now;
    return 0;
  }
  const secPerEn = getEnergyRegenSec();
  const stepMs = secPerEn * 1000;
  const elapsed = Math.max(0, now - (state.energyTs || now));
  if (elapsed >= stepMs) {
    const gain = Math.floor(elapsed / stepMs);
    state.energy = Math.min(maxEn, state.energy + gain);
    state.energyTs = state.energy >= maxEn ? now : state.energyTs + gain * stepMs;
    save();
  }
  if (state.energy >= maxEn) return 0;
  const missing = maxEn - state.energy;
  const remCurMs = Math.max(0, stepMs - (now - state.energyTs));
  return Math.max(1, Math.ceil((remCurMs + (missing - 1) * stepMs) / 1000));
}
function fmtEnergyFullTimer(sec) {
  if (!sec || sec <= 0) return 'макс.';
  if (sec >= 3600) {
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtBoostTimer(sec) {
  sec = Math.max(0, Math.ceil(Number(sec) || 0));
  if (sec >= 3600) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}ч ${m}м`;
  }
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function serverDayStr() {
  return new Date(serverNow() - 4 * 3600000).toISOString().slice(0, 10);
}
function utcTodayStr() {
  return serverDayStr();
}
function syncArenaTickets() {
  if (!state) return;
  if (authToken && !isOfflineMode) return;
  const today = serverDayStr();
  if (state.arena_ticket_day !== today) {
    state.arena_ticket_day = today;
    if ((state.arena_tickets || 0) < 5) state.arena_tickets = 5;
  }
  if (state.ad_ticket_day !== today) {
    state.ad_ticket_day = today;
    state.ad_ticket_claims = 0;
  }
}
function spendEnergy(n) {
  syncEnergy();
  if (state.energy < n) {
    toast(`⚡ Недостаточно энергии (нужно ${n} ⚡, у тебя ${state.energy} ⚡)`, 'no_energy');
    return false;
  }
  if (state.energy >= getMaxEnergy()) state.energyTs = serverNow();
  state.energy -= n;
  save();
  return true;
}

/* ============ COMBO-ТОСТЫ (группировка x2/x5/x10, макс. 3 одновременно, таймер 2с) ============ */
const activeToasts = [];
function toast(msg, key, steps) {
  const k = key || msg;
  const add = typeof steps === 'number' && steps > 0 ? steps : 1;
  const wrap = $('toasts');
  if (!wrap) return;

  const existing = activeToasts.find(t => t.key === k);
  if (existing) {
    existing.count += add;
    existing.el.innerHTML = rich(msg) + (existing.count > 1 ? ` <span class="combo-badge">x${existing.count}</span>` : '');
    existing.el.classList.remove('pop');
    void existing.el.offsetWidth;
    existing.el.classList.add('pop');
    clearTimeout(existing.timer);
    existing.timer = setTimeout(() => removeToast(existing), 2000);
    return;
  }

  while (activeToasts.length >= 3) {
    removeToast(activeToasts[0]);
  }

  const el = document.createElement('div');
  el.className = 'toast';
  el.innerHTML = rich(msg) + (add > 1 ? ` <span class="combo-badge">x${add}</span>` : '');
  wrap.appendChild(el);

  const entry = { key: k, count: add, el, timer: null };
  entry.timer = setTimeout(() => removeToast(entry), 2000);
  activeToasts.push(entry);
}

function removeToast(entry) {
  clearTimeout(entry.timer);
  const idx = activeToasts.indexOf(entry);
  if (idx >= 0) activeToasts.splice(idx, 1);
  if (entry.el && entry.el.parentNode) entry.el.remove();
}

/* ============ ФОРМУЛЫ И ТРЕНИРОВКА ЛОРДА ============ */
const accountXpNeed = lvl => Math.round(80 + 5 * Math.pow(lvl, 2.38));
const cardXpNeed = lvl => Math.round((40 + lvl * 20) * 1.3);
const lvlScrollCost = lvl => 1 + Math.floor(lvl / 3);
const lvlGoldCost = lvl => Math.round(30 * lvl * 1.3);
const polishCost = p => 3 + p * 2;
const upgradeCost = lvl => lvl * 350;
const upgradeWood = lvl => lvl * 80;
const maxSquadSlots = (lvl = state.player.level) => SQUAD_SLOT_REQS.filter(r => lvl >= r).length;
const activeSquadIds = () => state.squad.filter(Boolean);
const buildActiveSquad = () => state.squad.map((id, idx) => id ? buildAlly(id, idx) : null).filter(Boolean);
const cardRarity = c => CARD_RARITIES[clamp((c && c.rank) || 1, 1, MAX_RANK)];
const rankLevelCap = rank => (CARD_RARITIES[clamp(rank || 1, 1, MAX_RANK)]).maxLvl;
const accountCardCap = (lvl = state.player.level) => Math.min(MAX_LEVEL, lvl * 10);
const cardLevelCap = card => Math.min(rankLevelCap(card.rank), accountCardCap());
const rarityDot = rank => {
  const r = CARD_RARITIES[clamp(rank || 1, 1, MAX_RANK)];
  return `<span class="rarity-dot rarity-${r.id}"></span>`;
};
const rarityBadge = (rank, full) => {
  const r = CARD_RARITIES[clamp(rank || 1, 1, MAX_RANK)];
  return `<span class="rar-badge rar-b-${r.rank}">${rarityDot(r.rank)} ${full ? r.name : r.short}</span>`;
};
const clanBonusPct = () => state.clan ? state.clan.level * 4 : 0;
const clanMult = () => 1 + clanBonusPct() / 100;
const clanXpNeed = lvl => 120 * lvl;

/* Прогресс 20 глав Похода и разблокировка карточек юнитов */
function chaptersClearedCount() {
  return Math.floor((state.campaign.cleared || 0) / STAGES_PER_CHAPTER);
}
function currentCampaignChapter() {
  return clamp(chaptersClearedCount(), 0, CAMPAIGN_CHAPTERS.length - 1);
}
function isUnitChapterUnlocked(u) {
  return u && chaptersClearedCount() >= (u.reqChapter || 0);
}
function unlockedUnitTier() {
  let mx = 1;
  UNITS.forEach(u => { if (isUnitChapterUnlocked(u) && u.tier > mx) mx = u.tier; });
  return mx;
}

/* Эффективное число единиц прокачки с учётом ×2 прироста на каждом 5-м уровне (5, 10, 15...) */
const effLevels = lvl => lvl + Math.floor(lvl / 5);

/* Схема «4 за Золото + 5-й за Золотые слитки» с поддержкой мульти-прокачки x1 / x5 / x10 */
function singleStepTrainingCost(st, targetLvl) {
  if (targetLvl % 5 === 0) {
    const baseIngot = st.key === 'crit' ? 2 : 1;
    return { gold: 0, ingots: baseIngot + Math.floor((targetLvl - 5) / 25), milestone: true };
  }
  return { gold: st.baseGold + targetLvl * st.stepGold, ingots: 0, milestone: false };
}

function trainingCapFor(key, lordLvl = (state && state.player && state.player.level) || 1) {
  const lvl = Math.max(1, lordLvl);
  if (key === 'crit') return Math.min(MAX_CRIT_TRAINING, lvl * 3);
  if (key === 'hp' || key === 'atk' || key === 'armor') return lvl * 20;
  return Infinity;
}

function calcTrainingPlan(key, mult) {
  const st = TRAINING_STATS.find(x => x.key === key);
  const cur = state.training[key] || 0;
  const globalCap = st.cap || Infinity;
  const lordCap = trainingCapFor(key);
  const effectiveCap = Math.min(globalCap, lordCap);
  const maxed = cur >= globalCap;
  const capLocked = !maxed && cur >= lordCap;
  const reqLordLvl = key === 'crit' ? Math.ceil((cur + 1) / 3) : (effectiveCap === Infinity ? 1 : Math.ceil((cur + 1) / 20));
  const maxSteps = effectiveCap === Infinity ? mult : Math.max(0, Math.min(mult, effectiveCap - cur));
  if (maxSteps <= 0) {
    return { cur, steps: 0, target: cur, gold: 0, ingots: 0, milestones: 0, maxed, capLocked, lordCap, reqLordLvl };
  }
  let gold = 0, ingots = 0, milestones = 0;
  for (let i = 1; i <= maxSteps; i++) {
    const step = singleStepTrainingCost(st, cur + i);
    gold += step.gold;
    ingots += step.ingots;
    if (step.milestone) milestones++;
  }
  return { cur, steps: maxSteps, target: cur + maxSteps, gold, ingots, milestones, maxed: false, capLocked: false, lordCap, reqLordLvl };
}

function leagueOf(t) {
  let l = LEAGUES[0];
  LEAGUES.forEach(x => { if (t >= x.min) l = x; });
  return l;
}

function emptyFx() {
  return { critDmg: 0, doubleShot: 0, doubleStrike: 0, execute: 0, evasion: 0, armorPen: 0, atkPct: 0, hpPct: 0, thorns: 0, dmgReduce: 0, healAura: 0, critChance: 0, lifesteal: 0, regen: 0, allyHeal: 0, resilience: 0 };
}
function addFx(fx, o) { for (const k in o) fx[k] = (fx[k] || 0) + o[k]; }
function cardFx(unit, card) {
  const fx = emptyFx();
  addFx(fx, ELEMENTS[card.element].fx);
  TALENT_TIERS.forEach(t => {
    if (card.level >= t && card.talents[t]) {
      const tl = TALENTS[unit.cls][t].find(x => x.id === card.talents[t]);
      if (tl) addFx(fx, tl.fx);
    }
  });
  return fx;
}

/* Внимание: crit НЕ режется на 90%! Всё сверх 100% (1.0) превращается в шанс Сверхкрита (+50% к крит. множителю) */
function makeFighter(unit, element, hp, atk, armor, crit, fx, uid) {
  const el = ELEMENTS[element];
  const maxHp = Math.round(hp * (1 + fx.hpPct));
  return {
    uid, unitId: unit.id, name: unit.name, file: unit.file, cls: unit.cls, tier: unit.tier,
    element, color: el.color, strongVs: el.strongVs,
    maxHp, hp: maxHp, atk: Math.round(atk * (1 + fx.atkPct)), armor: Math.round(armor),
    crit: Math.max(0, crit + fx.critChance), critDmg: 1.5 + fx.critDmg,
    resilience: Math.max(0, fx.resilience || 0),
    doubleShot: fx.doubleShot, doubleStrike: Math.min(0.28, fx.doubleStrike || 0),
    execute: Math.min(0.40, fx.execute || 0), evasion: Math.min(0.25, fx.evasion || 0),
    petSkill: fx.petSkill || null,
    armorPen: fx.armorPen, thorns: fx.thorns,
    dmgReduce: Math.min(0.75, fx.dmgReduce), healAura: fx.healAura,
    lifesteal: fx.lifesteal, regen: fx.regen, allyHeal: fx.allyHeal
  };
}

function lordTalentBonuses() {
  const r = (lordTalents && lordTalents.ranks && Object.keys(lordTalents.ranks).length)
    ? lordTalents.ranks
    : ((state && state.lord_talents) || {});
  const rk = k => clamp(Number(r[k]) || 0, 0, LORD_TALENT_MAX_LVL);
  return {
    resilience_lord: rk('resilience') * 0.02,
    resilience_army: rk('resilience') * 0.01,
    armor_lord:      rk('armor') * 8,
    armor_army:      rk('armor') * 4,
    armor_pen_lord:  rk('armor_pen') * 0.025,
    armor_pen_army:  rk('armor_pen') * 0.015,
    crit_dmg_lord:   rk('crit_dmg') * 0.06,
    crit_dmg_army:   rk('crit_dmg') * 0.03,
    army_hp_pct:     rk('army_boost') * 0.03,
    army_atk_pct:    rk('army_boost') * 0.03
  };
}

function lordProfile() {
  return state.profile || defaultState().profile;
}
function lordDisplayName() {
  return (lordProfile().lord_name || '').trim() || currentUser || 'Эльфийский Лорд';
}
function lordAvatarObj() {
  const id = lordProfile().avatar_id;
  return LORD_AVATARS.find(a => a.id === id) || LORD_AVATARS[0];
}
function lordAvatarUrl() {
  return ((state.profile && state.profile.avatar_url) || '').trim();
}
function renderLordAvatarHtml(av) {
  const url = lordAvatarUrl();
  if (url) return `<img class="lord-custom-ava" src="${escHtml(url)}" alt="Аватар Лорда">`;
  const a = av || lordAvatarObj();
  return img(a.file, a.el, a.cls);
}
function avaEditBadgeHtml() {
  return `<span class="ava-edit-badge" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg></span>`;
}
function lordFrameObj() {
  const id = lordProfile().frame_id;
  return LORD_FRAMES.find(f => f.id === id) || LORD_FRAMES[3];
}
function lordTitleObj() {
  const id = lordProfile().title_id;
  const t = LORD_TITLES.find(x => x.id === id) || LORD_TITLES[0];
  return state.player.level >= t.reqLvl ? t : LORD_TITLES[0];
}
function lordEquipTotals() {
  return (lordEquip && lordEquip.totals) || { hp: 0, atk: 0, armor: 0, crit_pct: 0 };
}
function lordRuneTotals() {
  return (runesData && runesData.totals) || { hp: 0, atk: 0, armor: 0, crit_pct: 0, execute_pct: 0, double_strike_pct: 0, evasion_pct: 0, regen_pct: 0 };
}
function lordEnchantTotals() {
  return (enchantsData && enchantsData.totals) || { hp: 0, atk: 0, armor: 0 };
}
function lordEnchantSlotMap() {
  const m = {};
  for (const s of ((enchantsData && enchantsData.slots) || [])) m[s.slot_key] = s;
  return m;
}
function lordCompanionTotals() {
  return (companionsData && companionsData.totals) || { hp: 0, atk: 0, armor: 0, hp_pct: 0, atk_pct: 0, armor_pct: 0, boss_dmg_pct: 0, loot_pct: 0, active_pet_skill: null };
}
function buildLord() {
  const p = state.player, tr = state.training, av = lordAvatarObj(), eq = lordEquipTotals(), rn = lordRuneTotals(), en = lordEnchantTotals(), cp = lordCompanionTotals(), tb = lordTalentBonuses();
  const hpFlat = 360 + (p.level - 1) * 55 + effLevels(tr.hp) * 65 + (eq.hp || 0) + (rn.hp || 0) + (en.hp || 0) + (cp.hp || 0);
  const atkFlat = 52 + (p.level - 1) * 9 + effLevels(tr.atk) * 12 + (eq.atk || 0) + (rn.atk || 0) + (en.atk || 0) + (cp.atk || 0);
  const armFlat = 16 + (p.level - 1) * 3 + effLevels(tr.armor) * 5 + (eq.armor || 0) + (rn.armor || 0) + (en.armor || 0) + (cp.armor || 0) + tb.armor_lord;
  const hp = hpFlat * (1 + (Number(eq.set_hp_pct || 0) + Number(cp.hp_pct || 0)) / 100);
  const atk = atkFlat * (1 + (Number(eq.set_atk_pct || 0) + Number(cp.atk_pct || 0)) / 100);
  const armor = armFlat * (1 + (Number(eq.set_armor_pct || 0) + Number(cp.armor_pct || 0)) / 100);
  const crit = 0.08 + tr.crit * 0.002 + ((eq.crit_pct || 0) + Number(eq.set_crit_pct || 0) + (rn.crit_pct || 0)) / 100;
  const fx = emptyFx();
  fx.regen = 0.03 + Math.min(0.12, Number(rn.regen_pct || 0) / 100);
  fx.execute = Math.min(0.40, Number(rn.execute_pct || 0) / 100);
  fx.doubleStrike = Math.min(0.28, Number(rn.double_strike_pct || 0) / 100);
  fx.evasion = Math.min(0.25, Number(rn.evasion_pct || 0) / 100);
  fx.petSkill = cp.active_pet_skill || null;
  fx.critDmg = effLevels(tr.crit) * 0.01 + tb.crit_dmg_lord;
  fx.armorPen = tb.armor_pen_lord;
  fx.resilience = tb.resilience_lord + (av.el === 'frost' ? 0.12 : 0);
  const pseudoUnit = { id: 'lord', name: '👑 ' + lordDisplayName(), file: av.file, cls: av.cls, tier: 7 };
  return makeFighter(pseudoUnit, av.el, hp, atk, armor, crit, fx, 'lord');
}

function buildAlly(unitId, slotIdx) {
  const unit = UNIT(unitId), c = state.cards[unitId], tr = state.training, rar = cardRarity(c), tb = lordTalentBonuses();
  const base = (1 + 0.08 * (c.level - 1)) * rar.mult * (1 + 0.05 * (c.stars || 0)) * ELEMENTS[c.element].mult;
  const fx = cardFx(unit, c);
  fx.critDmg += effLevels(tr.crit) * 0.015 + tb.crit_dmg_army;
  fx.armorPen += tb.armor_pen_army;
  fx.hpPct += tb.army_hp_pct;
  fx.atkPct += tb.army_atk_pct;
  fx.resilience += tb.resilience_army;
  const f = makeFighter(
    unit, c.element,
    unit.hp * base + effLevels(tr.hp) * 20,
    unit.atk * base * (1 + 0.03 * c.polish) + effLevels(tr.atk) * 4,
    unit.armor + 2 * c.polish + effLevels(tr.armor) * 2 + tb.armor_army,
    0.05 + 0.01 * c.polish + tr.crit * 0.0035,
    fx, unitId
  );
  f.rarityRank = rar.rank;
  f.row = (typeof slotIdx === 'number' && slotIdx >= 5) ? 'back' : 'front';
  return f;
}

function makeEnemy(unit, element, scale, mods) {
  mods = mods || {};
  const base = scale * ELEMENTS[element].mult;
  const f = makeFighter(
    unit, element,
    unit.hp * base * (mods.hp || 1),
    unit.atk * base * (mods.atk || 1),
    mods.armor != null ? mods.armor : unit.armor,
    0.05,
    Object.assign(emptyFx(), ELEMENTS[element].fx),
    unit.id
  );
  if (mods.name) f.name = mods.name;
  return f;
}

const power = f => Math.round(f.maxHp * 0.25 + f.atk * 3 + f.armor * 2 + Math.min(1.5, f.crit) * 40);
const squadPower = () => activeSquadIds().reduce((s, id) => s + power(buildAlly(id)), 0);
const lordPower = () => power(buildLord());

const EL_ICONS = {
  common:   'talents/rune_nature.webp',
  frost:    'talents/rune_frost.webp',
  infernal: 'talents/rune_fire.webp',
  ancient:  'talents/rune_light.webp',
  void:     'talents/rune_void.webp'
};
const elIcon = (el, size = 'sm') => gIcon(EL_ICONS[el] || EL_ICONS.common, size);

const BOSS_EL_ICONS = {
  common:   'battle/lord_rank.webp',
  frost:    'resources/boss_frost.webp',
  infernal: 'resources/boss_fire.webp',
  ancient:  'resources/boss_light.webp',
  void:     'resources/boss_void.webp'
};
const bossIcon = (el, size = 'sm') => gIcon(BOSS_EL_ICONS[el] || BOSS_EL_ICONS.common, size);

function renderCritMetrics(critVal, critDmg, inlineMode) {
  const totalPct = Math.round(critVal * 100);
  const basePct = Math.min(100, totalPct);
  const superPct = Math.max(0, totalPct - 100);
  const parts = [
    `<span class="inline-token">🎯 Крит: <b>${basePct}%</b></span>`
  ];
  if (superPct > 0) {
    parts.push(`<span class="inline-token" style="color:#fb7185">${gIcon('battle/crit_spark.webp', 'sm')} Сверхкрит: <b>+${superPct}%</b></span>`);
  }
  parts.push(`<span class="inline-token">${gIcon('battle/target_crit.webp', 'sm')} Крит. урон: <b>×${critDmg.toFixed(2)}</b></span>`);
  return inlineMode ? parts.join(' ') : parts.join('');
}

/* ============ БОЕВАЯ СИСТЕМА (Поддержка 1v1 Лорда и 5v5 Отряда + Сверхкрит) ============ */
const alive = l => l.filter(f => f.hp > 0);

function weightedPick(list) {
  const w = list.map(f => f.cls === 'ents' ? 2.5 : 1), sum = w.reduce((x, y) => x + y, 0);
  let r = Math.random() * sum;
  for (let i = 0; i < list.length; i++) { r -= w[i]; if (r <= 0) return list[i]; }
  return list[list.length - 1];
}

function strike(f, t, B, second, dmgScale) {
  const mates = alive(f.side === 'a' ? B.allies : B.enemies);
  if (t.evasion > 0 && Math.random() < t.evasion) {
    if (B) B.lastFx = { attackerUid: f.uid, targetUid: t.uid, damage: 0, isCrit: false };
    return `<span style="color:${f.side === 'a' ? '#86efac' : '#fca5a5'}">${f.name}</span> → ${t.name}: <b style="color:#38bdf8">Уклонение!</b>`;
  }
  let d = f.atk * (0.9 + Math.random() * 0.2) * (dmgScale || 1), tags = '';
  if (f.side === 'a' && B.rageOn) d *= 1.35;
  if (f.strongVs && f.strongVs === t.element && !(f.side === 'e' && B.opts.enemyNoCounter)) {
    d *= 1.5; tags += ` ${renderStatIcon('crit_dmg', 'стихия', { color: '#fb923c' })}`;
  }
  if (f.execute > 0 && t.hp < t.maxHp * 0.35) {
    d *= (1 + f.execute);
    tags += ' <span style="color:#f43f5e">Казнь</span>';
  }
  /* Эффективный шанс крита с учётом Стойкости (антикрит) цели */
  const effCrit = Math.max(0, (f.crit || 0) - (t.resilience || 0));
  let isCrit = false, critTag = '';
  if (effCrit >= 1 || Math.random() < effCrit) {
    isCrit = true;
    const superChance = Math.max(0, effCrit - 1);
    if (superChance > 0 && (superChance >= 1 || Math.random() < superChance)) {
      d *= (f.critDmg + 0.5);
      critTag = ` <span class="inline-token" style="color:#fb7185"><b>${gIcon('battle/crit_spark.webp', 'sm')} Сверхкрит!</b></span>`;
    } else {
      d *= f.critDmg;
      critTag = ` <span class="inline-token">${gIcon('battle/target_crit.webp', 'sm')} крит</span>`;
    }
  }
  d *= 100 / (100 + t.armor * (1 - f.armorPen));
  d *= (1 - t.dmgReduce);
  if (f.side === 'e' && (t.uid === 'lord' || t.unitId === 'lord') && B.stoneSkin > 0) {
    d *= 0.5;
    B.stoneSkin--;
    tags += ' <span style="color:#bae6fd">🪨Кам.кожа −50%</span>';
  }
  d = Math.max(1, Math.round(d));
  t.hp -= d;
  if (B) {
    B.lastFx = { attackerUid: f.uid, targetUid: t.uid, damage: d, isCrit: !!isCrit };
  }
  if (second) {
    tags += ` <span class="inline-token">${gIcon('battle/double_strike.webp', 'sm')}${isCrit ? 'двойной крит' : 'двойной'}</span>`;
  } else if (isCrit) {
    tags += critTag;
  }
  if (t.thorns && t.hp > 0) {
    const r = Math.round(d * t.thorns);
    f.hp -= r;
    tags += ` <span class="inline-token">${gIcon('battle/thorns_reflect.webp', 'sm')}−${r}</span>`;
  }
  if (f.lifesteal) f.hp = Math.min(f.maxHp, f.hp + d * f.lifesteal);
  if (f.allyHeal) {
    const wm = mates.sort((x, y) => x.hp / x.maxHp - y.hp / y.maxHp)[0];
    if (wm) wm.hp = Math.min(wm.maxHp, wm.hp + d * f.allyHeal);
  }
  return `<span style="color:${f.side === 'a' ? '#86efac' : '#fca5a5'}">${f.name}</span> → ${t.name}: <b>${d}</b>${tags}${t.hp <= 0 ? ' ☠' : ''}${f.hp <= 0 ? ' (погиб от шипов ☠)' : ''}`;
}

function* roundGen(B) {
  B.round++; B.waveRounds++;
  B.rageOn = B.rageNext; B.rageNext = false;
  yield { text: `<b style="color:#64748b">— Раунд ${B.round} —</b>${B.rageOn ? ' <span style="color:#f97316">🔥 Ярость: +35% урона в этот ход</span>' : ''}` };
  for (const side of ['a', 'e']) {
    const group = side === 'a' ? B.allies : B.enemies;
    for (const f of group) {
      if (f.hp <= 0) continue;
      if (!alive(side === 'a' ? B.enemies : B.allies).length) return;
      const mates = alive(group);
      if (f.regen && f.hp < f.maxHp) f.hp = Math.min(f.maxHp, f.hp + f.maxHp * f.regen);
      if (f.healAura) mates.forEach(m => m.hp = Math.min(m.maxHp, m.hp + m.maxHp * f.healAura));
      if (f.petSkill && B.round % 3 === 0 && f.hp > 0) {
        const foesPet = alive(side === 'a' ? B.enemies : B.allies);
        const matesPet = alive(group);
        if (foesPet.length) {
          const ps = f.petSkill;
          let pParts = [];
          if (ps.heal_pct > 0 && matesPet.length) {
            if (ps.aoe_heal) {
              let totH = 0;
              matesPet.forEach(m => {
                const bh = m.hp;
                m.hp = Math.min(m.maxHp, m.hp + m.maxHp * (ps.heal_pct / 100));
                totH += Math.round(m.hp - bh);
              });
              if (totH > 0) pParts.push(`<span style="color:#4ade80">+${fmt(totH)} HP всем (${matesPet.length} союз.)</span>`);
            } else {
              const ht = matesPet.reduce((low, m) => (m.hp / Math.max(1, m.maxHp) < low.hp / Math.max(1, low.maxHp) ? m : low), matesPet[0]);
              const bh = ht.hp;
              ht.hp = Math.min(ht.maxHp, ht.hp + ht.maxHp * (ps.heal_pct / 100));
              const hAmt = Math.round(ht.hp - bh);
              if (hAmt > 0) pParts.push(`<span style="color:#4ade80">+${fmt(hAmt)} HP (${escHtml(ht.name)})</span>`);
            }
          }
          if (ps.dmg_pct > 0) {
            const pen = Math.min(0.95, Number(ps.armor_pen || 0));
            const targets = ps.aoe_dmg ? foesPet : [foesPet[0]];
            let totD = 0, kills = 0;
            targets.forEach(dt => {
              const d = Math.max(1, Math.round(f.atk * (ps.dmg_pct / 100) * (100 / (100 + dt.armor * (1 - pen)))));
              dt.hp = Math.max(0, dt.hp - d);
              totD += d;
              if (dt.hp <= 0) kills++;
            });
            B.lastFx = { attackerUid: f.uid, targetUid: targets[0].uid, damage: totD, isCrit: false };
            if (ps.aoe_dmg) {
              pParts.push(`<b>−${fmt(totD)}</b> по всем (${targets.length} цел.)${kills > 0 ? ` <span class="inline-token">${gIcon('battle/skull_ko.webp', 'sm')}${kills > 1 ? '×' + kills : ''}</span>` : ''}`);
            } else {
              pParts.push(`<b>−${fmt(totD)}</b> по ${escHtml(targets[0].name)}${kills > 0 ? ` ${gIcon('battle/skull_ko.webp', 'sm')}` : ''}`);
            }
          }
          if (pParts.length) {
            yield { text: `<span style="color:#c084fc"><b>★ ${escHtml(ps.pet_name)}</b> (${escHtml(ps.skill_name)}):</span> ${pParts.join(' · ')}` };
          }
        }
      }
      const shotMults = [1];
      if (f.doubleShot && Math.random() < f.doubleShot) shotMults.push(1);
      if (f.doubleStrike && Math.random() < f.doubleStrike) shotMults.push(0.55);
      for (let k = 0; k < shotMults.length && f.hp > 0; k++) {
        const foes = alive(side === 'a' ? B.enemies : B.allies);
        if (!foes.length) break;
        let t;
        if (side === 'a') {
          if (!B.focus || B.focus.hp <= 0) B.focus = foes[0];
          t = B.focus;
        } else {
          const front = foes.filter(x => x.row === 'front');
          t = weightedPick(front.length ? front : foes);
        }
        yield { text: strike(f, t, B, k > 0, shotMults[k]) };
      }
    }
  }
}

/* ============ ОПЫТ АККАУНТА И КАРТОЧЕК ============ */
function addAccountXp(n) {
  const p = state.player;
  p.xp += n;
  let ups = 0;
  while (p.xp >= accountXpNeed(p.level)) {
    p.xp -= accountXpNeed(p.level);
    p.level++;
    ups++;
    state.gold += 250;
    state.gems += 5;
    state.keys += 1;
    state.rift_stones = (state.rift_stones || 0) + 1;
    state.ingots += 2;
    state.energy = Math.max(state.energy, getMaxEnergy());
    state.energyTs = serverNow();
  }
  if (ups) {
    toast(`${gIcon('battle/trophy_victory.webp', 'sm')} Уровень Лорда ${p.level}! Макс. энергия +${ups * ENERGY_PER_ACC_LVL} (${getMaxEnergy()} ⚡), +${ups * 250} 🪙, +${ups * 5} 💎, +${ups * 2} 🟨`, 'lvl_up', ups);
  }
  return ups;
}

function addCardXp(id, n) {
  const c = state.cards[id];
  if (!c) return 0;
  const cap = cardLevelCap(c);
  if (c.level >= cap) return 0;
  let ups = 0;
  c.xp += n;
  while (c.level < cap && c.xp >= cardXpNeed(c.level)) {
    c.xp -= cardXpNeed(c.level);
    c.level++;
    ups++;
  }
  if (c.level >= cap) c.xp = 0;
  return ups;
}
function giveSquadXp(n) {
  let ups = 0;
  activeSquadIds().forEach(id => { ups += addCardXp(id, n); });
  return ups;
}

function rollConsumableDrops(chanceMul) {
  const m = chanceMul || 1;
  const got = [];
  if (Math.random() < 0.28 * m) { state.potions.heal++; got.push('+1 🧪'); }
  if (Math.random() < 0.22 * m) { state.potions.bomb++; got.push('+1 💣'); }
  if (Math.random() < 0.20 * m) { state.potions.skin++; got.push('+1 🪨'); }
  if (Math.random() < 0.18 * m) { state.potions.rage++; got.push('+1 ⚗️'); }
  return got;
}

/* ============ ПОХОД (ДУЭЛЬ ЛОРДА 1 НА 1) ============ */
const FOE_EL_TRAITS = {
  common:   { short: 'Реген +6%',      hpMul: 1.08, atkMul: 1.0,  armMul: 1.0,  critAdd: 0,    critDmg: 1.5,  regen: 0.06, dmgReduce: 0,    allyHeal: 0,    lifesteal: 0,    armorPen: 0,    resilience: 0 },
  frost:    { short: 'Щит −22% ур.',   hpMul: 1.0,  atkMul: 1.0,  armMul: 1.20, critAdd: 0,    critDmg: 1.5,  regen: 0,    dmgReduce: 0.22, allyHeal: 0,    lifesteal: 0,    armorPen: 0,    resilience: 0.12 },
  infernal: { short: 'Крит ×1.85',     hpMul: 0.92, atkMul: 1.10, armMul: 0.95, critAdd: 0.14, critDmg: 1.85, regen: 0,    dmgReduce: 0,    allyHeal: 0,    lifesteal: 0,    armorPen: 0,    resilience: 0 },
  ancient:  { short: 'Отхил +18%',    hpMul: 1.02, atkMul: 1.0,  armMul: 1.10, critAdd: 0,    critDmg: 1.5,  regen: 0,    dmgReduce: 0,    allyHeal: 0.18, lifesteal: 0,    armorPen: 0,    resilience: 0 },
  void:     { short: 'Вампир 25%',     hpMul: 0.96, atkMul: 1.05, armMul: 1.0,  critAdd: 0.05, critDmg: 1.55, regen: 0,    dmgReduce: 0,    allyHeal: 0,    lifesteal: 0.25, armorPen: 0.25, resilience: 0 }
};

function stageInfo(g) {
  const ch = Math.floor(g / STAGES_PER_CHAPTER), n = g % STAGES_PER_CHAPTER;
  const chap = CAMPAIGN_CHAPTERS[ch], foe = chap.foes[n];
  return { g, ch, n, id: `${ch + 1}-${n + 1}`, chap, foe, elite: !!foe.elite, boss: !!foe.boss };
}

function buildCampaignFoe(g) {
  const si = stageInfo(g), foe = si.foe, el = ELEMENTS[foe.el];
  const tr = FOE_EL_TRAITS[foe.el] || FOE_EL_TRAITS.common;
  const maxHp = Math.round(foe.hp * tr.hpMul);
  const atk = Math.round(foe.atk * tr.atkMul);
  const armor = Math.round(foe.armor * tr.armMul);
  const baseRes = tr.resilience + (si.boss ? 0.15 + Math.min(0.20, si.ch * 0.01) : (si.elite ? 0.08 + Math.min(0.12, si.ch * 0.006) : 0));
  return {
    uid: 'foe_' + g, unitId: foe.file, name: foe.name, isBoss: !!si.boss, isElite: !!si.elite,
    traitShort: tr.short,
    file: foe.file, cls: foe.cls, tier: si.ch + 1,
    element: foe.el, color: el.color, strongVs: null,
    maxHp, hp: maxHp, atk, armor,
    crit: (si.boss ? 0.12 : (si.elite ? 0.08 : 0.06)) + tr.critAdd, critDmg: tr.critDmg,
    resilience: baseRes,
    doubleShot: 0, armorPen: tr.armorPen, thorns: 0, dmgReduce: tr.dmgReduce, healAura: 0,
    lifesteal: tr.lifesteal, regen: tr.regen, allyHeal: tr.allyHeal
  };
}

function campaignRewards(g) {
  const si = stageInfo(g), b = (si.boss ? 1.75 : (si.elite ? 1.3 : 1)) * clanMult();
  return {
    gold: Math.round((130 + g * 32) * b),
    xp: Math.round((34 + g * 7) * b),
    wood: Math.round((22 + g * 5) * (si.boss ? 1.6 : (si.elite ? 1.25 : 1))),
    ore: Math.max(1, Math.round((2 + Math.floor(g / 4)) * (si.boss ? 1.6 : (si.elite ? 1.25 : 1)))),
    ingots: si.boss ? si.chap.ingots : (si.elite ? 2 : 1)
  };
}

/* Шанс 18% выпадения дубликата карточки с перевесом в сторону T1–T2 */
function rollDuplicate18() {
  if (Math.random() >= 0.18) return null;
  const pool = UNITS.filter(isUnitChapterUnlocked);
  if (!pool.length) return null;
  const low = pool.filter(u => u.tier <= 2);
  const u = (low.length && Math.random() < 0.75) ? pick(low) : pick(pool);
  if (!state.cards[u.id]) state.cards[u.id] = newCard();
  state.cards[u.id].dupes += 1;
  return u;
}

function fightCampaign(g) {
  if (g > state.campaign.cleared || g >= TOTAL_STAGES) return;
  if (!spendEnergy(CAMPAIGN_ENERGY_COST)) return;
  renderHUD();
  const si = stageInfo(g), lord = buildLord(), foe = buildCampaignFoe(g);
  startBattle(`${gIcon('battle/attack_swords.webp', 'sm')} Поход ${si.id}: ${foe.name}`, [lord], [[foe]], {
    mode: 'lord',
    enemyNoCounter: true,
    onRetry: () => fightCampaign(g),
    onNext: () => (g + 1 < TOTAL_STAGES && g + 1 <= state.campaign.cleared) ? fightCampaign(g + 1) : null,
    backTab: 'campaign'
  }, res => {
    if (res.win) {
      const r = campaignRewards(g), first = g === state.campaign.cleared;
      state.gold += r.gold; state.wood += r.wood; state.ore += r.ore;
      state.stats.wins++; if (first) state.campaign.cleared++;
      ui.chapter = currentCampaignChapter();
      const ingotGain = si.boss ? (first ? r.ingots : 2) : r.ingots;
      state.ingots += ingotGain;
      const dupUnit = rollDuplicate18();
      let unlockMsg = '';
      let chestBtn = '';
      if (si.boss) {
        state.keys += 1;
        if (first && si.chap.unlockUnitId) {
          const uu = UNIT(si.chap.unlockUnitId);
          unlockMsg = `<br><span class="inline-token">${gIcon('battle/warrior_card.webp', 'sm')} <b style="color:#fde047">Глава ${si.chap.num} пройдена! Открыта карточка: ${uu.name} (T${uu.tier}) — доступна в Городе!</b></span>`;
        }
        const chestId = 'ch_' + Date.now() + '_' + si.ch;
        state.inventory.chests.push({
          id: chestId,
          chIdx: si.ch,
          name: si.chap.chestType.name,
          icon: si.chap.chestType.icon,
          color: si.chap.chestType.color
        });
        chestBtn = `<div class="muted" style="margin-top:6px;color:#86efac">✓ ${gIcon(si.chap.chestType.icon, 'sm')} «${si.chap.chestType.name}» добавлен в Инвентарь (+1 🗝️)</div>` +
          `<button class="btn btn-gold" style="margin-top:6px" onclick="openInventoryChestById('${chestId}')">${gIcon(si.chap.chestType.icon, 'sm')} Открыть сейчас (1 🗝️)</button>`;
      }
      const drops = rollConsumableDrops(si.boss ? 1.8 : 1);
      addAccountXp(r.xp);
      return `<div class="result win"><b>${gIcon('battle/trophy_victory.webp', 'sm')} Лорд одержал победу! (Этап ${si.id})</b><br>` +
        `<span class="inline-token">+${fmt(r.gold)} 🪙</span> · <span class="inline-token">+${r.xp} ${gIcon('battle/xp_rune.webp', 'sm')}</span> · <span class="inline-token">+${r.wood} 🌲</span> · <span class="inline-token">+${r.ore} ⛏️</span> · <b class="inline-token">+${ingotGain} 🟨</b>` +
        (dupUnit ? `<br><span class="inline-token">${gIcon('battle/warrior_card.webp', 'sm')} Дубликат: <b style="color:#d8b4fe">${dupUnit.name} +1</b></span>` : '') +
        (drops.length ? ` · ${drops.map(d => `<span class="inline-token">${d}</span>`).join(' ')}` : '') +
        unlockMsg +
        chestBtn +
        `</div>`;
    }
    return `<div class="result lose"><b>💀 Лорд пал в дуэли (${si.id})</b><br>Прокачай Здоровье, Атаку и Защиту в «Тренировке Лорда» или примени 💣 Огненную бомбу и 🪨 Каменную кожу!</div>`;
  });
}

let activeChest = null;
function openInventoryChestById(chestId) {
  const idx = state.inventory.chests.findIndex(x => x.id === chestId);
  if (idx < 0) return toast('Сундук уже открыт', 'ch_gone');
  openInventoryChest(idx);
}
function openInventoryChest(idx) {
  const item = state.inventory.chests[idx];
  if (!item) return;
  const chap = CAMPAIGN_CHAPTERS[item.chIdx] || CAMPAIGN_CHAPTERS[0];
  activeChest = { chestId: item.id, chIdx: item.chIdx, chap, opened: false, loot: null };
  $('battleResultModal').hidden = true;
  $('chestModal').hidden = false;
  renderChapterChestModal();
}
function openChapterChestModal(chIdx) {
  const chap = CAMPAIGN_CHAPTERS[chIdx] || CAMPAIGN_CHAPTERS[0];
  activeChest = { chestId: null, chIdx, chap, opened: false, loot: null };
  $('chestModal').hidden = false;
  renderChapterChestModal();
}
function renderChapterChestModal() {
  if (!activeChest) return;
  const { chap, opened, loot } = activeChest;
  const ct = chap.chestType;
  if (!opened) {
    $('chestBox').innerHTML = rich(`
      <div class="chest-ico">${gIcon(ct.icon, 'lg')}</div>
      <h3 style="color:${ct.color};margin-bottom:4px">${ct.name}</h3>
      <div class="muted">Награда за победу над боссом Главы ${chap.num} «${chap.name}»!</div>
      <div class="chest-loot">
        Внутри вас ждут:<br>
        👑 Крупный буст Опыта Лорда · 🪙 Золото · 📜 Свитки опыта<br>
        🟨 Золотые слитки · 💎 Самоцветы · шанс <b>18%</b> на дубликат воина
      </div>
      <button class="btn btn-gold" ${state.keys < 1 ? 'disabled' : ''} onclick="claimOpenChapterChest()"><span class="inline-token">${gIcon(ct.icon, 'sm')} Открыть ящик (1 🗝️)</span></button>
      ${state.keys < 1 ? '<div class="muted" style="color:#fca5a5;margin-top:4px">Нужен Золотой ключ! Их дают за уровень Лорда, боссов и в лавке клана.</div>' : ''}
    `);
  } else {
    $('chestBox').innerHTML = rich(`
      <div class="chest-ico">${gIcon('battle/chest_opened.webp', 'lg')}</div>
      <h3 style="color:${ct.color};margin-bottom:4px">${ct.name} открыт!</h3>
      <div class="chest-loot">
        <span class="inline-token">👑 Опыт Лорда: <b>+${fmt(loot.xp)} XP</b></span><br>
        <span class="inline-token">🪙 Золото: <b>+${fmt(loot.gold)}</b></span> · <span class="inline-token">📜 Свитки: <b>+${loot.scrolls}</b></span><br>
        <span class="inline-token">🟨 Слитки: <b>+${loot.ingots}</b></span> · <span class="inline-token">💎 Самоцветы: <b>+${loot.gems}</b></span>
        ${loot.dup ? `<br><span class="inline-token">${gIcon('battle/warrior_card.webp', 'sm')} Дубликат: <b style="color:#d8b4fe">${loot.dup.name} +1</b></span>` : ''}
      </div>
      <button class="btn" onclick="finishChapterChestModal()">✓ Забрать и перейти далее</button>
    `);
  }
}
function claimOpenChapterChest() {
  if (!activeChest || activeChest.opened) return;
  if (state.keys < 1) return toast('Нужен Золотой ключ (🗝️) для открытия сундука!', 'no_key');
  state.keys--;
  const ch = activeChest.chIdx;
  const xp = Math.round((140 + ch * 45) * clanMult());
  const gold = Math.round((800 + ch * 320) * clanMult());
  const scrolls = 5 + Math.floor(ch / 2) * 2;
  const ingots = 4 + Math.floor(ch / 2);
  const gems = 5 + ch;
  state.gold += gold;
  state.scrolls += scrolls;
  state.ingots += ingots;
  state.gems += gems;
  const dup = rollDuplicate18();
  if (activeChest.chestId) {
    state.inventory.chests = state.inventory.chests.filter(x => x.id !== activeChest.chestId);
  }
  addAccountXp(xp);
  activeChest.opened = true;
  activeChest.loot = { xp, gold, scrolls, ingots, gems, dup };
  save(true);
  renderHUD();
  renderChapterChestModal();
}
function finishChapterChestModal() {
  $('chestModal').hidden = true;
  activeChest = null;
  if (replay) closeBattle(true);
  ui.chapter = currentCampaignChapter();
  if (ui.tab !== 'inventory') ui.tab = 'campaign';
  save(true);
  render();
  window.scrollTo(0, 0);
}

/* ============ ОХОТНИЧЬИ УГОДЬЯ (15 ЛОКАЦИЙ 5 НА 5 + БЛИЦ) ============ */
function buildHuntWave(idx) {
  const loc = HUNT_LOCATIONS[idx];
  const wave = [];
  for (let i = 0; i < 5; i++) {
    const tier = rndInt(loc.tierRange[0], loc.tierRange[1]);
    const u = pick(UNITS.filter(x => x.tier === tier));
    const el = pick(loc.els);
    wave.push(makeEnemy(u, el, 1));
  }
  const raw = wave.reduce((s, f) => s + power(f), 0) || 1;
  const sc = clamp(loc.recPower / raw, 0.25, 18);
  return wave.map(f => makeEnemy(UNIT(f.unitId), f.element, sc));
}

function huntRecPower(idx) {
  return HUNT_LOCATIONS[idx].recPower;
}

function rollHuntCardDrop(loc) {
  if (Math.random() >= 0.18) return null;
  const maxT = (loc && loc.maxDupTier) || 2;
  const pool = UNITS.filter(u => isUnitChapterUnlocked(u) && u.tier <= maxT);
  if (!pool.length) return null;
  const low = pool.filter(u => u.tier <= 2);
  const u = (low.length && Math.random() < 0.65) ? pick(low) : pick(pool);
  if (!state.cards[u.id]) state.cards[u.id] = newCard();
  state.cards[u.id].dupes += 1;
  return { unit: u, text: `${u.name} +1 дубл.` };
}

function awardSingleHuntLoot(loc) {
  const cm = clanMult();
  const gold = Math.round(rndInt(loc.gold[0], loc.gold[1]) * cm);
  const xp = Math.round(loc.xp * cm);
  const cardXp = Math.round(loc.cardXp * cm);
  const scrolls = rndInt(loc.scrolls[0], loc.scrolls[1]);
  const ore = rndInt(loc.ore[0], loc.ore[1]);
  const wood = rndInt(loc.wood[0], loc.wood[1]);
  const ingots = Math.random() < loc.ingotChance ? 1 : 0;
  state.gold += gold; state.scrolls += scrolls; state.ore += ore; state.wood += wood; state.ingots += ingots;
  const drops = rollConsumableDrops(1.1);
  const cardDrop = rollHuntCardDrop(loc);
  addAccountXp(xp);
  const cardUps = giveSquadXp(cardXp);
  return { gold, scrolls, ore, wood, ingots, xp, cardXp, cardUps, drops, cardDrop };
}

function fightHunt(idx) {
  const loc = HUNT_LOCATIONS[idx];
  if (state.player.level < loc.reqLvl) return toast(`🔒 Локация откроется на ${loc.reqLvl} ур. аккаунта!`, 'lock_hunt');
  if (!activeSquadIds().length) return toast('Собери отряд во вкладке «Армия»!', 'no_squad');
  if (!spendEnergy(HUNT_ENERGY_COST)) return;
  renderHUD();
  startBattle(`${gIcon(loc.icon, 'sm')} Охота: ${loc.name}`, buildActiveSquad(), [buildHuntWave(idx)], { mode: 'squad', onNext: () => fightHunt(idx), nextLabel: 'Повторить', onRetry: () => fightHunt(idx), backTab: 'hunt' }, res => {
    if (res.win) {
      const first = !state.hunt.cleared[loc.id];
      state.stats.wins++; state.hunt.cleared[loc.id] = true;
      const L = awardSingleHuntLoot(loc);
      const html = `<div class="result win"><b>${gIcon('battle/trophy_victory.webp', 'sm')} Успешная охота: ${loc.name}!</b><br>` +
        `<span class="inline-token">+${fmt(L.gold)} 🪙</span> · <span class="inline-token">+${L.scrolls} 📜</span> · <span class="inline-token">+${L.ore} ⛏️</span> · <span class="inline-token">+${L.wood} 🌲</span> · <span class="inline-token">+${L.xp} ${gIcon('battle/xp_rune.webp', 'sm')} Лорду</span> · <span class="inline-token">+${L.cardXp} ${gIcon('battle/xp_rune.webp', 'sm')} картам</span>` +
        (L.ingots ? ` · <b class="inline-token" style="color:#fde047">+${L.ingots} 🟨</b>` : '') +
        (L.drops.length ? ` · ${L.drops.map(d => `<span class="inline-token">${d}</span>`).join(' ')}` : '') +
        (L.cardDrop ? `<br><span class="inline-token">${gIcon('battle/warrior_card.webp', 'sm')} Трофей воина: <b style="color:#d8b4fe">${L.cardDrop.text}</b></span>` : '') +
        (first ? `<br>⚡ <b>Открыт Блиц-фарм (x1 / x3 / x5 / x10) для этой локации!</b>` : '') +
        `</div>`;
      ui.huntLootHtml = html;
      return html;
    }
    return `<div class="result lose"><b>💀 Отряд отступил из локации «${loc.name}»</b><br>Усиль карточки в «Моей Армии» или прокачай «Тренировку Лорда».</div>`;
  });
}

function blitzHunt(idx, times) {
  const loc = HUNT_LOCATIONS[idx];
  if (!state.hunt.cleared[loc.id]) return;
  if (!activeSquadIds().length) return toast('Собери отряд во вкладке «Армия»!', 'no_squad');
  const cost = HUNT_ENERGY_COST * times;
  if (!spendEnergy(cost)) return;

  const sum = { gold: 0, scrolls: 0, ore: 0, wood: 0, ingots: 0, xp: 0, cardXp: 0, cardUps: 0, drops: {}, cardCounts: {} };
  for (let i = 0; i < times; i++) {
    const L = awardSingleHuntLoot(loc);
    sum.gold += L.gold; sum.scrolls += L.scrolls; sum.ore += L.ore; sum.wood += L.wood;
    sum.ingots += L.ingots; sum.xp += L.xp; sum.cardXp += L.cardXp; sum.cardUps += L.cardUps;
    L.drops.forEach(d => {
      const tok = d.replace('+1 ', '');
      sum.drops[tok] = (sum.drops[tok] || 0) + 1;
    });
    if (L.cardDrop && L.cardDrop.unit) {
      const cid = L.cardDrop.unit.id;
      if (!sum.cardCounts[cid]) sum.cardCounts[cid] = { name: L.cardDrop.unit.name, count: 0 };
      sum.cardCounts[cid].count += 1;
    }
  }
  const dropStr = Object.keys(sum.drops).map(k => `<span class="inline-token">+${sum.drops[k]} ${k}</span>`).join(' · ');
  const groupedCards = Object.values(sum.cardCounts);
  ui.huntLootHtml = `
    <b><span class="inline-token">${gIcon('battle/speed_x2.webp', 'sm')} Блиц ×${times}</span> — ${loc.name} · <span class="inline-token">−${cost} ⚡</span></b><br>
    Опыт Лорда: <span class="inline-token"><b>+${fmt(sum.xp)}</b> ${gIcon('battle/xp_rune.webp', 'sm')}</span> · Карточкам: <span class="inline-token"><b>+${fmt(sum.cardXp)}</b> ${gIcon('battle/xp_rune.webp', 'sm')}</span>${sum.cardUps ? ` <span class="inline-token">+${sum.cardUps} ур.</span>` : ''}<br>
    Добыча: <span class="inline-token"><b>+${fmt(sum.gold)}</b> 🪙</span> · <span class="inline-token"><b>+${sum.scrolls}</b> 📜</span> · <span class="inline-token">+${sum.ore} ⛏️</span> · <span class="inline-token">+${sum.wood} 🌲</span>
    ${dropStr ? ` · ${dropStr}` : ''}
    ${groupedCards.length ? `<br>Дубликаты: ${groupedCards.map(c => `<span class="inline-token" style="color:#d8b4fe">${gIcon('battle/warrior_card.webp', 'sm')} <b>${c.name} +${c.count} дубл.</b></span>`).join(', ')}` : ''}
    ${sum.ingots ? `<br><b class="inline-token" style="color:#fde047">Редкая находка: +${sum.ingots} 🟨!</b>` : ''}`;
  save(true);
  render();
  const hb = $('huntLootBox');
  if (hb) hb.scrollTop = 0;
  toast(`⚡ Блиц ${loc.name}: +${fmt(sum.gold)} 🪙, +${sum.scrolls} 📜${sum.ingots ? `, +${sum.ingots} 🟨!` : ''}`, 'blitz_' + loc.id, times);
}

/* ============ АРЕНА И РАЗЛОМЫ (5 НА 5) ============ */
function genEnemySquad(target, elPicker) {
  const tiers = activeSquadIds().map(id => UNIT(id).tier);
  const avg = tiers.length ? Math.round(tiers.reduce((a, b) => a + b, 0) / tiers.length) : 1;
  const list = [];
  for (let i = 0; i < 5; i++) {
    const tier = clamp(avg + rndInt(-1, 1), 1, 7);
    list.push({ id: pick(UNITS.filter(u => u.tier === tier)).id, el: elPicker(), scale: 1 });
  }
  const raw = list.reduce((s, x) => s + power(makeEnemy(UNIT(x.id), x.el, 1)), 0);
  const sc = clamp(target / raw, 0.2, 14);
  list.forEach(x => { x.scale = sc; });
  return list;
}
const buildEnemySquad = list => list.map(x => makeEnemy(UNIT(x.id), x.el, x.scale));

function genOpponents() {
  const my = Math.max(300, squadPower()), names = ARENA_NAMES.slice().sort(() => Math.random() - 0.5);
  state.arena.opponents = Object.keys(ARENA_KINDS).map((k, i) => {
    const kind = ARENA_KINDS[k], target = my * kind.power * (0.95 + Math.random() * 0.1);
    return {
      kind: k, name: names[i],
      rating: Math.max(0, state.trophies + kind.ratingOffset + rndInt(-15, 15)),
      power: Math.round(target),
      units: genEnemySquad(target, () => pick(ELEMENT_ORDER))
    };
  });
}

async function claimAdReward(rewardType) {
  if (rewardType !== 'arena_ticket' || adBusy) return;
  if (authToken && !isOfflineMode) {
    adBusy = true;
    render();
    try {
      const res = await fetch('/api/claim-ad-reward', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
        body: JSON.stringify({ reward_type: 'arena_ticket' })
      });
      const data = await res.json();
      if (!res.ok) return toast(data.detail || 'Ошибка получения бонуса', 'ad_err');
      state.arena_tickets = Number(data.arena_tickets);
      state.arena_ticket_day = data.arena_ticket_day || state.arena_ticket_day;
      state.ad_ticket_claims = Number(data.ad_ticket_claims);
      state.ad_ticket_day = data.ad_ticket_day;
      if (typeof data._rev === 'number') state._rev = data._rev;
      syncServerTime(data.server_time_ms);
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
      const left = typeof data.ad_left === 'number' ? data.ad_left : Math.max(0, 3 - state.ad_ticket_claims);
      toast(`${gIcon('battle/arena_ticket.webp', 'sm')} Получен +1 Билет Арены (осталось ${left}/3 сегодня)`, 'ad_ok', 1);
    } catch (e) {
      toast('Нет связи с сервером', 'ad_net');
    } finally {
      adBusy = false;
      render();
    }
    return;
  }
  syncArenaTickets();
  if ((state.ad_ticket_claims || 0) >= 3) {
    return toast('Дневной лимит бонусных билетов исчерпан (3/3)', 'ad_lim');
  }
  state.arena_tickets = Number(state.arena_tickets || 0) + 1;
  state.ad_ticket_claims = Number(state.ad_ticket_claims || 0) + 1;
  save(); render();
  toast(`${gIcon('battle/arena_ticket.webp', 'sm')} Получен +1 Билет Арены (осталось ${3 - state.ad_ticket_claims}/3 сегодня)`, 'ad_ok', 1);
}

async function fightArena(i) {
  if (arenaBusy) return;
  if (!activeSquadIds().length) return toast('Собери отряд во вкладке «Армия»!', 'no_squad');
  if (authToken && !isOfflineMode) {
    arenaBusy = true;
    try {
      const res = await fetch('/api/arena/spend-ticket', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + authToken }
      });
      const data = await res.json();
      if (!res.ok) return toast(data.detail || 'Нет Билетов Арены!', 'no_tkt');
      state.arena_tickets = Number(data.arena_tickets);
      state.arena_ticket_day = data.arena_ticket_day || state.arena_ticket_day;
      state.ad_ticket_claims = Number(data.ad_ticket_claims);
      state.ad_ticket_day = data.ad_ticket_day || state.ad_ticket_day;
      if (typeof data._rev === 'number') state._rev = data._rev;
      syncServerTime(data.server_time_ms);
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    } catch (e) {
      return toast('Нет связи с сервером', 'ar_net');
    } finally {
      arenaBusy = false;
    }
  } else {
    syncArenaTickets();
    if ((state.arena_tickets || 0) < 1) return toast('Нет Билетов Арены! Возьмите бонус дня или ждите 04:00 UTC.', 'no_tkt');
    state.arena_tickets--;
    save(true);
  }
  renderHUD();
  const opp = state.arena.opponents[i], kind = ARENA_KINDS[opp.kind];
  startBattle(`${gIcon('battle/bld_arena.webp', 'sm')} Арена: ${opp.name} (${kind.label})`, buildActiveSquad(), [buildEnemySquad(opp.units)], { mode: 'squad', backTab: 'arena' }, res => {
    const before = leagueOf(state.trophies).name;
    let html;
    if (res.win) {
      state.stats.wins++; state.trophies += kind.win; state.tokens += kind.tokens; state.ingots += kind.ingots; state.arena.wins++;
      const cm = clanMult(), gold = Math.round((160 + kind.power * 150) * cm);
      state.gold += gold; giveSquadXp(Math.round(25 * cm)); addAccountXp(Math.round(25 * cm));
      const dr = rollConsumableDrops(0.8);
      const after = leagueOf(state.trophies);
      html = `<div class="result win"><b>${gIcon('battle/trophy_victory.webp', 'sm')} Победа над ${opp.name}!</b><br><span class="inline-token">+${kind.win} 🏆</span> · <span class="inline-token">+${kind.tokens} ${gIcon('resources/arena_medal.webp', 'sm')}</span> · <b class="inline-token">+${kind.ingots} 🟨</b> · <span class="inline-token">+${fmt(gold)} 🪙</span>${dr.length ? ' · ' + dr.map(d => `<span class="inline-token">${d}</span>`).join(' ') : ''}${after.name !== before ? `<br>${gIcon('battle/trophy_victory.webp', 'sm')} Новая лига: ${gIcon(after.icon, 'sm')} ${after.name}` : ''}</div>`;
    } else {
      const loss = Math.min(state.trophies, kind.lose);
      state.trophies -= loss; state.tokens += 1; state.arena.losses++;
      html = `<div class="result lose"><b>${gIcon('battle/skull_ko.webp', 'sm')} Поражение от ${opp.name}</b><br><span class="inline-token">−${loss} 🏆</span> · <span class="inline-token">+1 ${gIcon('resources/arena_medal.webp', 'sm')}</span> медаль утешения</div>`;
    }
    genOpponents();
    return html;
  });
}

function fightRift(key) {
  if (!activeSquadIds().length) return toast('Собери отряд во вкладке «Армия»!', 'no_squad');
  if ((state.rift_stones || 0) < 1) return toast('Нет Камней Разлома! Их дают уровень Лорда и лавка клана.', 'no_keys');
  const lv = RIFT_LEVELS[ui.riftLevel[key]], rift = RIFTS.find(r => r.key === key);
  state.rift_stones--;
  const target = Math.max(300, squadPower()) * lv.power;
  renderHUD();
  startBattle(`${gIcon('resources/rift_portal.webp', 'sm')} ${rift.title} — ${lv.name}`, buildActiveSquad(), [buildEnemySquad(genEnemySquad(target, () => key))], { mode: 'squad', enemyNoCounter: true, onRetry: () => fightRift(key), backTab: 'rifts' }, res => {
    if (res.win) {
      const c = rndInt(lv.contracts[0], lv.contracts[1]);
      const wd = 35 * (ui.riftLevel[key] + 1);
      const cm = clanMult(), rg = Math.round(lv.gold * cm);
      state.stats.wins++; state.contracts[key] += c; state.gold += rg; state.ore += lv.ore; state.wood += wd; state.ingots += 1;
      addAccountXp(Math.round(25 * cm)); giveSquadXp(Math.round(20 * cm));
      return `<div class="result win"><b>${gIcon('battle/trophy_victory.webp', 'sm')} ${rift.title} зачищен!</b><br><span class="nowrap-pair">+${c} ${ELEMENTS[key].emoji} печат.</span> · <span class="nowrap-pair">+${rg} 🪙</span> · <span class="nowrap-pair">+${lv.ore} ⛏️</span> · <span class="nowrap-pair">+${wd} 🌲</span> · <b class="nowrap-pair">+1 🟨</b></div>`;
    }
    return `<div class="result lose"><b>💀 Разлом устоял</b><br>Камень Разлома потрачен. Пробуди юнитов стихии <b>${ELEMENTS[rift.counter].emoji} ${ELEMENTS[rift.counter].name}</b> (+50% урона)!</div>`;
  });
}

/* ============ ДЕЙСТВИЯ ПРОКАЧКИ И НАВИГАЦИЯ ============ */
function go(tab, sub) {
  if (replay) {
    if (!replay.done) return toast('Заверши бой или нажми «← Назад» для отступления', 'in_battle');
    closeBattle(true);
  }
  if (tab === 'arena' && state.player.level < ARENA_UNLOCK_LVL) {
    return toast(`🔒 Арена откроется на ${ARENA_UNLOCK_LVL} уровне Лорда!`, 'lock_arena');
  }
  if (tab === 'rifts' && state.player.level < RIFTS_UNLOCK_LVL) {
    return toast(`🔒 Разломы откроются на ${RIFTS_UNLOCK_LVL} уровне Лорда!`, 'lock_rifts');
  }
  ui.cardId = null;
  if (tab === 'campaign') ui.chapter = currentCampaignChapter();
  if (tab === 'hunt') ui.huntLootHtml = '';
  if (tab === 'hero') {
    if (sub === 'runes') {
      ui.tab = 'city';
      ui.citySub = 'forge';
      ui.forgeTab = 'runes';
    } else {
      ui.tab = 'hero';
      const validHeroSubs = ['equip', 'custom', 'profile', 'banners', 'mounts', 'pets'];
      ui.heroSub = validHeroSubs.includes(sub) ? sub : (validHeroSubs.includes(ui.heroSub) ? ui.heroSub : 'equip');
      ui.citySub = null;
    }
  } else if (tab === 'city') {
    ui.tab = 'city';
    const validCitySubs = ['army', 'training', 'forge', 'shop', 'buildings', 'alchemy'];
    ui.citySub = validCitySubs.includes(sub) ? sub : null;
  } else if (tab === 'training') {
    ui.tab = 'city';
    ui.citySub = 'training';
  } else if (tab === 'army') {
    ui.tab = 'city';
    ui.citySub = 'army';
  } else {
    ui.tab = tab;
    ui.citySub = null;
  }
  render();
  window.scrollTo(0, 0);
  if (tab === 'campaign') scrollActiveCampaignChip();
  if (tab === 'patrol' && authToken) fetchPatrol(true);
  if (tab === 'tower' && authToken) {
    fetchTower(true);
    if (towerSubTab === 'leaderboard') fetchTowerLeaderboard(true);
  }
  if (ui.tab === 'hero' && authToken) {
    fetchEquipment();
    fetchRunes();
    fetchEnchants();
    fetchCompanions();
  }
  if (ui.tab === 'city' && ui.citySub === 'forge' && authToken) {
    fetchEquipment();
    fetchRunes(ui.forgeTab === 'runes');
    fetchEnchants(ui.forgeTab === 'enchant');
  }
}
function setHeroSub(sub) {
  ui.cardId = null;
  const validHeroSubs = ['equip', 'custom', 'profile', 'banners', 'mounts', 'pets'];
  ui.heroSub = validHeroSubs.includes(sub) ? sub : 'equip';
  render();
  window.scrollTo(0, 0);
  if (authToken) {
    if (ui.heroSub === 'equip') { fetchEquipment(); fetchRunes(); fetchEnchants(); fetchCompanions(); }
    else if (['banners', 'mounts', 'pets'].includes(ui.heroSub)) fetchCompanions(true);
  }
}
function setForgeTab(ft) {
  openEnchantSlot = null;
  ui.forgeTab = ['polish', 'enhance', 'enchant', 'runes'].includes(ft) ? ft : 'polish';
  render();
  if (authToken) {
    if (ui.forgeTab === 'runes') fetchRunes(true);
    else if (ui.forgeTab === 'enchant') fetchEnchants(true);
    else fetchEquipment();
  }
}
function goForgeTab(ft) {
  openEnchantSlot = null;
  ui.tab = 'city';
  ui.citySub = 'forge';
  ui.forgeTab = ['polish', 'enhance', 'enchant', 'runes'].includes(ft) ? ft : 'polish';
  render();
  window.scrollTo(0, 0);
  if (authToken) {
    if (ui.forgeTab === 'runes') fetchRunes(true);
    else if (ui.forgeTab === 'enchant') fetchEnchants(true);
    else fetchEquipment();
  }
}

const ROUTE_KEY = 'elven_ui_route_v1';
function buildRouteHash() {
  if (ui.tab === 'hero') return `#hero/${ui.heroSub || 'equip'}`;
  if (ui.tab === 'city') {
    if (!ui.citySub) return '#city';
    if (ui.citySub === 'army' && ui.cardId) return `#city/army/${ui.cardId}`;
    if (ui.citySub === 'training' && ui.trainSub === 'talents') return '#city/training/talents';
    if (ui.citySub === 'forge' && ui.forgeTab) {
      if (ui.forgeTab === 'enchant' && openEnchantSlot) return `#city/forge/enchant/${openEnchantSlot}`;
      return `#city/forge/${ui.forgeTab}`;
    }
    return `#city/${ui.citySub}`;
  }
  return `#${ui.tab || 'citadel'}`;
}
function saveRouteState() {
  try {
    sessionStorage.setItem(ROUTE_KEY, JSON.stringify({
      tab: ui.tab,
      heroSub: ui.heroSub,
      citySub: ui.citySub,
      trainSub: ui.trainSub,
      cardId: ui.cardId,
      forgeTab: ui.forgeTab,
      openEnchantSlot: openEnchantSlot || null,
      shopTierIdx: ui.shopTierIdx
    }));
  } catch (e) { }
  if (typeof window !== 'undefined' && window.history && window.history.replaceState) {
    const h = buildRouteHash();
    if (window.location.hash !== h) {
      window.history.replaceState(null, '', h);
    }
  }
}
function applyRouteParts(tab, sub, extra, extra2) {
  const validTabs = ['citadel', 'campaign', 'patrol', 'mines', 'tower', 'hunt', 'arena', 'rifts', 'hero', 'city', 'inventory', 'clans', 'training', 'army'];
  if (!validTabs.includes(tab)) return false;
  if (tab === 'army') { tab = 'city'; sub = 'army'; }
  if (tab === 'training') { tab = 'city'; sub = 'training'; }
  ui.tab = tab;
  if (tab === 'hero') {
    if (sub === 'runes') {
      ui.tab = 'city';
      ui.citySub = 'forge';
      ui.forgeTab = 'runes';
      ui.cardId = null;
    } else {
      ui.heroSub = ['equip', 'custom', 'profile', 'banners', 'mounts', 'pets'].includes(sub) ? sub : 'equip';
      ui.citySub = null;
      ui.cardId = null;
    }
  } else if (tab === 'city') {
    const validCitySubs = ['army', 'training', 'forge', 'shop', 'buildings', 'alchemy'];
    ui.citySub = validCitySubs.includes(sub) ? sub : null;
    ui.cardId = (ui.citySub === 'army' && extra) ? extra : null;
    if (ui.citySub === 'training' && (extra === 'talents' || extra === 'stats')) ui.trainSub = extra;
    if (ui.citySub === 'forge' && ['polish', 'enhance', 'enchant', 'runes'].includes(extra)) {
      ui.forgeTab = extra;
      openEnchantSlot = (extra === 'enchant' && extra2) ? extra2 : null;
    }
  } else {
    ui.citySub = null;
    ui.cardId = null;
  }
  return true;
}
function restoreRouteState() {
  try {
    const raw = sessionStorage.getItem(ROUTE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && applyRouteParts(p.tab, p.tab === 'hero' ? p.heroSub : p.citySub, p.cardId)) {
        if (p.trainSub === 'talents' || p.trainSub === 'stats') ui.trainSub = p.trainSub;
        if (['polish', 'enhance', 'enchant', 'runes'].includes(p.forgeTab)) ui.forgeTab = p.forgeTab;
        if (ui.forgeTab === 'enchant' && p.openEnchantSlot) openEnchantSlot = p.openEnchantSlot;
        if (typeof p.shopTierIdx === 'number' || p.shopTierIdx === null) ui.shopTierIdx = p.shopTierIdx;
      }
    }
  } catch (e) { }
  if (typeof window !== 'undefined' && window.location.hash && window.location.hash.length > 1) {
    const parts = window.location.hash.slice(1).split('/');
    applyRouteParts(parts[0], parts[1], parts[2], parts[3]);
  }
}
function validateRouteWithState() {
  if (!state) return;
  if (ui.tab === 'arena' && state.player.level < ARENA_UNLOCK_LVL) ui.tab = 'citadel';
  if (ui.tab === 'rifts' && state.player.level < RIFTS_UNLOCK_LVL) ui.tab = 'citadel';
  if (ui.cardId && (!state.cards || !state.cards[ui.cardId])) ui.cardId = null;
}

function setTrainMult(m) {
  ui.trainMult = m;
  render();
}

function setTrainSub(sub) {
  ui.trainSub = sub === 'talents' ? 'talents' : 'stats';
  render();
}
function upgradeTraining(key) {
  syncEnergy();
  const plan = calcTrainingPlan(key, ui.trainMult);
  if (plan.maxed || plan.capLocked) {
    if (plan.capLocked) toast(`🔒 Нужен уровень Лорда ${plan.reqLordLvl}!`, 'cap_train_' + key);
    return;
  }
  if (state.gold < plan.gold || state.ingots < plan.ingots) {
    return toast('Не хватает Золота 🪙 или Золотых слитков 🟨!', 'no_res_train');
  }
  const prevMaxEn = getMaxEnergy();
  state.gold -= plan.gold;
  state.ingots -= plan.ingots;
  state.training[key] = plan.target;
  if (key === 'stamina') {
    const gainEn = getMaxEnergy() - prevMaxEn;
    if (gainEn > 0) state.energy = state.energy + gainEn;
  }
  save(true);
  render();
  const st = TRAINING_STATS.find(x => x.key === key);
  toast(`${st.icon} ${st.name}: Ур. ${plan.target}${plan.milestones ? ' (×2 рубеж!)' : ''}`, 'train_' + key, plan.steps);
}

async function fetchLordTalents() {
  if (!authToken) return;
  try {
    const res = await fetch('/api/talents', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      lordTalents = await res.json();
      if (state) state.lord_talents = Object.assign({}, lordTalents.ranks || {});
      render();
    }
  } catch (e) { }
}
async function upgradeLordTalent(nodeKey) {
  if (!authToken || talentBusy) return;
  const lt = lordTalents || {};
  const ranks = (lt.ranks && Object.keys(lt.ranks).length) ? lt.ranks : ((state && state.lord_talents) || {});
  const curLvl = Number(ranks[nodeKey] || 0);
  const maxLvl = Number(lt.max_level || LORD_TALENT_MAX_LVL);
  const capLvl = Number(lt.talent_cap || Math.min(maxLvl, Math.max(1, Math.floor((state.player.level || 1) / 5))));
  if (curLvl >= maxLvl) return toast(`Достигнут максимальный уровень (${maxLvl})`, 'tal_max');
  if (curLvl >= capLvl) {
    const reqLvl = (curLvl + 1) * 5;
    return toast(`Нужен ${reqLvl} уровень Лорда`, 'tal_cap');
  }
  const cost = Number((lt.costs && lt.costs[nodeKey]) || (Math.round(80 * Math.pow(1.35, curLvl) / 5) * 5));
  if ((state.gems || 0) < cost) return toast(`Недостаточно самоцветов (нужно ${cost})`, 'no_gems');
  talentBusy = true;
  render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/talents/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ node_key: nodeKey })
    });
    const data = await res.json();
    if (!res.ok) {
      toast(data.detail || 'Не удалось улучшить талант', 'tal_err');
    } else {
      lordTalents = data.talents;
      state.lord_talents = Object.assign({}, lordTalents.ranks || {});
      if (typeof data.gems === 'number') state.gems = data.gems;
      if (typeof data._rev === 'number') state._rev = data._rev;
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
      const nd = LORD_TALENT_NODES.find(x => x.key === nodeKey);
      toast(`${gIcon(nd ? nd.icon : 'talents/talent_point.webp', 'sm')} ${nd ? nd.name : nodeKey}: ур. ${lordTalents.ranks[nodeKey]}/${maxLvl}`, 'tal_up_' + nodeKey, 1);
    }
  } catch (e) { toast('Ошибка связи с сервером', 'tal_net'); }
  finally { talentBusy = false; render(); }
}

function upgradeBuilding(key) {
  const lvl = state.buildings[key], cost = upgradeCost(lvl), wc = upgradeWood(lvl);
  if (lvl >= 7 || state.gold < cost || state.wood < wc) return;
  state.gold -= cost; state.wood -= wc; state.buildings[key]++;
  save(); render();
  toast(`${CLASSES[key].building}: Ур. ${state.buildings[key]}`, 'bld_' + key, 1);
}

function recruit(id) {
  const u = UNIT(id);
  if (!isUnitChapterUnlocked(u)) return toast(`🔒 Откроется в Походе: Глава ${u.reqChapter}`, 'lock_ch_' + id);
  if (state.buildings[u.cls] < u.tier || state.gold < u.gold) return;
  state.gold -= u.gold;
  const isNew = !state.cards[id];
  if (isNew) state.cards[id] = newCard();
  else state.cards[id].dupes += 1;
  save(); render();
  toast(isNew ? `Нанят воин: ${u.name} (Обычная 0★)!` : `Дубликат: ${u.name} (всего ${state.cards[id].dupes})`, 'rec_' + id, 1);
}

function levelUp(id, n) {
  const c = state.cards[id], sCap = rankLevelCap(c.rank), aCap = accountCardCap(), cap = Math.min(sCap, aCap);
  if (c.level >= cap) {
    if (c.level >= MAX_LEVEL) return toast('Достигнут абсолютный максимум (300 ур.)!', 'cap_' + id);
    if (c.level >= sCap) {
      const nr = CARD_RARITIES[c.rank + 1];
      return toast(`${gIcon('battle/rank_breakthrough.webp', 'sm')} Нужен прорыв до «${nr.name}» для ${nr.maxLvl} ур.!`, 'cap_star_' + id);
    }
    return toast(`🔒 Лимит от уровня Лорда: ${aCap} ур. (Ур. аккаунта × 10)`, 'cap_acc_' + id);
  }
  let done = 0;
  for (let i = 0; i < n && c.level < cap; i++) {
    const sc = lvlScrollCost(c.level), gc = lvlGoldCost(c.level);
    if (state.scrolls < sc || state.gold < gc) break;
    state.scrolls -= sc; state.gold -= gc; c.level++; c.xp = 0; done++;
  }
  if (!done) return toast('Не хватает свитков 📜 или золота 🪙', 'no_lvl_res');
  save(true); render();
  toast(`${gIcon('battle/xp_rune.webp', 'sm')} ${UNIT(id).name}: Ур. ${c.level}`, 'card_lvl_' + id, done);
}

function starUp(id) {
  const c = state.cards[id], u = UNIT(id);
  if (!c || !u) return;
  const rar = cardRarity(c);
  if (c.stars < MAX_STARS) {
    const dupNeed = rar.starCosts[c.stars];
    if (c.dupes < dupNeed) return toast(`Нужно ${dupNeed} дубл. для ${c.stars + 1}★`, 'no_dup_' + id);
    c.dupes -= dupNeed;
    c.stars++;
    save(true); render();
    toast(`⭐ ${u.name}: ${c.stars}/5★ (+5% к HP и Атаке)!`, 'card_star_' + id, 1);
    return;
  }
  if (c.rank >= MAX_RANK) return toast('Достигнут высший Мифический ранг 5★!', 'max_rank_' + id);
  if (state.ingots < rar.breakIngots || state.gold < rar.breakGold) {
    return toast(`Нужно ${rar.breakIngots} 🟨 и ${fmt(rar.breakGold)} 🪙 для прорыва ранга!`, 'no_brk_' + id);
  }
  state.ingots -= rar.breakIngots;
  state.gold -= rar.breakGold;
  c.rank++;
  c.stars = 0;
  const nr = cardRarity(c);
  save(true); render();
  toast(`ПРОРЫВ РАНГА! ${u.name} → ${rarityDot(nr.rank)} ${nr.name} 0/5★ (+${nr.bonusPct}% статов, макс. ${nr.maxLvl} ур.)`, 'card_brk_' + id, 1);
}

function polishUp(id) {
  const c = state.cards[id], cost = polishCost(c.polish);
  if (c.polish >= MAX_POLISH || state.ore < cost) return;
  state.ore -= cost; c.polish++;
  save(true); render();
  toast(`🛡️ ${UNIT(id).name}: ламинирование +${c.polish}`, 'card_pol_' + id, 1);
}

function pickTalent(id, tier, tid) {
  state.cards[id].talents[tier] = tid;
  save(); render();
}

function awaken(id, el) {
  const c = state.cards[id], u = UNIT(id);
  if (!c || !isUnitChapterUnlocked(u)) return toast(`🔒 Откроется в Походе: Глава ${u.reqChapter}`, 'lock_ch_' + id);
  if (c.awakened.includes(el)) { c.element = el; save(); render(); return; }
  if (state.contracts[el] < u.cCost) return toast(`Нужно ${u.cCost} ${ELEMENTS[el].emoji} печатей`, 'no_cnt');
  state.contracts[el] -= u.cCost; c.awakened.push(el); c.element = el;
  save(true); render();
  toast(`${ELEMENTS[el].emoji} ${u.name} пробуждён: ${ELEMENTS[el].name}!`, 'awk_' + id);
}

function toggleSquad(id) {
  const i = state.squad.indexOf(id);
  if (i >= 0) {
    state.squad[i] = null;
    if (ui.swapSlot === i) ui.swapSlot = null;
  } else {
    const maxSl = maxSquadSlots();
    let emptyIdx = -1;
    for (let k = 0; k < maxSl; k++) {
      if (!state.squad[k]) { emptyIdx = k; break; }
    }
    if (emptyIdx < 0) return toast(`Все открытые слоты (${maxSl}) заняты!`, 'sq_cap');
    state.squad[emptyIdx] = id;
  }
  save(); render();
}
function clickSquadSlot(idx) {
  if (idx >= maxSquadSlots()) return;
  if (ui.swapSlot === null) {
    if (!state.squad[idx]) return;
    ui.swapSlot = idx;
    render();
    return;
  }
  if (ui.swapSlot === idx) {
    ui.swapSlot = null;
    render();
    return;
  }
  const tmp = state.squad[ui.swapSlot] || null;
  state.squad[ui.swapSlot] = state.squad[idx] || null;
  state.squad[idx] = tmp;
  ui.swapSlot = null;
  save();
  render();
  toast('Позиция в отряде обновлена', 'sq_swap', 1);
}
function removeFromSquadIdx(e, idx) {
  e.stopPropagation();
  state.squad[idx] = null;
  if (ui.swapSlot === idx) ui.swapSlot = null;
  save(); render();
}

async function craftPotion(k) {
  const p = POTIONS[k];
  const rg = (patrolData && patrolData.reagents) || {};
  const rgHave = rg[p.reagent] || 0;
  if (state.gold < p.gold || rgHave < p.reagentCost) {
    const rInfo = REAGENT_MAP[p.reagent] || { name: p.reagent };
    return toast(`Нужно ${p.reagentCost} ${rInfo.name} и ${p.gold} 🪙`, 'craft_no_' + k);
  }
  if (!authToken) return toast('Войдите в аккаунт', 'craft_auth');
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/alchemy/craft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ potion_key: k })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Недостаточно ресурсов', 'craft_err');
    state.gold = data.gold;
    state.potions = data.potions;
    if (patrolData) patrolData.reagents = data.reagents;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    render();
    toast(`${p.token} ${p.name}: в запасе ${state.potions[k]}`, 'craft_' + k, 1);
  } catch (e) { toast('Ошибка связи с сервером', 'craft_net'); }
}

function exchangeTokens() {
  if (state.tokens < 10) return;
  state.tokens -= 10; state.ore += 6; state.scrolls += 3; state.ingots += 1;
  save(); render();
  toast('🎖️ Обмен: +6 ⛏️, +3 📜, +1 🟨', 'exch_tok', 1);
}

/* ============ КЛАНЫ ============ */
function todayStr() { return new Date().toISOString().slice(0, 10); }
function syncClanDay() {
  if (state.clan && state.clan.lastDay !== todayStr()) {
    state.clan.lastDay = todayStr();
    state.clan.donatedToday = 0;
  }
}
function joinPresetClan(id) {
  const pr = PRESET_CLANS.find(c => c.id === id);
  if (!pr) return;
  state.clan = { name: pr.name, icon: pr.icon, level: pr.level, xp: 0, members: pr.members + 1, role: 'Воин клана', contrib: 0, donatedToday: 0, lastDay: todayStr() };
  save(); render();
  toast(`🛡️ Ты вступил в клан «${pr.name}» (+${clanBonusPct()}% к опыту и золоту)!`, 'clan_join');
}
function pickClanEmblem(idx) {
  ui.clanEmblem = CLAN_EMBLEMS[idx] || 'resources/guild_badge.webp';
  render();
}
function createClan() {
  const inp = $('clanNameInput');
  const name = (inp ? inp.value : '').trim();
  if (name.length < 3) return toast('Введи название клана (минимум 3 символа)', 'clan_err');
  if (state.gold < 500) return toast('Для создания клана нужно 500 🪙', 'clan_err');
  state.gold -= 500;
  state.clan = { name, icon: ui.clanEmblem || 'resources/guild_badge.webp', level: 1, xp: 0, members: 1, role: 'Глава клана', contrib: 20, donatedToday: 0, lastDay: todayStr() };
  save(); render();
  toast(`${gIcon('resources/guild_badge.webp', 'sm')} Создан клан «${name}»!`, 'clan_create');
}
function leaveClan() {
  if (!state.clan || !confirm(`Покинуть клан «${state.clan.name}»?`)) return;
  state.clan = null; save(); render();
  toast('Ты покинул клан', 'clan_leave');
}
function donateClan(key) {
  if (!state.clan) return;
  syncClanDay();
  if (state.clan.donatedToday >= CLAN_MAX_DAILY_DONATIONS) return toast('Лимит ежедневных взносов исчерпан (3/3)!', 'clan_lim');
  const d = CLAN_DONATIONS.find(x => x.key === key);
  if (!d) return;
  if (key === 'gold') {
    if (state.gold < 300) return toast('Не хватает Золота (300 🪙)', 'clan_res');
    state.gold -= 300;
    state.energy = Math.min(getMaxEnergy(), state.energy + 15);
  } else if (key === 'wood') {
    if (state.wood < 120 || state.ore < 15) return toast('Нужно 120 🌲 и 15 ⛏️', 'clan_res');
    state.wood -= 120; state.ore -= 15; state.scrolls += 3;
  } else if (key === 'ingots') {
    if (state.ingots < 2) return toast('Нужно 2 🟨 Золотых слитка', 'clan_res');
    state.ingots -= 2;
    state.energy = Math.min(getMaxEnergy(), state.energy + 30);
    state.keys += 1;
  }
  state.clan.donatedToday++;
  state.clan.contrib += d.contrib;
  state.clan.xp += d.clanXp;
  let lvlUp = 0;
  while (state.clan.xp >= clanXpNeed(state.clan.level)) {
    state.clan.xp -= clanXpNeed(state.clan.level);
    state.clan.level++;
    lvlUp++;
  }
  save(); render();
  toast(`${gIcon('resources/guild_badge.webp', 'sm')} Взнос принят! +${d.clanXp} XP клана, ${d.rewardText}${lvlUp ? ` · Клан Ур.${state.clan.level}!` : ''}`, 'clan_don_' + key, 1);
}
function buyClanShop(item) {
  if (!state.clan) return;
  if (item === 'scrolls' && state.clan.contrib >= 30) {
    state.clan.contrib -= 30; state.scrolls += 5; state.potions.heal += 1;
    save(); render(); toast('🛡️ Лавка клана: +5 📜 и +1 🧪', 'cshop_1');
  } else if (item === 'arsenal' && state.clan.contrib >= 50) {
    state.clan.contrib -= 50; state.potions.bomb += 1; state.potions.skin += 1; state.keys += 1; state.rift_stones = (state.rift_stones || 0) + 1;
    save(); render(); toast('🛡️ Лавка клана: +1 💣, +1 🪨, +1 🗝️ и +1 Камень Разлома', 'cshop_2');
  }
}

async function testResources() {
  syncEnergy();
  addAccountXp(2000);
  state.energy = getMaxEnergy();
  state.energyTs = serverNow();
  state.wood += 3000;
  state.scrolls += 300;
  state.ore += 160;
  state.keys += 10;
  state.rift_stones = (state.rift_stones || 0) + 10;
  state.tokens += 20;
  Object.keys(POTIONS).forEach(k => { state.potions[k] = (state.potions[k] || 0) + 10; });
  AWAKEN_ORDER.forEach(e => { state.contracts[e] += 12; });
  state.buildings.archers = 7;
  state.buildings.ents = 7;
  UNITS.forEach(u => {
    if (isUnitChapterUnlocked(u)) {
      if (!state.cards[u.id]) state.cards[u.id] = newCard();
      state.cards[u.id].dupes += 12;
    }
  });

  if (authToken) {
    save();
    await flushSaveIfPending();
    try {
      const res = await fetch('/api/dev/grant_test_resources', {
        method: 'POST',
        headers: { 'Authorization': 'Bearer ' + authToken }
      });
      if (res.ok) {
        const data = await res.json();
        if (typeof data.gold === 'number') state.gold = data.gold;
        if (typeof data.ingots === 'number') state.ingots = data.ingots;
        if (typeof data.gems === 'number') state.gems = data.gems;
        if (typeof data._rev === 'number') state._rev = data._rev;
        if (data.runes) runesData = data.runes;
        if (towerData && typeof data.rune_shards === 'number') towerData.rune_shards = data.rune_shards;
        if (enchantsData) enchantsData.ingots = state.ingots;
        try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
      } else {
        state.gold += 5000000;
        state.ingots += 600;
        state.gems += 5000;
        save();
      }
    } catch (e) {
      state.gold += 5000000;
      state.ingots += 600;
      state.gems += 5000;
      save();
    }
  } else {
    state.gold += 5000000;
    state.ingots += 600;
    state.gems += 5000;
    save();
  }
  if (enchantsData) enchantsData.ingots = state.ingots;
  render();
  if (!$('runeModal').hidden && openRuneModalId != null) openRuneModal(openRuneModalId);
  toast(`${gIcon('resources/supply_box.webp', 'sm')} Тест-ресурсы: +5M 🪙, +10k оск. рун, +5 000 крист., +600 🟨, +2 000 XP, полная ⚡!`, 'test_res', 1);
}

async function resetAll() {
  if (!confirm('Сбросить весь прогресс к началу? Будут сброшены уровень, вещи, чары, руны, таланты, башня и спутники.')) return;
  clearTimeout(saveDebounceTimer);
  saveDebounceTimer = null;
  if (replay) closeBattle(true);
  ui.cardId = null;
  ui.huntLootHtml = '';
  ui.equipSlot = null;
  openEnchantSlot = null;
  lastPatrolLoot = null;
  lastDigLoot = null;

  const keepAvatarUrl = lordAvatarUrl();
  const freshSave = defaultState();
  if (keepAvatarUrl) freshSave.profile.avatar_url = keepAvatarUrl;

  localStorage.removeItem(SAVE_KEY);
  localStorage.removeItem('elven_legacy_v2');

  lordEquip = { items: [], totals: { hp: 0, atk: 0, armor: 0, crit_pct: 0 } };
  patrolData = null;
  minesData = null;
  lordTalents = null;
  towerData = null;
  towerBoard = null;
  runesData = null;
  enchantsData = null;
  lordShowcase = null;
  companionsData = null;
  state = freshSave;

  if (authToken && !isOfflineMode) {
    try {
      if (pushSavePromise) await pushSavePromise;
      const res = await fetch('/api/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
        body: JSON.stringify({ initial_save: freshSave })
      });
      const data = await res.json();
      if (!res.ok) {
        toast(data.detail || 'Не удалось сбросить прогресс на сервере', 'reset_err');
        return;
      }
      syncServerTime(data.server_time_ms);
      state = data.save_json ? normalizeSaveObj(data.save_json) : freshSave;
      if (typeof data.avatar_url === 'string') state.profile.avatar_url = data.avatar_url;
      if (data.equipment) lordEquip = data.equipment;
      if (data.patrol) patrolData = data.patrol;
      if (data.mines) minesData = data.mines;
      if (data.talents) lordTalents = data.talents;
      if (data.tower) towerData = data.tower;
      if (data.runes) runesData = data.runes;
      if (data.enchants) enchantsData = data.enchants;
      if (data.companions) companionsData = data.companions;
      if (data.showcase) lordShowcase = data.showcase;
      try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    } catch (e) {
      toast('Ошибка связи с сервером при сбросе', 'reset_err');
      return;
    }
  } else {
    save(true, true);
  }
  syncEnergy();
  go('hero', 'equip');
  toast('Весь прогресс полностью сброшен до Ур. 1', 'reset_all');
}

function regenOpponents() { genOpponents(); save(); render(); }

/* ============ ИКОНКИ И ОТРИСОВКА HUD ============ */
const ICON_PATHS = {
  energy:   'battle/stamina_potion.webp',
  gold:     'resources/coins.webp',
  ingot:    'resources/gold_bars.webp',
  gem:      'resources/mana_crystals.webp',
  wood:     'resources/tree_pine.webp',
  scroll:   'resources/scroll_exp.webp',
  ore:      'resources/ore_iron.webp',
  heal:     'resources/potion_health.webp',
  rage:     'battle/potion_rage.webp',
  bomb:     'talents/skill_fireball.webp',
  skin:     'battle/stone_skin.webp',
  skull:    'battle/skull_ko.webp',
  key:      'resources/golden_key.webp',
  riftstone:'resources/rift_stone.webp',
  token:    'battle/arena_ticket.webp',
  medal:    'resources/arena_medal.webp',
  trophy:   'battle/champion_cup.webp',
  frost:    'resources/seal_frost.webp',
  infernal: 'resources/seal_fire.webp',
  ancient:  'resources/seal_light.webp',
  void:     'resources/seal_void.webp',
  attack:   'battle/attack_swords.webp',
  shield:   'battle/defense.webp',
  hp:       'battle/hp.webp',
  crit:     'battle/target_crit.webp',
  critdmg:  'battle/crit_spark.webp',
  power:    'battle/power_lightning.webp',
  thorns:   'battle/thorns_reflect.webp',
  xprune:   'battle/xp_rune.webp',
  card:     'battle/warrior_card.webp',
  dice:     'resources/runed_dice.webp',
  bow:      'resources/bow_elven.webp',
  entwood:  'resources/treant_wood.webp',
  crown:    'resources/lord_crown.webp',
  lock:     'talents/node_locked.webp',
  chest:    'resources/chest_gold.webp',
  market:   'battle/bld_market.webp',
  castle:   'battle/bld_castle.webp',
  guild:    'resources/guild_badge.webp',
  anvil:    'resources/anvil.webp',
  laminate: 'battle/laminate_card.webp',
  breakth:  'battle/rank_breakthrough.webp',
  dbl:      'battle/double_strike.webp',
  shard:    'resources/rift_shards.webp',
  supply:   'resources/supply_box.webp',
  star:     'battle/star_upgrade.webp'
};
const STAT_ICONS = {
  hp:            'battle/hp.webp',
  atk:           'battle/attack_swords.webp',
  armor:         'battle/defense.webp',
  crit:          'battle/target_crit.webp',
  crit_dmg:      'battle/crit_spark.webp',
  power:         'battle/power_lightning.webp',
  execute:       'talents/skill_shadow_slash.webp',
  evasion:       'talents/talent_swiftness.webp',
  regen:         'talents/skill_healing_bloom.webp',
  double_strike: 'battle/double_strike.webp',
  thorns:        'battle/thorns_reflect.webp',
  gold:          'resources/coins.webp',
  bars:          'resources/gold_bars.webp',
  crystals:      'resources/mana_crystals.webp',
  shards:        'resources/rune_shards.webp',
  xp:            'battle/xp_rune.webp',
  energy:        'battle/stamina_potion.webp'
};
function renderStatIcon(key, valueText, opts) {
  const rel = STAT_ICONS[key];
  const title = (opts && opts.title) || '';
  const ico = rel ? `<img class="stat-ico" src="/static/assets/icons/${rel}?v=10" alt=""${title ? ` title="${escHtml(title)}"` : ''}>` : '';
  if (valueText == null || valueText === '') return ico;
  const col = (opts && opts.color) ? ` style="color:${opts.color}"` : '';
  return `<span class="inline-token"${col}${title ? ` title="${escHtml(title)}"` : ''}>${ico}${valueText}</span>`;
}
function clanEmblemHtml(icon, size) {
  if (icon && icon.includes('.webp')) return gIcon(icon, size || 'sm');
  return gIcon('resources/guild_badge.webp', size || 'sm');
}
function gIcon(rel, size, title) {
  return `<img class="game-icon ${size || 'sm'}" src="/static/assets/icons/${rel}?v=10" alt=""${title ? ` title="${title}"` : ''}>`;
}
function ic(name) {
  const path = ICON_PATHS[name];
  if (path) return gIcon(path, 'sm', ICON_NAMES[name] || '');
  return `<span class="ic" title="${ICON_NAMES[name] || ''}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg></span>`;
}
const EMOJI_ICONS = [
  [/⚡/g, 'energy'], [/🪙/g, 'gold'], [/🟨/g, 'ingot'], [/💎/g, 'gem'], [/🌲/g, 'wood'], [/📜/g, 'scroll'], [/⛏\uFE0F?/g, 'ore'],
  [/🧪/g, 'heal'], [/💣/g, 'bomb'], [/🪨/g, 'skin'], [/⚗\uFE0F?/g, 'rage'],
  [/🗝\uFE0F?/g, 'key'], [/🎖\uFE0F?/g, 'token'], [/🎟\uFE0F?/g, 'token'], [/🏆/g, 'trophy'],
  [/❄\uFE0F?/g, 'frost'], [/🔥/g, 'infernal'], [/☀\uFE0F?/g, 'ancient'], [/🔮/g, 'void'],
  [/⚔\uFE0F?/g, 'attack'], [/🛡\uFE0F?/g, 'shield'], [/👑/g, 'crown'], [/🔒/g, 'lock'],
  [/🏛\uFE0F?/g, 'market'], [/🏰/g, 'castle'], [/⭐/g, 'star'],
  [/❤️?/g, 'hp'], [/🎯/g, 'crit'], [/💥/g, 'critdmg'], [/🎲/g, 'dice'], [/🏹/g, 'bow'], [/🌳/g, 'entwood'], [/🃏/g, 'card'],
  [/💀/g, 'skull'], [/☠\uFE0F?/g, 'skull']
];
function rich(html) {
  return String(html).split(/(<span class="(?:equip|raw)-ico">[^<]*<\/span>|<[^>]+>)/g).map((part, i) => {
    if (i % 2 === 1) return part;
    let out = part;
    EMOJI_ICONS.forEach(([re, n]) => { out = out.replace(re, ic(n)); });
    return out;
  }).join('');
}

function imgFallback(imgEl) {
  imgEl.onerror = null;
  const d = document.createElement('div');
  d.className = 'img-missing';
  d.innerHTML = imgEl.dataset.cls === 'archers' ? gIcon('resources/bow_elven.webp', 'md') : gIcon('resources/treant_wood.webp', 'md');
  imgEl.replaceWith(d);
}
function img(file, element, cls) {
  const el = element || 'common';
  const tint = el !== 'common' ? ` class="tint-${el}"` : '';
  return `<img src="/static/assets/units/${file}.webp"${tint} data-cls="${cls}" alt="" loading="lazy" onerror="imgFallback(this)">`;
}
const starsHtml = n => `<span class="stars">${'★'.repeat(n)}<span class="off">${'★'.repeat(MAX_STARS - n)}</span></span>`;
const bar = (v, max, cls) => `<div class="bar ${cls || ''}"><i style="width:${clamp(v / max * 100, 0, 100)}%"></i></div>`;
const pill = (icon, val, title, extraCls, border) =>
  `<div class="res-pill ${extraCls || ''}" title="${title}"${border ? ` style="border-color:${border}"` : ''}>${icon} <b>${fmt(val)}</b></div>`;

function activeBottomTab() {
  if (['citadel', 'campaign', 'patrol', 'mines', 'tower', 'hunt', 'arena', 'rifts', 'inventory'].includes(ui.tab)) return 'citadel';
  if (['city', 'army', 'training'].includes(ui.tab)) return 'city';
  return ui.tab;
}
function renderHUD() {
  const fullSec = syncEnergy(), maxEn = getMaxEnergy();
  const p = state.player, need = accountXpNeed(p.level);
  const enSub = fmtEnergyFullTimer(fullSec);
  $('hud').innerHTML = rich(`
    <div class="hud-currency-row">
      <div class="res-grid">
        ${pill('🪙', state.gold, 'Золото — прокачка и найм')}
        ${pill('💎', state.gems, 'Самоцветы')}
        ${pill('🟨', state.ingots, 'Золотые слитки — Прорыв ранга карт и 5-е рубежи', 'ingot-pill')}
      </div>
      <div class="hud-actions">
        <button class="hud-btn test" onclick="testResources()">+ Тест-ресурсы</button>
        <button class="hud-btn" onclick="resetAll()" title="Сбросить прогресс">↺</button>
      </div>
    </div>`);

  const bh = $('bottomHud');
  if (bh) {
    bh.innerHTML = rich(`
      <div class="bh-col">
        <div class="bh-row">
          <span class="bh-left"><span class="lvl-pill">Ур. ${p.level}</span> <span>Опыт</span></span>
          <span>${fmt(p.xp)}/${fmt(need)}</span>
        </div>
        <div class="bh-bar"><i style="width:${clamp(p.xp / need * 100, 0, 100)}%"></i></div>
      </div>
      <div class="bh-col">
        <div class="bh-row">
          <span class="bh-left">${gIcon('battle/stamina_potion.webp', 'sm')} <b id="hudEnVal" style="color:#7dd3fc">${state.energy}/${maxEn}</b></span>
          <span id="hudEnTimer">${enSub}</span>
        </div>
        <div class="bh-bar blue"><i id="hudEnBar" style="width:${clamp(state.energy / maxEn * 100, 0, 100)}%"></i></div>
      </div>`);
  }

  const curNav = activeBottomTab();
  $('nav').innerHTML = NAV.map(n =>
    `<button class="nav-btn ${curNav === n.id ? 'active' : ''}" onclick="go('${n.id}')">${gIcon(n.icon, 'md')}<span>${n.label}</span></button>`
  ).join('');
}

function squadStrip() {
  const ids = activeSquadIds();
  if (!ids.length) return '<span class="muted">Отряд пуст — выбери карты во вкладке «Армия»</span>';
  return ids.map(id => {
    const c = state.cards[id], u = UNIT(id), rar = cardRarity(c);
    return `<div class="mini rar-${rar.rank}" title="${u.name} (${rar.name})">${img(u.file, c.element, u.cls)}</div>`;
  }).join('');
}

/* ============ ЭКРАНЫ РАЗДЕЛОВ ============ */
function canUpgradeAnyTraining() {
  return TRAINING_STATS.some(st => {
    const pl = calcTrainingPlan(st.key, 1);
    return !pl.maxed && !pl.capLocked && state.gold >= pl.gold && state.ingots >= pl.ingots;
  });
}
function canUpgradeAnyBuilding() {
  return ['archers', 'ents'].some(k => {
    const lvl = state.buildings[k];
    return lvl < 7 && state.gold >= upgradeCost(lvl) && state.wood >= upgradeWood(lvl);
  });
}

function fmtHM(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
function fmtHMS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
function calcPatrolLive() {
  if (!patrolData) return null;
  const st = patrolData.status || 'idle';
  const startTs = Number(patrolData.patrol_start_ts) || 0;
  const endTs = Number(patrolData.patrol_end_ts) || 0;
  if (st === 'idle' || endTs <= 0) {
    return { status: 'idle', remainingSec: 0, elapsedSec: 0, totalSec: (patrolData.duration_hours || 2) * 3600 };
  }
  const now = serverNow();
  const totalSec = Math.max(1, Math.round((endTs - startTs) / 1000));
  if (now < endTs) {
    const remainingSec = Math.max(1, Math.ceil((endTs - now) / 1000));
    const elapsedSec = clamp(totalSec - remainingSec, 0, totalSec);
    return { status: 'running', remainingSec, elapsedSec, totalSec };
  }
  return { status: 'ready', remainingSec: 0, elapsedSec: totalSec, totalSec };
}
function calcMineLive(m) {
  if (!m.unlocked) {
    return { active: false, shiftLeftSec: 0, shiftPct: 0, boostLeft: 0, boostMult: 1, b2Left: 0, b3Left: 0, canBoostX2: false, canBoostX3: false, acc: 0, fillPct: 0, canExtend: false, full: false };
  }
  const now = serverNow();
  const maxBoostMs = Number(m.boost_max_hours || 12) * 3600000;
  const stored = Number(m.stored_amount || 0);
  const startTs = Number(m.mine_start_ts || 0);
  const endTs = Number(m.mine_end_ts || 0);
  const active = startTs > 0 && endTs > now;
  const shiftLeftSec = active ? Math.max(0, Math.ceil((endTs - now) / 1000)) : 0;
  const shiftTotal = Math.max(1, endTs - startTs);
  const shiftPct = active ? clamp(Math.round(((now - startTs) / shiftTotal) * 100), 0, 100) : 0;

  let b2Until = Number(m.boost_x2_until_ts || 0);
  let b3Until = Number(m.boost_x3_until_ts || 0);
  if (!b2Until && !b3Until && Number(m.boost_until_ts || 0) > 0) {
    if (Number(m.boost_mult || 1) >= 3) b3Until = Number(m.boost_until_ts);
    else b2Until = Number(m.boost_until_ts);
  }
  const b3Active = b3Until > now;
  const b2Active = b2Until > now;
  const boostMult = b3Active ? 3 : (b2Active ? 2 : 1);
  const boostLeft = b3Active ? Math.ceil((b3Until - now) / 1000) : (b2Active ? Math.ceil((b2Until - now) / 1000) : 0);
  const b2RemMs = Math.max(0, b2Until - now);
  const b3RemMs = Math.max(0, b3Until - now);
  const canBoostX2 = !b3Active && b2RemMs < (maxBoostMs - 5000);
  const canBoostX3 = b3RemMs < (maxBoostMs - 5000);

  let liveGain = 0;
  if (startTs > 0 && endTs > startTs) {
    const lc = Math.max(Number(m.last_claim_ts || 0), startTs);
    const tEnd = Math.min(now, endTs);
    if (tEnd > lc) {
      const t3 = b3Until > lc ? Math.min(tEnd, Math.max(lc, b3Until)) : lc;
      const t2 = b2Until > t3 ? Math.min(tEnd, Math.max(t3, b2Until)) : t3;
      const baseMs = tEnd - lc;
      const extraMs = (t3 - lc) * 2 + (t2 - t3) * 1;
      liveGain = Number(m.rate_hr || 0) * ((baseMs + extraMs) / 3600000);
    }
  }
  const cap = Number(m.cap_amount || 0);
  const accRaw = stored + liveGain;
  const acc = cap > 0 ? Math.min(cap, Math.floor(accRaw)) : Math.floor(accRaw);
  const fillPct = cap > 0 ? Math.min(100, Math.round((acc / cap) * 100)) : 0;
  const canExtend = active && (endTs - now) <= (8 * 3600000);
  return {
    active, shiftLeftSec, shiftPct, boostLeft, boostMult,
    b2Left: b2Active ? Math.ceil(b2RemMs / 1000) : 0,
    b3Left: b3Active ? Math.ceil(b3RemMs / 1000) : 0,
    canBoostX2, canBoostX3, acc, fillPct, canExtend, full: cap > 0 && acc >= cap
  };
}
function calcMinesSummary() {
  const rates = { gold: 0, ore: 0, wood: 0, gems: 0 };
  if (!minesData || !minesData.mines) return { avgFill: 0, ready20: false, activeCount: 0, idleCount: 0, readyAcc: 0, rates };
  const unl = minesData.mines.filter(m => m.unlocked);
  if (!unl.length) return { avgFill: 0, ready20: false, activeCount: 0, idleCount: 0, readyAcc: 0, rates };
  let sum = 0, ready20 = false, activeCount = 0, idleCount = 0, readyAcc = 0;
  unl.forEach(m => {
    const l = calcMineLive(m);
    sum += l.fillPct;
    if (l.fillPct >= 20 && l.acc > 0) ready20 = true;
    if (l.acc > 0 || (m.bonus_ingots || 0) > 0) readyAcc++;
    if (l.active) {
      activeCount++;
      rates[m.res] = Math.round((rates[m.res] || 0) + Number(m.rate_hr || 0) * l.boostMult);
    } else if (!l.full) {
      idleCount++;
    }
  });
  return { avgFill: Math.round(sum / unl.length), ready20, activeCount, idleCount, readyAcc, rates };
}

function renderCitadel() {
  const p = state.player, lg = leagueOf(state.trophies), cl = state.campaign.cleared;
  const next = Math.min(cl, TOTAL_STAGES - 1), nsi = stageInfo(next), arenaOk = p.level >= ARENA_UNLOCK_LVL, riftsOk = p.level >= RIFTS_UNLOCK_LVL;
  const lord = buildLord(), trSum = Object.values(state.training).reduce((x, y) => x + y, 0);
  const maxTier = unlockedUnitTier();
  const pat = calcPatrolLive();
  const mSum = calcMinesSummary();
  if (!patrolData && authToken) fetchPatrol();
  if (!minesData && authToken) fetchMines();
  if (!towerData && authToken) fetchTower();

  const rows = [
    {
      id: 'campaign', icon: gIcon('battle/campaign_waypoint.webp', 'md'), title: 'Поход (1 на 1)',
      sub: `20 глав дуэлей Лорда · Глав пройдено: ${chaptersClearedCount()}/20`,
      status: cl >= TOTAL_STAGES ? 'Все 20 глав!' : `Этап ${nsi.id}${nsi.boss ? ` ${bossIcon(nsi.foe.el, 'sm')}` : ''}`,
      badge: cl < TOTAL_STAGES && state.energy >= CAMPAIGN_ENERGY_COST ? '10⚡' : '', badgeCls: 'green'
    },
    {
      id: 'patrol', icon: gIcon('locations/patrol.webp', 'md'), title: 'Патрулирование',
      sub: patrolData && patrolData.locations ? `${(patrolData.locations.find(x => x.key === patrolData.active_location) || {}).name || 'Лесная роща'} · ${gIcon((patrolData.active_reagent || {}).icon || 'reagents/herb.webp', 'sm')}` : 'Выбор локации и длительности (2–12 ч)',
      status: !pat ? 'Загрузка…' : (pat.status === 'running' ? `<span id="citPatrolTimer">В пути: ${fmtHM(pat.remainingSec)}</span>` : (pat.status === 'ready' ? 'Завершён' : 'Свободно')),
      badge: pat && pat.status === 'ready' ? 'Награда готова!' : '', badgeCls: 'green'
    },
    {
      id: 'mines', icon: gIcon('locations/mines_hub.webp', 'md'), title: 'Активные шахты',
      sub: '4ч смены · Добыча/Вагонетка · Буст ×2/×3 · Разведка',
      status: minesData ? `Активно: ${mSum.activeCount}/4 · ${mSum.avgFill}%` : 'Загрузка…',
      badge: mSum.ready20 ? 'Есть добыча' : '', badgeCls: 'green'
    },
    {
      id: 'hunt', icon: gIcon('locations/loc_forest.webp', 'md'), title: 'Охота',
      sub: 'Фарм XP, золота, свитков, бомб и редких золотых слитков',
      status: `Локаций: ${HUNT_LOCATIONS.filter(l => p.level >= l.reqLvl).length}/${HUNT_LOCATIONS.length}`,
      badge: state.energy >= HUNT_ENERGY_COST ? 'Блиц' : '', badgeCls: 'amber'
    },
    {
      id: 'tower', icon: gIcon('locations/tower.webp', 'md'), title: 'Башня Испытаний',
      sub: 'Бесконечные этажи · Пыль испытаний и Рунные осколки',
      status: towerData ? `Этаж ${towerData.tower_max_floor}` : 'Загрузка…',
      badge: towerData && towerData.tower_max_floor >= 1 && !towerData.tower_free_sweep_used ? 'Блиц' : '', badgeCls: 'green'
    },
    {
      id: 'arena', icon: gIcon('battle/bld_arena.webp', 'md'), title: 'Арена',
      sub: 'Сражения отрядов 5 на 5 за рейтинг лиги, медали и слитки',
      status: arenaOk ? `${gIcon(lg.icon, 'sm')} ${lg.name} · ${state.trophies} 🏆` : `Откр. на ${ARENA_UNLOCK_LVL} ур.`,
      locked: !arenaOk
    },
    {
      id: 'rifts', icon: gIcon('resources/rift_portal.webp', 'md'), title: 'Разломы',
      sub: 'Порталы контр-стихий (+50% урона) · стихийные печати',
      status: riftsOk ? `Камней: ${state.rift_stones || 0} ${gIcon('resources/rift_stone.webp', 'sm')}` : `Откр. на ${RIFTS_UNLOCK_LVL} ур.`,
      badge: riftsOk && (state.rift_stones || 0) > 0 ? `${state.rift_stones}` : '',
      locked: !riftsOk
    }
  ];

  const listHtml = rows.map(r => `
    <div class="menu-row ${r.locked ? 'locked' : ''}" onclick="${r.onclick || `go('${r.id}')`}">
      <span class="m-ico">${r.icon}</span>
      <div class="m-main">
        <div class="m-title">${r.title}</div>
        <div class="m-sub">${r.sub}</div>
      </div>
      <div class="m-right">
        <span class="m-status">${r.status}</span>
        ${r.badge ? `<span class="m-badge ${r.badgeCls || ''}">${r.badge}</span>` : ''}
        <span class="m-arr">${r.locked ? '🔒' : '›'}</span>
      </div>
    </div>`).join('');

  const av = lordAvatarObj(), fr = lordFrameObj(), ttl = lordTitleObj();
  return `
    <div class="panel citadel-head">
      <div class="lord-banner clickable" onclick="go('hero','profile')" title="Открыть Профиль Героя">
        <div class="lord-ava lframe-${fr.id}">${renderLordAvatarHtml(av)}</div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
            <div>
              <b>👑 ${lordDisplayName()}</b>
              <div class="muted" style="font-size:.66rem">${ttl.name} · <span style="color:#86efac">Профиль ›</span></div>
            </div>
            <div style="display:flex;align-items:center;gap:5px" onclick="event.stopPropagation()">
              <button class="hud-btn" style="display:inline-flex;align-items:center;gap:4px;position:relative" onclick="go('inventory')" title="Инвентарь (Рюкзак)">
                ${gIcon('resources/loot_bag.webp', 'sm')} Инв.${state.inventory.chests.length ? `<span class="m-badge" style="margin-left:2px">${state.inventory.chests.length}</span>` : ''}
              </button>
              <button class="hud-btn" onclick="logout()" title="Выйти из аккаунта">Выйти</button>
            </div>
          </div>
          <div class="lord-stats-inline">
            <span class="inline-token">❤️ ${fmt(lord.maxHp)}</span>
            <span class="inline-token">⚔️ ${fmt(lord.atk)}</span>
            <span class="inline-token">🛡️ ${lord.armor}</span>
            <span class="inline-token" title="Стойкость (антикрит)">${gIcon('battle/shield_defense.webp', 'sm')} Стойк.: <b>${Math.round(lord.resilience * 100)}%</b></span>
            ${renderCritMetrics(lord.crit, lord.critDmg, true)}
          </div>
        </div>
      </div>
      <div class="muted squad-meta">Отряд (${activeSquadIds().length}/${maxSquadSlots()}, мощь <b style="color:#fff">${fmt(squadPower())}</b>) · Тиры: <b style="color:#86efac">T1–T${maxTier}</b>${state.clan ? ` · <span class="nowrap-pair">${gIcon('resources/guild_badge.webp', 'sm')} Клан: <b style="color:#fde047">+${clanBonusPct()}% XP/🪙</b></span>` : ''}</div>
      <div class="squad-strip">${squadStrip()}</div>
    </div>
    <div class="menu-list">${listHtml}</div>`;
}

function renderLordTalentsTab() {
  const lt = lordTalents || {};
  const ranks = (lt.ranks && Object.keys(lt.ranks).length) ? lt.ranks : ((state && state.lord_talents) || {});
  const maxLvl = Number(lt.max_level || LORD_TALENT_MAX_LVL);
  const lordLvl = Number(state.player.level || 1);
  const capLvl = Number(lt.talent_cap || Math.min(maxLvl, Math.max(1, Math.floor(lordLvl / 5))));
  const nextLim = lt.next_limit_lvl || (capLvl < maxLvl ? (capLvl + 1) * 5 : null);
  const costs = lt.costs || {};

  const nodesHtml = LORD_TALENT_NODES.map(n => {
    const r = Number(ranks[n.key]) || 0;
    const isMax = r >= maxLvl;
    const isCapped = !isMax && r >= capLvl;
    const needLord = (r + 1) * 5;
    const cost = Number(costs[n.key] || (Math.round(80 * Math.pow(1.35, r) / 5) * 5));
    const canUp = !isMax && !isCapped && (state.gems || 0) >= cost && !talentBusy;
    let btnHtml = '';
    if (isMax) {
      btnHtml = `<button type="button" class="btn btn-sm btn-ghost" style="flex-shrink:0;margin:0" disabled>МАКС</button>`;
    } else if (isCapped) {
      btnHtml = `<button type="button" class="btn btn-sm btn-ghost" style="flex-shrink:0;margin:0" disabled><span class="inline-token">${gIcon('talents/node_locked.webp', 'sm')} Ур. ${needLord}</span></button>`;
    } else {
      btnHtml = `<button type="button" class="btn btn-sm" style="flex-shrink:0;margin:0;min-width:74px" ${canUp ? '' : 'disabled'} onclick="upgradeLordTalent('${n.key}')"><span class="inline-token">${fmt(cost)} ${gIcon('resources/mana_crystals.webp', 'sm')}</span></button>`;
    }
    return `
      <div class="lord-talent-card ${isMax ? 'maxed' : ''}">
        <div class="lord-talent-ico">${gIcon(n.icon, 'md')}</div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
            <b style="font-size:.82rem">${n.name}</b>
            <span class="b-lvl ${isMax ? 'max' : ''}">${r} / ${capLvl}</span>
          </div>
          <div class="muted" style="font-size:.69rem;margin-top:2px">${n.desc}</div>
          ${r > capLvl ? `<div style="font-size:.66rem;color:#fde68a;margin-top:2px">Сохранено сверх лимита (нужен ${(r + 1) * 5} ур.)</div>` : ''}
        </div>
        ${btnHtml}
      </div>`;
  }).join('');

  return `
    <div class="panel">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
        <div>
          <b class="inline-token" style="font-size:.85rem">${gIcon('talents/talent_point.webp', 'sm')} Макс. ур. талантов: <span style="color:#d8b4fe">${capLvl} / ${maxLvl}</span></b>
          <div class="muted">${nextLim ? `Потолок +1 каждые 5 ур. Лорда · след. на ${nextLim} ур.` : 'Открыт максимальный потолок талантов!'}</div>
        </div>
        <b class="inline-token" style="font-size:.86rem">${fmt(state.gems || 0)} ${gIcon('resources/mana_crystals.webp', 'sm')}</b>
      </div>
      <div class="muted">Таланты усиливают Лорда и Отряд во всех режимах боя и улучшаются за самоцветы.</div>
    </div>
    ${nodesHtml}`;
}

function renderTraining() {
  const tr = state.training, lord = buildLord();
  const curSub = ui.trainSub === 'talents' ? 'talents' : 'stats';

  const headHtml = `
    <div class="screen-head">
      <b class="inline-token">${gIcon('battle/power_lightning.webp', 'md')} Тренировка и Таланты</b>
      <button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button>
    </div>
    <div class="sub-tabs">
      <button class="sub-tab ${curSub === 'stats' ? 'active' : ''}" onclick="setTrainSub('stats')">${gIcon('battle/power_lightning.webp', 'sm')} Тренировка</button>
      <button class="sub-tab ${curSub === 'talents' ? 'active' : ''}" onclick="setTrainSub('talents')">${gIcon('talents/talent_point.webp', 'sm')} Таланты</button>
    </div>`;

  if (curSub === 'talents') {
    return headHtml + renderLordTalentsTab();
  }

  const multBtns = [1, 5, 10].map(m =>
    `<button class="mult-btn ${ui.trainMult === m ? 'active' : ''}" onclick="setTrainMult(${m})">x${m}</button>`
  ).join('');

  const cards = TRAINING_STATS.map(st => {
    const lvl = tr[st.key] || 0;
    const plan = calcTrainingPlan(st.key, ui.trainMult);
    const eff = effLevels(lvl);
    let curBonus = '';
    if (st.key === 'stamina') {
      const perMin = (getMaxEnergy() / 120).toFixed(2);
      curBonus = `Макс. энергия +${fmt(eff * 3)} ⚡ (всего ${getMaxEnergy()} ⚡) · Реген: ~${perMin} ⚡/мин (полный за 2 ч)`;
    } else if (st.key === 'hp') curBonus = `Лорд +${fmt(eff * 65)} HP · Отряд +${fmt(eff * 20)} HP`;
    else if (st.key === 'atk') curBonus = `Лорд +${fmt(eff * 12)} АТК · Отряд +${fmt(eff * 4)} АТК`;
    else if (st.key === 'armor') curBonus = `Лорд +${fmt(eff * 5)} Защ. · Отряд +${fmt(eff * 2)} Брони`;
    else curBonus = `Лорд: +${(lvl * 0.2).toFixed(1)}% Крит, +${eff}% К.урон · Армия: +${(lvl * 0.35).toFixed(2)}% Крит, +${(eff * 1.5).toFixed(1)}% К.урон`;

    const nextIsMilestone = !plan.maxed && !plan.capLocked && ((lvl + 1) % 5 === 0);
    const canAfford = !plan.maxed && !plan.capLocked && state.gold >= plan.gold && state.ingots >= plan.ingots;

    let btnHtml = '';
    if (plan.maxed) {
      btnHtml = `<button class="btn btn-ghost" style="margin:0" disabled>МАКС. УРОВЕНЬ</button>`;
    } else if (plan.capLocked) {
      btnHtml = `<button class="btn btn-ghost" style="margin:0" disabled>🔒 Нужен уровень Лорда ${plan.reqLordLvl}</button>`;
    } else {
      const costParts = [
        plan.gold ? `<span class="inline-token">${fmt(plan.gold)} 🪙</span>` : '',
        plan.ingots ? `<span class="inline-token">${fmt(plan.ingots)} 🟨</span>` : ''
      ].filter(Boolean).join(' + ');
      let label = '';
      if (plan.steps === 1) {
        label = nextIsMilestone
          ? `⭐ Ур. ${plan.target} (×2 прирост!) — ${costParts}`
          : `Улучшить до Ур. ${plan.target} (${costParts})`;
      } else {
        label = `+${plan.steps} ур. → Ур. ${plan.target}${plan.milestones ? ` (×2×${plan.milestones})` : ''} (${costParts})`;
      }
      const goldStyle = plan.ingots > 0 ? 'btn-gold' : '';
      btnHtml = `<button class="btn ${goldStyle}" ${canAfford ? '' : 'disabled'} onclick="upgradeTraining('${st.key}')">${label}</button>`;
    }

    const capLabel = plan.lordCap !== Infinity ? ` / ${plan.lordCap}` : (st.cap !== Infinity ? ` / ${st.cap}` : '');
    return `
      <div class="panel" style="${nextIsMilestone ? 'border-color:rgba(251,191,36,.6)' : ''}">
        <div class="b-head">
          <span>${st.icon} ${st.name}</span>
          <span class="b-lvl ${plan.maxed || plan.capLocked ? 'max' : ''}">Ур. ${lvl}${capLabel}${lvl > plan.lordCap ? ' (сверх)' : ''}</span>
        </div>
        <div class="muted" style="margin-bottom:4px">${st.desc}</div>
        <div style="font-size:.77rem; margin-bottom:6px">Бонус: <b style="color:#86efac">${curBonus}</b></div>
        ${plan.capLocked ? `<div class="muted" style="color:#fde047;margin-bottom:7px">Достигнут потолок для ${state.player.level} ур. Лорда. Повысь уровень Лорда до ${plan.reqLordLvl} ур.</div>` : (!plan.maxed ? `<div class="muted" style="margin-bottom:7px">${nextIsMilestone ? '<b style="color:#fde047">⭐ Рубежный 5-й уровень за 🟨 Слитки — удвоенный прирост!</b>' : `До ×2 рубежа (Ур. ${lvl + (5 - (lvl % 5))}): ${5 - (lvl % 5)} ур.`}</div>` : '')}
        ${btnHtml}
      </div>`;
  }).join('');

  return headHtml + `
    <div class="panel muted" style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
      <span>Множитель прокачки Лорда и армии</span>
      <div class="mult-switch">${multBtns}</div>
    </div>
    <div class="panel muted">
      👑 Статы Лорда: <b style="color:#fff">❤️ ${fmt(lord.maxHp)} · ⚔️ ${fmt(lord.atk)} · 🛡️ ${lord.armor} · <span class="inline-token">${gIcon('battle/shield_defense.webp', 'sm')} ${Math.round(lord.resilience * 100)}%</span></b> · ${renderCritMetrics(lord.crit, lord.critDmg, true)}<br>
      Уровни 1–4, 6–9… качаются за 🪙 Золото, каждый 5-й уровень (5, 10, 15…) — за 🟨 Золотые слитки с <b>удвоенным приростом</b>. Шанс крита свыше 100% даёт шанс <b class="inline-token">${gIcon('battle/crit_spark.webp', 'sm')} Сверхкрита</b> (+50% к крит. множителю).
    </div>
    <div class="panel" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
      <div style="min-width:0">
        <b class="inline-token" style="font-size:.82rem">${gIcon('talents/talent_point.webp', 'sm')} Таланты юнитов</b>
        <div class="muted">Открываются на 5, 15 и 25 ур. внутри карточек воинов</div>
      </div>
      <button class="btn btn-sm" style="flex-shrink:0" onclick="openCitySub('army')">К Армии →</button>
    </div>
    <div class="b-grid">${cards}</div>`;
}

function scrollActiveCampaignChip() {}

function renderCampaign() {
  const cl = state.campaign.cleared;
  const ch = currentCampaignChapter();
  const chapObj = CAMPAIGN_CHAPTERS[ch];
  const my = lordPower();
  const unlockUnit = chapObj.unlockUnitId ? UNIT(chapObj.unlockUnitId) : null;
  const clearedInChap = cl >= TOTAL_STAGES ? STAGES_PER_CHAPTER : Math.max(0, cl - ch * STAGES_PER_CHAPTER);
  const curStageInChap = Math.min(STAGES_PER_CHAPTER, clearedInChap + 1);

  let continueHtml = '';
  if (cl < TOTAL_STAGES) {
    const curSi = stageInfo(cl), curFoe = buildCampaignFoe(cl);
    continueHtml = `
      <div class="continue-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap">
          <b>Глава ${ch + 1}/20: ${chapObj.name} • Этап ${curStageInChap} / ${STAGES_PER_CHAPTER}</b>
          <span style="display:inline-flex;align-items:center;gap:8px;font-size:.74rem">
            <span class="nowrap-pair" style="color:#fca5a5">Враг: ${fmt(power(curFoe))} ${gIcon('battle/power_lightning.webp', 'sm')}</span>
            <b class="nowrap-pair" style="color:#4ade80">Лорд: ${fmt(my)} ${gIcon('battle/power_lightning.webp', 'sm')}</b>
          </span>
        </div>
        <div style="margin:5px 0">${bar(clearedInChap, STAGES_PER_CHAPTER)}</div>
        <div class="muted">
          Текущий враг: <b style="color:#fff">${curFoe.name}</b>${curSi.elite ? ' <span class="elite-badge">Элита</span>' : ''} · <span class="el-trait-badge" style="color:${ELEMENTS[curSi.foe.el].color}">${elIcon(curSi.foe.el, 'sm')} ${curFoe.traitShort}</span> (<span class="inline-token">❤️ ${fmt(curFoe.maxHp)}</span> · <span class="inline-token">⚔️ ${fmt(curFoe.atk)}</span> · <span class="inline-token">🛡️ ${curFoe.armor}</span>)${unlockUnit ? ` · Финал главы: <b class="inline-token" style="color:#fde047">🃏 ${unlockUnit.name}</b>` : ''}
        </div>
        <button class="btn ${curSi.boss ? 'btn-red' : ''} btn-continue" onclick="fightCampaign(${cl})">
          ⚔️ Продолжить бой: Этап ${curSi.id} <span class="inline-token">(${CAMPAIGN_ENERGY_COST} ⚡)</span>
        </button>
      </div>`;
  } else {
    continueHtml = `
      <div class="continue-card">
        <b>🏆 Все 20 глав Похода покорены!</b>
        <div style="margin:5px 0">${bar(1, 1)}</div>
        <div class="muted">Все 14 карточек воинов открыты. Вы можете переиграть этапы финальной главы за ${CAMPAIGN_ENERGY_COST} ⚡.</div>
      </div>`;
  }

  let stages = '';
  for (let n = 0; n < STAGES_PER_CHAPTER; n++) {
    const g = ch * STAGES_PER_CHAPTER + n, si = stageInfo(g), foe = buildCampaignFoe(g), r = campaignRewards(g);
    const rec = power(foe), locked = g > cl, done = g < cl, isCurrent = g === cl;
    const col = my >= rec ? '#86efac' : (my >= rec * 0.75 ? '#fde68a' : '#fca5a5');
    const bossTag = si.boss
      ? `<span style="color:#fde047">(Босс → ${gIcon(chapObj.chestType.icon, 'sm')} ${chapObj.chestType.name}${unlockUnit ? ` + 🃏 ${unlockUnit.name}` : ''})</span>`
      : '';
    stages += `
      <div class="stage ${si.boss ? 'boss' : (si.elite ? 'elite' : '')} ${locked ? 'locked' : ''}" style="${isCurrent ? 'border-color:#10b981;box-shadow:0 0 0 1px #10b98166' : ''}">
        <div class="foe-ava rar-${si.foe.rank || 1}">
          ${img(si.foe.file, si.foe.el, si.foe.cls)}
          <span class="badge b-tl">${si.id}</span>
          <span class="badge b-br" style="color:${ELEMENTS[si.foe.el].color}">T${si.foe.tier || 1}</span>
        </div>
        <div class="info">
          <b>${done ? '<span class="stage-done-dot" title="Пройдено">✓</span>' : (si.boss ? `${bossIcon(si.foe.el, 'sm')} ` : `${gIcon('battle/enemy_beast.webp', 'sm')} `)}${si.foe.name}</b> ${si.elite ? '<span class="elite-badge">Элита</span>' : ''} ${bossTag}
          <div style="margin:2px 0;display:flex;flex-wrap:wrap;gap:4px;align-items:center"><span class="el-trait-badge" style="color:${ELEMENTS[si.foe.el].color}">${elIcon(si.foe.el, 'sm')} ${ELEMENTS[si.foe.el].name} · ${foe.traitShort}</span>${foe.resilience ? `<span class="el-trait-badge" style="color:#7dd3fc">${gIcon('battle/shield_defense.webp', 'sm')} Стойк. ${Math.round(foe.resilience * 100)}%</span>` : ''}</div>
          ❤️ ${fmt(foe.maxHp)} · ⚔️ ${fmt(foe.atk)} · 🛡️ ${foe.armor} · Сила: <b style="color:${col}">${fmt(rec)}</b><br>
          Награда: <span class="inline-token">🪙 ${fmt(r.gold)}</span> · <span class="inline-token">${r.xp} ${gIcon('battle/xp_rune.webp', 'sm')}</span> · <span class="inline-token">🟨 ${si.boss ? (done ? 2 : r.ingots) : r.ingots}</span>
        </div>
        <div class="acts">
          <button class="btn btn-sm ${si.boss ? 'btn-red' : ''}" ${locked ? 'disabled' : ''} onclick="fightCampaign(${g})">
            ${done ? `Повтор <span class="inline-token">(${CAMPAIGN_ENERGY_COST} ⚡)</span>` : `⚔️ В бой <span class="inline-token">(${CAMPAIGN_ENERGY_COST} ⚡)</span>`}
          </button>
        </div>
      </div>`;
  }

  return `
    <div class="screen-head"><b style="display:inline-flex;align-items:center;gap:6px">${gIcon('battle/attack_swords.webp', 'md')} Поход • Глава ${ch + 1}: ${chapObj.name}</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Главная</button></div>
    ${continueHtml}
    ${stages}`;
}

function renderHunt() {
  const my = squadPower();
  const rows = HUNT_LOCATIONS.map((loc, idx) => {
    const unlocked = state.player.level >= loc.reqLvl;
    const cleared = !!state.hunt.cleared[loc.id];
    const rec = huntRecPower(idx);
    const col = my >= rec ? '#86efac' : (my >= rec * 0.7 ? '#fde68a' : '#fca5a5');
    const blitzBtns = [1, 3, 5, 10].map(m => {
      const enCost = HUNT_ENERGY_COST * m;
      const can = unlocked && cleared && state.energy >= enCost;
      return `<button class="btn btn-gold" ${can ? '' : 'disabled'} onclick="blitzHunt(${idx}, ${m})">Блиц ×${m}</button>`;
    }).join('');
    return `
      <div class="panel ${unlocked ? '' : 'locked'}" style="${unlocked ? '' : 'opacity:.5'}">
        <div class="stage" style="padding:0;border:none;background:none;margin-bottom:0">
          <div class="sid" style="min-width:52px;text-align:center">${gIcon(loc.icon, 'lg')}</div>
          <div class="info">
            <b>${loc.name}</b> ${cleared ? '<span style="color:#86efac">✓ Блиц</span>' : ''}<br>
            ${unlocked ? `Рек. мощь: <span class="inline-token"><b style="color:${col}">${fmt(rec)}</b></span> · <span class="inline-token">у тебя <b>${fmt(my)}</b></span>` : `<b class="inline-token" style="color:#fca5a5">🔒 Откроется на ${loc.reqLvl} ур.</b>`}<br>
            Добыча: <span class="inline-token">🪙 ${loc.gold[0]}–${loc.gold[1]}</span> · <span class="inline-token">+${loc.xp} ${gIcon('battle/xp_rune.webp', 'sm')}</span> · <span class="inline-token">📜 ${loc.scrolls[0]}–${loc.scrolls[1]}</span> · <span class="inline-token">шанс 18% 🃏</span>
          </div>
          <div class="acts" style="min-width:96px">
            <button class="btn btn-sm" ${unlocked ? '' : 'disabled'} onclick="fightHunt(${idx})">Охота · <span class="inline-token">${HUNT_ENERGY_COST} ⚡</span></button>
          </div>
        </div>
        ${unlocked && cleared ? `<div class="blitz-row">${blitzBtns}</div>` : ''}
      </div>`;
  }).join('');

  return `
    <div class="screen-head"><b>${gIcon('locations/loc_forest.webp', 'md')} Охота · <span class="inline-token">${fmt(my)} ${gIcon('battle/power_lightning.webp', 'sm')}</span></b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Главная</button></div>
    <div class="hunt-loot-fixed" id="huntLootBox">${ui.huntLootHtml || '<span class="muted">Результаты охоты и блица появятся здесь</span>'}</div>
    ${rows}`;
}

function renderArena() {
  syncArenaTickets();
  if (!state.arena.opponents) genOpponents();
  const lg = leagueOf(state.trophies), idx = LEAGUES.indexOf(lg), nx = LEAGUES[idx + 1];
  const prog = nx ? bar(state.trophies - lg.min, nx.min - lg.min, 'gold') : bar(1, 1, 'gold');
  const tickets = state.arena_tickets || 0;
  const adLeft = Math.max(0, 3 - (state.ad_ticket_claims || 0));
  const myPow = squadPower();

  const opps = state.arena.opponents.map((o, i) => {
    const k = ARENA_KINDS[o.kind], ol = leagueOf(o.rating);
    return `<div class="panel" style="border-color:${k.color}66">
      <div class="b-head"><span style="color:${k.color}">${k.label}</span><span>${gIcon(ol.icon, 'sm')} ${o.rating} 🏆</span></div>
      <div><b>${o.name}</b> <span class="muted">· сила ${fmt(o.power)}</span></div>
      <div class="squad-strip">${o.units.map(x => `<div class="mini" style="border-color:${ELEMENTS[x.el].color}">${img(UNIT(x.id).file, x.el, UNIT(x.id).cls)}</div>`).join('')}</div>
      <div class="muted" style="margin-bottom:8px">Победа: <span class="inline-token">+${k.win} 🏆</span> · <span class="inline-token">+${k.tokens} ${gIcon('resources/arena_medal.webp', 'sm')}</span> · <b class="inline-token">+${k.ingots} 🟨</b> · Поражение: <span class="inline-token">−${k.lose} 🏆</span></div>
      <button class="btn btn-red" ${tickets < 1 ? 'disabled' : ''} onclick="fightArena(${i})"><span class="inline-token">${gIcon('battle/attack_swords.webp', 'sm')} Вызвать на бой</span> <span class="inline-token">(1 🎟️)</span></button></div>`;
  }).join('');

  return `<div class="screen-head"><b>${gIcon('battle/bld_arena.webp', 'md')} Арена (Лига 5 на 5)</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Главная</button></div>
    <div class="local-res-bar">
      ${pill('🎟️', tickets, 'Билеты Арены (5 бесплатных в сутки по UTC)')}
      ${pill(gIcon('resources/arena_medal.webp', 'sm'), state.tokens, 'Медали Арены')}
      ${pill('⚗️', state.potions.rage, 'Эликсир ярости')}
      ${pill('🧪', state.potions.heal, 'Зелье исцеления')}
    </div>
    <div class="panel">
      <div class="b-head">
        <span style="color:${lg.color};display:inline-flex;align-items:center;gap:5px">${gIcon(lg.icon, 'md')} Лига: ${lg.name}</span>
        <span class="inline-token">${state.trophies} 🏆</span>
      </div>
      ${prog}
      <div class="muted" style="margin:5px 0 8px">
        Твоя сила: <b style="color:#fff">${fmt(myPow)}</b> · Билеты: <b style="color:#fde047">${tickets}</b> · Медали: <b>${state.tokens}</b><br>
        ${nx ? `До лиги «${nx.name}»: <span class="inline-token">${nx.min - state.trophies} 🏆</span>` : 'Максимальная лига!'} · Побед ${state.arena.wins} / Поражений ${state.arena.losses}
      </div>
      <div class="squad-strip">${squadStrip()}</div>
      <div class="row" style="margin-bottom:6px">
        <button class="btn btn-ghost btn-sm" style="margin:0" onclick="regenOpponents()"><span class="inline-token">${gIcon('resources/runed_dice.webp', 'sm')} Новые соперники</span></button>
        <button class="btn btn-sm" ${adLeft <= 0 || adBusy ? 'disabled' : ''} onclick="claimAdReward('arena_ticket')">+1 билет (бонус дня, ${adLeft}/3)</button>
      </div>
      <button class="btn btn-gold exchange-btn" ${state.tokens < 10 ? 'disabled' : ''} onclick="exchangeTokens()">
        <b>Обмен медалей</b>
        <span class="exchange-pairs">
          <span class="inline-token">10 ${gIcon('resources/arena_medal.webp', 'sm')}</span> → <span class="inline-token">6 ⛏️</span> + <span class="inline-token">3 📜</span> + <span class="inline-token">1 🟨</span>
        </span>
      </button>
    </div>
    <div class="opp-grid">${opps}</div>`;
}

function renderRifts() {
  const bossIcons = { frost: 'resources/boss_frost.webp', infernal: 'resources/boss_fire.webp', ancient: 'resources/boss_light.webp', void: 'resources/boss_void.webp' };
  const cards = RIFTS.map(r => {
    const el = ELEMENTS[r.key], lvl = ui.riftLevel[r.key], lv = RIFT_LEVELS[lvl], ce = ELEMENTS[r.counter];
    return `<div class="panel" style="border-color:${el.color}88">
      <div class="b-head"><span style="color:${el.color};display:inline-flex;align-items:center;gap:6px">${gIcon(bossIcons[r.key], 'lg')} ${r.title}</span></div>
      <div class="muted" style="margin-bottom:8px">Босс: ${r.boss}<br>Контр-стихия: <b style="color:${ce.color}">${ce.emoji} ${ce.name}</b> (+50% урона по врагам стихии «${el.name}»)<br>
      Награда: <span class="inline-token">${lv.contracts[0]}–${lv.contracts[1]} ${el.emoji}</span> + <span class="inline-token">${lv.gold} 🪙</span> + <span class="inline-token">${lv.ore} ⛏️</span> + <span class="inline-token">1 🟨</span></div>
      <div class="chips" style="margin-bottom:6px">${RIFT_LEVELS.map((l, i) => `<button class="chip ${lvl === i ? 'active' : ''}" onclick="ui.riftLevel['${r.key}']=${i};render()">Ур. ${l.name}</button>`).join('')}</div>
      <button class="btn" style="background:${el.color}" ${(state.rift_stones || 0) < 1 ? 'disabled' : ''} onclick="fightRift('${r.key}')"><span class="inline-token">Зачистить за 1 ${gIcon('resources/rift_stone.webp', 'sm')}</span></button></div>`;
  }).join('');
  return `<div class="screen-head"><b>${gIcon('resources/rift_portal.webp', 'md')} Стихийные Разломы</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Главная</button></div>
    <div class="local-res-bar">${pill(gIcon('resources/rift_stone.webp', 'sm'), state.rift_stones || 0, 'Камни Разлома')}${pill('❄️', state.contracts.frost, 'Ледяные печати', '', 'var(--frost)')}${pill('🔥', state.contracts.infernal, 'Огненные печати', '', 'var(--infernal)')}${pill('☀️', state.contracts.ancient, 'Древние печати', '', 'var(--ancient)')}${pill('🔮', state.contracts.void, 'Теневые печати', '', 'var(--void)')}</div>
    <div class="panel muted">Враги Разлома — одной стихии. Юниты контр-стихии наносят им <b>+50% урона</b>.</div>
    <div class="rift-grid">${cards}</div>`;
}

function alchemyPanel() {
  const rg = (patrolData && patrolData.reagents) || {};
  const items = Object.keys(POTIONS).map(k => {
    const p = POTIONS[k];
    const rInfo = REAGENT_MAP[p.reagent] || { name: '', icon: 'reagents/herb.webp' };
    const haveRg = rg[p.reagent] || 0;
    const ok = state.gold >= p.gold && haveRg >= p.reagentCost;
    return `<button class="btn btn-gold" style="padding:8px 7px;font-size:.72rem" ${ok ? '' : 'disabled'} onclick="craftPotion('${k}')">${p.token} ${p.name} (<span class="inline-token">${p.reagentCost} ${gIcon(rInfo.icon, 'sm')}</span> + <span class="inline-token">${p.gold} 🪙</span>)<br><small style="font-weight:500">${p.short} · ×${state.potions[k]}</small></button>`;
  }).join('');
  return `<div class="panel"><div class="b-head"><span>⚗️ Алхимия — варка за реагенты Патруля</span></div>
    <div class="muted" style="margin-bottom:8px">Реагенты добываются в «Патрулировании». Бомбы и Каменная кожа — для Похода 1v1, Ярость — для отряда 5v5, Исцеление — везде.</div>
    <div class="b-grid" style="margin-bottom:0">${items}</div></div>`;
}

function openCitySub(sub) {
  ui.citySub = sub || null;
  ui.cardId = null;
  if (sub === 'shop') ui.shopTierIdx = null;
  if (ui.citySub === 'forge' && authToken) {
    fetchEquipment();
    fetchRunes(ui.forgeTab === 'runes');
    fetchEnchants(ui.forgeTab === 'enchant');
  }
  if (ui.citySub === 'shop' && authToken) fetchEquipment();
  render();
  window.scrollTo(0, 0);
}

function renderCity() {
  if (ui.citySub === 'army') return renderArmy();
  if (ui.citySub === 'training') return renderTraining();
  if (ui.citySub === 'forge') return renderCityForge();
  if (ui.citySub === 'shop') return renderCityShop();
  if (ui.citySub === 'buildings') return renderCityBuildings();
  if (ui.citySub === 'alchemy') return renderCityAlchemy();

  const maxTier = unlockedUnitTier();
  const pendingPol = ((lordEquip && lordEquip.items) || []).filter(x => x.pending).length;
  const totalEnh = ((lordEquip && lordEquip.items) || []).reduce((s, x) => s + x.enhance_level, 0);
  const trLvls = Object.values(state.training || {}).reduce((s, v) => s + (v || 0), 0);
  const potCnt = Object.values(state.potions || {}).reduce((a, b) => a + (b || 0), 0);

  const tiles = [
    {
      sub: 'army',
      icon: gIcon('battle/warrior_card.webp', 'lg'),
      title: 'Армия',
      subTxt: 'Отряд и прокачка карточек воинов',
      status: `${activeSquadIds().length}/${maxSquadSlots()} слотов`,
      badge: ''
    },
    {
      sub: 'training',
      icon: gIcon('talents/mastery_seal.webp', 'lg'),
      title: 'Тренировка и Таланты',
      subTxt: 'Параметры Лорда и таланты отряда',
      status: `Ур. ${trLvls}`,
      badge: canUpgradeAnyTraining() ? 'Доступно' : '',
      badgeCls: 'green'
    },
    {
      sub: 'forge',
      icon: gIcon('equipment/city_forge.webp', 'lg'),
      title: 'Кузница',
      subTxt: 'Шлифовка, Зачарование и Руны',
      status: `${totalEnh} зат.`,
      badge: pendingPol ? `${pendingPol}` : '',
      badgeCls: 'amber'
    },
    {
      sub: 'shop',
      icon: gIcon('equipment/city_equip_shop.webp', 'lg'),
      title: 'Лавка снаряжения',
      subTxt: '11 тиров сетов (Ур. 1–100)',
      status: `Ур. ${state.player.level}`,
      badge: ''
    },
    {
      sub: 'buildings',
      icon: gIcon('battle/bld_barracks.webp', 'lg'),
      title: 'Постройки и Найм',
      subTxt: 'Древо Лучников, Роща и найм',
      status: `T1–T${maxTier}`,
      badge: canUpgradeAnyBuilding() ? 'Улучшить' : '',
      badgeCls: 'green'
    },
    {
      sub: 'alchemy',
      icon: gIcon('battle/bld_alchemy.webp', 'lg'),
      title: 'Алхимия',
      subTxt: 'Зелья, амулеты и будущий крафт',
      status: `${potCnt} шт.`,
      badge: ''
    }
  ];

  const gridHtml = tiles.map(t => `
    <button type="button" class="city-tile" onclick="openCitySub('${t.sub}')">
      ${t.badge ? `<span class="m-badge ${t.badgeCls || ''}">${t.badge}</span>` : ''}
      <div class="city-tile-ico">${t.icon}</div>
      <div class="city-tile-title">${t.title}</div>
      <div class="city-tile-sub">${t.subTxt}</div>
      <div class="city-tile-foot"><span class="m-status">${t.status}</span></div>
    </button>`).join('');

  return `<div class="screen-head"><b class="inline-token">${gIcon('battle/bld_market.webp', 'md')} Город</b><span class="muted">6 кварталов</span></div>
    <div class="city-grid-2x3">${gridHtml}</div>`;
}

function renderCityShop() {
  const items = (lordEquip && lordEquip.items) || [];
  const tiers = (lordEquip && lordEquip.shop_tiers) || [];
  if (!items.length || !tiers.length) {
    if (authToken) fetchEquipment();
    return `<div class="screen-head"><b>${gIcon('equipment/city_equip_shop.webp', 'md')} Лавка снаряжения</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button></div><div class="panel muted">Загрузка ассортимента…</div>`;
  }
  const lvl = state.player.level;
  if (ui.shopTierIdx === null) {
    let best = 0;
    tiers.forEach(t => { if (lvl >= t.req_level) best = t.tier_index; });
    ui.shopTierIdx = best;
  }
  const selTier = tiers.find(t => t.tier_index === ui.shopTierIdx) || tiers[0];
  const tierLocked = lvl < selTier.req_level;

  const chips = tiers.map(t => {
    const lk = lvl < t.req_level;
    return `<button class="chip ${t.tier_index === selTier.tier_index ? 'active' : ''}" style="border-color:${t.tier_index === selTier.tier_index ? t.color : ''}" onclick="ui.shopTierIdx=${t.tier_index};render()">${lk ? '🔒 ' : ''}Ур. ${t.req_level}</button>`;
  }).join('');

  const slotBase = {
    helmet: 4, shoulders: 45, chest: 70, cloak: 3, gloves: 6, belt: 40, boots: 35,
    weapon: 12, offhand: 6, amulet: 50, ring1: 1.5, ring2: 9, bracelet: 1.2, relic: 11
  };
  const statTitle = { hp: 'Здоровье', atk: 'Атака', armor: 'Броня', crit: 'Крит' };

  const list = items.map(it => {
    const curTier = it.tier_index || 0;
    const isEquipped = curTier === selTier.tier_index;
    const isPassed = curTier > selTier.tier_index;
    const b0 = slotBase[it.slot_key] || 10;
    const enh = it.enhance_level || 0;
    // Сравнение СТРОГО по чистым БАЗОВЫМ статам предмета (без заточки слота, шлифовки, чар и рун)
    const curBaseRaw = it.base_main_stat_val != null ? Number(it.base_main_stat_val) : (b0 * (tiers[curTier] ? tiers[curTier].mult : 1));
    const newBaseRaw = b0 * selTier.mult;
    const curBase = it.main_stat_type === 'crit' ? +curBaseRaw.toFixed(1) : Math.round(curBaseRaw);
    const newBase = it.main_stat_type === 'crit' ? +newBaseRaw.toFixed(1) : Math.round(newBaseRaw);
    const deltaRaw = newBase - curBase;
    const delta = it.main_stat_type === 'crit' ? +deltaRaw.toFixed(1) : Math.round(deltaRaw);
    const meta = EQUIP_STAT_META[it.main_stat_type] || EQUIP_STAT_META.hp;
    const sName = statTitle[it.main_stat_type] || meta.label;
    const deltaHtml = isEquipped
      ? ''
      : (delta > 0
        ? `<span class="inline-token" style="color:#4ade80;font-weight:700">${sName}: +${delta}${meta.suf}</span>`
        : (delta < 0
          ? `<span class="inline-token" style="color:#f87171;font-weight:700">${sName}: ${delta}${meta.suf}</span>`
          : `<span class="muted">${sName}: 0</span>`));
    const cost = selTier.cost || { gold: 0, ore: 0, ingots: 0 };
    const canBuy = !tierLocked && !isEquipped && !isPassed && state.gold >= cost.gold && state.ore >= cost.ore && state.ingots >= cost.ingots;
    const costHtml = [
      cost.gold ? `<span class="inline-token">${fmt(cost.gold)} 🪙</span>` : '',
      cost.ore ? `<span class="inline-token">${fmt(cost.ore)} ⛏️</span>` : '',
      cost.ingots ? `<span class="inline-token">${cost.ingots} 🟨</span>` : ''
    ].filter(Boolean).join(' + ');

    let actionHtml = '';
    if (isEquipped) actionHtml = `<span class="b-lvl">Надето</span>`;
    else if (isPassed) actionHtml = `<span class="b-lvl max">Пройдено</span>`;
    else if (tierLocked) actionHtml = `<button class="btn btn-ghost btn-sm" style="margin:0" disabled>Нужен Ур.${selTier.req_level}</button>`;
    else actionHtml = `<button class="btn btn-sm" ${canBuy ? '' : 'disabled'} onclick="buyEquipTier('${it.slot_key}', ${selTier.req_level})">Купить (${costHtml})</button>`;

    return `
      <div class="shop-item epoch-${selTier.set_key || 'scout'}" style="border-color:${selTier.color}88">
        <div class="equip-slot epoch-${selTier.set_key || 'scout'}" style="width:48px;height:48px;border-color:${selTier.color};cursor:default;flex-shrink:0">
          <img class="equip-slot-img" src="/static/assets/icons/equipment/${it.slot_key}.webp?v=9" alt="${it.label}">
          ${enh ? `<span class="equip-enh">+${enh}</span>` : ''}
        </div>
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;font-size:.82rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${it.label} · ${selTier.epoch}</div>
          <div style="font-size:.71rem;display:flex;flex-wrap:wrap;gap:3px 7px;align-items:center">
            <span class="muted">База: <b style="color:#e2e8f0">${fmtEquipStat(it.main_stat_type, newBase)}</b></span>
            ${deltaHtml}
          </div>
          ${!isEquipped ? '<div class="muted" style="font-size:.61rem;margin-top:1px">Зачарование слота сохранится</div>' : ''}
        </div>
        <div style="flex-shrink:0">${actionHtml}</div>
      </div>`;
  }).join('');

  const selSet = ((lordEquip && lordEquip.sets) || []).find(s => s.key === selTier.set_key);
  const setPills = selSet ? selSet.thresholds.map(th =>
    `<span class="set-pill ${th.active ? 'active' : ''}">${th.count}/14: ${th.label}</span>`
  ).join('') : '';

  return `
    <div class="screen-head">
      <b style="display:inline-flex;align-items:center;gap:6px">${gIcon('equipment/city_equip_shop.webp', 'md')} Лавка снаряжения</b>
      <button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button>
    </div>
    <div class="local-res-bar">${pill('🪙', state.gold, 'Золото')}${pill('⛏️', state.ore, 'Руда')}${pill('🟨', state.ingots, 'Слитки', 'ingot-pill')}</div>
    <div class="chips">${chips}</div>
    <div class="panel epoch-${selTier.set_key || 'scout'}" style="padding:8px 10px;border-color:${selTier.color}99">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
        <b style="color:${selTier.color}">${selTier.epoch} · Ур. ${selTier.req_level}</b>
        ${selSet ? `<span class="b-lvl">Собрано: ${selSet.equipped_count}/14</span>` : ''}
      </div>
      ${setPills ? `<div class="set-pills" style="margin:5px 0 4px">${setPills}</div>` : ''}
      <div class="muted">Сравнение строго по базовым статам вещи. Заточка (+X), редкость и зачарование слота сохраняются при покупке!</div>
    </div>
    ${list}`;
}

async function buyEquipTier(slotKey, reqLevel) {
  if (!authToken) return toast('Войдите в аккаунт', 'eq_auth');
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/equipment/shop/buy', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ slot_key: slotKey, req_level: reqLevel })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Ошибка покупки', 'eq_buy_err');
    state.gold = data.gold; state.ore = data.ore; state.ingots = data.ingots;
    lordEquip = { items: data.items, totals: data.totals, sets: data.sets || [], shop_tiers: data.shop_tiers || [] };
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.avatar_url === 'string') state.profile.avatar_url = data.avatar_url;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    render();
    toast(`Куплен ${data.item.name}! Заточка +${data.item.enhance_level} сохранена.`, 'eq_buy_' + slotKey);
  } catch (e) { toast('Ошибка связи с сервером', 'eq_net'); }
}

function renderCityForge() {
  const curTab = ['polish', 'enhance', 'enchant', 'runes'].includes(ui.forgeTab) ? ui.forgeTab : 'polish';
  const headHtml = `
    <div class="screen-head">
      <b style="display:inline-flex;align-items:center;gap:6px">${gIcon('equipment/city_forge.webp', 'md')} Кузница</b>
      <button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button>
    </div>
    <div class="forge-tabs">
      <button type="button" class="sub-tab ${curTab === 'polish' ? 'active' : ''}" onclick="setForgeTab('polish')">Шлифовка</button>
      <button type="button" class="sub-tab ${curTab === 'enhance' ? 'active' : ''}" onclick="setForgeTab('enhance')">Заточка</button>
      <button type="button" class="sub-tab ${curTab === 'enchant' ? 'active' : ''}" onclick="setForgeTab('enchant')">Зачарование</button>
      <button type="button" class="sub-tab ${curTab === 'runes' ? 'active' : ''}" onclick="setForgeTab('runes')">Руны</button>
    </div>`;

  if (curTab === 'runes') {
    return headHtml + renderHeroRunes();
  }
  if (curTab === 'enchant') {
    return openEnchantSlot ? renderEnchantSlotPage(openEnchantSlot) : (headHtml + renderForgeEnchants());
  }

  const items = (lordEquip && lordEquip.items) || [];
  if (!items.length) {
    if (authToken) fetchEquipment();
    return `${headHtml}<div class="panel muted">Загрузка кузницы…</div>`;
  }
  const emap = lordEnchantSlotMap();

  if (curTab === 'enhance') {
    const slotBase = {
      helmet: [4, 3], shoulders: [45, 24], chest: [70, 36], cloak: [3, 2], gloves: [6, 4], belt: [40, 20], boots: [35, 18],
      weapon: [12, 7], offhand: [6, 4], amulet: [50, 26], ring1: [1.5, 0.6], ring2: [9, 5], bracelet: [1.2, 0.5], relic: [11, 6]
    };
    const enhList = items.map(it => {
      const enhMax = it.enhance_level >= 15;
      const canEnh = !enhMax && state.gold >= it.enhance_cost.gold && state.ore >= it.enhance_cost.ore;
      const es = emap[it.slot_key];
      const enchTag = (es && es.tier > 0) ? ` · <span style="color:${es.rank_color};font-weight:700">${es.rank_short}</span>` : '';
      const [, per] = slotBase[it.slot_key] || [10, 5];
      const nextStepApprox = it.main_stat_type === 'crit' ? `+${per}%` : `+${Math.round(per * (1 + (it.tier_index || 0) * 0.25))}`;
      return `
        <div class="panel" style="padding:9px 10px;margin-bottom:7px;border-color:${it.rarity_color}55">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
            <div class="equip-slot" style="width:42px;height:42px;border-color:${it.rarity_color};cursor:default;flex-shrink:0">
              <img class="equip-slot-img" src="/static/assets/icons/equipment/${it.slot_key}.webp?v=9" alt="${it.label}">
              <span class="equip-enh">+${it.enhance_level}</span>
            </div>
            <div style="flex:1;min-width:0">
              <b style="font-size:.82rem">${it.name}</b>
              <div class="muted" style="font-size:.7rem">
                <span style="color:${it.rarity_color};font-weight:700">${it.rarity_name}</span> · Ур.${it.req_level || 1}${enchTag}
              </div>
              <div style="font-size:.71rem">
                Стат: <b>${fmtEquipStat(it.main_stat_type, it.main_stat_val)}</b>${!enhMax ? ` <span class="muted">· след. ≈ ${nextStepApprox}</span>` : ''}
              </div>
            </div>
          </div>
          ${enhMax
            ? `<button type="button" class="btn btn-ghost btn-sm" style="width:100%;margin:0" disabled>МАКСИМАЛЬНАЯ ЗАТОЧКА (+15)</button>`
            : `<button type="button" class="btn btn-sm" style="width:100%;margin:0" ${canEnh && !equipBusy ? '' : 'disabled'} onclick="enhanceEquip('${it.slot_key}')">Заточить до +${it.enhance_level + 1} (<span class="inline-token">${fmt(it.enhance_cost.gold)} 🪙</span> + <span class="inline-token">${it.enhance_cost.ore} ⛏️</span>)</button>`}
        </div>`;
    }).join('');
    return `${headHtml}
      <div class="local-res-bar">${pill('🪙', state.gold, 'Золото')}${pill('⛏️', state.ore, 'Железная руда')}${pill('🟨', state.ingots, 'Золотые слитки', 'ingot-pill')}</div>
      ${enhList}`;
  }

  const list = items.map(it => {
    const canPol = state.gold >= it.polish_cost.gold && state.ingots >= it.polish_cost.ingots;
    const es = emap[it.slot_key];
    const enchTag = (es && es.tier > 0) ? ` · <span style="color:${es.rank_color};font-weight:700">${es.rank_short}</span>` : '';

    let polHtml = '';
    if (it.pending) {
      const pd = Number(it.pending.power_delta || 0);
      const deltaCls = pd > 0 ? 'pos' : (pd < 0 ? 'neg' : 'zero');
      const deltaTxt = pd > 0 ? `+${fmt(pd)} Силы` : (pd < 0 ? `−${fmt(Math.abs(pd))} Силы` : '0 Силы');
      const curBetter = pd < 0;
      const newBetter = pd > 0;
      const pendMainVal = it.pending.main_stat_val != null ? it.pending.main_stat_val : it.main_stat_val;
      polHtml = `
        <div class="equip-compare" style="margin:6px 0">
          <div class="equip-cmp-box ${curBetter ? 'better' : ''}">
            <div class="muted"><b>Текущее · ${it.polish_pct}%</b></div>
            <div style="font-size:.72rem;margin-top:2px">База: <b>${fmtEquipStat(it.main_stat_type, it.main_stat_val)}</b></div>
            <div style="font-size:.72rem">Доп.: <b>${fmtEquipStat(it.bonus_stat_type, it.bonus_stat_val)}</b></div>
          </div>
          <div class="equip-cmp-box new ${newBetter ? 'better' : ''}">
            <div style="color:#7dd3fc"><b>Новое · ${it.pending.polish_pct}%</b></div>
            <div style="font-size:.72rem;margin-top:2px">База: <b>${fmtEquipStat(it.main_stat_type, pendMainVal)}</b></div>
            <div style="font-size:.72rem">Доп.: <b>${fmtEquipStat(it.pending.bonus_stat_type, it.pending.bonus_stat_val)}</b></div>
          </div>
        </div>
        <div style="display:flex;justify-content:center;margin-bottom:7px">
          <span class="pow-delta ${deltaCls}">${gIcon('battle/power_lightning.webp', 'sm')} ${deltaTxt}</span>
        </div>
        <div class="row">
          <button type="button" class="btn btn-patrol-start btn-sm" style="margin:0" ${equipBusy ? 'disabled' : ''} onclick="applyPolishEquip('${it.slot_key}', true)">✓ Принять</button>
          <button type="button" class="btn tower-modal-close btn-sm" style="margin:0" ${equipBusy ? 'disabled' : ''} onclick="applyPolishEquip('${it.slot_key}', false)">✕ Отклонить</button>
        </div>`;
    } else {
      polHtml = `
        <div style="font-size:.73rem;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:4px">
          <span>Шлифовка: <b>${it.polish_pct}%</b></span>
          <span>Доп.: <b>${fmtEquipStat(it.bonus_stat_type, it.bonus_stat_val)}</b></span>
        </div>
        <button type="button" class="btn btn-gold btn-sm" style="width:100%;margin:0" ${canPol && !equipBusy ? '' : 'disabled'} onclick="polishEquip('${it.slot_key}')">Шлифовать (<span class="inline-token">${fmt(it.polish_cost.gold)} 🪙</span> + <span class="inline-token">${it.polish_cost.ingots} 🟨</span>)</button>`;
    }

    return `
      <div class="panel" style="padding:9px 10px;margin-bottom:7px;border-color:${it.rarity_color}55">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:6px">
          <div class="equip-slot" style="width:42px;height:42px;border-color:${it.rarity_color};cursor:default;flex-shrink:0">
            <img class="equip-slot-img" src="/static/assets/icons/equipment/${it.slot_key}.webp?v=9" alt="${it.label}">
            <span class="equip-enh">+${it.enhance_level}</span>
          </div>
          <div style="flex:1;min-width:0">
            <b style="font-size:.82rem">${it.name}</b>
            <div class="muted" style="font-size:.7rem">Стат: <b style="color:#e2e8f0">${fmtEquipStat(it.main_stat_type, it.main_stat_val)}</b> · Ур.${it.req_level || 1}${enchTag}</div>
          </div>
        </div>
        ${polHtml}
      </div>`;
  }).join('');

  return `${headHtml}
    <div class="local-res-bar">${pill('🪙', state.gold, 'Золото')}${pill('⛏️', state.ore, 'Железная руда')}${pill('🟨', state.ingots, 'Золотые слитки', 'ingot-pill')}</div>
    ${list}`;
}

function renderCityBuildings() {
  const maxTier = unlockedUnitTier();
  const bl = ['archers', 'ents'].map(k => {
    const lvl = state.buildings[k], cost = upgradeCost(lvl), wc = upgradeWood(lvl);
    return `<div class="panel"><div class="b-head"><span style="display:inline-flex;align-items:center;gap:5px">${gIcon(CLASSES[k].icon, 'sm')} ${CLASSES[k].building}</span><span class="b-lvl">Ур. ${lvl} / 7</span></div>
      <div class="muted" style="margin-bottom:8px">Вместимость найма здания: до T${lvl} (в Походе открыто до T${maxTier})</div>
      ${lvl < 7 ? `<button class="btn" ${state.gold >= cost && state.wood >= wc ? '' : 'disabled'} onclick="upgradeBuilding('${k}')">Улучшить до Ур.${lvl + 1} (<span class="inline-token">${fmt(cost)} 🪙</span> + <span class="inline-token">${fmt(wc)} 🌲</span>)</button>` : '<button class="btn btn-ghost" style="margin:0" disabled>Максимум</button>'}</div>`;
  }).join('');
  const f = ui.cityFilter;
  const chips = [['all', 'Все'], ['archers', '🏹 Лучники'], ['ents', '🌳 Энты']].map(([k, l]) =>
    `<button class="chip ${f === k ? 'active' : ''}" onclick="ui.cityFilter='${k}';render()">${l}</button>`
  ).join('');
  const grid = UNITS.filter(u => f === 'all' || u.cls === f).map(u => {
    const c = state.cards[u.id];
    const chOk = isUnitChapterUnlocked(u), bldOk = state.buildings[u.cls] >= u.tier;
    const unlocked = chOk && bldOk;
    const lockReason = !chOk ? `Откроется в Походе: Глава ${u.reqChapter}` : `🔒 Нужно здание Ур.${u.tier}`;
    return `<div class="u-card ${chOk ? '' : 'locked'}" style="cursor:default"><div class="u-art">${img(u.file, 'common', u.cls)}<span class="badge b-tl">T${u.tier}</span>
      <span class="badge b-tr">${!chOk ? '🔒 Гл.' + u.reqChapter : (c ? 'Дубл.: ' + c.dupes : 'Новая')}</span></div>
      <div class="u-body"><div class="u-name">${u.name}</div><div class="u-stats"><span class="inline-token">❤️ ${u.hp}</span> · <span class="inline-token">⚔️ ${u.atk}</span> · <span class="inline-token">🛡️ ${u.armor}</span></div>
      ${unlocked ? `<button class="btn" ${state.gold >= u.gold ? '' : 'disabled'} onclick="recruit('${u.id}')">${c ? 'Дубликат' : 'Нанять'} <span class="inline-token">(${fmt(u.gold)} 🪙)</span></button>` : `<button class="btn btn-ghost" style="margin:0;font-size:.68rem;padding:8px 5px" disabled>${lockReason}</button>`}</div></div>`;
  }).join('');
  return `<div class="screen-head"><b>${gIcon('battle/bld_barracks.webp', 'md')} Постройки и Найм</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button></div>
    <div class="local-res-bar">${pill('🌲', state.wood, 'Древесина')}${pill('🪙', state.gold, 'Золото')}</div>
    <div class="b-grid">${bl}</div>
    <div class="muted" style="margin-bottom:8px">Побеждай боссов глав в «<span class="inline-token">${gIcon('battle/campaign_waypoint.webp', 'sm')} Походе</span>» для открытия новых воинов (T1–T${maxTier}). 🎲 При найме есть шанс выбить <b class="inline-token">${rarityDot(2)} Редкую</b>, <b class="inline-token">${rarityDot(3)} Эпическую</b>, <b class="inline-token">${rarityDot(4)} Легендарную</b> карту или <b>×2–×6 дубликатов</b>!</div>
    <div class="chips">${chips}</div><div class="units-grid">${grid}</div>`;
}

function renderCityAlchemy() {
  if (!patrolData && authToken) fetchPatrol();
  const rg = (patrolData && patrolData.reagents) || {};
  const rgBar = REAGENT_DEFS.map(r =>
    pill(gIcon(r.icon, 'sm'), rg[r.key] || 0, `${r.name} (добывается в Патрулировании)`)
  ).join('');
  return `<div class="screen-head"><b class="inline-token">${gIcon('battle/bld_alchemy.webp', 'md')} Алхимия</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button></div>
    <div class="local-res-bar">${rgBar}</div>
    <div class="local-res-bar">${pill('🧪', state.potions.heal, 'Исцеление')}${pill('💣', state.potions.bomb, 'Бомбы')}${pill('🪨', state.potions.skin, 'Каменная кожа')}${pill('⚗️', state.potions.rage, 'Ярость')}</div>
    ${alchemyPanel()}
    <div class="coming-soon-box">
      ${gIcon('equipment/amulet.webp', 'lg')}
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:2px">
          <b class="inline-token" style="font-size:.84rem">${gIcon('resources/ancient_rune.webp', 'sm')} Амулеты и рунный крафт</b>
          <span class="soon-badge">Скоро</span>
        </div>
        <div class="muted">Раздел находится в разработке: здесь появится синтез стихийных амулетов и эликсиров из редких реагентов.</div>
      </div>
    </div>`;
}

/* ---- Встроенный экран карточки юнита (без перекрывающей шапку модалки!) ---- */
function openCard(id) {
  const u = UNIT(id);
  if (!u || !isUnitChapterUnlocked(u)) return toast(`🔒 Откроется в Походе: Глава ${u ? u.reqChapter : ''}`, 'lock_ch_' + id);
  if (!state.cards[id]) return toast('Найми этого воина в Городе!', 'need_recruit_' + id);
  ui.cardId = id; render(); window.scrollTo(0, 0);
}
function closeCard() { ui.cardId = null; render(); }

function renderCardScreen(id) {
  const u = UNIT(id), c = state.cards[id];
  if (!u || !c) { ui.cardId = null; return renderArmy(); }
  const el = ELEMENTS[c.element], rar = cardRarity(c), nextRar = CARD_RARITIES[c.rank + 1] || null;
  const f = buildAlly(id), fx = cardFx(u, c);
  const needXp = cardXpNeed(c.level), sc = lvlScrollCost(c.level), gc = lvlGoldCost(c.level);
  const sCap = rar.maxLvl, aCap = accountCardCap();

  const talents = TALENT_TIERS.map(t => {
    const unlocked = c.level >= t;
    return `<div class="talent-row"><div class="tl inline-token">${unlocked ? gIcon('talents/node_key.webp', 'sm') : gIcon('talents/node_locked.webp', 'sm')} Талант ур. ${t}${unlocked ? '' : ` (нужен уровень ${t})`}</div><div class="row">` +
      TALENTS[u.cls][t].map(tl => `<button class="talent ${c.talents[t] === tl.id ? 'sel' : ''}" ${unlocked ? '' : 'disabled'} onclick="pickTalent('${id}',${t},'${tl.id}')"><b>${tl.name}</b><small>${tl.desc}</small></button>`).join('') + '</div></div>';
  }).join('');

  const pills = ELEMENT_ORDER.map(e => {
    const E = ELEMENTS[e], has = c.awakened.includes(e);
    return `<button class="el-pill ${c.element === e ? 'active' : ''} ${has ? '' : 'lock'}" style="border-color:${c.element === e ? E.color : ''}" onclick="awaken('${id}','${e}')">${elIcon(e, 'md')}<br><b style="color:${E.color}">${E.name}</b><br>${has ? (c.element === e ? 'активен' : 'выбрать') : `<span class="inline-token">${gIcon('talents/node_locked.webp', 'sm')} ${u.cCost}</span>`}</button>`;
  }).join('');
  const isStarMax = c.stars >= MAX_STARS;
  const dupNeed = isStarMax ? 0 : rar.starCosts[c.stars];
  const canStar = !isStarMax && c.dupes >= dupNeed;
  const canBreak = isStarMax && nextRar && state.ingots >= rar.breakIngots && state.gold >= rar.breakGold;

  return `
    <div class="card-screen">
      <div class="screen-head">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
          <b class="inline-token">${gIcon('battle/warrior_card.webp', 'sm')} ${u.name} (T${u.tier})</b>
          ${rarityBadge(rar.rank, true)}
        </div>
        <button class="btn btn-ghost btn-sm" style="margin:0" onclick="closeCard()">← Назад к Армии</button>
      </div>
      <div class="card-res-grid">${pill('📜', state.scrolls, 'Свитки опыта')}${pill('⛏️', state.ore, 'Руда ламинирования')}${pill('❄️', state.contracts.frost, 'Лёд', '', 'var(--frost)')}${pill('🔥', state.contracts.infernal, 'Пламя', '', 'var(--infernal)')}${pill('☀️', state.contracts.ancient, 'Свет', '', 'var(--ancient)')}${pill('🔮', state.contracts.void, 'Тень', '', 'var(--void)')}</div>
      <div class="card-hero">
        <div class="u-art rar-${rar.rank}">${img(u.file, c.element, u.cls)}<span class="badge b-tl inline-token" style="color:${el.color}">T${u.tier} ${elIcon(c.element, 'sm')}</span></div>
        <div style="flex:1;min-width:0">
          <div>${starsHtml(c.stars)} <span class="muted">· ${rar.name} (+${rar.bonusPct}% + ${c.stars * 5}%★) · макс. ${rar.maxLvl} ур.</span></div>
          <div class="muted" style="margin:4px 0"><span class="inline-token">${gIcon(CLASSES[u.cls].icon, 'sm')} ${CLASSES[u.cls].name}</span> · <span class="inline-token">${elIcon(c.element, 'sm')} ${el.name}</span>: ${el.passive}</div>
          <div class="stat-grid">
            <span class="inline-token">❤️ HP: <b>${fmt(f.maxHp)}</b></span>
            <span class="inline-token">⚔️ Атака: <b>${fmt(f.atk)}</b></span>
            <span class="inline-token">🛡️ Броня: <b>${f.armor}</b></span>
            <span class="inline-token">${gIcon('battle/shield_defense.webp', 'sm')} Стойкость: <b>${Math.round(f.resilience * 100)}%</b></span>
            ${renderCritMetrics(f.crit, f.critDmg)}
            <span class="inline-token">${gIcon('battle/power_lightning.webp', 'sm')} Сила: <b>${fmt(power(f))}</b></span>
            <span>${fx.doubleShot ? `<span class="inline-token">${gIcon('battle/double_strike.webp', 'sm')} Двойной: <b>${Math.round(fx.doubleShot * 100)}%</b></span>` : ''}</span>
          </div>
        </div>
      </div>

      <div class="sys"><h4><span class="inline-token">${gIcon('battle/xp_rune.webp', 'sm')} Уровень ${c.level} / ${sCap}</span><span class="muted">Потолок ${rar.short}: ${sCap} ур. · Лорда: ${aCap} ур.</span></h4>
        ${c.level >= MAX_LEVEL
          ? `<div class="muted">Достигнут мифический предел (300 уровень)!</div><button class="btn btn-ghost" style="margin-top:6px" disabled>МАКС. УРОВЕНЬ (300)</button>`
          : (c.level >= sCap && nextRar
              ? `<div class="muted" style="color:#fde047">Достигнут потолок ранга «${rar.name}» (${sCap} ур.). Сделай прорыв до «${nextRar.name}» ниже, чтобы открыть ${nextRar.maxLvl} ур.!</div>
                 <button class="btn btn-gold" style="margin-top:6px" disabled>Нужен прорыв до «${nextRar.name}» для ${nextRar.maxLvl} ур.</button>`
              : (c.level >= aCap
                  ? `<div class="muted">Лимит от уровня Лорда (${state.player.level} × 10 = ${aCap} ур.). Повысь уровень аккаунта!</div>
                     <button class="btn btn-ghost" style="margin-top:6px" disabled>Нужен Ур.${Math.floor(c.level / 10) + 1} Лорда (лимит ${aCap} ур.)</button>`
                  : `<div class="muted">Опыт ${fmt(c.xp)} / ${fmt(needXp)} (+8% HP/АТК за уровень)</div>${bar(c.xp, needXp)}
                     <div class="row" style="margin-top:6px;align-items:stretch">
                       <button class="btn btn-sm lvl-btn-2line" ${state.scrolls < sc || state.gold < gc ? 'disabled' : ''} onclick="levelUp('${id}',1)"><b>+1 ур.</b><small><span class="inline-token">${sc} 📜</span> · <span class="inline-token">${fmt(gc)} 🪙</span></small></button>
                       <button class="btn btn-sm" ${state.scrolls < sc || state.gold < gc ? 'disabled' : ''} onclick="levelUp('${id}',5)">+5 ур.</button>
                       <button class="btn btn-sm" ${state.scrolls < sc || state.gold < gc ? 'disabled' : ''} onclick="levelUp('${id}',10)">+10 ур.</button>
                     </div>`))}
      </div>

      <div class="sys" style="border-color:${rar.color}66">
        <h4><span class="inline-token">${gIcon('battle/star_upgrade.webp', 'sm')} Возвышение: ${rarityDot(rar.rank)} ${rar.name} (${c.stars}/5★)</span><span class="muted">+5% HP/АТК за ★</span></h4>
        ${!isStarMax
          ? `<div class="muted">Звезда <b>${c.stars + 1}/5★</b> (+5% к HP и Атаке)<br>Дубликаты: <b style="color:${c.dupes >= dupNeed ? '#86efac' : '#fca5a5'}">${c.dupes} / ${dupNeed}</b></div>
             <button class="btn" style="margin-top:6px" ${canStar ? '' : 'disabled'} onclick="starUp('${id}')"><span class="inline-token">${gIcon('battle/star_upgrade.webp', 'sm')} Повысить звезду ${c.stars}★ → ${c.stars + 1}★ (${dupNeed} дубл.)</span></button>`
          : (nextRar
              ? `<div class="muted" style="color:#fde047">Достигнуто 5/5★! Готово к прорыву в <b class="inline-token" style="color:${nextRar.color}">${rarityDot(nextRar.rank)} ${nextRar.name}</b> (+${nextRar.bonusPct}% статов, макс. ${nextRar.maxLvl} ур., сброс на 0/5★)<br>
                 Цена: <b class="inline-token" style="color:${state.ingots >= rar.breakIngots ? '#fde047' : '#fca5a5'}">${rar.breakIngots} 🟨</b> + <b class="inline-token" style="color:${state.gold >= rar.breakGold ? '#86efac' : '#fca5a5'}">${fmt(rar.breakGold)} 🪙</b></div>
                 <button class="btn btn-gold" style="margin-top:6px" ${canBreak ? '' : 'disabled'} onclick="starUp('${id}')"><span class="inline-token">${gIcon('battle/rank_breakthrough.webp', 'sm')} Прорыв ранга (<span class="inline-token">${rar.breakIngots} 🟨</span> + <span class="inline-token">${fmt(rar.breakGold)} 🪙</span>)</span></button>`
              : `<div class="muted" style="color:#fda4af"><span class="inline-token">${rarityDot(6)} Достигнута высшая <b>Мифическая 5★</b></span> (+200% ранга + 25% звёзд, потолок 300 ур.)!</div>
                 <button class="btn btn-ghost" style="margin-top:6px" disabled><span class="inline-token">${rarityDot(6)} МИФИЧЕСКАЯ 5★ (МАКСИМУМ)</span></button>`)}
      </div>

      <div class="sys"><h4><span class="inline-token">${gIcon('battle/laminate_card.webp', 'sm')} Ламинирование +${c.polish} / ${MAX_POLISH}</span></h4>
        <div class="muted">Бонус: Атака +${c.polish * 3}% · Броня +${c.polish * 2} · Шанс крита +${c.polish}%</div>${bar(c.polish, MAX_POLISH, 'gold')}
        <button class="btn btn-sm btn-gold" style="margin-top:6px" ${c.polish >= MAX_POLISH || state.ore < polishCost(c.polish) ? 'disabled' : ''} onclick="polishUp('${id}')">${c.polish >= MAX_POLISH ? 'Максимум' : `Ламинировать <span class="inline-token">(${polishCost(c.polish)} ⛏️)</span>`}</button>
      </div>

      <div class="sys"><h4><span class="inline-token">${gIcon('talents/talent_point.webp', 'sm')} Таланты</span><span class="muted">выбор 1 из 2</span></h4>${talents}</div>

      <div class="sys"><h4><span class="inline-token">${gIcon('resources/ancient_rune.webp', 'sm')} Пробуждение стихии</span><span class="muted">цена: ${u.cCost} печат.</span></h4><div class="el-pills">${pills}</div></div>

      <button class="btn ${state.squad.includes(id) ? 'btn-ghost' : ''}" style="margin-top:4px" onclick="toggleSquad('${id}')">${state.squad.includes(id) ? 'Убрать из отряда' : '+ В отряд'}</button>
    </div>`;
}

function renderArmy() {
  if (ui.cardId) return renderCardScreen(ui.cardId);

  const maxSl = maxSquadSlots();
  const renderRowSlots = (start, end) => {
    let html = '';
    for (let i = start; i < end; i++) {
      if (i >= maxSl) {
        const req = SQUAD_SLOT_REQS[i];
        html += `<div class="slot locked-slot" onclick="toast('Слот ${i + 1} откроется на ${req} ур. Лорда', 'sl_lock_${i}')">🔒<small>Ур. ${req}</small></div>`;
      } else {
        const id = state.squad[i];
        const sel = ui.swapSlot === i ? 'swap-selected' : '';
        if (id && state.cards[id]) {
          const c = state.cards[id], u = UNIT(id), rar = cardRarity(c);
          html += `<div class="slot rar-${rar.rank} ${sel}" title="${u.name} (${rar.name} ${c.stars}★)" onclick="clickSquadSlot(${i})">
            ${img(u.file, c.element, u.cls)}
            <span class="rar-slot-tag rar-b-${rar.rank}">${rar.short}</span>
            <button type="button" class="slot-rm" title="Убрать из отряда" onclick="removeFromSquadIdx(event, ${i})">✕</button>
            <span class="badge b-br">${c.level}</span>
          </div>`;
        } else {
          html += `<div class="slot ${sel}" onclick="clickSquadSlot(${i})">${ui.swapSlot !== null ? '⇄' : '+'}</div>`;
        }
      }
    }
    return html;
  };
  const frontSlots = renderRowSlots(0, 5);
  const backSlots = renderRowSlots(5, 10);
  const f = ui.armyFilter;
  const chips = [['all', 'Все'], ['archers', '🏹 Лучники'], ['ents', '🌳 Энты']].map(([k, l]) =>
    `<button class="chip ${f === k ? 'active' : ''}" onclick="ui.armyFilter='${k}';render()">${l}</button>`
  ).join('');

  const grid = UNITS.filter(u => f === 'all' || u.cls === f).map(u => {
    const chOk = isUnitChapterUnlocked(u), c = state.cards[u.id];
    if (!chOk) {
      return `<div class="u-card locked" onclick="toast('🔒 Откроется в Походе: Глава ${u.reqChapter}', 'lock_ch_${u.id}')"><div class="u-art">${img(u.file, 'common', u.cls)}<span class="badge b-tl">T${u.tier}</span><span class="badge b-tr">🔒 Гл.${u.reqChapter}</span></div><div class="u-body"><div class="u-name">${u.name}</div><div class="u-stats" style="color:#fca5a5">Откроется в Походе: Глава ${u.reqChapter}</div></div></div>`;
    }
    if (!c) {
      return `<div class="u-card locked" onclick="toast('Глава пройдена! Найми воина в Городе', 'need_rec_${u.id}')"><div class="u-art">${img(u.file, 'common', u.cls)}<span class="badge b-tl">T${u.tier}</span><span class="badge b-tr">В Городе</span></div><div class="u-body"><div class="u-name">${u.name}</div><div class="u-stats" style="color:#fde047">Доступен для найма в Городе</div></div></div>`;
    }
    const fi = buildAlly(u.id), el = ELEMENTS[c.element], rar = cardRarity(c);
    return `<div class="u-card rar-${rar.rank} ${state.squad.includes(u.id) ? 'insquad' : ''}" onclick="openCard('${u.id}')">
      <div class="u-art">${img(u.file, c.element, u.cls)}<span class="badge b-tl" style="color:${el.color}">T${u.tier} ${el.emoji}</span><span class="badge b-tr">Ур.${c.level}</span>
      <span class="badge b-bl rar-b-${rar.rank}">${rarityDot(rar.rank)} ${rar.short}</span>${c.dupes ? `<span class="badge b-br">+${c.dupes} дубл.</span>` : ''}</div>
      <div class="u-body"><div class="u-name">${u.name}${state.squad.includes(u.id) ? ' <span style="color:#4ade80;font-size:.7rem">✓</span>' : ''}</div>${starsHtml(c.stars)}<div class="u-stats-grid"><span class="inline-token">❤️ ${fmt(fi.maxHp)}</span><span class="inline-token">⚔️ ${fmt(fi.atk)}</span><span class="inline-token">🛡️ ${fi.armor}</span><span class="inline-token">🎯 ${Math.round(fi.crit * 100)}%</span></div></div></div>`;
  }).join('');

  return `<div class="screen-head"><b class="inline-token">${gIcon('battle/warrior_card.webp', 'md')} Армия <span class="muted">Сила: ${fmt(squadPower())}</span></b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="openCitySub(null)">← Город</button></div>
    <div class="local-res-bar">${pill('📜', state.scrolls, 'Свитки опыта')}${pill('⛏️', state.ore, 'Руда ламинирования')}${pill('❄️', state.contracts.frost, 'Лёд', '', 'var(--frost)')}${pill('🔥', state.contracts.infernal, 'Пламя', '', 'var(--infernal)')}${pill('☀️', state.contracts.ancient, 'Свет', '', 'var(--ancient)')}${pill('🔮', state.contracts.void, 'Тень', '', 'var(--void)')}</div>
    <div class="panel">
      <div class="muted" style="margin-bottom:6px">${ui.swapSlot !== null ? '<b style="color:#fde047">Выбран слот ' + (ui.swapSlot + 1) + ' — нажми на другой открытый слот для перестановки</b>' : `Отряд (${activeSquadIds().length}/${maxSl} слотов из 10) · нажми на слот для перестановки`}</div>
      <div class="row-label"><span>🛡️ Передний ряд (1–5)</span><span>принимает удар первым</span></div>
      <div class="squad-slots">${frontSlots}</div>
      <div class="row-label"><span>🏹 Задний ряд (6–10)</span><span>защищён, пока жив передний</span></div>
      <div class="squad-slots" style="margin-bottom:0">${backSlots}</div>
    </div>
    <div class="chips">${chips}</div><div class="units-grid">${grid}</div>`;
}

function renderInventory() {
  const chests = state.inventory.chests || [];
  const chestsHtml = chests.length
    ? chests.map((ch, i) => `
      <div class="panel" style="border-color:${ch.color}88;display:flex;align-items:center;gap:10px;margin-bottom:6px">
        ${gIcon(ch.icon, 'lg')}
        <div style="flex:1;min-width:0">
          <b>${ch.name}</b>
          <div class="muted">Трофей Главы ${ch.chIdx + 1}</div>
        </div>
        <button class="btn btn-gold btn-sm" onclick="openInventoryChest(${i})">Открыть</button>
      </div>`).join('')
    : `<div class="muted">Сундуков пока нет — побеждайте боссов ${STAGES_PER_CHAPTER}-го этапа в Походе!</div>`;

  return `
    <div class="screen-head"><b>${gIcon('resources/loot_bag.webp', 'md')} Инвентарь (Рюкзак)</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Главная</button></div>
    <div class="panel">
      <div class="b-head"><span>Сундуки и Ящики (${chests.length})</span></div>
      ${chestsHtml}
    </div>
    <div class="panel">
      <div class="b-head"><span>Ключи, Камни и Печати</span></div>
      <div class="inv-grid">
        <div class="inv-item">${gIcon('resources/golden_key.webp', 'md')}<div><b>${state.keys}</b><div class="muted">Золотые ключи</div></div></div>
        <div class="inv-item">${gIcon('resources/rift_stone.webp', 'md')}<div><b>${state.rift_stones || 0}</b><div class="muted">Камни Разлома</div></div></div>
        <div class="inv-item">${gIcon('battle/arena_ticket.webp', 'md')}<div><b>${state.arena_tickets || 0}</b><div class="muted">Билеты Арены</div></div></div>
        <div class="inv-item">${gIcon('resources/seal_frost.webp', 'md')}<div><b>${state.contracts.frost}</b><div class="muted">Печать Льда</div></div></div>
        <div class="inv-item">${gIcon('resources/seal_fire.webp', 'md')}<div><b>${state.contracts.infernal}</b><div class="muted">Печать Огня</div></div></div>
        <div class="inv-item">${gIcon('resources/seal_light.webp', 'md')}<div><b>${state.contracts.ancient}</b><div class="muted">Печать Света</div></div></div>
        <div class="inv-item">${gIcon('resources/seal_void.webp', 'md')}<div><b>${state.contracts.void}</b><div class="muted">Печать Тьмы</div></div></div>
      </div>
    </div>
    <div class="panel">
      <div class="b-head"><span>Расходники и Ресурсы</span></div>
      <div class="inv-grid">
        <div class="inv-item">${gIcon('resources/potion_health.webp', 'md')}<div><b>${state.potions.heal}</b><div class="muted">Исцеление</div></div></div>
        <div class="inv-item">${gIcon('talents/skill_fireball.webp', 'md')}<div><b>${state.potions.bomb}</b><div class="muted">Огн. бомбы</div></div></div>
        <div class="inv-item">${gIcon('battle/stone_skin.webp', 'md')}<div><b>${state.potions.skin}</b><div class="muted">Кам. кожа</div></div></div>
        <div class="inv-item">${gIcon('battle/potion_rage.webp', 'md')}<div><b>${state.potions.rage}</b><div class="muted">Ярость</div></div></div>
        <div class="inv-item">${gIcon('resources/scroll_exp.webp', 'md')}<div><b>${state.scrolls}</b><div class="muted">Свитки опыта</div></div></div>
        <div class="inv-item">${gIcon('resources/ore_iron.webp', 'md')}<div><b>${state.ore}</b><div class="muted">Руда ламинир.</div></div></div>
        <div class="inv-item">${gIcon('resources/tree_pine.webp', 'md')}<div><b>${state.wood}</b><div class="muted">Древесина</div></div></div>
      </div>
    </div>`;
}

function renderHero() {
  if (ui.heroSub === 'banners') return renderHeroCompanionPage('banner');
  if (ui.heroSub === 'mounts') return renderHeroCompanionPage('mount');
  if (ui.heroSub === 'pets') return renderHeroCompanionPage('pet');
  const curSub = ['equip', 'custom', 'profile'].includes(ui.heroSub) ? ui.heroSub : 'equip';
  const subBar = `
    <div class="hero-tabs">
      <button class="sub-tab ${curSub === 'equip' ? 'active' : ''}" onclick="setHeroSub('equip')">${gIcon('equipment/chest.webp', 'sm')} Снаряжение</button>
      <button class="sub-tab ${curSub === 'custom' ? 'active' : ''}" onclick="setHeroSub('custom')">${gIcon('battle/lord_vip.webp', 'sm')} Вид</button>
      <button class="sub-tab ${curSub === 'profile' ? 'active' : ''}" onclick="setHeroSub('profile')">${gIcon('resources/lord_crown.webp', 'sm')} Профиль</button>
    </div>`;
  const body = curSub === 'equip'
    ? renderEquipment()
    : (curSub === 'custom' ? renderHeroCustom() : renderHeroProfile());
  return subBar + body;
}

function renderHeroCustom() {
  const pr = lordProfile(), av = lordAvatarObj(), fr = lordFrameObj(), ttl = lordTitleObj();
  const avatarsHtml = LORD_AVATARS.map(a =>
    `<button type="button" class="avatar-opt ${pr.avatar_id === a.id ? 'active' : ''}" title="${a.name}" onclick="setLordAvatar('${a.id}')">${img(a.file, a.el, a.cls)}</button>`
  ).join('');
  const framesHtml = LORD_FRAMES.map(f =>
    `<button type="button" class="frame-opt ${pr.frame_id === f.id ? 'active' : ''}" style="border-color:${f.color}" onclick="setLordFrame('${f.id}')">${f.name}</button>`
  ).join('');
  const titlesHtml = LORD_TITLES.map(t => {
    const ok = state.player.level >= t.reqLvl;
    return `<button type="button" class="title-opt ${pr.title_id === t.id ? 'active' : ''}" ${ok ? '' : 'disabled'} onclick="setLordTitle('${t.id}')">
      <b>${t.name}</b><br><small class="muted">${ok ? (pr.title_id === t.id ? '✓ Выбран' : 'Выбрать') : `<span class="inline-token">${gIcon('talents/node_locked.webp', 'sm')} С ${t.reqLvl} ур.</span>`}</small>
    </button>`;
  }).join('');

  return `
    <div class="panel" style="display:flex;align-items:center;gap:10px">
      <div class="lord-ava lframe-${fr.id}" style="width:54px;height:54px">${renderLordAvatarHtml(av)}</div>
      <div style="flex:1;min-width:0">
        <div class="inline-token" style="font-weight:800;font-size:.94rem">${gIcon('resources/lord_crown.webp', 'sm')} ${lordDisplayName()}</div>
        <div class="muted">${ttl.name} · Рамка: ${fr.name}</div>
      </div>
    </div>
    <div class="panel">
      <div class="auth-field" style="margin-bottom:8px">
        <label for="profNameInput">Имя Лорда (3–20 символов)</label>
        <div class="row">
          <input class="auth-input" id="profNameInput" maxlength="20" value="${lordDisplayName().replace(/"/g, '&quot;')}">
          <button type="button" class="btn btn-sm" style="flex:0 0 auto" onclick="saveLordName()">Сохранить</button>
        </div>
      </div>
      <div class="muted" style="margin:6px 0 4px;font-weight:700">Портрет Лорда</div>
      <div class="avatar-grid">${avatarsHtml}</div>
      <div class="muted" style="margin:8px 0 4px;font-weight:700">Рамка аватара</div>
      <div class="frame-row">${framesHtml}</div>
      <div class="muted" style="margin:8px 0 4px;font-weight:700">Титул</div>
      <div class="title-list">${titlesHtml}</div>
    </div>
    <div class="coming-soon-box">
      ${gIcon('battle/lord_vip.webp', 'lg')}
      <div style="flex:1;min-width:0">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:2px">
          <b class="inline-token" style="font-size:.82rem">${gIcon('resources/ancient_rune.webp', 'sm')} Облики и ауры Лорда</b>
          <span class="soon-badge">Скоро</span>
        </div>
        <div class="muted">Уникальные образы, анимированные рамки и следы стихий за сезонные достижения.</div>
      </div>
    </div>`;
}

function renderHeroProfile() {
  const av = lordAvatarObj(), fr = lordFrameObj(), ttl = lordTitleObj();
  return `
    <div class="panel" style="display:flex;align-items:center;gap:10px">
      <div class="lord-ava lframe-${fr.id}" style="width:52px;height:52px">${renderLordAvatarHtml(av)}</div>
      <div style="flex:1;min-width:0">
        <div class="inline-token" style="font-weight:800;font-size:.94rem">${gIcon('resources/lord_crown.webp', 'sm')} ${lordDisplayName()}</div>
        <div class="muted">${ttl.name} · Мощь Лорда: <b style="color:#e2e8f0">${fmt(lordPower())}</b></div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0;flex-shrink:0" onclick="setHeroSub('custom')">Вид ›</button>
    </div>

    <div class="panel">
      <div class="b-head" style="margin-bottom:8px">
        <span class="inline-token">${gIcon('battle/lord_rank.webp', 'sm')} Данные аккаунта</span>
        <span class="muted">${isOfflineMode ? 'Оффлайн' : 'Синхронизирован'}</span>
      </div>
      <div class="profile-id-row">
        <div class="profile-id-pill"><span class="muted">ID игрока</span><b>#${currentUserId || '—'}</b></div>
        <div class="profile-id-pill"><span class="muted">Логин</span><b>${currentUser || 'Гость'}</b></div>
      </div>
      <div class="prof-stats">
        <span class="inline-token">${gIcon('resources/lord_crown.webp', 'sm')} Уровень Лорда: <b>${state.player.level}</b></span>
        <span class="inline-token">${gIcon('battle/power_lightning.webp', 'sm')} Общая сила: <b>${fmt(lordPower() + squadPower())}</b></span>
        <span class="inline-token">${gIcon('battle/campaign_waypoint.webp', 'sm')} Глава Похода: <b>${currentCampaignChapter() + 1} / 20</b></span>
        <span class="inline-token">${gIcon('battle/star_upgrade.webp', 'sm')} Звёзд карт: <b>${totalCardStarsCount()}</b></span>
        <span class="inline-token">${gIcon('battle/attack_swords.webp', 'sm')} Побед в боях: <b>${state.stats.wins || 0}</b></span>
        <span class="inline-token">${gIcon('battle/champion_cup.webp', 'sm')} Кубки Арены: <b>${state.trophies}</b></span>
      </div>
    </div>

    <div class="panel">
      <div class="b-head" style="margin-bottom:8px"><span>Управление и настройки</span></div>
      <div class="row">
        <button type="button" class="btn btn-ghost" style="margin:0" onclick="logout()">Сменить аккаунт / Выйти</button>
        <button type="button" class="btn btn-red" onclick="resetAll()">Сбросить прогресс</button>
      </div>
    </div>`;
}

/* ============ ЭКИПИРОВКА ЛОРДА (14 СЛОТОВ) ============ */
const EQUIP_STAT_META = {
  hp:    { label: 'HP',    icon: 'battle/hp.webp',           suf: '' },
  atk:   { label: 'Атака', icon: 'battle/attack_swords.webp',suf: '' },
  armor: { label: 'Броня', icon: 'battle/defense.webp',      suf: '' },
  crit:  { label: 'Крит',  icon: 'battle/target_crit.webp',  suf: '%' }
};
function fmtEquipStat(type, val) {
  const m = EQUIP_STAT_META[type] || EQUIP_STAT_META.hp;
  const v = type === 'crit' ? Number(val).toFixed(1) : fmt(val);
  return renderStatIcon(type in STAT_ICONS ? type : 'hp', `+${v}${m.suf}`, { title: m.label });
}
async function fetchEquipment() {
  if (!authToken) return;
  try {
    const res = await fetch('/api/equipment', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      const data = await res.json();
      lordEquip = { items: data.items || [], totals: data.totals || { hp: 0, atk: 0, armor: 0, crit_pct: 0 }, sets: data.sets || [], shop_tiers: data.shop_tiers || [] };
      if (data.showcase) lordShowcase = data.showcase;
      render();
      if (!$('equipModal').hidden && ui.equipSlot) renderEquipModal();
    }
  } catch (e) { }
}
function renderEquipment() {
  const items = (lordEquip && lordEquip.items) || [];
  if (!items.length) {
    if (authToken) fetchEquipment();
    return '<div class="panel muted" style="text-align:center">Загрузка 14 слотов экипировки Лорда...</div>';
  }
  const left = items.filter(x => x.side === 'left');
  const right = items.filter(x => x.side === 'right');
  const eq = lordEquipTotals();
  const av = lordAvatarObj(), fr = lordFrameObj();
  const emap = lordEnchantSlotMap();
  const slotHtml = it => {
    const es = emap[it.slot_key];
    const enchBadge = (es && es.tier > 0)
      ? `<span class="equip-ench-badge" style="color:${es.rank_color}">${es.rank_short}</span>`
      : '';
    return `
      <button type="button" class="equip-slot epoch-${it.set_key || 'scout'}" style="border-color:${it.rarity_color}" title="${it.name} (+${it.enhance_level})" onclick="openEquipModal('${it.slot_key}')">
        <img class="equip-slot-img" src="/static/assets/icons/equipment/${it.slot_key}.webp?v=9" alt="${it.label}">
        <span class="equip-enh">+${it.enhance_level}</span>
        <span class="equip-pol">${it.polish_pct}%</span>
        ${enchBadge}
        ${it.pending ? '<span class="equip-pend-dot" title="Есть новая шлифовка"></span>' : ''}
      </button>`;
  };
  const rn = lordRuneTotals();
  const en = lordEnchantTotals();
  const sc = lordShowcase;
  const p = state.player || { level: 1, xp: 0 };
  const xpNeed = accountXpNeed(p.level);
  const xpPct = Math.min(100, Math.round(((p.xp || 0) / Math.max(1, xpNeed)) * 100));
  const lordF = buildLord();
  const powerTotal = sc ? Number(sc.power_total || 0) : lordPower();
  const src = (sc && sc.power_sources) || {
    base_and_equip: powerTotal,
    sets: 0,
    enchants: Math.round((en.hp || 0) * 0.25 + (en.atk || 0) * 3 + (en.armor || 0) * 2),
    runes: Number((runesData && runesData.runes_power_bonus) || 0)
  };
  const cs = (sc && sc.combat_stats) || {
    hp: lordF.maxHp,
    atk: lordF.atk,
    armor: lordF.armor,
    crit_chance: Number((lordF.crit * 100).toFixed(1)),
    execute: Number(rn.execute_pct || 0),
    double_strike: Number(rn.double_strike_pct || 0),
    evasion: Number(rn.evasion_pct || 0),
    regen: Number((3 + Math.min(12, Number(rn.regen_pct || 0))).toFixed(1)),
    regen_rune: Number(rn.regen_pct || 0)
  };
  const esum = (sc && sc.enchant_summary) || {
    enchanted_count: Object.values(emap).filter(x => x.tier > 0).length,
    total_slots: 14
  };
  const rsum = (sc && sc.runes_summary) || {
    used: ((runesData && runesData.sockets) || []).filter(s => s.rune).length,
    unlocked: ((runesData && runesData.sockets) || []).filter(s => s.unlocked).length,
    total: 10
  };
  const rat = (sc && sc.ratings) || {
    tower_floor: Number((towerData && towerData.tower_max_floor) || 0),
    arena_rating: Number((state.arena && state.arena.rating) || 1000)
  };
  const ttl = lordTitleObj();
  const clanInfo = (state.clan && state.clan.name)
    ? { name: state.clan.name, role: state.clan.role || 'Участник' }
    : (sc && sc.clan ? sc.clan : null);
  const sets = ((lordEquip && lordEquip.sets) || []).filter(s => s.equipped_count > 0);
  const activeSetItems = (sc && sc.active_sets) || sets
    .map(s => ({ name: s.name, color: s.color, equipped_count: s.equipped_count, bonuses: s.thresholds.filter(t => t.active).map(t => `${t.count}/14: ${t.label}`) }))
    .filter(s => s.bonuses.length > 0);
  const hasSpecRunes = (cs.execute > 0 || cs.double_strike > 0 || cs.evasion > 0 || (cs.regen_rune || 0) > 0);

  const showcaseHtml = `
    <div class="showcase-card">
      <div class="showcase-head">
        <button type="button" class="showcase-ava ava-editable lframe-${fr.id}" onclick="openAvatarModal()" title="Сменить аватар">
          ${renderLordAvatarHtml(av)}
          ${avaEditBadgeHtml()}
        </button>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:5px">
            <b style="font-size:.86rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${lordDisplayName()}</b>
            <span class="b-lvl" style="padding:0 5px;font-size:.6rem">Ур. ${p.level}</span>
          </div>
          <div class="muted" style="font-size:.64rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${ttl.name}</div>
          ${clanInfo ? `<div class="showcase-clan"><span class="inline-token">${gIcon('resources/guild_badge.webp', 'sm')} <b>${escHtml(clanInfo.name)}</b></span><span class="muted">· ${escHtml(clanInfo.role)}</span></div>` : ''}
          <div class="showcase-xp-bar"><i style="width:${xpPct}%"></i></div>
          <div class="showcase-ratings">
            <span class="inline-token">${gIcon('locations/tower.webp', 'sm')} Башня: <b>Эт. ${rat.tower_floor}</b></span>
            <span class="inline-token">${gIcon('resources/arena_medal.webp', 'sm')} Арена: <b>${fmt(rat.arena_rating)}</b></span>
          </div>
        </div>
        <div class="showcase-power-badge">
          <small>Сила Лорда</small>
          <b class="inline-token">${gIcon('battle/power_lightning.webp', 'sm')} ${fmt(powerTotal)}</b>
        </div>
      </div>

      <div class="showcase-sources">
        <div class="showcase-src"><small>Шмот и база</small><b>${fmt(src.base_and_equip)}</b></div>
        <div class="showcase-src"><small>Сеты</small><b>+${fmt(src.sets)}</b></div>
        <div class="showcase-src">
          <small>Чары (${esum.enchanted_count}/${esum.total_slots})</small>
          <b>+${fmt(src.enchants)}</b>
        </div>
        <div class="showcase-src">
          <small>Руны (${rsum.used}/${rsum.total})</small>
          <b>+${fmt(src.runes)}</b>
        </div>
        <div class="showcase-src" style="grid-column:span 2"><small>Спутники (Знамя · Маунты · Питомец)</small><b>+${fmt(src.companions || 0)}</b></div>
      </div>

      <div class="showcase-stats">
        <div class="showcase-stat">${renderStatIcon('hp', 'HP', { title: 'Здоровье' })}<b>${fmt(cs.hp)}</b></div>
        <div class="showcase-stat">${renderStatIcon('atk', 'Атака', { title: 'Атака' })}<b>${fmt(cs.atk)}</b></div>
        <div class="showcase-stat">${renderStatIcon('armor', 'Броня', { title: 'Броня' })}<b>${fmt(cs.armor)}</b></div>
        <div class="showcase-stat">${renderStatIcon('crit', 'Крит', { title: 'Шанс крита' })}<b>${Number(cs.crit_chance).toFixed(1)}%</b></div>
      </div>

      <details class="showcase-more" ${hasSpecRunes ? 'open' : ''}>
        <summary>
          <span>Подробнее · спец. статы и сеты</span>
          <span style="font-size:.64rem;color:#6ee7b7">${activeSetItems.length ? `${activeSetItems.length} сет.` : 'развернуть'} ▾</span>
        </summary>
        <div class="showcase-spec-grid">
          <div class="showcase-spec-pill">${renderStatIcon('execute', '<span class="muted">Казнь</span>', { title: 'Казнь (<35% HP)' })}<b style="color:${cs.execute > 0 ? '#fb7185' : '#64748b'}">${cs.execute}%</b></div>
          <div class="showcase-spec-pill">${renderStatIcon('double_strike', '<span class="muted">Дв. удар</span>', { title: 'Двойной удар' })}<b style="color:${cs.double_strike > 0 ? '#fde047' : '#64748b'}">${cs.double_strike}%</b></div>
          <div class="showcase-spec-pill">${renderStatIcon('evasion', '<span class="muted">Уклонение</span>', { title: 'Уклонение' })}<b style="color:${cs.evasion > 0 ? '#38bdf8' : '#64748b'}">${cs.evasion}%</b></div>
          <div class="showcase-spec-pill">${renderStatIcon('regen', '<span class="muted">Реген</span>', { title: 'Регенерация HP/ход' })}<b style="color:#4ade80">${cs.regen}%/ход</b></div>
        </div>
        ${activeSetItems.length ? `
          <div style="margin-top:6px;display:flex;flex-direction:column;gap:3px">
            ${activeSetItems.map(s => `<div style="font-size:.64rem"><b style="color:${s.color}">${s.name} (${s.equipped_count}/14):</b> <span class="muted">${s.bonuses.join(' · ')}</span></div>`).join('')}
          </div>` : ''}
      </details>
    </div>`;

  return `
    ${showcaseHtml}
    <div class="equip-doll">
      <div class="equip-col">${left.map(slotHtml).join('')}</div>
      <div class="equip-center">
        <button type="button" class="equip-ava ava-editable lframe-${fr.id}" onclick="openAvatarModal()" title="Сменить аватар">
          ${renderLordAvatarHtml(av)}
          ${avaEditBadgeHtml()}
        </button>
        <div>
          <b style="font-size:.82rem;display:block">${lordDisplayName()}</b>
          <div class="muted" style="font-size:.64rem">${ttl.name}</div>
        </div>
        ${(() => {
          const eqC = (companionsData && companionsData.equipped) || {};
          const slotBtn = (kind, fallbackLabel, fallbackIcon) => {
            const it = eqC[kind];
            if (it) {
              return `
                <button type="button" class="hero-special-slot equipped" style="border-color:${it.rarity_color}" onclick="openCompanionViewModal('${kind}')">
                  ${gIcon(it.icon, 'sm')}
                  <span style="color:${it.rarity_color}">${escHtml(it.name.split(' ')[0])}</span>
                  <small>Ур.${it.level}</small>
                </button>`;
            }
            return `
              <button type="button" class="hero-special-slot" onclick="openCompanionViewModal('${kind}')">
                ${gIcon(fallbackIcon, 'sm')}
                <span>${fallbackLabel}</span>
                <small>просмотр</small>
              </button>`;
          };
          return `
            <div class="hero-special-slots">
              ${slotBtn('banner', 'Знамя', 'battle/war_banner.webp')}
              ${slotBtn('mount', 'Маунт', 'companions/mount_stag.webp')}
              ${slotBtn('pet', 'Питомец', 'companions/pet_wisp.webp')}
            </div>`;
        })()}
      </div>
      <div class="equip-col">${right.map(slotHtml).join('')}</div>
    </div>`;
}
function openEquipModal(slotKey) {
  ui.equipSlot = slotKey;
  $('equipModal').hidden = false;
  renderEquipModal();
}
function closeEquipModal() {
  ui.equipSlot = null;
  $('equipModal').hidden = true;
}
function renderEquipModal() {
  const it = ((lordEquip && lordEquip.items) || []).find(x => x.slot_key === ui.equipSlot);
  if (!it) return closeEquipModal();
  const es = lordEnchantSlotMap()[it.slot_key];
  const setObj = ((lordEquip && lordEquip.sets) || []).find(s => s.key === (it.set_key || 'scout'));
  const setLabel = setObj ? `<b style="color:${setObj.color}">${escHtml(setObj.name)}</b> <span class="muted">(${setObj.equipped_count}/14)</span>` : '<span class="muted">Нет</span>';
  const enchLabel = (es && es.tier > 0)
    ? `<b style="color:${es.rank_color}">${escHtml(es.rank_name)}</b> <span class="muted">(${renderStatIcon('hp', '+' + fmt(es.stats.hp))} · ${renderStatIcon('atk', '+' + fmt(es.stats.atk))} · ${renderStatIcon('armor', '+' + fmt(es.stats.armor))})</span>`
    : '<span class="muted">Не зачарован</span>';

  $('equipBox').innerHTML = rich(`
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
      <div class="equip-slot" style="width:54px;height:54px;border-color:${it.rarity_color};cursor:default;flex-shrink:0">
        <img class="equip-slot-img" src="/static/assets/icons/equipment/${it.slot_key}.webp?v=9" alt="${it.label}">
        <span class="equip-enh">+${it.enhance_level}</span>
      </div>
      <div style="flex:1;min-width:0">
        <b style="font-size:.92rem;display:block">${escHtml(it.name)}</b>
        <div class="inline-token" style="font-size:.72rem;color:${it.rarity_color};font-weight:700">${rarityDot(it.rarity || 1)} ${escHtml(it.label)} · ${escHtml(it.rarity_name)} (+${it.enhance_level}/15)</div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0;flex-shrink:0" onclick="closeEquipModal()">✕</button>
    </div>

    <div class="panel" style="margin-bottom:10px;padding:10px;display:flex;flex-direction:column;gap:5px;font-size:.76rem">
      <div>База: <b>${fmtEquipStat(it.main_stat_type, it.main_stat_val)}</b>${it.base_main_stat_val != null ? ` <span class="muted">(чистая: ${fmtEquipStat(it.main_stat_type, it.base_main_stat_val)})</span>` : ''}</div>
      <div>Шлифовка: <b>${it.polish_pct}%</b> · Доп.: <b>${fmtEquipStat(it.bonus_stat_type, it.bonus_stat_val)}</b></div>
      <div>Зачарование слота: ${enchLabel}</div>
      <div>Сет: ${setLabel}</div>
    </div>

    <button type="button" class="btn btn-ghost" style="width:100%;margin:0" onclick="closeEquipModal()">Закрыть</button>
  `);
}

function openCompanionViewModal(kind) {
  ui.compViewKind = kind;
  $('compViewModal').hidden = false;
  if (!companionsData && authToken) {
    fetchCompanions().then(() => { if (!$('compViewModal').hidden) renderCompanionViewModal(kind); });
  }
  renderCompanionViewModal(kind);
}
function closeCompanionViewModal() {
  ui.compViewKind = null;
  $('compViewModal').hidden = true;
}
function renderCompanionViewModal(kind) {
  const titles = { banner: 'Открытые знамёна', mount: 'Открытые маунты', pet: 'Открытые питомцы' };
  const all = ((companionsData && companionsData.collections && companionsData.collections[kind]) || []);
  const unlocked = all.filter(it => it.owned);

  const bonusHtml = it => {
    const s = it.stats || {};
    if (kind === 'banner') {
      return `<div style="font-size:.7rem;color:#e2e8f0;display:flex;flex-wrap:wrap;gap:3px 7px">${renderStatIcon('hp', '+' + (s.hp_pct || 0) + '%')} ${renderStatIcon('atk', '+' + (s.atk_pct || 0) + '%')} ${renderStatIcon('armor', '+' + (s.armor_pct || 0) + '%')}${s.boss_dmg_pct ? ` <span style="color:#fde047">+${s.boss_dmg_pct}% боссам</span>` : ''}</div>`;
    }
    if (kind === 'mount') {
      const ps = it.passive || {};
      return `
        <div style="font-size:.7rem;color:#4ade80;display:flex;flex-wrap:wrap;gap:3px 7px"><span>Актив: +${s.loot_pct || 0}% зол./XP</span> ${renderStatIcon('hp', '+' + fmt(s.hp || 0))} ${renderStatIcon('atk', '+' + fmt(s.atk || 0))}${s.armor ? ' ' + renderStatIcon('armor', '+' + s.armor) : ''}</div>
        <div style="font-size:.64rem;color:#94a3b8;display:flex;flex-wrap:wrap;gap:3px 7px"><span>Пассив:</span> ${renderStatIcon('hp', '+' + fmt(ps.hp || 0))} ${renderStatIcon('atk', '+' + fmt(ps.atk || 0))}${ps.armor ? ' ' + renderStatIcon('armor', '+' + ps.armor) : ''}</div>`;
    }
    const sk = it.skill || {};
    const skParts = [];
    if (sk.dmg_pct > 0) skParts.push(`${sk.aoe_dmg ? 'AoE-удар всем' : 'удар'} ${sk.dmg_pct}% ${renderStatIcon('atk')}${sk.armor_pen_pct ? ` (игнор ${sk.armor_pen_pct}% ${renderStatIcon('armor')})` : ''}`);
    if (sk.heal_pct > 0) skParts.push(`${sk.aoe_heal ? 'AoE-лечение отряда' : 'лечение раненого'} ${sk.heal_pct}% ${renderStatIcon('hp')}`);
    return `
      <div style="font-size:.7rem;color:#e2e8f0;display:flex;flex-wrap:wrap;gap:3px 7px">${renderStatIcon('hp', '+' + fmt(s.hp || 0))} ${renderStatIcon('atk', '+' + fmt(s.atk || 0))}${s.armor ? ' ' + renderStatIcon('armor', '+' + s.armor) : ''}</div>
      ${sk.name ? `<div style="font-size:.65rem;color:#c084fc">Навык (раз в 3 раунда) — <b>${escHtml(sk.name)}</b>: ${skParts.join(' + ')}</div>` : ''}`;
  };

  const listHtml = unlocked.length
    ? `<div class="comp-view-list">${unlocked.map(it => {
        const stars = '★'.repeat(Math.max(1, it.stars || 1));
        return `
          <div class="comp-view-row" style="border-color:${it.equipped ? '#10b981' : it.rarity_color}">
            <div class="comp-ico" style="border-color:${it.rarity_color}">${gIcon(it.icon, 'md')}</div>
            <div style="flex:1;min-width:0">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                <b style="font-size:.82rem;color:${it.rarity_color};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(it.name)}</b>
                ${it.equipped ? '<span class="comp-view-badge">Надет</span>' : ''}
              </div>
              <div class="muted" style="font-size:.66rem;margin:1px 0 3px">${escHtml(it.rarity_name)} · Ур. ${it.level} <span style="color:#fde047">${stars}</span></div>
              ${bonusHtml(it)}
            </div>
          </div>`;
      }).join('')}</div>`
    : '<div class="panel muted" style="text-align:center;margin-bottom:10px">Пока нет открытых</div>';

  $('compViewBox').innerHTML = rich(`
    <div class="modal-head" style="margin-bottom:8px">
      <b>${titles[kind] || 'Коллекция'} (${unlocked.length})</b>
      <button type="button" class="x-btn" onclick="closeCompanionViewModal()">✕</button>
    </div>
    ${listHtml}
    <button type="button" class="btn btn-ghost" style="width:100%;margin:0" onclick="closeCompanionViewModal()">Закрыть</button>
  `);
}

let avatarUploading = false;
function openAvatarModal() {
  $('avatarModal').hidden = false;
  renderAvatarModal();
}
function closeAvatarModal() {
  $('avatarModal').hidden = true;
}
function renderAvatarModal() {
  const pr = lordProfile(), av = lordAvatarObj(), fr = lordFrameObj();
  const hasCustom = !!lordAvatarUrl();
  const presetsHtml = LORD_AVATARS.map(a =>
    `<button type="button" class="avatar-opt ${!hasCustom && pr.avatar_id === a.id ? 'active' : ''}" title="${a.name}" ${avatarUploading ? 'disabled' : ''} onclick="selectPresetAvatar('${a.id}')">${img(a.file, a.el, a.cls)}</button>`
  ).join('');

  $('avatarBox').innerHTML = rich(`
    <div class="modal-head" style="margin-bottom:8px">
      <b>Смена аватара</b>
      <button type="button" class="x-btn" onclick="closeAvatarModal()">✕</button>
    </div>
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
      <div class="lord-ava lframe-${fr.id}" style="width:58px;height:58px;flex-shrink:0">${renderLordAvatarHtml(av)}</div>
      <div style="flex:1;min-width:0">
        <b style="font-size:.88rem;display:block">${lordDisplayName()}</b>
        <div class="muted" style="font-size:.7rem">${hasCustom ? 'Загруженное фото' : `Портрет: ${av.name}`}</div>
      </div>
    </div>

    <div class="avatar-upload-box">
      <label class="avatar-file-label" for="avatarFileInput">
        ${avatarUploading ? 'Загрузка фото...' : 'Загрузить своё фото'}
      </label>
      <input type="file" id="avatarFileInput" accept="image/png,image/jpeg,image/webp" style="display:none" ${avatarUploading ? 'disabled' : ''} onchange="uploadLordAvatar(this)">
      <div class="muted" style="font-size:.64rem;margin-top:5px">PNG, JPG или WebP · до 2 МБ · авто-обрезка 256×256</div>
    </div>

    <div class="muted" style="margin:4px 0 6px;font-weight:700;font-size:.74rem">Готовые портреты</div>
    <div class="avatar-grid" style="margin-bottom:10px">${presetsHtml}</div>

    <button type="button" class="btn btn-ghost" style="width:100%;margin:0" onclick="closeAvatarModal()">Закрыть</button>
  `);
}
async function selectPresetAvatar(id) {
  if (avatarUploading) return;
  state.profile.avatar_id = id;
  state.profile.avatar_url = '';
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
  if (authToken) {
    try {
      await fetch('/api/profile/avatar/preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
        body: JSON.stringify({ avatar_id: id })
      });
    } catch (e) { }
  }
  save(true);
  render();
  if (!$('avatarModal').hidden) renderAvatarModal();
  if (!$('profileModal').hidden) renderProfileModal();
  toast('Портрет Лорда обновлён', 'ava_ok');
}
async function uploadLordAvatar(input) {
  const file = input && input.files && input.files[0];
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    input.value = '';
    return toast('Размер файла превышает 2 МБ', 'ava_err');
  }
  if (!authToken) {
    input.value = '';
    return toast('Войдите в аккаунт для загрузки фото', 'ava_err');
  }
  avatarUploading = true;
  if (!$('avatarModal').hidden) renderAvatarModal();
  try {
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/profile/avatar/upload', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + authToken },
      body: fd
    });
    const data = await res.json();
    if (!res.ok) {
      toast(data.detail || 'Ошибка загрузки аватара', 'ava_err');
      return;
    }
    state.profile.avatar_url = data.avatar_url || '';
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast('Аватар обновлён', 'ava_ok');
    closeAvatarModal();
  } catch (e) {
    toast('Ошибка сети при загрузке аватара', 'ava_err');
  } finally {
    avatarUploading = false;
    if (input) input.value = '';
    render();
    if (!$('avatarModal').hidden) renderAvatarModal();
  }
}
async function flushSaveIfPending() {
  if (saveDebounceTimer) {
    clearTimeout(saveDebounceTimer);
    saveDebounceTimer = null;
    await pushSaveToServer();
  }
  if (pushSavePromise) {
    await pushSavePromise;
  }
}
async function enhanceEquip(slotKey) {
  if (!authToken) return toast('Войдите в аккаунт для сохранения экипировки', 'eq_auth');
  if (equipBusy) return;
  equipBusy = true;
  render();
  if (!$('equipModal').hidden) renderEquipModal();
  try {
    await flushSaveIfPending();
    const res = await fetch('/api/equipment/enhance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ slot_key: slotKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Недостаточно ресурсов', 'eq_err');
    state.gold = data.gold;
    state.ore = data.ore;
    lordEquip = { items: data.items, totals: data.totals, sets: data.sets || [], shop_tiers: data.shop_tiers || [] };
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.avatar_url === 'string') state.profile.avatar_url = data.avatar_url;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(data.promoted ? `Ранг повышен: ${data.item.name} → ${data.item.rarity_name}!` : `${data.item.name} заточен до +${data.item.enhance_level}`, 'eq_enh_' + slotKey, 1);
  } catch (e) {
    toast('Ошибка связи с сервером', 'eq_net');
  } finally {
    equipBusy = false;
    render();
    if (!$('equipModal').hidden) renderEquipModal();
  }
}
async function polishEquip(slotKey) {
  if (!authToken) return toast('Войдите в аккаунт для сохранения экипировки', 'eq_auth');
  if (equipBusy) return;
  equipBusy = true;
  render();
  if (!$('equipModal').hidden) renderEquipModal();
  try {
    await flushSaveIfPending();
    const res = await fetch('/api/equipment/polish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ slot_key: slotKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Недостаточно ресурсов', 'eq_err');
    state.gold = data.gold;
    state.ingots = data.ingots;
    if (typeof data._rev === 'number') state._rev = data._rev;
    lordEquip = { items: data.items, totals: data.totals, sets: data.sets || [], shop_tiers: data.shop_tiers || [], lord_power: data.lord_power };
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
  } catch (e) {
    toast('Ошибка связи с сервером', 'eq_net');
  } finally {
    equipBusy = false;
    render();
    if (!$('equipModal').hidden) renderEquipModal();
  }
}
async function applyPolishEquip(slotKey, accept) {
  if (!authToken) return;
  if (equipBusy) return;
  equipBusy = true;
  render();
  if (!$('equipModal').hidden) renderEquipModal();
  try {
    const res = await fetch('/api/equipment/polish/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ slot_key: slotKey, accept: !!accept })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Ошибка применения шлифовки', 'eq_err');
    lordEquip = { items: data.items, totals: data.totals, sets: data.sets || [], shop_tiers: data.shop_tiers || [], lord_power: data.lord_power };
    toast(accept ? `Шлифовка принята (${data.item.polish_pct}%)` : 'Шлифовка отклонена', 'eq_pol_ok');
  } catch (e) {
    toast('Ошибка связи с сервером', 'eq_net');
  } finally {
    equipBusy = false;
    render();
    if (!$('equipModal').hidden) renderEquipModal();
  }
}

function renderClans() {
  syncClanDay();
  if (!state.clan) {
    const presets = PRESET_CLANS.map(c => `
      <div class="panel">
        <div class="b-head" style="flex-wrap:wrap;gap:4px 6px"><span class="inline-token">${clanEmblemHtml(c.icon, 'sm')} ${c.name}</span><span class="b-lvl" style="white-space:nowrap">Ур. ${c.level} · +${c.level * 4}% XP/🪙</span></div>
        <div class="muted" style="margin-bottom:8px">${c.motto}<br>Участников: ${c.members}/25</div>
        <button class="btn" onclick="joinPresetClan('${c.id}')">Вступить в клан</button>
      </div>`).join('');
    const emblems = CLAN_EMBLEMS.map((e, i) =>
      `<button class="emblem-btn ${ui.clanEmblem === e ? 'active' : ''}" onclick="pickClanEmblem(${i})">${clanEmblemHtml(e, 'sm')}</button>`
    ).join('');
    return `
      <h2 class="sec"><span class="inline-token">${gIcon('resources/guild_badge.webp', 'md')} Кланы Эльфов</span></h2>
      <div class="panel muted">Вступи в клан или основай собственный, чтобы получать постоянный бонус к <b>Золоту и Опыту</b> во всех боях и делать ежедневные взносы!</div>
      <div class="b-grid">${presets}</div>
      <div class="panel">
        <div class="b-head"><span>👑 Основать свой клан</span><span class="muted">Цена: 500 🪙</span></div>
        <div class="muted" style="margin-bottom:6px">Выбери герб и название ордена:</div>
        <div class="emblem-row">${emblems}</div>
        <input class="clan-input" id="clanNameInput" maxlength="24" placeholder="Название клана (например, Тени Лориэна)">
        <button class="btn btn-gold" ${state.gold < 500 ? 'disabled' : ''} onclick="createClan()">Создать клан (500 🪙)</button>
      </div>`;
  }

  const cl = state.clan, need = clanXpNeed(cl.level), left = CLAN_MAX_DAILY_DONATIONS - cl.donatedToday;
  const dons = CLAN_DONATIONS.map(d => {
    let ok = left > 0;
    if (d.key === 'gold' && state.gold < 300) ok = false;
    if (d.key === 'wood' && (state.wood < 120 || state.ore < 15)) ok = false;
    if (d.key === 'ingots' && state.ingots < 2) ok = false;
    return `
      <div class="panel" style="margin-bottom:0">
        <div class="b-head"><span>${d.title}</span><span class="b-lvl">+${d.clanXp} XP</span></div>
        <div class="muted" style="margin-bottom:8px">Взнос: <b>${d.costText}</b><br>Награда тебе: <b style="color:#86efac">${d.rewardText}</b> · +${d.contrib} вклада</div>
        <button class="btn ${d.key === 'ingots' ? 'btn-gold' : ''}" ${ok ? '' : 'disabled'} onclick="donateClan('${d.key}')">Внести (${d.costText})</button>
      </div>`;
  }).join('');

  return `
    <h2 class="sec"><span class="inline-token">${clanEmblemHtml(cl.icon, 'md')} ${cl.name}</span> <span class="muted">${cl.role}</span></h2>
    <div class="panel">
      <div class="b-head">
        <span>Уровень клана: <b>${cl.level}</b> (Участников: ${cl.members}/25)</span>
        <span class="b-lvl max">Бонус: +${clanBonusPct()}% XP и 🪙</span>
      </div>
      <div class="muted" style="margin-bottom:4px">Опыт клана: ${fmt(cl.xp)} / ${fmt(need)} · Твой вклад: <b style="color:#fde047">${cl.contrib}</b></div>
      ${bar(cl.xp, need, 'gold')}
    </div>

    <div class="panel">
      <div class="b-head"><span style="display:inline-flex;align-items:center;gap:5px">${gIcon('resources/clan_donation.webp', 'sm')} Ежедневный взнос в казну</span><span class="muted">Доступно сегодня: <b>${left}/${CLAN_MAX_DAILY_DONATIONS}</b></span></div>
      <div class="b-grid" style="margin-top:8px;margin-bottom:0">${dons}</div>
    </div>

    <div class="panel">
      <div class="b-head"><span>🏛️ Клановая лавка</span><span class="muted">Вклад: <b>${cl.contrib}</b></span></div>
      <div class="row" style="margin-top:6px">
        <button class="btn btn-sm" ${cl.contrib < 30 ? 'disabled' : ''} onclick="buyClanShop('scrolls')">30 вклада → 5 📜 + 1 🧪</button>
        <button class="btn btn-sm btn-gold" ${cl.contrib < 50 ? 'disabled' : ''} onclick="buyClanShop('arsenal')">50 вклада → 1 💣 + 1 🪨 + 1 🗝️ + 1 ${gIcon('resources/rift_stone.webp', 'sm')}</button>
      </div>
    </div>
    <button class="btn btn-ghost" onclick="leaveClan()">Покинуть клан</button>`;
}

/* ============ ВСТРОЕННЫЙ ЭКРАН БОЯ (ПОД ШАПКОЙ HUD, БЕЗ МОДАЛОК) ============ */
let replay = null;
const AUTO_DELAY = 600, EVENT_DELAY = 130;

function fighterRow(f, ally, k, focused, isLordDuel, stoneSkin, replayFx) {
  const hp = Math.max(0, Math.round(f.hp)), dead = hp <= 0;
  const isAtk = replayFx && f.uid && replayFx.attackerUid === f.uid;
  const isHit = replayFx && f.uid && replayFx.targetUid === f.uid;
  const fxCls = `${isAtk ? (ally ? 'atk-lunge' : 'atk-lunge enemy-lunge') : ''} ${isHit ? (replayFx.isCrit ? 'crit-hit' : 'hit-flash') : ''}`;
  const dmgPop = isHit ? `<span class="dmg-pop ${replayFx.isCrit ? 'crit' : ''}">${replayFx.isCrit ? 'КРИТ ' : ''}−${fmt(replayFx.damage)}</span>` : '';
  if (isLordDuel) {
    const pct = clamp(hp / f.maxHp * 100, 0, 100);
    const buff = ally && stoneSkin > 0 ? `<div class="buff-tag">🪨 Каменная кожа −50%</div>` : '';
    const lordCls = ally ? `lord-ava lframe-${lordFrameObj().id}` : `rar-${f.rarityRank || 1}`;
    return `<div class="fighter ${dead ? 'dead' : ''} ${fxCls}" data-uid="${f.uid || ''}" style="border-color:${f.color}88">
      ${dmgPop}
      <div class="mini ${lordCls}" style="${ally ? '' : 'border-color:' + f.color}">${img(f.file, f.element, f.cls)}</div>
      <div class="f-info">
        <div class="f-name" style="color:${f.color}" title="${f.name}">${f.isBoss ? `${bossIcon(f.element, 'sm')} ` : ''}${f.name}</div>
        <div class="duel-hp-bar ${ally ? '' : 'enemy'}">
          <i style="width:${pct}%"></i>
          <span>❤️ ${fmt(hp)} / ${fmt(f.maxHp)}</span>
        </div>
        <div class="duel-stats">
          <span class="duel-stat-pill" title="Атака">⚔️ ${fmt(f.atk)}</span>
          <span class="duel-stat-pill" title="Броня">🛡️ ${f.armor}</span>
        </div>
        ${buff}
      </div></div>`;
  }
  const rCls = ally && f.rarityRank ? `rar-${f.rarityRank}` : '';
  const noClick = replay && replay.mode === 'tower_replay';
  return `<div class="fighter ${dead ? 'dead' : ''} ${focused ? 'focus' : ''} ${fxCls}" data-uid="${f.uid || ''}" style="border-color:${f.color}66" ${!ally && !dead && !noClick ? `onclick="setFocus(${k})"` : ''}>
    ${dmgPop}
    <div class="mini ${rCls}" style="${rCls ? '' : 'border-color:' + f.color}">${img(f.file, f.element, f.cls)}</div>
    <div class="f-info">
      <div class="f-name" style="color:${f.color}" title="${escHtml(f.name)}">${focused ? '🎯 ' : ''}${f.isBoss ? `${bossIcon(f.element, 'sm')} ` : ''}${escHtml(f.name)}</div>
      <div class="f-hp">❤️ ${fmt(hp)} / ${fmt(f.maxHp)}</div>
      ${bar(hp, f.maxHp, ally ? '' : 'red')}
    </div></div>`;
}

function renderBattle() {
  const B = replay; if (!B) return;
  const duel = B.mode === 'lord';
  const isTower = B.mode === 'tower_replay';
  $('battleField').classList.toggle('duel-mode', duel);
  $('battleAllies').innerHTML = rich(
    `<div class="col-title">${duel ? '👑 Твой Лорд' : `${gIcon('battle/war_banner.webp', 'sm')} Твой отряд`}</div>` +
    B.allies.map((f, k) => fighterRow(f, true, k, false, duel, B.stoneSkin, B.lastFx)).join('')
  );
  $('battleEnemies').innerHTML = rich(
    `<div class="col-title">${duel ? `${gIcon('battle/enemy_beast.webp', 'sm')} Противник` : (isTower ? `${gIcon('battle/enemy_beast.webp', 'sm')} Враги · Этаж ${B.floor}` : `${gIcon('battle/enemy_beast.webp', 'sm')} Враги · выбери цель`)}</div>` +
    B.enemies.map((f, k) => fighterRow(f, false, k, !isTower && f === B.focus && f.hp > 0, duel, false, B.lastFx)).join('')
  );
  $('battleStatus').textContent = duel
    ? `Дуэль 1 на 1 · Раунд ${B.round}`
    : (isTower ? `Башня Испытаний · Этаж ${B.floor} · Раунд ${B.round}` : `Волна ${B.w + 1}/${B.waves.length} · Раунд ${B.round}`);
}

function logLine(html) {
  const lg = $('battleLog');
  lg.insertAdjacentHTML('beforeend', rich(html) + '<br>');
  lg.scrollTop = lg.scrollHeight;
}

function startBattle(title, allies, waves, opts, onEnd) {
  if (replay) { clearTimeout(replay.tickTimer); clearTimeout(replay.autoTimer); }
  const mode = (opts && opts.mode) || 'squad';
  allies.forEach((f, idx) => { f.side = 'a'; f.uid = `a_${idx}_${f.uid || f.unitId || idx}`; });
  waves.forEach((wv, wi) => wv.forEach((f, idx) => { f.side = 'e'; f.uid = `e_${wi}_${idx}_${f.uid || f.unitId || idx}`; }));
  const B = replay = {
    title, mode, allies, waves, w: 0, enemies: waves[0], focus: null,
    round: 0, waveRounds: 0, uses: 0, maxUses: mode === 'lord' ? 3 : 2,
    rageNext: false, rageOn: false, stoneSkin: 0, lastFx: null,
    busy: false, auto: false, done: false, opts: opts || {}, onEnd, tickTimer: null, autoTimer: null
  };
  B.focus = B.enemies[0];

  $('view').hidden = true;
  $('battleScreen').hidden = false;
  $('battleTitle').innerHTML = rich(title);
  $('battleLog').innerHTML = '';
  $('battleSummary').innerHTML = '';
  logLine(mode === 'lord'
    ? `<b style="color:#fbbf24">${gIcon('battle/attack_swords.webp', 'sm')} Дуэль началась!</b> Используй удар Лорда или расходники.`
    : `<b style="color:#fbbf24">⚔️ Волна 1/${waves.length}</b> — выбери цель 🎯 и нажми «Атаковать»`);
  renderBattle();
  renderControls();
  window.scrollTo(0, 0);
}

function setFocus(k) {
  const B = replay; if (!B || B.done || B.mode === 'lord') return;
  const f = B.enemies[k];
  if (f && f.hp > 0) { B.focus = f; renderBattle(); }
}

function attackTurn() {
  const B = replay; if (!B || B.done || B.busy) return;
  clearTimeout(B.autoTimer);
  B.busy = true;
  renderControls();
  const gen = roundGen(B);
  const tick = () => {
    const n = gen.next();
    if (n.done) return endRound();
    logLine(n.value.text);
    renderBattle();
    B.tickTimer = setTimeout(tick, EVENT_DELAY);
  };
  tick();
}

function endRound() {
  const B = replay; if (!B) return;
  B.busy = false;
  B.lastFx = null;
  const enemiesAlive = alive(B.enemies).length;
  if (!alive(B.allies).length || (enemiesAlive && B.waveRounds >= 40)) return finishBattle(false);
  if (!enemiesAlive) {
    if (B.w >= B.waves.length - 1) return finishBattle(true);
    B.allies.forEach(a => { if (a.hp > 0) a.hp = Math.min(a.maxHp, a.hp + a.maxHp * 0.3); });
    B.w++; B.waveRounds = 0; B.enemies = B.waves[B.w];
    B.enemies.forEach(f => { f.side = 'e'; });
    B.focus = B.enemies[0];
    logLine(`<b style="color:#fbbf24">⚔️ Волна ${B.w + 1}/${B.waves.length}</b> — отряд восстановил 30% HP`);
  } else if (!B.focus || B.focus.hp <= 0) {
    B.focus = alive(B.enemies)[0] || null;
  }
  renderBattle();
  renderControls();
  if (B.auto) B.autoTimer = setTimeout(attackTurn, AUTO_DELAY);
}

function toggleAuto() {
  const B = replay; if (!B || B.done) return;
  B.auto = !B.auto;
  clearTimeout(B.autoTimer);
  if (B.auto && !B.busy) B.autoTimer = setTimeout(attackTurn, AUTO_DELAY);
  renderControls();
}

function battleResultNext() {
  const B = replay;
  $('battleResultModal').hidden = true;
  if (!B) return;
  const fn = B.win ? B.opts.onNext : B.opts.onRetry;
  if (typeof fn === 'function') {
    closeBattle(true);
    fn();
  } else {
    closeBattle(true);
  }
}
function battleResultBack() {
  const B = replay;
  $('battleResultModal').hidden = true;
  const backTab = (B && B.opts && B.opts.backTab) || ui.tab;
  closeBattle(true);
  ui.tab = backTab;
  render();
}
function finishBattle(win) {
  const B = replay; if (!B || B.done) return;
  B.done = true; B.busy = false; B.win = win;
  clearTimeout(B.tickTimer); clearTimeout(B.autoTimer);
  const html = B.onEnd({ win, survivors: alive(B.allies).length });
  save(true);
  renderHUD();
  renderBattle();
  renderControls();
  const hasNext = win && typeof B.opts.onNext === 'function';
  const hasRetry = !win && typeof B.opts.onRetry === 'function';
  const leftBtn = hasNext
    ? `<button class="btn" onclick="battleResultNext()">${B.opts.nextLabel || 'Следующий бой ›'}</button>`
    : (hasRetry ? `<button class="btn btn-red" onclick="battleResultNext()">Повторить бой</button>` : '');
  $('battleResultBox').innerHTML = rich(html + `
    <div class="row" style="margin-top:8px">
      ${leftBtn}
      <button class="btn btn-ghost" style="margin:0" onclick="battleResultBack()">${B.mode === 'lord' ? 'К главам' : 'Назад'}</button>
    </div>`);
  $('battleResultModal').hidden = false;
}

function renderControls() {
  const B = replay; if (!B) return;
  if (B.mode === 'tower_replay') {
    $('potionRow').innerHTML = rich(`
      <div class="ctl-row">
        <button type="button" class="btn auto-btn ${B.speed === 2 ? 'on' : ''}" ${B.done ? 'disabled' : ''} onclick="toggleTowerSpeed()">
          <span class="inline-token">${gIcon('battle/speed_x2.webp', 'sm')} Скорость: ×${B.speed}</span>
        </button>
        <button type="button" class="btn btn-gold" style="margin:0" ${B.done ? 'disabled' : ''} onclick="skipTowerReplay()">Пропустить ››</button>
      </div>
      <div class="muted potion-info">Автобой Башни Испытаний · Этаж ${B.floor}</div>`);
    return;
  }
  const used = B.uses, locked = B.done || B.busy;
  const shortNames = { heal: 'Лечение', bomb: 'Бомба', skin: 'Кам. кожа', rage: 'Ярость' };
  const keys = B.mode === 'lord' ? ['heal', 'bomb', 'skin'] : ['heal', 'rage'];
  const potions = keys.map(k => {
    const p = POTIONS[k], n = state.potions[k] || 0;
    const shortTxt = k === 'heal'
      ? (B.mode === 'lord' ? '+35% HP (ход)' : '+30% HP')
      : (k === 'bomb' ? '145% АТК (ход)' : (k === 'skin' ? '−50% урона (ход)' : '+35% атаки'));
    return `<button class="potion-btn" title="${p.name}: ${p.short}" ${locked || used >= B.maxUses || n < 1 ? 'disabled' : ''} onclick="usePotion('${k}')">${p.token}<span><b>${shortNames[k]} ×${n}</b><small>${shortTxt}</small></span></button>`;
  }).join('');

  $('potionRow').innerHTML = rich(`
    <div class="ctl-row">
      <button class="btn btn-red atk-btn" ${locked ? 'disabled' : ''} onclick="attackTurn()">${gIcon('battle/attack_swords.webp', 'sm')} ${B.mode === 'lord' ? 'Удар Лорда (Ход)' : 'Атаковать (Ход)'}</button>
      <button class="btn auto-btn ${B.auto ? 'on' : ''}" ${B.done ? 'disabled' : ''} onclick="toggleAuto()">${gIcon('battle/auto_battle.webp', 'sm')} Автобой: ${B.auto ? 'ВКЛ' : 'ВЫКЛ'}</button>
    </div>
    <div class="potion-line">${potions}</div>
    <div class="muted potion-info">Расходников за бой: ${used}/${B.maxUses}${B.mode === 'lord' ? ' (использование тратит ход)' : ''}${!B.done && B.rageNext ? ' · 🔥 ярость +35% готова' : ''}${!B.done && B.stoneSkin > 0 ? ' · 🪨 кам. кожа −50% активна' : ''}</div>`);
}

function usePotion(k) {
  const B = replay; if (!B || B.done || B.busy) return;
  if (B.uses >= B.maxUses) return toast(`Лимит расходников за бой: ${B.maxUses}`, 'pot_lim');
  if ((state.potions[k] || 0) < 1) return toast('Нет в запасе — создай в Городе (Алхимия) или добудь в Охоте!', 'no_pot');

  state.potions[k]--;
  B.uses++;

  /* В дуэли Лорда 1v1 любой расходник заменяет удар Лорда, тратит его ход и передаёт ход врагу */
  if (B.mode === 'lord') {
    clearTimeout(B.autoTimer);
    B.busy = true;
    B.round++;
    B.waveRounds++;
    const lord = B.allies[0], foe = alive(B.enemies)[0];
    logLine(`<b style="color:#64748b">— Раунд ${B.round} —</b>`);
    if (lord && lord.regen && lord.hp < lord.maxHp) {
      lord.hp = Math.min(lord.maxHp, lord.hp + lord.maxHp * lord.regen);
    }
    if (k === 'heal' && lord) {
      const h = Math.min(lord.maxHp - lord.hp, lord.maxHp * 0.35);
      lord.hp += h;
      logLine(`<span style="color:#4ade80">🧪 Лорд пьёт Зелье исцеления: +35% HP (+${Math.round(h)} HP)</span>`);
    } else if (k === 'bomb' && lord && foe) {
      const dmg = Math.max(20, Math.round(lord.atk * 1.45));
      foe.hp -= dmg;
      B.lastFx = { attackerUid: lord.uid, targetUid: foe.uid, damage: dmg, isCrit: false };
      logLine(`<span style="color:#fb923c">💣 Лорд бросает Огненную бомбу (145% АТК): <b>${dmg}</b> чистого урона в обход брони по ${foe.name}${foe.hp <= 0 ? ' ☠' : ''}</span>`);
    } else if (k === 'skin') {
      B.stoneSkin = 2;
      logLine(`<span style="color:#bae6fd">🪨 Лорд активирует Каменную кожу: входящий урон врага снижен на 50%!</span>`);
    }
    save(); renderHUD(); renderBattle(); renderControls();

    if (!foe || foe.hp <= 0) {
      B.tickTimer = setTimeout(() => endRound(), EVENT_DELAY);
      return;
    }
    /* Ответный ход противника сразу после действия Лорда */
    B.tickTimer = setTimeout(() => {
      if (!replay || replay !== B || B.done) return;
      if (foe.hp > 0 && lord.hp > 0) {
        logLine(strike(foe, lord, B, false));
        renderBattle();
      }
      B.tickTimer = setTimeout(() => endRound(), EVENT_DELAY);
    }, 220);
    return;
  }

  /* В боях отряда 5v5 */
  if (k === 'heal') {
    let total = 0;
    B.allies.forEach(a => {
      if (a.hp > 0) {
        const h = Math.min(a.maxHp - a.hp, a.maxHp * 0.30);
        a.hp += h; total += h;
      }
    });
    logLine(`<span style="color:#4ade80">🧪 Зелье исцеления: отряд +30% HP (восстановлено ${Math.round(total)})</span>`);
  } else if (k === 'rage') {
    B.rageNext = true;
    logLine(`<span style="color:#f97316">⚗️ Эликсир ярости: +35% урона отряда в ближайший ход</span>`);
  }
  save(); renderHUD(); renderBattle(); renderControls();
}

function closeBattle(force) {
  if (replay && replay.mode === 'tower_replay') {
    if (!replay.done && !force) {
      skipTowerReplay();
      return;
    }
    clearTimeout(replay.tickTimer);
    clearTimeout(replay.autoTimer);
    replay = null;
    $('battleResultModal').hidden = true;
    $('battleScreen').hidden = true;
    $('view').hidden = false;
    render();
    return;
  }
  if (replay && !replay.done && !force) {
    if (replay.busy) return toast('Дождись завершения удара', 'wait_turn');
    if (!confirm('Отступить с поля боя? Потраченная энергия/ключ не вернутся.')) return;
    finishBattle(false);
  }
  if (replay) { clearTimeout(replay.tickTimer); clearTimeout(replay.autoTimer); }
  replay = null;
  $('battleResultModal').hidden = true;
  $('battleScreen').hidden = true;
  $('view').hidden = false;
  render();
}

/* ============ ГЛАВНЫЙ РЕНДЕР И ТАЙМЕР ЭНЕРГИИ ============ */
function render() {
  renderHUD();
  if (replay) {
    $('view').hidden = true;
    $('battleScreen').hidden = false;
    return;
  }
  $('battleScreen').hidden = true;
  $('view').hidden = false;
  const views = {
    citadel: renderCitadel,
    campaign: renderCampaign,
    patrol: renderPatrolScreen,
    mines: renderMines,
    tower: renderTower,
    hunt: renderHunt,
    arena: renderArena,
    rifts: renderRifts,
    hero: renderHero,
    training: renderCity,
    army: renderCity,
    city: renderCity,
    inventory: renderInventory,
    clans: renderClans
  };
  $('view').innerHTML = rich((views[ui.tab] || renderCitadel)());
  if (routeInitialized && !replay) saveRouteState();
}

/* ============ ПАТРУЛИРОВАНИЕ И АКТИВНЫЕ ШАХТЫ ============ */
async function fetchPatrol(forceRender = false) {
  if (!authToken) return;
  try {
    const res = await fetch('/api/patrol', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      const replayNow = !!patrolData;
      patrolData = await res.json();
      syncServerTime(patrolData.server_time_ms);
      if (forceRender || (ui.tab === 'citadel' && !replayNow) || ui.tab === 'patrol') render();
    }
  } catch (e) { }
}
function canStartPatrol(pat, prev, activeLocObj) {
  if (!pat || pat.status !== 'idle') return false;
  if (patrolBusy) return false;
  if (activeLocObj && activeLocObj.unlocked === false) return false;
  const cost = Number((prev && prev.energy) || 15);
  return Number(state.energy || 0) >= cost;
}
function renderPatrolScreen() {
  if (!patrolData && authToken) fetchPatrol(true);
  const headerBar = `
    <div class="screen-head">
      <b class="inline-token">${gIcon('locations/patrol.webp', 'md')} Патрулирование</b>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Назад</button>
    </div>`;
  if (!patrolData) {
    return `${headerBar}<div class="panel"><div class="muted">Загрузка данных патруля…</div></div>`;
  }
  syncEnergy();
  const pat = calcPatrolLive();
  const isLocked = pat.status !== 'idle';
  const prev = patrolData.preview || {};
  const rg = patrolData.active_reagent || { key: 'herb', name: 'Травы рощи', icon: 'reagents/herb.webp' };
  const rgIcon = rg.icon || (REAGENT_MAP[rg.key] && REAGENT_MAP[rg.key].icon) || 'reagents/herb.webp';
  const activeLocObj = (patrolData.locations || []).find(x => x.key === patrolData.active_location) || {};
  const curDurHours = Number(patrolData.duration_hours || 2);

  const locsHtml = (patrolData.locations || []).map(l => {
    const active = l.key === patrolData.active_location;
    const lRgIcon = l.reagent_icon || (REAGENT_MAP[l.reagent] && REAGENT_MAP[l.reagent].icon) || 'reagents/herb.webp';
    const subLine = l.unlocked
      ? `<span class="inline-token">×${l.mult}</span> · <span class="inline-token">${gIcon(lRgIcon, 'sm')} +${l.reagent_hr}/ч</span>`
      : `<span class="inline-token">${gIcon('talents/node_locked.webp', 'sm')} Гл. ${l.req_ch}</span>`;
    return `<button type="button" class="patrol-loc ${active ? 'active' : ''} ${l.unlocked ? '' : 'locked'}" ${isLocked ? 'disabled' : ''} onclick="selectPatrolLoc('${l.key}')">
      ${gIcon(l.icon, 'md')}
      <div style="min-width:0;flex:1">
        <b>${l.name}</b>
        <small>${subLine}</small>
      </div>
    </button>`;
  }).join('');

  const dursHtml = (patrolData.durations || []).map(d => {
    const dh = Number(d.hours);
    const active = dh === curDurHours;
    return `<button type="button" class="patrol-dur ${active ? 'active' : ''}" ${isLocked ? 'disabled' : ''} onclick="selectPatrolDur(${dh})">
      <b>${dh} ч</b>
      <small>${gIcon('battle/stamina_potion.webp', 'sm')} ${Number(d.energy)}</small>
      ${d.bonus_label ? `<span class="pd-bonus">${d.bonus_label}</span>` : ''}
    </button>`;
  }).join('');

  const rewardsPreviewHtml = `
    <div style="display:flex;flex-wrap:wrap;gap:5px 9px;font-size:.79rem">
      <span class="inline-token"><b>+${fmt(prev.gold || 0)}</b> ${gIcon('resources/coins.webp', 'sm')}</span>
      <span class="inline-token"><b>+${fmt(prev.xp || 0)}</b> ${gIcon('battle/xp_rune.webp', 'sm')}</span>
      <span class="inline-token"><b>+${prev.ore || 0}</b> ${gIcon('resources/ore_iron.webp', 'sm')}</span>
      <span class="inline-token"><b>+${prev.scrolls || 0}</b> ${gIcon('resources/scroll_exp.webp', 'sm')}</span>
      <span class="inline-token"><b>+${prev.wood || 0}</b> ${gIcon('resources/tree_pine.webp', 'sm')}</span>
      <span class="inline-token"><b>+${prev.reagent || 0}</b> ${gIcon(rgIcon, 'sm')}</span>
      <span class="inline-token" style="color:#fde047">${gIcon(prev.chest_icon || 'resources/chest_common.webp', 'sm')} Ящик: <b>${prev.chest_chance_pct || 10}%</b></span>
      <span class="inline-token" style="color:#fef08a">${gIcon('resources/gold_bars.webp', 'sm')} Слиток: <b>${prev.guaranteed_ingots ? '100%' : `${prev.ingot_chance_pct || 20}%`}</b></span>
    </div>`;

  // Strict priority: 1) ready (unclaimed), 2) running, 3) idle
  let statusPanel = '';
  let actionHtml = '';
  if (pat.status === 'ready') {
    statusPanel = `
      <div class="panel" style="padding:10px;margin-bottom:9px;border-color:rgba(16,185,129,.65);background:linear-gradient(135deg, rgba(16,185,129,.12), #0a0e16 65%)">
        <div class="xp-label">
          <span class="inline-token" style="color:#4ade80;font-weight:800">${gIcon('battle/trophy_victory.webp', 'sm')} Патруль завершён! (${activeLocObj.name || 'Зона'})</span>
          <b style="color:#4ade80">100%</b>
        </div>
        ${bar(1, 1)}
        <div class="muted" style="margin-top:6px;margin-bottom:4px">Готово к сбору:</div>
        ${rewardsPreviewHtml}
      </div>`;
    actionHtml = `<button type="button" class="btn btn-gold" ${patrolBusy ? 'disabled' : ''} onclick="claimPatrol()"><span class="inline-token">${gIcon('resources/loot_bag.webp', 'sm')} Забрать награду</span></button>`;
  } else if (pat.status === 'running') {
    const pct = pat.totalSec > 0 ? Math.min(100, Math.round((pat.elapsedSec / pat.totalSec) * 100)) : 0;
    statusPanel = `
      <div class="panel" style="padding:10px;margin-bottom:9px;border-color:rgba(56,189,248,.45)">
        <div class="xp-label">
          <span class="inline-token">${gIcon(activeLocObj.icon || 'locations/patrol_grove.webp', 'sm')} <b>${activeLocObj.name || 'Патруль'}</b> (${curDurHours} ч)</span>
          <b id="patrolPageRem" style="color:#7dd3fc">${fmtHMS(pat.remainingSec)}</b>
        </div>
        <div class="bar blue" style="margin-bottom:6px"><i id="patrolPageBar" style="width:${pct}%"></i></div>
        <div class="muted" style="margin-top:6px;margin-bottom:4px">Ожидаемая добыча по завершении:</div>
        ${rewardsPreviewHtml}
      </div>`;
  } else {
    const enCost = Number(prev.energy) || 15;
    const canStart = canStartPatrol(pat, prev, activeLocObj);
    statusPanel = `
      <div class="panel" style="padding:9px;margin-bottom:9px;background:#0a0e16">
        <div class="muted" style="margin-bottom:5px;font-weight:700">Ожидаемая награда (${activeLocObj.name || 'Зона'} · ${curDurHours} ч):</div>
        ${rewardsPreviewHtml}
      </div>`;
    actionHtml = `<button type="button" class="btn btn-patrol-start" ${canStart ? '' : 'disabled'} onclick="startPatrol()"><span class="inline-token">${gIcon('locations/patrol.webp', 'sm')} Начать патруль (${enCost} ${gIcon('battle/stamina_potion.webp', 'sm')})</span></button>`;
  }

  const lastLootHtml = lastPatrolLoot ? `
    <div class="result win" style="margin-bottom:8px;font-size:.76rem">
      <b>${gIcon('battle/trophy_victory.webp', 'sm')} Получено из последнего патруля:</b><br>
      <span class="inline-token">+${fmt(lastPatrolLoot.gold)} ${gIcon('resources/coins.webp', 'sm')}</span> ·
      <span class="inline-token">+${fmt(lastPatrolLoot.xp)} ${gIcon('battle/xp_rune.webp', 'sm')}</span> ·
      <span class="inline-token">+${lastPatrolLoot.ore} ${gIcon('resources/ore_iron.webp', 'sm')}</span> ·
      <span class="inline-token">+${lastPatrolLoot.scrolls} ${gIcon('resources/scroll_exp.webp', 'sm')}</span> ·
      <span class="inline-token">+${lastPatrolLoot.wood} ${gIcon('resources/tree_pine.webp', 'sm')}</span> ·
      <span class="inline-token">+${lastPatrolLoot.reagent} ${gIcon(lastPatrolLoot.reagent_icon || 'reagents/herb.webp', 'sm')}</span>
      ${lastPatrolLoot.ingots ? ` · <b class="inline-token">+${lastPatrolLoot.ingots} ${gIcon('resources/gold_bars.webp', 'sm')}</b>` : ''}
      ${lastPatrolLoot.chest ? `<br><span style="color:#fde047"><span class="inline-token">${gIcon(lastPatrolLoot.chest.icon, 'sm')} <b>${lastPatrolLoot.chest.name}</b></span> в Инвентарь <span class="inline-token">(+1 ${gIcon('resources/golden_key.webp', 'sm')})</span></span>` : ''}
    </div>` : '';

  return `
    ${headerBar}
    ${lastLootHtml}
    <div class="panel">
      <div class="muted" style="margin-bottom:4px;font-weight:700">1. Локация (открывается по главам Похода)</div>
      <div class="patrol-locs">${locsHtml}</div>
      <div class="muted" style="margin-bottom:4px;font-weight:700">2. Длительность вылазки</div>
      <div class="patrol-durations">${dursHtml}</div>
      ${isLocked ? '<div class="muted" style="color:#fde68a;margin-bottom:6px">Смена локации и времени заблокирована до сбора награды.</div>' : ''}
      ${statusPanel}
      ${actionHtml}
    </div>`;
}

async function selectPatrolLoc(locKey) {
  if (!authToken || !patrolData || patrolBusy) return;
  if (patrolData.status !== 'idle') return toast('Дождись завершения и забери текущий патруль', 'pat_locked');
  const loc = (patrolData.locations || []).find(x => x.key === locKey);
  if (loc && !loc.unlocked) {
    return toast(`Откроется после ${loc.req_ch} главы Похода`, 'pat_lock_' + locKey);
  }
  if (patrolData.active_location === locKey) return;
  patrolBusy = true;
  try {
    const res = await fetch('/api/patrol/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ location_key: locKey, duration_hours: Number(patrolData.duration_hours) })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Ошибка выбора локации', 'pat_sel_err');
    patrolData = data.patrol;
    syncServerTime(data.server_time_ms);
  } catch (e) { toast('Ошибка связи с сервером', 'pat_net'); }
  finally { patrolBusy = false; render(); }
}

async function selectPatrolDur(hours) {
  hours = Number(hours);
  if (!authToken || !patrolData || patrolBusy) return;
  if (patrolData.status !== 'idle') return toast('Дождись завершения и забери текущий патруль', 'pat_locked');
  if (Number(patrolData.duration_hours) === hours) return;
  patrolBusy = true;
  try {
    const res = await fetch('/api/patrol/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ location_key: patrolData.active_location, duration_hours: hours })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Ошибка выбора длительности', 'pat_dur_err');
    patrolData = data.patrol;
    syncServerTime(data.server_time_ms);
  } catch (e) { toast('Ошибка связи с сервером', 'pat_net'); }
  finally { patrolBusy = false; render(); }
}

async function startPatrol() {
  if (!authToken || !patrolData || patrolBusy) return;
  if (patrolData.status !== 'idle') return toast('Патруль уже активен или ждёт сбора', 'pat_busy');
  const cost = Number((patrolData.preview && patrolData.preview.energy) || 15);
  syncEnergy();
  if (state.energy < cost) return toast(`Недостаточно энергии (нужно ${cost})`, 'no_energy');
  patrolBusy = true;
  lastPatrolLoot = null;
  render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/patrol/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ location_key: patrolData.active_location, duration_hours: patrolData.duration_hours })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось начать патруль', 'pat_start_err');
    state.energy = data.energy;
    if (typeof data._rev === 'number') state._rev = data._rev;
    patrolData = data.patrol;
    syncServerTime(data.server_time_ms);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(`${gIcon('locations/patrol.webp', 'sm')} Патруль отправлен на ${patrolData.duration_hours} ч!`, 'pat_started', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'pat_net'); }
  finally { patrolBusy = false; render(); }
}

async function claimPatrol() {
  if (!authToken || patrolBusy) return;
  patrolBusy = true;
  render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/patrol/claim', { method: 'POST', headers: { 'Authorization': 'Bearer ' + authToken } });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось собрать награду', 'pat_err');
    const c = data.claimed;
    lastPatrolLoot = c;
    state.gold = data.gold;
    state.ore = data.ore;
    state.scrolls = data.scrolls;
    if (typeof data.wood === 'number') state.wood = data.wood;
    if (typeof data.ingots === 'number') state.ingots = data.ingots;
    if (typeof data.keys === 'number') state.keys = data.keys;
    if (data.inventory) state.inventory = data.inventory;
    if (typeof data._rev === 'number') state._rev = data._rev;
    patrolData = data.patrol;
    syncServerTime(data.server_time_ms);
    addAccountXp(c.xp);
    save(true);
    toast(`${gIcon('resources/loot_bag.webp', 'sm')} Патруль собран: +${fmt(c.gold)} ${gIcon('resources/coins.webp', 'sm')}, +${fmt(c.xp)} XP`, 'pat_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'pat_net'); }
  finally { patrolBusy = false; render(); }
}

async function fetchMines() {
  if (!authToken) return;
  try {
    const res = await fetch('/api/mines', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      minesData = await res.json();
      syncServerTime(minesData.server_time_ms);
      if ((ui.tab === 'mines' || ui.tab === 'citadel') && !replay) render();
    }
  } catch (e) { }
}
const MINE_RES_ICONS = {
  gold: 'resources/coins.webp',
  ore:  'resources/ore_iron.webp',
  wood: 'resources/tree_pine.webp',
  gems: 'resources/mana_crystals.webp'
};
const MINE_ICONS = {
  gold_mine:   'locations/mine_gold.webp',
  iron_mine:   'locations/mine_iron.webp',
  timber_camp: 'locations/mine_timber.webp',
  gem_quarry:  'locations/mine_crystal.webp'
};
function applyMinesPayload(data) {
  minesData = {
    mines: data.mines,
    unlocked_count: data.unlocked_count,
    active_count: data.active_count,
    any_idle: data.any_idle,
    avg_fill_pct: data.avg_fill_pct,
    any_ready_20: data.any_ready_20,
    boost_energy_cost: data.boost_energy_cost,
    boost3_gem_cost: data.boost3_gem_cost,
    extend_gem_cost: data.extend_gem_cost,
    dig_used: data.dig_used,
    dig_max: data.dig_max,
    dig_left: data.dig_left,
    dig_day: data.dig_day,
    server_time_ms: data.server_time_ms
  };
  syncServerTime(data.server_time_ms);
}
function fmtCostSpans(c) {
  return [
    c.gold ? `<span class="inline-token">${fmt(c.gold)} ${gIcon('resources/coins.webp', 'sm')}</span>` : '',
    c.wood ? `<span class="inline-token">${fmt(c.wood)} ${gIcon('resources/tree_pine.webp', 'sm')}</span>` : '',
    c.ore  ? `<span class="inline-token">${fmt(c.ore)} ${gIcon('resources/ore_iron.webp', 'sm')}</span>` : ''
  ].filter(Boolean).join(' + ');
}
function renderMines() {
  if (!minesData) {
    if (authToken) fetchMines();
    return `<div class="screen-head"><b class="inline-token">${gIcon('locations/mines_hub.webp', 'md')} Активные шахты</b><button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Назад</button></div><div class="panel muted">Загрузка шахт…</div>`;
  }
  const mines = minesData.mines || [];
  const mSum = calcMinesSummary();
  const anyReady = mines.some(m => m.unlocked && (calcMineLive(m).acc > 0 || (m.bonus_ingots || 0) > 0));
  const boost2Cost = Number(minesData.boost_energy_cost || 15);
  const boost3Cost = Number(minesData.boost3_gem_cost || 15);
  const extendCost = Number(minesData.extend_gem_cost || 10);
  const digLeft = Number(minesData.dig_left != null ? minesData.dig_left : 5);
  const digMax = Number(minesData.dig_max || 5);

  const rateBadges = [
    mSum.rates.gold ? `<span class="inline-token">+${fmt(mSum.rates.gold)}/ч ${gIcon('resources/coins.webp', 'sm')}</span>` : '',
    mSum.rates.ore  ? `<span class="inline-token">+${mSum.rates.ore}/ч ${gIcon('resources/ore_iron.webp', 'sm')}</span>` : '',
    mSum.rates.wood ? `<span class="inline-token">+${mSum.rates.wood}/ч ${gIcon('resources/tree_pine.webp', 'sm')}</span>` : '',
    mSum.rates.gems ? `<span class="inline-token">+${mSum.rates.gems}/ч ${gIcon('resources/mana_crystals.webp', 'sm')}</span>` : ''
  ].filter(Boolean).join(' · ') || '<span class="muted">Нет запущенных смен</span>';

  const summaryHtml = `
    <div class="mine-summary-box">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px">
        <b class="inline-token">${gIcon('locations/mines_hub.webp', 'sm')} В работе: ${mSum.activeCount} / ${minesData.unlocked_count || 4}</b>
        <span class="muted">Склад ср.: <b>${mSum.avgFill}%</b></span>
      </div>
      <div style="font-size:.76rem;margin-bottom:8px">Добыча/ч: ${rateBadges}</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
        <button type="button" class="btn btn-sm" style="margin:0" ${mSum.idleCount > 0 && !mineBusy ? '' : 'disabled'} onclick="startMines('all')">Запустить все (${mSum.idleCount})</button>
        <button type="button" class="btn btn-gold btn-sm" style="margin:0" ${anyReady && !mineBusy ? '' : 'disabled'} onclick="claimMines('all')">Собрать всё</button>
      </div>
    </div>`;

  const digLootHtml = lastDigLoot ? `
    <div class="result win" style="margin-top:6px;margin-bottom:0;font-size:.74rem">
      Найдено: <span class="inline-token">+${fmt(lastDigLoot.gold)} ${gIcon('resources/coins.webp', 'sm')}</span> ·
      <span class="inline-token">+${lastDigLoot.ore} ${gIcon('resources/ore_iron.webp', 'sm')}</span>
      ${lastDigLoot.gems ? ` · <span class="inline-token">+${lastDigLoot.gems} ${gIcon('resources/mana_crystals.webp', 'sm')}</span>` : ''}
      ${lastDigLoot.ingots ? ` · <b class="inline-token">+${lastDigLoot.ingots} ${gIcon('resources/gold_bars.webp', 'sm')}</b>` : ''}
      ${lastDigLoot.scrolls ? ` · <span class="inline-token">+${lastDigLoot.scrolls} ${gIcon('resources/scroll_exp.webp', 'sm')}</span>` : ''}
    </div>` : '';

  const hasActiveMine = mSum.activeCount > 0;
  const digHtml = `
    <div class="mine-dig-box">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div style="min-width:0;flex:1">
          <b class="inline-token">${gIcon('resources/pickaxe.webp', 'sm')} Разведка шахт</b>
          <div class="muted" style="font-size:.71rem">Попыток сегодня: <b>${digLeft} / ${digMax}</b> (сброс в 04:00 UTC)</div>
          ${!hasActiveMine ? `<div style="font-size:.69rem;color:#fca5a5;margin-top:2px">Нужна хотя бы 1 работающая шахта</div>` : ''}
        </div>
        <button type="button" class="btn btn-gold btn-sm" style="margin:0;flex-shrink:0" ${digLeft > 0 && hasActiveMine && !mineBusy ? '' : 'disabled'} onclick="digMines()">
          <span class="inline-token">${gIcon('resources/pickaxe.webp', 'sm')} Разведать</span>
        </button>
      </div>
      ${digLootHtml}
    </div>`;

  const cards = mines.map(m => {
    const live = calcMineLive(m);
    const resIcon = gIcon(MINE_RES_ICONS[m.res] || 'resources/coins.webp', 'sm');
    const rc = m.rate_upgrade_cost || { gold: 0, wood: 0, ore: 0 };
    const cc = m.cart_upgrade_cost || { gold: 0, wood: 0, ore: 0 };
    const rateMax = m.rate_level >= m.max_level;
    const cartMax = m.cart_level >= m.max_level;
    const canRateUpg = m.unlocked && !rateMax && !mineBusy && state.gold >= rc.gold && state.wood >= rc.wood && state.ore >= rc.ore;
    const canCartUpg = m.unlocked && !cartMax && !mineBusy && state.gold >= cc.gold && state.wood >= cc.wood && state.ore >= cc.ore;
    const effRateHr = Math.round(Number(m.rate_hr || 0) * live.boostMult);

    const statusBadge = live.active
      ? `<span id="mineShift_${m.mine_key}" class="pill p-blue">Смена: ${fmtHMS(live.shiftLeftSec)}</span>`
      : (live.full ? `<span id="mineShift_${m.mine_key}" class="pill p-gold">Склад полон</span>` : `<span id="mineShift_${m.mine_key}" class="pill">Простой</span>`);

    return `
      <div class="mine-card ${m.unlocked ? '' : 'locked'}" data-mine="${m.mine_key}">
        <div class="mine-head">
          <div class="mine-ico-box">${gIcon(MINE_ICONS[m.mine_key] || 'locations/mines_hub.webp', 'md')}</div>
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">
              <b>${m.name}</b>
              ${m.unlocked ? statusBadge : `<span class="b-lvl">Закрыто</span>`}
            </div>
            <div class="muted" style="font-size:.71rem;margin-top:2px">
              ${m.unlocked
                ? `<span class="inline-token">+${effRateHr}/ч ${resIcon}</span> · Склад: ${m.cap_hours} ч ${live.boostLeft > 0 ? `<span id="mineBoost_${m.mine_key}" class="boost-pill">×${live.boostMult} ${fmtBoostTimer(live.boostLeft)}</span>` : ''}`
                : `<span style="color:#fca5a5">Откроется на ${m.req_ch} гл. Похода или ${m.req_lvl} ур. Лорда</span>`}
            </div>
          </div>
        </div>
        ${m.unlocked ? `
          <div class="xp-label">
            <span>Склад: <b id="mineAcc_${m.mine_key}" class="inline-token">${fmt(live.acc)} / ${fmt(m.cap_amount)} ${resIcon}</b>${m.bonus_ingots ? ` + <b class="inline-token">${m.bonus_ingots} ${gIcon('resources/gold_bars.webp', 'sm')}</b>` : ''}</span>
            <b id="mineFill_${m.mine_key}">${live.fillPct}%</b>
          </div>
          <div class="bar ${m.res === 'gold' ? 'gold' : (m.res === 'gems' ? 'blue' : '')}" style="margin-bottom:8px"><i id="mineBar_${m.mine_key}" style="width:${live.fillPct}%"></i></div>
          <div class="mine-acts">
            ${live.active
              ? `<button type="button" class="btn btn-sm" ${live.canExtend && state.gems >= extendCost && !mineBusy ? '' : 'disabled'} onclick="extendMine('${m.mine_key}')"><span class="inline-token">+4ч (${extendCost} ${gIcon('resources/mana_crystals.webp', 'sm')})</span></button>`
              : `<button type="button" class="btn btn-sm" ${!live.full && !mineBusy ? '' : 'disabled'} onclick="startMines('${m.mine_key}')">Запустить (4ч)</button>`}
            <button type="button" class="btn btn-gold btn-sm" ${(live.acc > 0 || m.bonus_ingots > 0) && !mineBusy ? '' : 'disabled'} onclick="claimMines('${m.mine_key}')">Собрать</button>
          </div>
          <div class="mine-upg-row">
            <button type="button" class="mine-upg-btn" ${canRateUpg ? '' : 'disabled'} onclick="upgradeMine('${m.mine_key}','rate')">
              <b>Добыча · Ур. ${m.rate_level}/${m.max_level}</b>
              <small>${rateMax ? 'Максимум' : fmtCostSpans(rc)}</small>
            </button>
            <button type="button" class="mine-upg-btn" ${canCartUpg ? '' : 'disabled'} onclick="upgradeMine('${m.mine_key}','cart')">
              <b>Вагонетка · Ур. ${m.cart_level}/${m.max_level}</b>
              <small>${cartMax ? 'Максимум' : fmtCostSpans(cc)}</small>
            </button>
          </div>
          <div class="mine-acts">
            <button type="button" class="btn btn-ghost btn-sm" style="margin:0" ${state.energy >= boost2Cost && live.canBoostX2 && !mineBusy ? '' : 'disabled'} onclick="boostMine('${m.mine_key}', 2)"><span class="inline-token">Буст ×2 (${boost2Cost} ${gIcon('battle/stamina_potion.webp', 'sm')})</span></button>
            <button type="button" class="btn btn-ghost btn-sm" style="margin:0" ${state.gems >= boost3Cost && live.canBoostX3 && !mineBusy ? '' : 'disabled'} onclick="boostMine('${m.mine_key}', 3)"><span class="inline-token">Буст ×3 (${boost3Cost} ${gIcon('resources/mana_crystals.webp', 'sm')})</span></button>
          </div>` : ''}
      </div>`;
  }).join('');

  return `
    <div class="screen-head">
      <b class="inline-token">${gIcon('locations/mines_hub.webp', 'md')} Активные шахты</b>
      <button class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Назад</button>
    </div>
    ${summaryHtml}
    ${digHtml}
    ${cards}`;
}
async function claimMines(mineKey) {
  if (!authToken || mineBusy) return;
  mineBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/mines/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mine_key: mineKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Пока нечего собирать', 'm_err');
    state.gold = data.gold; state.ore = data.ore; state.wood = data.wood; state.gems = data.gems; state.ingots = data.ingots;
    if (typeof data._rev === 'number') state._rev = data._rev;
    applyMinesPayload(data);
    save(true);
    const g = data.gained || {};
    const parts = [
      g.gold ? `<span class="inline-token">+${fmt(g.gold)} ${gIcon('resources/coins.webp', 'sm')}</span>` : '',
      g.ore ? `<span class="inline-token">+${g.ore} ${gIcon('resources/ore_iron.webp', 'sm')}</span>` : '',
      g.wood ? `<span class="inline-token">+${g.wood} ${gIcon('resources/tree_pine.webp', 'sm')}</span>` : '',
      g.gems ? `<span class="inline-token">+${g.gems} ${gIcon('resources/mana_crystals.webp', 'sm')}</span>` : '',
      g.ingots ? `<span class="inline-token">+${g.ingots} ${gIcon('resources/gold_bars.webp', 'sm')}</span>` : ''
    ].filter(Boolean).join(', ');
    toast(`Собрано с шахт: ${parts}`, 'm_ok');
  } catch (e) { toast('Ошибка связи с сервером', 'm_net'); }
  finally { mineBusy = false; render(); }
}
async function startMines(mineKey) {
  if (!authToken || mineBusy) return;
  mineBusy = true; render();
  try {
    const res = await fetch('/api/mines/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mine_key: mineKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось запустить шахты', 'm_st_err');
    applyMinesPayload(data);
    toast(`${gIcon('locations/mines_hub.webp', 'sm')} Смена 4ч запущена (${data.started_count || 1})!`, 'm_st_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'm_net'); }
  finally { mineBusy = false; render(); }
}
async function extendMine(mineKey) {
  if (!authToken || mineBusy) return;
  mineBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/mines/extend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mine_key: mineKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось продлить смену', 'm_ext_err');
    if (typeof data.gems === 'number') state.gems = data.gems;
    if (typeof data._rev === 'number') state._rev = data._rev;
    applyMinesPayload(data);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(`${gIcon('resources/mana_crystals.webp', 'sm')} Смена продлена на +4ч!`, 'm_ext_' + mineKey, 1);
  } catch (e) { toast('Ошибка связи с сервером', 'm_net'); }
  finally { mineBusy = false; render(); }
}
async function upgradeMine(mineKey, upgradeType) {
  if (!authToken || mineBusy) return;
  mineBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/mines/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mine_key: mineKey, upgrade_type: upgradeType || 'rate' })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Недостаточно ресурсов', 'm_upg_err');
    state.gold = data.gold; state.wood = data.wood; state.ore = data.ore;
    if (typeof data._rev === 'number') state._rev = data._rev;
    applyMinesPayload(data);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(upgradeType === 'cart' ? 'Вагонетка улучшена!' : 'Добыча улучшена!', 'm_upg_' + mineKey + '_' + upgradeType, 1);
  } catch (e) { toast('Ошибка связи с сервером', 'm_net'); }
  finally { mineBusy = false; render(); }
}
async function boostMine(mineKey, mult) {
  if (!authToken || mineBusy) return;
  mineBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/mines/boost', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mine_key: mineKey, mult: mult || 2 })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Недостаточно ресурсов для ускорения', 'm_bst_err');
    if (typeof data.energy === 'number') { state.energy = data.energy; state.energyTs = serverNow(); }
    if (typeof data.gems === 'number') state.gems = data.gems;
    if (typeof data._rev === 'number') state._rev = data._rev;
    applyMinesPayload(data);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(`Ускорение ×${data.mult || mult} на 2 часа активировано!`, 'm_bst_' + mineKey, 1);
  } catch (e) { toast('Ошибка связи с сервером', 'm_net'); }
  finally { mineBusy = false; render(); }
}
async function digMines() {
  if (!authToken || mineBusy) return;
  mineBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/mines/dig', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + authToken }
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось выполнить разведку', 'm_dig_err');
    const r = data.reward || {};
    lastDigLoot = r;
    state.gold = data.gold; state.ore = data.ore; state.gems = data.gems; state.ingots = data.ingots; state.scrolls = data.scrolls;
    if (typeof data._rev === 'number') state._rev = data._rev;
    applyMinesPayload(data);
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(`${gIcon('resources/pickaxe.webp', 'sm')} Разведка шахт: +${fmt(r.gold || 0)} золота, +${r.ore || 0} руды`, 'm_dig_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'm_net'); }
  finally { mineBusy = false; render(); }
}

/* ============ БАШНЯ ИСПЫТАНИЙ 2.0 (БЕСКОНЕЧНАЯ) ============ */
async function fetchTower(forceRender = false) {
  if (!authToken) return;
  try {
    const res = await fetch('/api/tower/state', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      const had = !!towerData;
      towerData = await res.json();
      syncServerTime(towerData.server_time_ms);
      if (forceRender || (ui.tab === 'citadel' && !had) || ui.tab === 'tower') render();
    }
  } catch (e) { }
}
async function fetchTowerLeaderboard(forceRender = false) {
  if (!authToken) return;
  try {
    const res = await fetch('/api/tower/leaderboard', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      towerBoard = await res.json();
      if (forceRender || ui.tab === 'tower') render();
    }
  } catch (e) { }
}
function setTowerSub(sub) {
  towerSubTab = sub === 'leaderboard' ? 'leaderboard' : 'climb';
  render();
  if (towerSubTab === 'leaderboard' && authToken) fetchTowerLeaderboard(true);
}
function closeTowerModal() {
  const m = $('towerModal');
  if (m) m.hidden = true;
}
function formatTowerEventHtml(ev) {
  if (typeof ev === 'string') return escHtml(ev);
  if (ev.is_pet_skill) {
    const parts = [];
    if (ev.pet_heal > 0) {
      if (ev.aoe_heal) {
        parts.push(`<span style="color:#4ade80">+${fmt(ev.pet_heal)} HP всем (${ev.healed_count || 1} союз.)</span>`);
      } else {
        const who = ev.healed_name ? ` (${escHtml(ev.healed_name)})` : '';
        parts.push(`<span style="color:#4ade80">+${fmt(ev.pet_heal)} HP${who}</span>`);
      }
    }
    if (ev.damage > 0) {
      if (ev.aoe_dmg) {
        const ko = ev.kills > 0 ? ` <span class="inline-token">${gIcon('battle/skull_ko.webp', 'sm')}${ev.kills > 1 ? '×' + ev.kills : ''}</span>` : '';
        parts.push(`<b>−${fmt(ev.damage)}</b> по всем (${ev.hit_count || 1} цел.)${ko}`);
      } else {
        parts.push(`<b>−${fmt(ev.damage)}</b> по ${escHtml(ev.target_name)}${ev.killed ? ` ${gIcon('battle/skull_ko.webp', 'sm')}` : ''}`);
      }
    }
    return `<span style="color:#64748b">Р${ev.round}:</span> <span style="color:#c084fc;font-weight:700">★ ${escHtml(ev.attacker_name)}</span> (${escHtml(ev.pet_skill_name || 'Навык')}): ${parts.join(' · ')}`;
  }
  if (ev.is_evaded) {
    const aCol = ev.attacker_side === 'player' ? '#86efac' : '#fca5a5';
    const tCol = ev.target_side === 'player' ? '#86efac' : '#fca5a5';
    return `<span style="color:#64748b">Р${ev.round}:</span> <span style="color:${aCol};font-weight:700">${escHtml(ev.attacker_name)}</span> → <span style="color:${tCol}">${escHtml(ev.target_name)}</span> <b style="color:#38bdf8">Уклонение!</b>`;
  }
  const aCol = ev.attacker_side === 'player' ? '#86efac' : '#fca5a5';
  const tCol = ev.target_side === 'player' ? '#86efac' : '#fca5a5';
  let tags = '';
  if (ev.is_double) {
    tags += ` <span class="inline-token">${gIcon('battle/double_strike.webp', 'sm')}${ev.is_crit ? 'двойной крит' : 'двойной'}</span>`;
  } else if (ev.is_supercrit) {
    tags += ` <span class="inline-token" style="color:#fb7185"><b>${gIcon('battle/crit_spark.webp', 'sm')} сверхкрит</b></span>`;
  } else if (ev.is_crit) {
    tags += ` <span class="inline-token">${gIcon('battle/target_crit.webp', 'sm')} крит</span>`;
  }
  if (ev.thorns_dmg > 0) {
    tags += ` <span class="inline-token">${gIcon('battle/thorns_reflect.webp', 'sm')}−${ev.thorns_dmg}</span>`;
  }
  const ko = ev.killed ? ` ${gIcon('battle/skull_ko.webp', 'sm')}` : '';
  const atkKo = ev.attacker_killed ? ` <span class="inline-token" style="color:#fca5a5">(пал от шипов ${gIcon('battle/skull_ko.webp', 'sm')})</span>` : '';
  return `<span style="color:#64748b">Р${ev.round}:</span> <span style="color:${aCol};font-weight:700">${escHtml(ev.attacker_name)}</span> → <span style="color:${tCol}">${escHtml(ev.target_name)}</span> <b>−${fmt(ev.damage)}</b>${tags}${ko}${atkKo}`;
}
function startTowerReplay(data) {
  if (replay) { clearTimeout(replay.tickTimer); clearTimeout(replay.autoTimer); }
  const b = data.battle || {};
  const meta = data.floor_meta || {};
  const mapFighter = (x, sideChar) => {
    const el = ELEMENTS[x.element] || ELEMENTS.common;
    return {
      uid: x.uid, name: x.name, file: x.file || 'archers_t1_forest_scout',
      cls: x.cls || 'archers', element: x.element || 'common', color: el.color,
      maxHp: Number(x.max_hp || 1), hp: Number(x.max_hp || 1),
      rarityRank: Number(x.rarity_rank || 1), isBoss: !!x.is_boss, side: sideChar
    };
  };
  const allies = (b.allies || []).map(x => mapFighter(x, 'a'));
  const enemies = (b.enemies || []).map(x => mapFighter(x, 'e'));
  const byUid = {};
  allies.forEach(f => { byUid[f.uid] = f; });
  enemies.forEach(f => { byUid[f.uid] = f; });

  const B = replay = {
    mode: 'tower_replay',
    title: `${gIcon('locations/tower.webp', 'sm')} Башня · Этаж ${data.floor}${meta.is_boss ? ' (БОСС)' : ''}`,
    floor: data.floor,
    allies,
    enemies,
    waves: [enemies],
    w: 0,
    byUid,
    events: Array.isArray(b.events) ? b.events : [],
    evIdx: 0,
    lastRoundLogged: 0,
    round: 1,
    speed: towerBattleSpeed || 1,
    lastFx: null,
    towerResp: data,
    done: false,
    busy: true,
    opts: { mode: 'tower_replay', backTab: 'tower' },
    tickTimer: null,
    autoTimer: null
  };

  $('view').hidden = true;
  $('battleScreen').hidden = false;
  $('battleTitle').innerHTML = rich(B.title);
  $('battleLog').innerHTML = '';
  $('battleSummary').innerHTML = '';
  logLine(`<b style="color:#fbbf24">${gIcon('locations/tower.webp', 'sm')} Этаж ${data.floor}: ${escHtml(meta.name || '')}</b> · Мощь ${fmt(b.player_power || 0)} vs ${fmt(b.enemy_power || 0)}`);
  renderBattle();
  renderControls();
  window.scrollTo(0, 0);
  B.tickTimer = setTimeout(playNextTowerEvent, B.speed === 2 ? 150 : 280);
}
function playNextTowerEvent() {
  const B = replay;
  if (!B || B.mode !== 'tower_replay' || B.done) return;
  if (B.evIdx >= B.events.length) {
    B.lastFx = null;
    renderBattle();
    B.tickTimer = setTimeout(finishTowerReplay, B.speed === 2 ? 220 : 420);
    return;
  }
  const ev = B.events[B.evIdx++];
  B.round = ev.round || B.round;
  if (B.round !== B.lastRoundLogged) {
    B.lastRoundLogged = B.round;
    logLine(`<b style="color:#64748b">— Раунд ${B.round} —</b>`);
  }
  const tgt = B.byUid[ev.target_uid];
  const atk = B.byUid[ev.attacker_uid];
  if (tgt) tgt.hp = Math.max(0, Number(ev.target_hp));
  if (atk) atk.hp = Math.max(0, Number(ev.attacker_hp));
  if (ev.target_hps) Object.entries(ev.target_hps).forEach(([u, hp]) => { if (B.byUid[u]) B.byUid[u].hp = Math.max(0, Number(hp)); });
  if (ev.ally_hps) Object.entries(ev.ally_hps).forEach(([u, hp]) => { if (B.byUid[u]) B.byUid[u].hp = Math.max(0, Number(hp)); });
  B.lastFx = { attackerUid: ev.attacker_uid, targetUid: ev.target_uid, damage: ev.damage, isCrit: !!ev.is_crit };
  logLine(formatTowerEventHtml(ev));
  renderBattle();
  B.tickTimer = setTimeout(playNextTowerEvent, B.speed === 2 ? 170 : 380);
}
function toggleTowerSpeed() {
  const B = replay;
  if (!B || B.mode !== 'tower_replay' || B.done) return;
  B.speed = B.speed === 2 ? 1 : 2;
  towerBattleSpeed = B.speed;
  renderControls();
}
function skipTowerReplay() {
  const B = replay;
  if (!B || B.mode !== 'tower_replay' || B.done) return;
  clearTimeout(B.tickTimer);
  clearTimeout(B.autoTimer);
  // Apply remaining events instantaneously so final HP matches server state
  while (B.evIdx < B.events.length) {
    const ev = B.events[B.evIdx++];
    B.round = ev.round || B.round;
    const tgt = B.byUid[ev.target_uid];
    const atk = B.byUid[ev.attacker_uid];
    if (tgt) tgt.hp = Math.max(0, Number(ev.target_hp));
    if (atk) atk.hp = Math.max(0, Number(ev.attacker_hp));
  }
  finishTowerReplay();
}
function finishTowerReplay() {
  const B = replay;
  if (!B || B.mode !== 'tower_replay' || B.done) return;
  B.done = true;
  B.busy = false;
  clearTimeout(B.tickTimer);
  clearTimeout(B.autoTimer);
  const resp = B.towerResp;
  replay = null;
  $('battleScreen').hidden = true;
  $('view').hidden = false;
  ui.tab = 'tower';
  render();
  openTowerResultModal(resp);
}
function openTowerResultModal(data) {
  const m = $('towerModal');
  const box = $('towerModalBox');
  if (!m || !box) return;
  const b = data.battle || {};
  const rw = data.rewards || {};
  const st = data.state || towerData || {};
  const meta = data.floor_meta || {};
  const win = !!b.win;
  const canNext = win && Number(st.tower_defeat_tries || 0) > 0;

  const rewardHtml = win ? `
    <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:6px 10px;font-size:.8rem;margin-top:6px">
      <span class="inline-token"><b>+${fmt(rw.gold || 0)}</b> ${gIcon('resources/coins.webp', 'sm')}</span>
      <span class="inline-token"><b>+${fmt(rw.xp || 0)}</b> ${gIcon('battle/xp_rune.webp', 'sm')}</span>
      <span class="inline-token"><b>+${fmt(rw.tower_dust || 0)}</b> ${gIcon('resources/tower_dust.webp', 'sm')}</span>
      <span class="inline-token"><b>+${fmt(rw.rune_shards || 0)}</b> ${gIcon('resources/rune_shards.webp', 'sm')}</span>
      ${rw.gems ? `<span class="inline-token" style="color:#c084fc"><b>+${rw.gems}</b> ${gIcon('resources/mana_crystals.webp', 'sm')}</span>` : ''}
      ${rw.ingots ? `<span class="inline-token" style="color:#fde047"><b>+${rw.ingots}</b> ${gIcon('resources/gold_bars.webp', 'sm')}</span>` : ''}
      ${rw.scrolls ? `<span class="inline-token"><b>+${rw.scrolls}</b> ${gIcon('resources/scroll_exp.webp', 'sm')}</span>` : ''}
    </div>` : `<div class="muted" style="margin-top:4px">Попыток при поражении осталось: <b style="color:#fca5a5">${st.tower_defeat_tries}/${st.tower_defeat_tries_max || 3}</b></div>`;

  const logItems = (b.highlights && b.highlights.length) ? b.highlights : (b.events || []).slice(0, 12);
  const logsHtml = logItems.length
    ? `<div class="tower-log-scroll">${logItems.map(ev => `<div>${formatTowerEventHtml(ev)}</div>`).join('')}</div>`
    : '';

  box.innerHTML = rich(`
    <div class="result ${win ? 'win' : 'lose'}">
      <b style="font-size:.95rem">${win ? gIcon('battle/trophy_victory.webp', 'sm') + ' Победа! Этаж ' + data.floor + ' пройден' : 'Поражение на ' + data.floor + '-м этаже'}</b>
      <div class="muted" style="margin-top:3px">${escHtml(meta.name || '')} · Раундов: ${b.rounds || 1} · Выжило: ${b.allies_left || 0}/${b.allies_total || 1}</div>
      <div class="muted" style="font-size:.72rem;margin-top:2px">Твоя мощь: <b>${fmt(b.player_power || 0)}</b> vs Враги: <b>${fmt(b.enemy_power || 0)}</b></div>
      ${rewardHtml}
    </div>
    ${logsHtml}
    <div style="display:flex;gap:8px;margin-top:8px">
      ${canNext ? `<button type="button" class="btn btn-patrol-start" style="flex:1;margin:0" onclick="closeTowerModal();fightTower()">Следующий этаж (${data.floor + 1})</button>` : ''}
      <button type="button" class="btn tower-modal-close" style="flex:1;margin:0" onclick="closeTowerModal()">Закрыть</button>
    </div>
  `);
  m.hidden = false;
}
function renderTower() {
  if (!towerData && authToken) fetchTower(true);
  const headHtml = `
    <div class="screen-head">
      <b class="inline-token">${gIcon('locations/tower.webp', 'md')} Башня Испытаний</b>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="go('citadel')">← Назад</button>
    </div>`;
  if (!towerData) {
    return `${headHtml}<div class="panel muted">Загрузка Башни Испытаний…</div>`;
  }

  const t = towerData;
  const maxFl = Number(t.tower_max_floor || 0);
  const nextBossFl = (Math.floor(maxFl / 5) + 1) * 5;
  const bossProg = maxFl % 5;
  const tries = Number(t.tower_defeat_tries || 0);
  const triesMax = Number(t.tower_defeat_tries_max || 3);
  const resBar = `
    <div class="tower-res-bar">
      <div class="tower-res-pill">
        ${gIcon('resources/tower_dust.webp', 'md')}
        <div style="min-width:0"><b>${fmt(t.tower_dust || 0)}</b><small>Пыль испытаний</small></div>
      </div>
      <div class="tower-res-pill">
        ${gIcon('resources/rune_shards.webp', 'md')}
        <div style="min-width:0"><b>${fmt(t.rune_shards || 0)}</b><small>Рунные осколки</small></div>
      </div>
    </div>`;

  const subTabsHtml = `
    <div class="sub-tabs">
      <button type="button" class="sub-tab ${towerSubTab === 'climb' ? 'active' : ''}" onclick="setTowerSub('climb')">${gIcon('battle/attack_swords.webp', 'sm')} Восхождение</button>
      <button type="button" class="sub-tab ${towerSubTab === 'leaderboard' ? 'active' : ''}" onclick="setTowerSub('leaderboard')">${gIcon('battle/champion_cup.webp', 'sm')} Рейтинг</button>
    </div>`;

  if (towerSubTab === 'leaderboard') {
    if (!towerBoard && authToken) fetchTowerLeaderboard(true);
    const entries = (towerBoard && towerBoard.entries) || [];
    const lbHtml = entries.length ? entries.map(e => {
      const topCls = e.rank === 1 ? 'top1' : (e.rank === 2 ? 'top2' : (e.rank === 3 ? 'top3' : ''));
      return `
        <div class="tower-lb-row ${topCls} ${e.is_me ? 'me' : ''}" data-user-id="${e.user_id}">
          <div class="tower-lb-rank">#${e.rank}</div>
          <div class="tower-lb-name">${escHtml(e.username)}<span class="tower-lb-sub">Ур. ${e.lord_level}</span></div>
          <div class="tower-lb-fl">Эт. ${e.tower_max_floor}</div>
          <div class="tower-lb-pow">${fmt(e.total_power)}</div>
        </div>`;
    }).join('') : `<div class="muted" style="text-align:center;padding:14px 4px">Пока никто не покорил 1-й этаж Башни. Стань первым!</div>`;

    return `
      ${headHtml}
      ${resBar}
      ${subTabsHtml}
      <div class="panel">
        <div class="b-head">
          <b>Топ-20 покорителей Башни</b>
          <span class="muted">Этаж / Мощь</span>
        </div>
        <div class="tower-lb-list">${lbHtml}</div>
      </div>`;
  }

  // Climb tab
  const sw = t.sweep_rewards || { gold: 0, tower_dust: 0, rune_shards: 0 };
  const freeAvail = maxFl >= 1 && !t.tower_free_sweep_used;
  const paidAvail = maxFl >= 1 && !!t.tower_free_sweep_used && Number(t.paid_sweeps_left || 0) > 0;
  const paidCost = Number(t.next_paid_sweep_cost || 20);
  let sweepBtnHtml = '';
  if (maxFl < 1) {
    sweepBtnHtml = `<button type="button" class="btn btn-sm btn-ghost" style="margin:0" disabled>Пройдите 1-й этаж для Блица</button>`;
  } else if (freeAvail) {
    sweepBtnHtml = `<button type="button" class="btn btn-gold btn-sm" style="margin:0" ${towerBusy ? 'disabled' : ''} onclick="sweepTower(false)"><span class="inline-token">${gIcon('battle/speed_x2.webp', 'sm')} Бесплатный Блиц Башни</span></button>`;
  } else if (paidAvail) {
    const canGems = Number(state.gems || 0) >= paidCost;
    sweepBtnHtml = `<button type="button" class="btn btn-sm" style="margin:0" ${!towerBusy && canGems ? '' : 'disabled'} onclick="sweepTower(true)"><span class="inline-token">${gIcon('battle/speed_x2.webp', 'sm')} Блиц за ${paidCost} ${gIcon('resources/mana_crystals.webp', 'sm')} (ост. ${t.paid_sweeps_left}/${t.tower_paid_sweeps_max || 2})</span></button>`;
  } else {
    sweepBtnHtml = `<button type="button" class="btn btn-sm btn-ghost" style="margin:0" disabled>Лимит Блица исчерпан (сброс 04:00 UTC)</button>`;
  }

  const sweepLootPreview = maxFl >= 1 ? `
    <div style="display:flex;flex-wrap:wrap;gap:5px 9px;font-size:.76rem;margin:5px 0 7px">
      <span class="inline-token"><b>+${fmt(sw.gold)}</b> ${gIcon('resources/coins.webp', 'sm')}</span>
      <span class="inline-token"><b>+${fmt(sw.tower_dust)}</b> ${gIcon('resources/tower_dust.webp', 'sm')}</span>
      <span class="inline-token"><b>+${fmt(sw.rune_shards)}</b> ${gIcon('resources/rune_shards.webp', 'sm')}</span>
    </div>` : `<div class="muted" style="font-size:.71rem;margin:4px 0 6px">Ежедневный сбор наград с пройденных этажей откроется после 1-го этажа.</div>`;

  const floors = t.preview_floors || [];
  const curFloorObj = floors.find(f => f.is_current) || floors[0] || null;
  const floorsHtml = `<div class="tower-floor-list">${floors.map(fl => {
    const isCur = !!fl.is_current;
    const rw = fl.rewards || {};
    return `
      <div class="tower-floor-row ${isCur ? 'current' : ''} ${fl.is_boss ? 'boss' : ''}">
        <div style="min-width:0;flex:1">
          <div style="font-size:.8rem;font-weight:800;color:${isCur ? '#f8fafc' : '#cbd5e1'}">
            Этаж ${fl.floor}${fl.is_boss ? '<span class="tower-boss-badge">БОСС</span>' : ''}
            <span class="muted" style="font-weight:500;font-size:.7rem"> · ${escHtml(fl.name)}</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:4px 8px;font-size:.69rem;margin-top:3px">
            <span class="inline-token">${gIcon('resources/coins.webp', 'sm')} ${fmt(rw.gold || 0)}</span>
            <span class="inline-token">${gIcon('resources/tower_dust.webp', 'sm')} ${rw.tower_dust || 0}</span>
            <span class="inline-token">${gIcon('resources/rune_shards.webp', 'sm')} ${rw.rune_shards || 0}</span>
            ${rw.gems ? `<span class="inline-token" style="color:#c084fc">${gIcon('resources/mana_crystals.webp', 'sm')} ${rw.gems}</span>` : ''}
            ${rw.ingots ? `<span class="inline-token" style="color:#fde047">${gIcon('resources/gold_bars.webp', 'sm')} ${rw.ingots}</span>` : ''}
            ${rw.scrolls ? `<span class="inline-token">${gIcon('resources/scroll_exp.webp', 'sm')} ${rw.scrolls}</span>` : ''}
          </div>
        </div>
        <div style="text-align:right;flex-shrink:0">
          <div style="font-size:.73rem;font-weight:800;color:${Number(t.player_power || 0) >= Number(fl.power || 0) ? '#86efac' : '#fca5a5'}">${fmt(fl.power || 0)}</div>
          <div style="font-size:.63rem;color:var(--muted)">${elIcon(fl.element, 'sm')} ${escHtml(fl.element_name || '')}</div>
        </div>
      </div>`;
  }).join('')}</div>`;

  const canFight = tries > 0 && !towerBusy;
  const fightBtnHtml = `
    <button type="button" class="btn btn-patrol-start" ${canFight ? '' : 'disabled'} onclick="fightTower()">
      <span class="inline-token">${gIcon('battle/attack_swords.webp', 'sm')} ${tries > 0 ? `В бой — Этаж ${curFloorObj ? curFloorObj.floor : maxFl + 1}` : 'Попытки на сегодня исчерпаны (0/3)'}</span>
    </button>`;

  return `
    ${headHtml}
    ${resBar}
    ${subTabsHtml}
    <div class="panel">
      <div class="b-head">
        <b>Рекорд: Этаж ${maxFl}</b>
        <span class="pill ${tries > 0 ? 'p-blue' : ''}">Попытки: <b>${tries} / ${triesMax}</b></span>
      </div>
      ${bar(bossProg, 5, 'gold')}
      <div class="muted" style="font-size:.71rem;margin-top:5px">
        Мощь: <b style="color:#f8fafc">${fmt(t.player_power || (lordPower() + squadPower()))}</b> · След. босс: <b>Эт. ${nextBossFl}</b> · Победа попытку не тратит
      </div>
      <div class="tower-sweep-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
          <b class="inline-token" style="font-size:.8rem">${gIcon('battle/speed_x2.webp', 'sm')} Блиц Башни</b>
          <span class="muted" style="font-size:.68rem">Сброс 04:00 UTC</span>
        </div>
        ${sweepLootPreview}
        ${sweepBtnHtml}
      </div>
    </div>
    <div class="panel">
      <div class="b-head">
        <b>Путь восхождения</b>
        <span class="muted">Ближайшие этажи</span>
      </div>
      ${floorsHtml}
      ${fightBtnHtml}
    </div>`;
}
async function fightTower() {
  if (!authToken || towerBusy) return;
  towerBusy = true;
  render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/tower/fight', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + authToken }
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось начать бой в Башне', 'tw_err');
    towerData = data.state;
    if (typeof data.gold === 'number') state.gold = data.gold;
    if (typeof data.gems === 'number') state.gems = data.gems;
    if (typeof data.ingots === 'number') state.ingots = data.ingots;
    if (typeof data.scrolls === 'number') state.scrolls = data.scrolls;
    if (typeof data.keys === 'number') state.keys = data.keys;
    if (typeof data.rift_stones === 'number') state.rift_stones = data.rift_stones;
    if (data.player && typeof data.player.level === 'number') {
      state.player.level = data.player.level;
      state.player.xp = data.player.xp;
    }
    if (typeof data._rev === 'number') state._rev = data._rev;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    towerBoard = null;
    if (data.battle && Array.isArray(data.battle.allies) && Array.isArray(data.battle.enemies) && Array.isArray(data.battle.events)) {
      startTowerReplay(data);
    } else {
      openTowerResultModal(data);
    }
  } catch (e) { toast('Ошибка связи с сервером', 'tw_net'); }
  finally { towerBusy = false; if (!replay) render(); }
}
async function sweepTower(paid) {
  if (!authToken || towerBusy) return;
  towerBusy = true;
  render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/tower/sweep', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ paid: !!paid })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось выполнить Блиц Башни', 'tw_sw_err');
    towerData = data.state;
    if (typeof data.gold === 'number') state.gold = data.gold;
    if (typeof data.gems === 'number') state.gems = data.gems;
    if (typeof data._rev === 'number') state._rev = data._rev;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    const rw = data.rewards || {};
    toast(`${gIcon('locations/tower.webp', 'sm')} Блиц Башни: +${fmt(rw.gold || 0)} ${gIcon('resources/coins.webp', 'sm')}, +${rw.tower_dust || 0} ${gIcon('resources/tower_dust.webp', 'sm')}, +${rw.rune_shards || 0} ${gIcon('resources/rune_shards.webp', 'sm')}`, 'tw_sw_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'tw_net'); }
  finally { towerBusy = false; render(); }
}

/* ============ СИСТЕМА РУН (#hero / Руны) ============ */
function runeStoneSvg(runeType, color, lg) {
  const c = color || '#94a3b8';
  const glyphs = {
    fury:          '<path d="M16 5 L22 14 L18 14 L21 26 L11 16 L15 16 Z" fill="' + c + '"/>',
    titan:         '<path d="M16 5 L24 10 L24 20 L16 27 L8 20 L8 10 Z M16 10 L16 22 M11 14 L21 14" stroke="' + c + '" stroke-width="2.2" fill="none" stroke-linejoin="round"/>',
    bastion:       '<path d="M16 5 L24 9 V17 C24 22 20 25 16 27 C12 25 8 22 8 17 V9 Z" stroke="' + c + '" stroke-width="2.2" fill="' + c + '22"/><path d="M16 10 V22" stroke="' + c + '" stroke-width="2"/>',
    falcon:        '<circle cx="16" cy="16" r="8" stroke="' + c + '" stroke-width="2" fill="none"/><circle cx="16" cy="16" r="2.8" fill="' + c + '"/><path d="M16 5 V9 M16 23 V27 M5 16 H9 M23 16 H27" stroke="' + c + '" stroke-width="2"/>',
    might:         '<path d="M16 4 L25 16 L16 28 L7 16 Z" stroke="' + c + '" stroke-width="2" fill="' + c + '24"/><path d="M16 9 L20 16 L16 23 L12 16 Z" fill="' + c + '"/>',
    guardian:      '<path d="M9 8 H23 V18 L16 26 L9 18 Z" stroke="' + c + '" stroke-width="2" fill="' + c + '22"/><path d="M12 14 H20 M16 10 V20" stroke="' + c + '" stroke-width="2"/>',
    execute:       '<path d="M9 7 L23 25 M23 7 L9 25" stroke="' + c + '" stroke-width="2.3" stroke-linecap="round"/><path d="M16 5 L20 12 L16 15 L12 12 Z" fill="' + c + '"/>',
    double_strike: '<path d="M10 7 L16 15 L12 15 L17 25 M17 7 L23 15 L19 15 L24 25" stroke="' + c + '" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>',
    evasion:       '<path d="M7 18 C11 10 21 10 25 18 C21 15 11 15 7 18 Z" fill="' + c + '33" stroke="' + c + '" stroke-width="2"/><path d="M9 22 C13 18 19 18 23 22" stroke="' + c + '" stroke-width="1.8" fill="none"/>',
    regen:         '<path d="M16 6 C16 6 23 14 23 19 C23 23 20 26 16 26 C12 26 9 23 9 19 C9 14 16 6 16 6 Z" fill="' + c + '28" stroke="' + c + '" stroke-width="2"/><path d="M16 14 V22 M12 18 H20" stroke="' + c + '" stroke-width="2"/>'
  };
  return `<svg class="rune-svg ${lg ? 'lg' : ''}" viewBox="0 0 32 32" data-rune-type="${escHtml(runeType || 'fury')}" aria-hidden="true">
    <polygon points="16,2 28,9 28,23 16,30 4,23 4,9" fill="#0d1320" stroke="${c}" stroke-width="1.6"/>
    ${glyphs[runeType] || glyphs.fury}
  </svg>`;
}
function fmtRuneStatsShort(st) {
  if (!st) return '';
  return [
    st.hp ? renderStatIcon('hp', `+${fmt(st.hp)}`, { title: 'HP' }) : '',
    st.atk ? renderStatIcon('atk', `+${fmt(st.atk)}`, { title: 'Атака' }) : '',
    st.armor ? renderStatIcon('armor', `+${st.armor}`, { title: 'Броня' }) : '',
    st.crit_pct ? renderStatIcon('crit', `+${Number(st.crit_pct).toFixed(1)}%`, { title: 'Крит' }) : '',
    st.execute_pct ? renderStatIcon('execute', `+${Number(st.execute_pct).toFixed(1)}%`, { color: '#fb7185', title: 'Казнь' }) : '',
    st.double_strike_pct ? renderStatIcon('double_strike', `+${Number(st.double_strike_pct).toFixed(1)}%`, { color: '#fde047', title: 'Двойной удар' }) : '',
    st.evasion_pct ? renderStatIcon('evasion', `+${Number(st.evasion_pct).toFixed(1)}%`, { color: '#38bdf8', title: 'Уклонение' }) : '',
    st.regen_pct ? renderStatIcon('regen', `+${Number(st.regen_pct).toFixed(1)}%`, { color: '#4ade80', title: 'Регенерация' }) : ''
  ].filter(Boolean).join(' · ');
}
function fmtRuneStatsRich(st) {
  if (!st) return '<span class="muted">Нет бонусов</span>';
  const parts = [
    st.hp ? renderStatIcon('hp', `<b>+${fmt(st.hp)}</b>`, { title: 'HP' }) : '',
    st.atk ? renderStatIcon('atk', `<b>+${fmt(st.atk)}</b>`, { title: 'Атака' }) : '',
    st.armor ? renderStatIcon('armor', `<b>+${st.armor}</b>`, { title: 'Броня' }) : '',
    st.crit_pct ? renderStatIcon('crit', `<b>+${Number(st.crit_pct).toFixed(1)}%</b>`, { title: 'Крит' }) : '',
    st.execute_pct ? renderStatIcon('execute', `<b>+${Number(st.execute_pct).toFixed(1)}%</b>`, { color: '#fb7185', title: 'Казнь' }) : '',
    st.double_strike_pct ? renderStatIcon('double_strike', `<b>+${Number(st.double_strike_pct).toFixed(1)}%</b>`, { color: '#fde047', title: 'Двойной удар' }) : '',
    st.evasion_pct ? renderStatIcon('evasion', `<b>+${Number(st.evasion_pct).toFixed(1)}%</b>`, { color: '#38bdf8', title: 'Уклонение' }) : '',
    st.regen_pct ? renderStatIcon('regen', `<b>+${Number(st.regen_pct).toFixed(1)}%</b>`, { color: '#4ade80', title: 'Регенерация' }) : ''
  ].filter(Boolean);
  return parts.length ? parts.join(' ') : '<span class="muted">Нет бонусов</span>';
}
// ===== ЗНАМЁНА, МАУНТЫ И ПИТОМЦЫ (#hero/banners, #hero/mounts, #hero/pets) =====
async function fetchCompanions(forceRender = false) {
  if (!authToken) return;
  try {
    const res = await fetch('/api/companions/state', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      const had = !!companionsData;
      companionsData = await res.json();
      if (forceRender || !had) render();
    }
  } catch (e) { }
}
function renderHeroCompanionPage(kind) {
  if (!companionsData && authToken) fetchCompanions(true);
  const meta = {
    banner: { title: 'Знамёна Лорда', sub: 'Армейские стяги: +% HP, Атака, Броня и урон по боссам', ico: 'battle/war_banner.webp' },
    mount:  { title: 'Маунты',        sub: 'Добыча в Походе/Охоте + коллекционный пассив от всех открытых', ico: 'companions/mount_stag.webp' },
    pet:    { title: 'Питомцы',       sub: 'Активный помощник: применяет боевой навык каждые 3 раунда', ico: 'companions/pet_wisp.webp' }
  }[kind];
  if (!companionsData) {
    return `<div class="screen-head"><b>${meta.title}</b><button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="setHeroSub('equip')">← Герой</button></div><div class="panel muted">Загрузка коллекции…</div>`;
  }
  const list = (companionsData.collections && companionsData.collections[kind]) || [];
  const tot = companionsData.totals || {};

  const summaryHtml = kind === 'banner'
    ? `<div class="panel" style="padding:8px 10px;margin-bottom:8px;font-size:.72rem">
         <b>Активный бафф знамени:</b> +${tot.hp_pct || 0}% HP · +${tot.atk_pct || 0}% АТК · +${tot.armor_pct || 0}% Бр.${tot.boss_dmg_pct ? ` · <span style="color:#fde047">+${tot.boss_dmg_pct}% по боссам</span>` : ''}
       </div>`
    : (kind === 'mount'
      ? `<div class="panel" style="padding:8px 10px;margin-bottom:8px;font-size:.72rem">
           <b>Активный бонус добычи:</b> <span style="color:#4ade80">+${tot.loot_pct || 0}% золота и опыта</span> · Открыто маунтов: <b>${list.filter(x => x.owned).length}/${list.length}</b>
         </div>`
      : `<div class="panel" style="padding:8px 10px;margin-bottom:8px;font-size:.72rem">
           <b>Активный питомец:</b> ${tot.active_pet_skill ? `<b style="color:#c084fc">${escHtml(tot.active_pet_skill.pet_name)}</b> — ${escHtml(tot.active_pet_skill.skill_name)} (каждые 3 раунда)` : 'Не выбран'}
         </div>`);

  const cardsHtml = list.map(it => {
    const starsTxt = '★'.repeat(it.stars || 1);
    let descHtml = '';
    if (kind === 'banner') {
      const s = it.stats || {};
      descHtml = `<div style="font-size:.7rem;color:#e2e8f0">+${s.hp_pct}% HP · +${s.atk_pct}% АТК · +${s.armor_pct}% Бр.${s.boss_dmg_pct ? ` · <span style="color:#fde047">+${s.boss_dmg_pct}% боссам</span>` : ''}</div>`;
    } else if (kind === 'mount') {
      const s = it.stats || {}, ps = it.passive || {};
      descHtml = `
        <div style="font-size:.7rem;color:#4ade80">Актив: +${s.loot_pct}% зол./XP · +${fmt(s.hp)} HP · +${fmt(s.atk)} АТК${s.armor ? ` · +${s.armor} Бр.` : ''}</div>
        <div style="font-size:.65rem;color:#94a3b8">Пассив коллекции: +${fmt(ps.hp)} HP · +${fmt(ps.atk)} АТК${ps.armor ? ` · +${ps.armor} Бр.` : ''}</div>`;
    } else {
      const s = it.stats || {}, sk = it.skill || {};
      const skParts = [];
      if (sk.dmg_pct > 0) skParts.push(`${sk.aoe_dmg ? 'AoE-удар всем' : 'удар'} ${sk.dmg_pct}% АТК${sk.armor_pen_pct ? ` (игнор ${sk.armor_pen_pct}% бр.)` : ''}`);
      if (sk.heal_pct > 0) skParts.push(`${sk.aoe_heal ? 'AoE-лечение отряда' : 'лечение раненого'} ${sk.heal_pct}% HP`);
      descHtml = `
        <div style="font-size:.7rem;color:#e2e8f0">+${fmt(s.hp)} HP · +${fmt(s.atk)} АТК${s.armor ? ` · +${s.armor} Бр.` : ''}</div>
        <div style="font-size:.66rem;color:#c084fc">Навык (раз в 3 раунда) — <b>${escHtml(sk.name)}</b>: ${skParts.join(' + ')}</div>`;
    }

    let actsHtml = '';
    if (!it.owned) {
      const uc = it.unlock_cost || { gold: 0, ingots: 0 };
      const canUnl = !companionBusy && state.gold >= uc.gold && state.ingots >= uc.ingots;
      const cStr = [uc.gold ? `${fmt(uc.gold)} 🪙` : '', uc.ingots ? `${fmt(uc.ingots)} 🟨` : ''].filter(Boolean).join(' + ');
      actsHtml = `<button type="button" class="btn btn-gold btn-sm" style="margin:0;width:100%" ${canUnl ? '' : 'disabled'} onclick="unlockCompanion('${kind}','${it.item_key}')">Открыть (${cStr})</button>`;
    } else {
      const up = it.upgrade_cost || { gold: 0, ingots: 0 };
      const isMax = it.level >= it.max_level;
      const canUp = !isMax && !companionBusy && state.gold >= up.gold && state.ingots >= up.ingots;
      const uStr = [up.gold ? `${fmt(up.gold)} 🪙` : '', up.ingots ? `${fmt(up.ingots)} 🟨` : ''].filter(Boolean).join(' + ');
      actsHtml = `
        <div class="comp-acts">
          ${it.equipped
            ? `<button type="button" class="btn btn-ghost btn-sm" disabled>Надет ✓</button>`
            : `<button type="button" class="btn btn-patrol-start btn-sm" ${companionBusy ? 'disabled' : ''} onclick="equipCompanion('${kind}','${it.item_key}')">Надеть</button>`}
          ${isMax
            ? `<button type="button" class="btn btn-ghost btn-sm" disabled>Макс. Ур.${it.max_level}</button>`
            : `<button type="button" class="btn btn-gold btn-sm" ${canUp ? '' : 'disabled'} onclick="upgradeCompanion('${kind}','${it.item_key}')">Улучшить (${uStr})</button>`}
        </div>`;
    }

    return `
      <div class="comp-card" style="border-color:${it.equipped ? '#10b981' : (it.owned ? it.rarity_color + '99' : 'var(--border)')}">
        <div class="comp-head">
          <div class="comp-ico" style="border-color:${it.rarity_color}">${gIcon(it.icon, 'md')}</div>
          <div style="flex:1;min-width:0">
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              <b style="font-size:.82rem;color:${it.rarity_color}">${escHtml(it.name)}</b>
              <span class="b-lvl" style="font-size:.58rem;padding:0 5px">${it.rarity_name}</span>
            </div>
            <div class="muted" style="font-size:.66rem">${it.owned ? `Ур. ${it.level}/${it.max_level} · <span style="color:#fde047">${starsTxt}</span>${it.equipped ? ' · <b style="color:#4ade80">Надет</b>' : ' · Открыт'}` : 'Закрыт'}</div>
          </div>
        </div>
        ${descHtml}
        ${actsHtml}
      </div>`;
  }).join('');

  return `
    <div class="screen-head" style="margin-bottom:6px">
      <b style="display:inline-flex;align-items:center;gap:6px">${gIcon(meta.ico, 'md')} ${meta.title}</b>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="setHeroSub('equip')">← Герой</button>
    </div>
    <div class="muted" style="font-size:.68rem;margin-bottom:8px">${meta.sub}</div>
    <div class="local-res-bar">${pill('🪙', state.gold, 'Золото')}${pill('🟨', state.ingots, 'Золотые слитки', 'ingot-pill')}</div>
    ${summaryHtml}
    ${cardsHtml}`;
}
async function unlockCompanion(kind, itemKey) {
  if (!authToken || companionBusy) return;
  companionBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/companions/unlock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ kind, item_key: itemKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось открыть', 'cp_err');
    companionsData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.gold === 'number') state.gold = data.gold;
    if (typeof data.ingots === 'number') state.ingots = data.ingots;
    if (typeof data._rev === 'number') state._rev = data._rev;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast('Открыто! Теперь можно надеть.', 'cp_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'cp_net'); }
  finally { companionBusy = false; render(); }
}
async function equipCompanion(kind, itemKey) {
  if (!authToken || companionBusy) return;
  companionBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/companions/equip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ kind, item_key: itemKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось надеть', 'cp_err');
    companionsData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    toast('Экипировано!', 'cp_eq_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'cp_net'); }
  finally { companionBusy = false; render(); }
}
async function upgradeCompanion(kind, itemKey) {
  if (!authToken || companionBusy) return;
  companionBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/companions/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ kind, item_key: itemKey })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось улучшить', 'cp_err');
    companionsData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.gold === 'number') state.gold = data.gold;
    if (typeof data.ingots === 'number') state.ingots = data.ingots;
    if (typeof data._rev === 'number') state._rev = data._rev;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(`Улучшено до Ур.${data.level}!`, 'cp_up_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'cp_net'); }
  finally { companionBusy = false; render(); }
}

// ===== ЗАЧАРОВАНИЕ 14 СЛОТОВ (Кузница -> Зачарование -> #city/forge/enchant/<slot_key>) =====
async function fetchEnchants(forceRender = false) {
  if (!authToken) return;
  try {
    const res = await fetch('/api/enchants/state', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      const had = !!enchantsData;
      enchantsData = await res.json();
      if (forceRender || !had) render();
    }
  } catch (e) { }
}
function openEnchantSlotPage(slotKey) {
  openEnchantSlot = slotKey;
  ui.tab = 'city';
  ui.citySub = 'forge';
  ui.forgeTab = 'enchant';
  render();
  window.scrollTo(0, 0);
}
function closeEnchantSlotPage() {
  openEnchantSlot = null;
  render();
  window.scrollTo(0, 0);
}
function renderForgeEnchants() {
  if (!enchantsData && authToken) fetchEnchants(true);
  if (!enchantsData) {
    return `<div class="panel muted">Загрузка зачарования слотов…</div>`;
  }
  const ed = enchantsData;
  const tot = ed.totals || { hp: 0, atk: 0, armor: 0 };
  const ingots = Number(state.ingots || 0);
  const slots = ed.slots || [];

  const cardsHtml = slots.map(s => {
    const isMax = Number(s.tier) >= 10;
    const stTxt = s.tier > 0
      ? `${renderStatIcon('hp', '+' + fmt(s.stats.hp))} · ${renderStatIcon('atk', '+' + fmt(s.stats.atk))} · ${renderStatIcon('armor', '+' + fmt(s.stats.armor))}`
      : 'Нет бонусов (выберите ранг)';
    return `
      <div class="ench-card tier-${s.tier}" style="border-color:${s.tier > 0 ? s.rank_color + 'aa' : 'var(--border)'}">
        <div class="ench-card-head">
          <img src="/static/assets/icons/equipment/${s.slot_key}.webp?v=9" alt="${s.label}">
          <div style="min-width:0;flex:1">
            <b style="display:block;font-size:.75rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${s.label}</b>
            <small style="display:block;font-size:.66rem;font-weight:700;color:${s.rank_color}">${s.rank_name}</small>
          </div>
        </div>
        <div class="ench-card-stats">${stTxt}</div>
        ${isMax
          ? `<span class="b-lvl max" style="text-align:center;width:100%">Макс. ранг</span>`
          : `<button type="button" class="btn btn-sm" style="margin:0;width:100%" onclick="openEnchantSlotPage('${s.slot_key}')">${s.tier > 0 ? 'Улучшить' : 'Выбрать'}</button>`}
      </div>`;
  }).join('');

  return `
    <div class="tower-res-bar">
      <div class="tower-res-pill">
        ${gIcon('resources/gold_bars.webp', 'md')}
        <div style="min-width:0"><b>${fmt(ingots)}</b><small>Золотые слитки</small></div>
      </div>
      <div class="tower-res-pill">
        ${gIcon('battle/power_lightning.webp', 'md')}
        <div style="min-width:0"><b>+${fmt(ed.power_bonus || 0)}</b><small>Сила от чар</small></div>
      </div>
    </div>

    <div class="panel" style="padding:8px 10px;margin-bottom:8px">
      <div class="b-head" style="margin-bottom:3px">
        <b style="font-size:.79rem">Суммарный бонус чар</b>
        <span class="muted" style="font-size:.66rem">Сохраняется при смене вещи</span>
      </div>
      <div style="font-size:.73rem;display:flex;flex-wrap:wrap;gap:5px 10px">
        ${renderStatIcon('hp', `<b>+${fmt(tot.hp)}</b>`, { title: 'HP' })}
        ${renderStatIcon('atk', `<b>+${fmt(tot.atk)}</b>`, { title: 'Атака' })}
        ${renderStatIcon('armor', `<b>+${fmt(tot.armor)}</b>`, { title: 'Броня' })}
      </div>
    </div>

    <div class="ench-grid">${cardsHtml}</div>`;
}
function renderEnchantSlotPage(slotKey) {
  if (!enchantsData && authToken) fetchEnchants(true);
  if (!enchantsData) {
    return `<div class="screen-head"><b>Зачарование</b><button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="closeEnchantSlotPage()">← Зачарование</button></div><div class="panel muted">Загрузка…</div>`;
  }
  const slot = (enchantsData.slots || []).find(s => s.slot_key === slotKey);
  if (!slot) {
    openEnchantSlot = null;
    return renderForgeEnchants();
  }
  const ranks = enchantsData.ranks || [];
  const curTier = Number(slot.tier || 0);
  const curTotalCost = Number(slot.current_total_cost || 0);
  const curPow = Number(slot.power || 0);
  const ingots = Number(state.ingots || 0);
  const critPct = Number(enchantsData.crit_chance_pct || 12);

  const cardsHtml = ranks.map(r => {
    const isPassed = r.tier < curTier;
    const isCurrent = r.tier === curTier;
    const isFixed10 = r.tier === 10 || !!r.fixed_cost;
    const locked10 = r.tier === 10 && curTier < 9;
    const cost = isFixed10 ? Number(r.total_cost) : Math.max(0, Number(r.total_cost) - curTotalCost);
    const deltaPow = Math.max(0, Number(r.power || 0) - curPow);
    const canBuy = !isPassed && !isCurrent && !locked10 && ingots >= cost && !enchantBusy;
    const cardCls = `ench-rank-card tier-${r.tier}${isCurrent ? ' current' : ''}${isPassed ? ' passed' : ''}`;
    let btnHtml = '';
    if (isCurrent) {
      btnHtml = `<span class="b-lvl" style="border-color:${r.color};color:${r.color};text-align:center;width:100%">Текущий</span>`;
    } else if (isPassed) {
      btnHtml = `<span class="b-lvl max" style="text-align:center;width:100%">Пройдено</span>`;
    } else if (locked10) {
      btnHtml = `<button type="button" class="btn btn-ghost btn-sm" style="margin:0;width:100%;padding:5px 4px;font-size:.63rem" disabled>Нужен ранг Небесная (9)</button>`;
    } else {
      const strikeHtml = (!isFixed10 && curTier > 0) ? `<span class="ench-strike">${fmt(r.total_cost)}</span>` : '';
      btnHtml = `
        <button type="button" class="btn btn-gold btn-sm" style="margin:0;width:100%;padding:5px 4px;font-size:.7rem" ${canBuy ? '' : 'disabled'} onclick="upgradeSlotEnchant('${slot.slot_key}', ${r.tier})">
          <span class="inline-token">Купить · ${strikeHtml}${fmt(cost)} ${gIcon('resources/gold_bars.webp', 'sm')}</span>
        </button>`;
    }
    return `
      <div class="${cardCls}" style="border-color:${r.color}88">
        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:4px">
            <b style="font-size:.74rem;color:${r.color};white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${r.tier}. ${r.name}</b>
          </div>
          ${(!isPassed && !isCurrent && deltaPow > 0) ? `<div style="font-size:.61rem;color:#4ade80;font-weight:700">+${fmt(deltaPow)} Силы</div>` : ''}
          <div style="font-size:.63rem;color:#cbd5e1;margin-top:2px;display:flex;flex-wrap:wrap;gap:2px 5px">${renderStatIcon('hp', '+' + fmt(r.hp))} ${renderStatIcon('atk', '+' + fmt(r.atk))} ${renderStatIcon('armor', '+' + fmt(r.armor))}</div>
        </div>
        ${btnHtml}
      </div>`;
  }).join('');

  const curBonusTxt = curTier > 0
    ? `${renderStatIcon('hp', '+' + fmt(slot.stats.hp))} · ${renderStatIcon('atk', '+' + fmt(slot.stats.atk))} · ${renderStatIcon('armor', '+' + fmt(slot.stats.armor))}`
    : 'Слот ещё не зачарован';

  return `
    <div class="screen-head" style="margin-bottom:8px">
      <b style="font-size:.9rem">${slot.label} · Зачарование</b>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="closeEnchantSlotPage()">← Зачарование</button>
    </div>

    <div class="panel" style="display:flex;align-items:center;gap:9px;padding:9px 10px;margin-bottom:8px;border-color:${slot.rank_color}88">
      <div class="equip-slot" style="width:44px;height:44px;border-color:${slot.rank_color};cursor:default;flex-shrink:0">
        <img class="equip-slot-img" src="/static/assets/icons/equipment/${slot.slot_key}.webp?v=9" alt="${slot.label}">
      </div>
      <div style="flex:1;min-width:0">
        <div style="font-size:.78rem;font-weight:800;color:${slot.rank_color}">${slot.rank_name}</div>
        <div class="muted" style="font-size:.67rem">${curBonusTxt}</div>
      </div>
      <div style="text-align:right;flex-shrink:0">
        <div class="inline-token" style="font-size:.78rem;font-weight:800;color:#fde047">${fmt(ingots)} ${gIcon('resources/gold_bars.webp', 'sm')}</div>
        <div style="font-size:.6rem;color:#fde047">Крит +1: ${critPct}%</div>
      </div>
    </div>

    <div class="ench-rank-list">${cardsHtml}</div>
    <div class="muted" style="font-size:.64rem;margin-top:4px;text-align:center">Цена накопительная: ранее потраченное вычитается. Зачарование сохраняется при смене вещи.</div>`;
}
async function upgradeSlotEnchant(slotKey, targetTier) {
  if (!authToken || enchantBusy) return;
  enchantBusy = true;
  render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/enchants/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ slot_key: slotKey, target_tier: targetTier })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось зачаровать слот', 'ench_err');
    enchantsData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.ingots === 'number') state.ingots = data.ingots;
    if (typeof data._rev === 'number') state._rev = data._rev;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    const rankObj = (enchantsData.ranks || []).find(r => r.tier === data.upgraded_to);
    const rName = rankObj ? rankObj.name : `Ранг ${data.upgraded_to}`;
    if (data.is_crit) {
      toast(`${gIcon('battle/crit_spark.webp', 'sm')} Крит! Получен бонусный ранг → ${rName} (+${fmt(data.delta_power || 0)} Силы)`, 'ench_crit', 1);
      const tEl = document.querySelector('#toasts .toast:last-child');
      if (tEl) tEl.classList.add('ench-crit-toast');
    } else {
      toast(`Зачарование: ${rName} (+${fmt(data.delta_power || 0)} Силы)`, 'ench_ok', 1);
    }
  } catch (e) { toast('Ошибка связи с сервером', 'ench_net'); }
  finally {
    enchantBusy = false;
    render();
  }
}

// ===== РУНЫ (Кузница -> Руны) =====
async function fetchRunes(forceRender = false) {
  if (!authToken) return;
  try {
    const res = await fetch('/api/runes/state', { headers: { 'Authorization': 'Bearer ' + authToken } });
    if (res.ok) {
      const had = !!runesData;
      runesData = await res.json();
      if (towerData && typeof runesData.rune_shards === 'number') towerData.rune_shards = runesData.rune_shards;
      if (forceRender || !had || ui.tab === 'hero') render();
    }
  } catch (e) { }
}
function closeRuneModal() {
  openRuneModalId = null;
  const m = $('runeModal');
  if (m) m.hidden = true;
}
function setRuneSort(mode) {
  runeSort = ['rarity', 'level', 'type'].includes(mode) ? mode : 'rarity';
  render();
}
function setRuneFilter(rar) {
  runeRarityFilter = ['all', 'common', 'rare', 'epic', 'legendary', 'mythic', 'ancient'].includes(rar) ? rar : 'all';
  render();
}
function getFilteredSortedRunes(inv) {
  const list = (inv || []).filter(r => runeRarityFilter === 'all' || r.rarity === runeRarityFilter);
  const typeOrder = { fury: 1, titan: 2, bastion: 3, falcon: 4, might: 5, guardian: 6, execute: 7, double_strike: 8, evasion: 9, regen: 10 };
  return list.slice().sort((a, b) => {
    if (runeSort === 'level') {
      return (b.level - a.level) || (b.rarity_rank - a.rarity_rank) || (b.power - a.power) || (b.id - a.id);
    }
    if (runeSort === 'type') {
      const ta = typeOrder[a.rune_type] || 99, tb = typeOrder[b.rune_type] || 99;
      return (ta - tb) || (b.rarity_rank - a.rarity_rank) || (b.level - a.level) || (b.id - a.id);
    }
    return (b.rarity_rank - a.rarity_rank) || (b.level - a.level) || (b.power - a.power) || (b.id - a.id);
  });
}
function canUpgradeRune(r) {
  if (!r || !runesData || runeBusy) return false;
  if (Number(r.level || 1) >= Number(r.max_level || 10)) return false;
  const uc = r.upgrade_cost || { shards: 0, gold: 0 };
  return Number(runesData.rune_shards || 0) >= Number(uc.shards || 0) && Number(state.gold || 0) >= Number(uc.gold || 0);
}
function findRuneById(id) {
  if (!runesData) return null;
  for (const s of (runesData.sockets || [])) {
    if (s.rune && s.rune.id === id) return s.rune;
  }
  return (runesData.inventory || []).find(r => r.id === id) || null;
}
function renderHeroRunes() {
  if (!runesData && authToken) fetchRunes(true);
  if (!runesData) {
    return `<div class="panel muted">Загрузка системы рун…</div>`;
  }
  const rd = runesData;
  const shards = Number(rd.rune_shards || 0);
  const cfg = rd.config || { craft_cost_1: 10, craft_cost_10: 100, craft_cost_100: 1000, max_level: 10 };
  const tot = rd.totals || { hp: 0, atk: 0, armor: 0, crit_pct: 0 };
  const sockets = rd.sockets || [];
  const rawInv = rd.inventory || [];
  const inv = getFilteredSortedRunes(rawInv);

  const socketsHtml = sockets.map(s => {
    if (!s.unlocked) {
      return `
        <button type="button" class="rune-socket locked" onclick="toast('Гнездо #${s.socket_index} откроется на ${s.unlock_level} уровне Лорда','rn_lock_${s.socket_index}')">
          <span class="rune-socket-num">#${s.socket_index}</span>
          ${gIcon('talents/node_locked.webp', 'sm')}
          <div class="rune-socket-info">
            <span class="rune-socket-name muted">Закрыто</span>
            <span class="rune-socket-stat">Откроется на Ур. ${s.unlock_level}</span>
          </div>
        </button>`;
    }
    if (s.rune) {
      const r = s.rune;
      return `
        <button type="button" class="rune-socket filled rune-rar-${r.rarity}" style="border-color:${r.rarity_color}" onclick="openRuneModal(${r.id})">
          <span class="rune-socket-num">#${s.socket_index}</span>
          <span class="rune-socket-lvl">Ур.${r.level}</span>
          ${runeStoneSvg(r.rune_type, r.rarity_color, false)}
          <div class="rune-socket-info">
            <span class="rune-socket-name" style="color:${r.rarity_color}">${escHtml(r.short)}</span>
            <span class="rune-socket-stat">${fmtRuneStatsShort(r.stats)}</span>
          </div>
        </button>`;
    }
    return `
      <button type="button" class="rune-socket" onclick="runeModalSocket=${s.socket_index};toast('Выбери руну в инвентаре ниже, чтобы вставить в гнездо #${s.socket_index}','rn_emp_${s.socket_index}')">
        <span class="rune-socket-num">#${s.socket_index}</span>
        <span style="font-size:1.15rem;color:#475569;line-height:1;width:28px;text-align:center">+</span>
        <div class="rune-socket-info">
          <span class="rune-socket-name muted">Пусто</span>
          <span class="rune-socket-stat">Нажми, чтобы вставить</span>
        </div>
      </button>`;
  }).join('');

  const sortBtnsHtml = [
    ['rarity', 'Редкость'],
    ['level', 'Уровень'],
    ['type', 'Тип']
  ].map(([k, lbl]) => `<button type="button" class="rune-sort-btn ${runeSort === k ? 'active' : ''}" onclick="setRuneSort('${k}')">${lbl}</button>`).join('');

  const filterChipsHtml = [
    ['all', 'Все'],
    ['common', 'Обыч.'],
    ['rare', 'Редк.'],
    ['epic', 'Эпич.'],
    ['legendary', 'Лег.'],
    ['mythic', 'Миф.'],
    ['ancient', 'Древ.']
  ].map(([k, lbl]) => {
    const activeCls = runeRarityFilter === k ? (k === 'mythic' ? 'active active-mythic' : (k === 'ancient' ? 'active active-ancient' : 'active')) : '';
    return `<button type="button" class="rune-filter-chip ${activeCls}" onclick="setRuneFilter('${k}')">${lbl}</button>`;
  }).join('');

  const invHtml = inv.length
    ? `<div class="rune-inv-grid">${inv.map(r => `
        <button type="button" class="rune-inv-card rune-rar-${r.rarity}" style="border-color:${r.rarity_color}88" onclick="openRuneModal(${r.id})">
          ${runeStoneSvg(r.rune_type, r.rarity_color, false)}
          <div style="min-width:0;flex:1">
            <b style="color:${r.rarity_color}">${escHtml(r.name)}</b>
            <small>${r.rarity_name} · Ур.${r.level}/${r.max_level}</small>
            <small style="color:#f8fafc;font-weight:700">${fmtRuneStatsShort(r.stats)}</small>
          </div>
        </button>`).join('')}</div>`
    : `<div class="muted" style="text-align:center;padding:10px 4px">${rawInv.length ? 'Нет рун выбранной редкости.' : 'Инвентарь рун пуст. Создай руну за Рунные осколки из Башни!'}</div>`;

  const cost1 = Number(cfg.craft_cost_1 || 10);
  const cost10 = Number(cfg.craft_cost_10 || cost1 * 10);
  const cost100 = Number(cfg.craft_cost_100 || cost1 * 100);
  const can1 = shards >= cost1 && !runeBusy;
  const can10 = shards >= cost10 && !runeBusy;
  const can100 = shards >= cost100 && !runeBusy;

  const mergeGroups = getRuneMergeGroups(rawInv);
  const totalTriples = mergeGroups.reduce((sum, g) => sum + g.triples, 0);

  return `
    <div class="tower-res-bar">
      <div class="tower-res-pill">
        ${gIcon('resources/rune_shards.webp', 'md')}
        <div style="min-width:0"><b>${fmt(shards)}</b><small>Рунные осколки</small></div>
      </div>
      <div class="tower-res-pill">
        ${gIcon('resources/coins.webp', 'md')}
        <div style="min-width:0"><b>${fmt(state.gold || 0)}</b><small>Золото</small></div>
      </div>
    </div>

    <div class="panel" style="padding:9px 10px">
      <div class="b-head" style="margin-bottom:5px">
        <b class="inline-token">${gIcon('battle/power_lightning.webp', 'sm')} Рунические гнёзда (${sockets.length})</b>
        <span class="pow-delta pos">+${fmt(rd.runes_power_bonus || 0)} Силы</span>
      </div>
      <div style="font-size:.73rem;margin-bottom:8px;display:flex;flex-wrap:wrap;gap:5px 9px">
        ${fmtRuneStatsRich(tot)}
      </div>
      <div class="rune-sockets-grid">${socketsHtml}</div>
      <div class="b-head" style="margin-bottom:2px">
        <b style="font-size:.8rem">Ковка рун</b>
        <span class="muted" style="font-size:.66rem">Обыч. 55% · Редк. 28% · Эпич. 13% · Лег. 4%</span>
      </div>
      <div class="muted" style="font-size:.63rem;margin-bottom:4px">Миф. и Древ. — только слиянием · ${cfg.late_unlocked ? '<span style="color:#4ade80">Лейт-руны (Казнь, Буря, Тень, Исток) открыты!</span>' : `Лейт-руны открываются с Ур. ${cfg.late_unlock_level || 40}`}</div>
      <div class="rune-craft-row">
        <button type="button" class="btn btn-patrol-start btn-sm rune-craft-btn" style="margin:0" ${can1 ? '' : 'disabled'} onclick="craftRunes(1)">
          <b>Создать ×1</b>
          <small class="inline-token">${fmt(cost1)} ${gIcon('resources/rune_shards.webp', 'sm')}</small>
        </button>
        <button type="button" class="btn btn-gold btn-sm rune-craft-btn" style="margin:0" ${can10 ? '' : 'disabled'} onclick="craftRunes(10)">
          <b>×10</b>
          <small class="inline-token">${fmt(cost10)} ${gIcon('resources/rune_shards.webp', 'sm')}</small>
        </button>
        <button type="button" class="btn btn-gold btn-sm rune-craft-btn" style="margin:0" ${can100 ? '' : 'disabled'} onclick="craftRunes(100)">
          <b>×100</b>
          <small class="inline-token">${fmt(cost100)} ${gIcon('resources/rune_shards.webp', 'sm')}</small>
        </button>
      </div>
    </div>

    <div class="panel" style="padding:9px 10px">
      <div class="b-head" style="gap:6px;flex-wrap:wrap">
        <div style="display:flex;align-items:center;gap:6px;min-width:0">
          <b>Инвентарь рун (${inv.length}${rawInv.length !== inv.length ? `/${rawInv.length}` : ''})</b>
          <button type="button" class="btn-merge-open" onclick="openRuneMergeModal()">
            Слияние${totalTriples > 0 ? `<span class="merge-badge">${totalTriples}</span>` : ''}
          </button>
        </div>
        <div class="rune-sort-row">${sortBtnsHtml}</div>
      </div>
      <div class="rune-filter-bar">${filterChipsHtml}</div>
      ${invHtml}
    </div>`;
}
function openRuneModal(runeId, selectedSocketOverride) {
  const r = findRuneById(runeId);
  if (!r || !runesData) return closeRuneModal();
  openRuneModalId = r.id;
  const sockets = runesData.sockets || [];
  const unlockedSockets = sockets.filter(s => s.unlocked);
  if (typeof selectedSocketOverride === 'number') {
    runeModalSocket = selectedSocketOverride;
  } else if (r.socket_index != null) {
    runeModalSocket = r.socket_index;
  } else {
    const firstEmpty = unlockedSockets.find(s => !s.rune);
    const curValid = unlockedSockets.find(s => s.socket_index === runeModalSocket);
    runeModalSocket = (firstEmpty ? firstEmpty.socket_index : (curValid ? curValid.socket_index : (unlockedSockets[0] ? unlockedSockets[0].socket_index : 1)));
  }

  const targetSockObj = sockets.find(s => s.socket_index === runeModalSocket);
  const existingRune = targetSockObj ? targetSockObj.rune : null;
  let cmpHtml = '';
  if (r.socket_index == null && unlockedSockets.length > 0) {
    const deltaPow = Number(r.power || 0) - Number(existingRune ? existingRune.power : 0);
    const deltaCls = deltaPow > 0 ? 'pos' : (deltaPow < 0 ? 'neg' : 'zero');
    const deltaTxt = deltaPow > 0 ? `+${fmt(deltaPow)} Силы` : (deltaPow < 0 ? `−${fmt(Math.abs(deltaPow))} Силы` : '0 Силы');
    const picksHtml = sockets.map(s => `
      <button type="button" class="rune-socket-pick ${s.socket_index === runeModalSocket ? 'active' : ''}" ${s.unlocked ? '' : 'disabled'} onclick="openRuneModal(${r.id}, ${s.socket_index})">
        #${s.socket_index}${s.unlocked ? (s.rune ? ` (${escHtml(s.rune.short)})` : ' · пусто') : ` (Ур.${s.unlock_level})`}
      </button>`).join('');
    cmpHtml = `
      <div class="panel" style="padding:8px;margin-bottom:8px;text-align:left">
        <div class="muted" style="font-size:.69rem;margin-bottom:3px">Выбери гнездо для установки:</div>
        <div class="rune-socket-picks">${picksHtml}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;font-size:.72rem">
          <span class="muted">${existingRune ? `Заменит: <b style="color:${existingRune.rarity_color}">${escHtml(existingRune.name)} Ур.${existingRune.level}</b>` : `Свободное гнездо #${runeModalSocket}`}</span>
          <span class="pow-delta ${deltaCls}">${gIcon('battle/power_lightning.webp', 'sm')} ${deltaTxt}</span>
        </div>
      </div>`;
  }

  const isMax = Number(r.level) >= Number(r.max_level || 10);
  const uc = r.upgrade_cost || { shards: 0, gold: 0 };
  const canUpg = canUpgradeRune(r);
  const canEquip = r.socket_index == null && targetSockObj && targetSockObj.unlocked && !runeBusy;

  // Слияние 3 -> 1 (только для не надетых рун ниже Древней)
  const nextRarLabel = {
    common: 'Редкая',
    rare: 'Эпическая',
    epic: 'Легендарная',
    legendary: 'Мифическая',
    mythic: 'Древняя'
  }[r.rarity];
  let mergeBtnHtml = '';
  if (r.socket_index == null && nextRarLabel) {
    const sameFree = (runesData.inventory || []).filter(x => x.rune_type === r.rune_type && x.rarity === r.rarity);
    // Приоритет: сначала Ур.1, затем самые низкие уровни
    const sortedFree = sameFree.slice().sort((a, b) => (a.level - b.level) || (a.id - b.id));
    const mergeIds = sortedFree.length >= 3 ? [sortedFree[0].id, sortedFree[1].id, sortedFree[2].id] : [];
    const maxMerges = Math.floor(sortedFree.length / 3);
    const hasUpgraded = mergeIds.length === 3 && mergeIds.some(id => {
      const m = sameFree.find(x => x.id === id);
      return m && Number(m.level) > 1;
    });
    const canMerge = mergeIds.length === 3 && !runeBusy;
    if (maxMerges >= 2) {
      mergeBtnHtml = `
        <div class="rune-merge-btn-row">
          <button type="button" class="btn btn-merge" style="margin:0;font-size:.76rem" ${canMerge ? '' : 'disabled'} onclick="mergeRunes([${mergeIds.join(',')}], '${r.rune_type}', '${r.rarity}')">
            Слить 3 → ${nextRarLabel} (${sameFree.length}/3)
          </button>
          <button type="button" class="btn btn-merge btn-sm" style="margin:0;white-space:nowrap" ${canMerge ? '' : 'disabled'} onclick="mergeRuneGroup('${r.rune_type}', '${r.rarity}', false)">
            Все (×${maxMerges})
          </button>
        </div>
        ${hasUpgraded ? '<div class="muted" style="font-size:.64rem">За прокачанные руны вернётся 50% вложенных осколков.</div>' : ''}`;
    } else {
      mergeBtnHtml = `
        <button type="button" class="btn btn-merge" style="margin:0" ${canMerge ? '' : 'disabled'} onclick="mergeRunes([${mergeIds.join(',')}], '${r.rune_type}', '${r.rarity}')">
          Слить 3 → ${nextRarLabel} (Доступно: ${sameFree.length}/3)
        </button>
        ${hasUpgraded ? '<div class="muted" style="font-size:.64rem">За прокачанные руны вернётся 50% вложенных осколков.</div>' : ''}`;
    }
  }

  $('runeModalBox').innerHTML = rich(`
    <div class="rune-rar-${r.rarity}" style="display:flex;align-items:center;gap:10px;margin-bottom:8px;text-align:left;padding:6px 8px;border:1.5px solid ${r.rarity_color}66;border-radius:10px">
      ${runeStoneSvg(r.rune_type, r.rarity_color, true)}
      <div style="flex:1;min-width:0">
        <b style="font-size:.9rem;color:${r.rarity_color}">${escHtml(r.name)}</b>
        <div class="muted" style="font-size:.72rem">${r.rarity_name} · Ур. ${r.level}/${r.max_level}${r.socket_index ? ` · В гнезде #${r.socket_index}` : ' · В инвентаре'}</div>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="closeRuneModal()">✕</button>
    </div>

    <div class="panel" style="padding:8px;margin-bottom:8px;text-align:left">
      <div style="font-size:.77rem;margin-bottom:3px">Текущий бонус: ${fmtRuneStatsRich(r.stats)}</div>
      ${r.next_stats ? `<div class="muted" style="font-size:.71rem">На Ур.${r.level + 1}: ${fmtRuneStatsShort(r.next_stats)}</div>` : '<div class="muted" style="font-size:.71rem;color:#fde047">Максимальный уровень!</div>'}
    </div>

    ${cmpHtml}

    <div style="display:flex;flex-direction:column;gap:6px">
      ${r.socket_index != null
        ? `<button type="button" class="btn tower-modal-close" style="margin:0" ${runeBusy ? 'disabled' : ''} onclick="unequipRune(${r.socket_index})">Снять из гнезда #${r.socket_index}</button>`
        : `<button type="button" class="btn btn-patrol-start" style="margin:0" ${canEquip ? '' : 'disabled'} onclick="equipRune(${r.id}, ${runeModalSocket})">${unlockedSockets.length ? `Надеть в гнездо #${runeModalSocket}` : 'Откроется на 10 уровне Лорда'}</button>`}
      ${isMax
        ? `<button type="button" class="btn btn-ghost" style="margin:0" disabled>Макс. уровень (${r.max_level})</button>`
        : `<button type="button" class="btn btn-gold" style="margin:0" ${canUpg ? '' : 'disabled'} onclick="upgradeRune(${r.id})"><span class="inline-token">Улучшить до Ур.${r.level + 1} (${uc.shards} ${gIcon('resources/rune_shards.webp', 'sm')} + ${fmt(uc.gold)} ${gIcon('resources/coins.webp', 'sm')})</span></button>`}
      ${mergeBtnHtml}
      ${r.socket_index == null
        ? `<button type="button" class="btn btn-red" style="margin:0" ${runeBusy ? 'disabled' : ''} onclick="dismantleRune(${r.id})"><span class="inline-token">Разобрать (+${r.dismantle_shards} ${gIcon('resources/rune_shards.webp', 'sm')})</span></button>`
        : `<div class="muted" style="font-size:.66rem">Чтобы разобрать руну, сначала снимите её из гнезда.</div>`}
    </div>
  `);
  $('runeModal').hidden = false;
}
function openCraftedRunesModal(crafted, summary) {
  const total = (summary && summary.total) || (crafted || []).length;
  const rarMeta = [
    ['ancient', 'Древ.', '#2dd4bf'],
    ['mythic', 'Миф.', '#f43f5e'],
    ['legendary', 'Лег.', '#facc15'],
    ['epic', 'Эпич.', '#c084fc'],
    ['rare', 'Редк.', '#38bdf8'],
    ['common', 'Обыч.', '#94a3b8']
  ];
  const typeNames = Object.assign({
    fury: 'Ярость', titan: 'Титан', bastion: 'Бастион', falcon: 'Сокол',
    might: 'Мощь', guardian: 'Стойкость',
    execute: 'Казнь', double_strike: 'Буря', evasion: 'Тень', regen: 'Исток'
  }, (runesData && runesData.config && runesData.config.type_names) || {}, (summary && summary.type_names) || {});

  let summaryHtml = '';
  if (summary && total > 1) {
    const byRar = summary.by_rarity || {};
    const rarPills = rarMeta
      .filter(([k]) => (byRar[k] || 0) > 0)
      .map(([k, lbl, col]) => `<span class="rune-sum-pill" style="border-color:${col};color:${col}"><b>${lbl}:</b> ${byRar[k]}</span>`)
      .join('');
    const byType = summary.by_type || {};
    const typePills = Object.entries(byType)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `<span class="rune-sum-type">${typeNames[k] || k} ×${v}</span>`)
      .join('');
    summaryHtml = `
      <div class="rune-summary-box">
        <div class="rune-summary-pills">${rarPills}</div>
        <div class="rune-summary-types">${typePills}</div>
      </div>
      <div class="muted" style="font-size:.66rem;text-align:left;margin-bottom:5px">Лучшие из выкованных (топ-${(crafted || []).length}):</div>`;
  }

  const listHtml = (crafted || []).map(r => `
    <div style="display:flex;align-items:center;gap:8px;background:#0a0e17;border:1.5px solid ${r.rarity_color};border-radius:9px;padding:7px 9px;text-align:left">
      ${runeStoneSvg(r.rune_type, r.rarity_color, false)}
      <div style="min-width:0;flex:1">
        <b style="font-size:.8rem;color:${r.rarity_color}">${escHtml(r.name)}</b>
        <div class="muted" style="font-size:.68rem">${r.rarity_name} · ${fmtRuneStatsShort(r.stats)}</div>
      </div>
      <button type="button" class="btn btn-sm btn-ghost" style="margin:0" onclick="openRuneModal(${r.id})">Открыть</button>
    </div>`).join('');
  $('runeModalBox').innerHTML = rich(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
      <b class="inline-token">${gIcon('resources/rune_shards.webp', 'sm')} Выковано рун: ${fmt(total)}</b>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="closeRuneModal()">✕</button>
    </div>
    ${summaryHtml}
    <div style="display:flex;flex-direction:column;gap:6px;margin-bottom:10px;max-height:44vh;overflow-y:auto">${listHtml}</div>
    <button type="button" class="btn btn-patrol-start" style="margin:0" onclick="closeRuneModal()">Отлично</button>
  `);
  $('runeModal').hidden = false;
}
async function craftRunes(count) {
  if (!authToken || runeBusy) return;
  const cnt = (count === 100 ? 100 : (count === 10 ? 10 : 1));
  runeBusy = true; render();
  try {
    const res = await fetch('/api/runes/craft', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ count: cnt })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось выковать руну', 'rn_cr_err');
    runesData = data.state;
    if (towerData) towerData.rune_shards = runesData.rune_shards;
    openCraftedRunesModal(data.crafted || [], data.summary || null);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally { runeBusy = false; render(); }
}
async function equipRune(runeId, socketIndex) {
  if (!authToken || runeBusy) return;
  runeBusy = true; render();
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/runes/equip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ rune_id: runeId, socket_index: socketIndex })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось надеть руну', 'rn_eq_err');
    runesData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    closeRuneModal();
    toast(`Руна установлена в гнездо #${socketIndex}!`, 'rn_eq_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally { runeBusy = false; render(); }
}
async function unequipRune(socketIndex) {
  if (!authToken || runeBusy) return;
  runeBusy = true; render();
  try {
    const res = await fetch('/api/runes/unequip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ socket_index: socketIndex })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось снять руну', 'rn_un_err');
    runesData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    closeRuneModal();
    toast(`Руна снята из гнезда #${socketIndex}`, 'rn_un_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally { runeBusy = false; render(); }
}
async function upgradeRune(runeId) {
  if (!authToken || runeBusy) return;
  runeBusy = true;
  render();
  if (!$('runeModal').hidden && openRuneModalId === runeId) openRuneModal(runeId);
  await flushSaveIfPending();
  try {
    const res = await fetch('/api/runes/upgrade', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ rune_id: runeId })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось улучшить руну', 'rn_up_err');
    runesData = data.state;
    if (data.showcase) lordShowcase = data.showcase;
    if (towerData) towerData.rune_shards = runesData.rune_shards;
    if (typeof data.gold === 'number') state.gold = data.gold;
    if (typeof data._rev === 'number') state._rev = data._rev;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    toast(`${data.rune.name} → Ур.${data.rune.level}!`, 'rn_up_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally {
    runeBusy = false;
    render();
    if (!$('runeModal').hidden && openRuneModalId != null) openRuneModal(openRuneModalId);
  }
}
function getRuneMergeGroups(inv, maxTargetRarity) {
  const limitIdx = maxTargetRarity ? RUNE_RAR_SEQ.indexOf(maxTargetRarity) : (RUNE_RAR_SEQ.length - 1);
  const map = {};
  for (const r of (inv || [])) {
    const ri = RUNE_RAR_SEQ.indexOf(r.rarity);
    if (ri < 0 || ri >= limitIdx || r.rarity === 'ancient') continue;
    const key = `${r.rune_type}|${r.rarity}`;
    if (!map[key]) {
      map[key] = {
        key,
        rune_type: r.rune_type,
        name: r.name,
        rarity: r.rarity,
        rarity_name: r.rarity_name,
        rarity_color: r.rarity_color,
        rarity_rank: r.rarity_rank,
        next_rarity: RUNE_RAR_SEQ[ri + 1],
        next_short: RUNE_RAR_SHORT[RUNE_RAR_SEQ[ri + 1]],
        count: 0,
      };
    }
    map[key].count++;
  }
  return Object.values(map)
    .filter(g => g.count >= 3)
    .map(g => ({ ...g, triples: Math.floor(g.count / 3) }))
    .sort((a, b) => (a.rarity_rank - b.rarity_rank) || a.name.localeCompare(b.name, 'ru'));
}
function calcCascadeMergeTotal(inv, maxTargetRarity) {
  const limitIdx = RUNE_RAR_SEQ.indexOf(maxTargetRarity);
  if (limitIdx <= 0) return 0;
  const counts = {};
  for (const r of (inv || [])) {
    const k = `${r.rune_type}|${r.rarity}`;
    counts[k] = (counts[k] || 0) + 1;
  }
  const types = [...new Set((inv || []).map(r => r.rune_type))];
  let total = 0;
  for (let i = 0; i < limitIdx; i++) {
    const cur = RUNE_RAR_SEQ[i];
    const nxt = RUNE_RAR_SEQ[i + 1];
    for (const t of types) {
      const ck = `${t}|${cur}`;
      const nk = `${t}|${nxt}`;
      const triples = Math.floor((counts[ck] || 0) / 3);
      if (triples > 0) {
        total += triples;
        counts[ck] -= triples * 3;
        counts[nk] = (counts[nk] || 0) + triples;
      }
    }
  }
  return total;
}
function fmtMergeSummary(byRar, refundShards) {
  const parts = Object.entries(byRar || {}).map(([rk, n]) => `+${n} ${RUNE_RAR_SHORT[rk] || rk}`);
  const ref = refundShards ? ` (+${refundShards} оск. возврат)` : '';
  return `${parts.join(', ')}${ref}`;
}
function setRuneMergeMaxRarity(rar) {
  if (!RUNE_RAR_SEQ.slice(1).includes(rar)) return;
  runeMergeMaxRarity = rar;
  openRuneMergeModal();
}
function closeRuneMergeModal() {
  const m = $('runeMergeModal');
  if (m) m.hidden = true;
}
function openRuneMergeModal() {
  if (!runesData) return;
  const inv = runesData.inventory || [];
  const limitChips = RUNE_RAR_SEQ.slice(1).map(k => {
    const activeCls = runeMergeMaxRarity === k ? (k === 'mythic' ? 'active active-mythic' : (k === 'ancient' ? 'active active-ancient' : 'active')) : '';
    return `<button type="button" class="rune-filter-chip ${activeCls}" onclick="setRuneMergeMaxRarity('${k}')">${RUNE_RAR_SHORT[k]}</button>`;
  }).join('');
  const groups = getRuneMergeGroups(inv, runeMergeMaxRarity);
  const cascadeTotal = calcCascadeMergeTotal(inv, runeMergeMaxRarity);

  const listHtml = groups.length
    ? `<div class="rune-merge-list">${groups.map(g => `
        <div class="rune-merge-row rune-rar-${g.rarity}" style="border-color:${g.rarity_color}88">
          ${runeStoneSvg(g.rune_type, g.rarity_color, false)}
          <div style="flex:1;min-width:0">
            <b style="color:${g.rarity_color}">${escHtml(g.name)}</b>
            <small>${g.count}/3 → <b style="display:inline;color:#f8fafc">+${g.triples} ${g.next_short}</b></small>
          </div>
          <button type="button" class="btn btn-merge btn-sm" style="margin:0;white-space:nowrap" ${runeBusy ? 'disabled' : ''} onclick="mergeRuneGroup('${g.rune_type}', '${g.rarity}', true)">
            Слить (×${g.triples})
          </button>
        </div>`).join('')}</div>`
    : `<div class="muted" style="text-align:center;padding:12px 6px;font-size:.78rem">Нет свободных троек для слияния до «${RUNE_RAR_FULL[runeMergeMaxRarity]}».</div>`;

  $('runeMergeModalBox').innerHTML = rich(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
      <b style="font-size:.9rem">Слияние рун</b>
      <button type="button" class="btn btn-ghost btn-sm" style="margin:0" onclick="closeRuneMergeModal()">✕</button>
    </div>
    <div class="muted" style="font-size:.69rem;text-align:left">Сливать до:</div>
    <div class="rune-merge-limit-bar">${limitChips}</div>
    ${listHtml}
    <button type="button" class="btn btn-merge" style="margin:0;width:100%" ${(cascadeTotal > 0 && !runeBusy) ? '' : 'disabled'} onclick="mergeRunesAll()">
      Слить всё доступное${cascadeTotal > 0 ? ` (+${cascadeTotal})` : ''}
    </button>
  `);
  $('runeMergeModal').hidden = false;
}
async function mergeRunes(runeIds, srcType, srcRarity) {
  if (!authToken || runeBusy || !Array.isArray(runeIds) || runeIds.length !== 3) return;
  runeBusy = true;
  render();
  if (!$('runeModal').hidden && openRuneModalId != null) openRuneModal(openRuneModalId);
  let nextModalId = null;
  try {
    const res = await fetch('/api/runes/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ rune_ids: runeIds })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось слить руны', 'rn_mg_err');
    runesData = data.state;
    if (towerData) towerData.rune_shards = runesData.rune_shards;
    const mr = data.merged_rune;
    const refTxt = data.refund_shards ? ` (+${data.refund_shards} оск. возврат)` : '';
    toast(`+1 ${mr ? mr.rarity_name : 'новая руна'} (${mr ? mr.name : ''})${refTxt}`, 'rn_mg_ok', 1);
    const sameLeft = (srcType && srcRarity)
      ? (runesData.inventory || []).filter(x => x.rune_type === srcType && x.rarity === srcRarity)
      : [];
    nextModalId = sameLeft.length > 0 ? sameLeft[0].id : (mr ? mr.id : null);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally {
    runeBusy = false;
    render();
    if (nextModalId != null) openRuneModal(nextModalId);
    else if (!$('runeModal').hidden && openRuneModalId != null) openRuneModal(openRuneModalId);
  }
}
async function mergeRuneGroup(runeType, rarity, fromBatchModal) {
  if (!authToken || runeBusy) return;
  runeBusy = true;
  render();
  if (fromBatchModal && !$('runeMergeModal').hidden) openRuneMergeModal();
  else if (!$('runeModal').hidden && openRuneModalId != null) openRuneModal(openRuneModalId);
  let nextModalId = null;
  try {
    const res = await fetch('/api/runes/merge_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mode: 'group', rune_type: runeType, rarity, all: true })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось слить группу рун', 'rn_mg_err');
    runesData = data.state;
    if (towerData) towerData.rune_shards = runesData.rune_shards;
    toast(`Слито ${data.used_count} → ${fmtMergeSummary(data.created_by_rarity, data.refund_shards)}`, 'rn_mg_ok', 1);
    if (!fromBatchModal) {
      const sameLeft = (runesData.inventory || []).filter(x => x.rune_type === runeType && x.rarity === rarity);
      nextModalId = sameLeft.length > 0 ? sameLeft[0].id : (data.first_created_id || null);
    }
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally {
    runeBusy = false;
    render();
    if (fromBatchModal && !$('runeMergeModal').hidden) openRuneMergeModal();
    else if (nextModalId != null) openRuneModal(nextModalId);
    else if (!$('runeModal').hidden && openRuneModalId != null) openRuneModal(openRuneModalId);
  }
}
async function mergeRunesAll() {
  if (!authToken || runeBusy) return;
  runeBusy = true;
  render();
  if (!$('runeMergeModal').hidden) openRuneMergeModal();
  try {
    const res = await fetch('/api/runes/merge_batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ mode: 'all', max_target_rarity: runeMergeMaxRarity })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Нет доступных троек для слияния', 'rn_mg_err');
    runesData = data.state;
    if (towerData) towerData.rune_shards = runesData.rune_shards;
    toast(`Слито ${data.used_count} → ${fmtMergeSummary(data.created_by_rarity, data.refund_shards)}`, 'rn_mg_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally {
    runeBusy = false;
    render();
    if (!$('runeMergeModal').hidden) openRuneMergeModal();
  }
}
async function dismantleRune(runeId) {
  if (!authToken || runeBusy) return;
  runeBusy = true; render();
  try {
    const res = await fetch('/api/runes/dismantle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + authToken },
      body: JSON.stringify({ rune_id: runeId })
    });
    const data = await res.json();
    if (!res.ok) return toast(data.detail || 'Не удалось разобрать руну', 'rn_dis_err');
    runesData = data.state;
    if (towerData) towerData.rune_shards = runesData.rune_shards;
    closeRuneModal();
    toast(`${gIcon('resources/rune_shards.webp', 'sm')} Руна разобрана: +${data.refund_shards} осколков`, 'rn_dis_ok', 1);
  } catch (e) { toast('Ошибка связи с сервером', 'rn_net'); }
  finally { runeBusy = false; render(); }
}

/* ============ ПРОФИЛЬ И КАСТОМИЗАЦИЯ ЛОРДА ============ */
function openProfileModal() {
  go('hero', 'custom');
}
function closeProfileModal() {
  $('profileModal').hidden = true;
}
function saveLordName() {
  const inp = $('profNameInput');
  const val = (inp ? inp.value : '').trim();
  if (val.length < 3 || val.length > 20) return toast('Имя Лорда должно быть от 3 до 20 символов', 'prof_err');
  state.profile.lord_name = val;
  save(true);
  render();
  if (!$('profileModal').hidden) renderProfileModal();
  toast(`👑 Имя обновлено: ${val}`, 'prof_name');
}
function setLordAvatar(id) {
  selectPresetAvatar(id);
}
function setLordFrame(id) {
  state.profile.frame_id = id;
  save(true);
  render();
  if (!$('profileModal').hidden) renderProfileModal();
}
function setLordTitle(id) {
  const t = LORD_TITLES.find(x => x.id === id);
  if (!t || state.player.level < t.reqLvl) return;
  state.profile.title_id = id;
  save(true);
  render();
  if (!$('profileModal').hidden) renderProfileModal();
}
function totalCardStarsCount() {
  return Object.values(state.cards).reduce((sum, c) => sum + (c.stars || 0) + Math.max(0, (c.rank || 1) - 1) * 5, 0);
}
function renderProfileModal() {
  const pr = lordProfile(), av = lordAvatarObj(), fr = lordFrameObj(), ttl = lordTitleObj();
  const avatarsHtml = LORD_AVATARS.map(a =>
    `<button type="button" class="avatar-opt ${pr.avatar_id === a.id ? 'active' : ''}" title="${a.name}" onclick="setLordAvatar('${a.id}')">${img(a.file, a.el, a.cls)}</button>`
  ).join('');
  const framesHtml = LORD_FRAMES.map(f =>
    `<button type="button" class="frame-opt ${pr.frame_id === f.id ? 'active' : ''}" style="border-color:${f.color}" onclick="setLordFrame('${f.id}')">${f.name}</button>`
  ).join('');
  const titlesHtml = LORD_TITLES.map(t => {
    const ok = state.player.level >= t.reqLvl;
    return `<button type="button" class="title-opt ${pr.title_id === t.id ? 'active' : ''}" ${ok ? '' : 'disabled'} onclick="setLordTitle('${t.id}')">
      <b>${t.name}</b><br><small class="muted">${ok ? (pr.title_id === t.id ? '✓ Выбран' : 'Выбрать') : `🔒 С ${t.reqLvl} ур.`}</small>
    </button>`;
  }).join('');

  $('profileBox').innerHTML = rich(`
    <div class="modal-head"><b>👑 Профиль Лорда</b><button type="button" class="x-btn" onclick="closeProfileModal()">✕</button></div>
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
      <div class="lord-ava lframe-${fr.id}" style="width:58px;height:58px">${renderLordAvatarHtml(av)}</div>
      <div style="flex:1;min-width:0">
        <div style="font-weight:800;font-size:.98rem">👑 ${lordDisplayName()}</div>
        <div class="muted">${ttl.name} · Уровень ${state.player.level}</div>
      </div>
    </div>

    <div class="auth-field">
      <label for="profNameInput">Имя Лорда (3–20 символов)</label>
      <div class="row">
        <input class="auth-input" id="profNameInput" maxlength="20" value="${lordDisplayName().replace(/"/g, '&quot;')}">
        <button type="button" class="btn btn-sm" style="flex:0 0 auto" onclick="saveLordName()">Сохранить имя</button>
      </div>
    </div>

    <div class="muted" style="margin:6px 0 4px;font-weight:700">Портрет Лорда</div>
    <div class="avatar-grid">${avatarsHtml}</div>

    <div class="muted" style="margin:6px 0 4px;font-weight:700">Рамка аватара</div>
    <div class="frame-row">${framesHtml}</div>

    <div class="muted" style="margin:6px 0 4px;font-weight:700">Титул</div>
    <div class="title-list">${titlesHtml}</div>

    <div class="muted" style="margin:6px 0 4px;font-weight:700">Сводная статистика</div>
    <div class="prof-stats">
      <span>👑 Уровень Лорда: <b>${state.player.level}</b></span>
      <span>${renderStatIcon('power', 'Общая сила:')} <b>${fmt(lordPower() + squadPower())}</b></span>
      <span class="inline-token">${gIcon('battle/campaign_waypoint.webp', 'sm')} Глава Похода: <b>${currentCampaignChapter() + 1} / 20</b></span>
      <span>⭐ Звёзд карточек: <b>${totalCardStarsCount()}</b></span>
      <span>⚔️ Побед в боях: <b>${state.stats.wins || 0}</b></span>
      <span>🏆 Кубки Арены: <b>${state.trophies}</b></span>
    </div>
    <div class="sticky-save-bar">
      <button type="button" class="btn" onclick="saveProfileAndClose()">Сохранить и закрыть</button>
    </div>
  `);
}
function saveProfileAndClose() {
  const inp = $('profNameInput');
  if (inp) {
    const val = inp.value.trim();
    if (val.length < 3 || val.length > 20) return toast('Имя Лорда должно быть от 3 до 20 символов', 'prof_err');
    state.profile.lord_name = val;
  }
  save(true);
  closeProfileModal();
  render();
  toast('Профиль сохранён', 'prof_saved');
}

/* ============ ВХОД И РЕГИСТРАЦИЯ ============ */
const authUi = { mode: 'login', err: '', busy: false };

function openAuthModal(mode) {
  authUi.mode = mode || authUi.mode || 'login';
  authUi.err = '';
  authUi.busy = false;
  $('authModal').hidden = false;
  renderAuthModal();
}

function renderAuthModal() {
  const isReg = authUi.mode === 'register';
  const hasLocal = !!getLocalSaveRaw();
  $('authBox').innerHTML = rich(`
    <div class="auth-title">
      <h2 class="inline-token" style="justify-content:center">${gIcon('resources/lord_crown.webp', 'sm')} Наследие Эльфов</h2>
      <div class="muted">Rift Awakening · Серверное сохранение</div>
    </div>
    <div class="sub-tabs">
      <button type="button" class="sub-tab ${!isReg ? 'active' : ''}" onclick="authUi.mode='login';authUi.err='';renderAuthModal()">Вход</button>
      <button type="button" class="sub-tab ${isReg ? 'active' : ''}" onclick="authUi.mode='register';authUi.err='';renderAuthModal()">Регистрация</button>
    </div>
    ${isReg && hasLocal ? `<div class="auth-notice"><b>Найден локальный прогресс</b> — он будет автоматически перенесён в ваш новый аккаунт!</div>` : ''}
    ${authUi.err ? `<div class="auth-err">${authUi.err}</div>` : ''}
    <form onsubmit="submitAuth(event)">
      <div class="auth-field">
        <label for="authUser">Имя Лорда (3–20 символов)</label>
        <input class="auth-input" id="authUser" type="text" minlength="3" maxlength="20" required autocomplete="username" placeholder="Например, Eldrin">
      </div>
      <div class="auth-field">
        <label for="authPass">Пароль (от 4 символов)</label>
        <input class="auth-input" id="authPass" type="password" minlength="4" required autocomplete="${isReg ? 'new-password' : 'current-password'}" placeholder="••••">
      </div>
      <button class="btn ${isReg ? 'btn-gold' : ''}" style="margin-top:6px" type="submit" ${authUi.busy ? 'disabled' : ''}>
        ${authUi.busy ? 'Подключение...' : (isReg ? '⚔️ Создать аккаунт и начать' : 'Войти в Цитадель')}
      </button>
    </form>
  `);
}

async function submitAuth(e) {
  e.preventDefault();
  if (authUi.busy) return;
  const username = ($('authUser') ? $('authUser').value : '').trim();
  const password = $('authPass') ? $('authPass').value : '';
  const isReg = authUi.mode === 'register';
  if (username.length < 3 || username.length > 20) {
    authUi.err = 'Логин должен быть от 3 до 20 символов';
    return renderAuthModal();
  }
  if (password.length < 4) {
    authUi.err = 'Пароль должен быть не короче 4 символов';
    return renderAuthModal();
  }
  authUi.busy = true;
  authUi.err = '';
  renderAuthModal();
  try {
    const body = { username, password };
    if (isReg) {
      const localSave = getLocalSaveRaw();
      if (localSave) {
        body.initial_save = normalizeSaveObj(localSave);
        body.lord_level = body.initial_save.player.level;
        state = body.initial_save;
        body.total_power = lordPower() + squadPower();
      } else {
        const def = defaultState();
        body.initial_save = def;
        body.lord_level = 1;
        state = def;
        body.total_power = lordPower() + squadPower();
      }
    }
    const res = await fetch(isReg ? '/api/register' : '/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) {
      authUi.busy = false;
      authUi.err = data.detail || 'Ошибка авторизации';
      return renderAuthModal();
    }
    authToken = data.token;
    currentUser = data.username;
    currentUserId = data.user_id || null;
    isOfflineMode = false;
    localStorage.setItem(TOKEN_KEY, authToken);
    syncServerTime(data.server_time_ms);
    state = data.save_json ? normalizeSaveObj(data.save_json) : defaultState();
    if (data.equipment) lordEquip = data.equipment;
    else fetchEquipment();
    if (data.patrol) patrolData = data.patrol;
    else fetchPatrol();
    if (data.mines) minesData = data.mines;
    else fetchMines();
    if (data.talents) lordTalents = data.talents;
    else fetchLordTalents();
    if (data.tower) towerData = data.tower;
    else fetchTower();
    if (data.runes) runesData = data.runes;
    else fetchRunes();
    if (data.enchants) enchantsData = data.enchants;
    else fetchEnchants();
    if (data.companions) companionsData = data.companions;
    else fetchCompanions();
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.avatar_url === 'string') state.profile.avatar_url = data.avatar_url;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (err) { }
    $('authModal').hidden = true;
    authUi.busy = false;
    syncEnergy();
    restoreRouteState();
    validateRouteWithState();
    routeInitialized = true;
    render();
    toast(isReg ? `👑 Добро пожаловать, ${currentUser}!` : `👑 С возвращением, ${currentUser}!`, 'auth_ok');
  } catch (err) {
    authUi.busy = false;
    authUi.err = 'Сервер недоступен';
    renderAuthModal();
  }
}

function logout(silent) {
  clearTimeout(saveDebounceTimer);
  if (replay) closeBattle(true);
  authToken = '';
  currentUser = null;
  currentUserId = null;
  routeInitialized = false;
  try { sessionStorage.removeItem(ROUTE_KEY); } catch (e) { }
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(SAVE_KEY);
  localStorage.removeItem('elven_legacy_v2');
  lordEquip = { items: [], totals: { hp: 0, atk: 0, armor: 0, crit_pct: 0 } };
  patrolData = null;
  minesData = null;
  towerData = null;
  towerBoard = null;
  runesData = null;
  enchantsData = null;
  openEnchantSlot = null;
  lordShowcase = null;
  companionsData = null;
  state = defaultState();
  openAuthModal('login');
  if (!silent) toast('Вы вышли из аккаунта', 'logout');
}

async function bootGame() {
  state = defaultState();
  if (!authToken) {
    render();
    openAuthModal(getLocalSaveRaw() ? 'register' : 'login');
    return;
  }
  try {
    const res = await fetch('/api/me', {
      headers: { 'Authorization': 'Bearer ' + authToken }
    });
    if (!res.ok) {
      authToken = '';
      localStorage.removeItem(TOKEN_KEY);
      render();
      openAuthModal('login');
      return;
    }
    const data = await res.json();
    currentUser = data.username;
    currentUserId = data.user_id || null;
    isOfflineMode = false;
    syncServerTime(data.server_time_ms);
    state = data.save_json ? normalizeSaveObj(data.save_json) : defaultState();
    if (data.equipment) lordEquip = data.equipment;
    else fetchEquipment();
    if (data.patrol) patrolData = data.patrol;
    else fetchPatrol();
    if (data.mines) minesData = data.mines;
    else fetchMines();
    if (data.talents) lordTalents = data.talents;
    else fetchLordTalents();
    if (data.tower) towerData = data.tower;
    else fetchTower();
    if (data.runes) runesData = data.runes;
    else fetchRunes();
    if (data.enchants) enchantsData = data.enchants;
    else fetchEnchants();
    if (data.companions) companionsData = data.companions;
    else fetchCompanions();
    if (data.showcase) lordShowcase = data.showcase;
    if (typeof data.avatar_url === 'string') state.profile.avatar_url = data.avatar_url;
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (e) { }
    syncEnergy();
    restoreRouteState();
    validateRouteWithState();
    routeInitialized = true;
    if (ui.tab === 'patrol' && authToken) fetchPatrol(true);
    if (ui.tab === 'tower' && authToken) fetchTower(true);
    if (ui.tab === 'hero' && authToken) { fetchEquipment(); fetchRunes(); fetchEnchants(); }
    if (ui.tab === 'city' && ui.citySub === 'forge' && authToken) { fetchEquipment(); fetchRunes(ui.forgeTab === 'runes'); fetchEnchants(ui.forgeTab === 'enchant'); }
    render();
  } catch (e) {
    isOfflineMode = true;
    state = loadState();
    syncEnergy();
    restoreRouteState();
    validateRouteWithState();
    routeInitialized = true;
    render();
    toast('Оффлайн-режим: нет связи с сервером (повтор через 5с)', 'offline');
    setTimeout(() => { if (isOfflineMode && authToken) bootGame(); }, 5000);
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (saveDebounceTimer && authToken && !isOfflineMode) {
      clearTimeout(saveDebounceTimer);
      saveDebounceTimer = null;
      pushSaveToServer(true);
    }
  });
}

if (typeof document !== 'undefined' && $('hud')) {
  restoreRouteState();
  window.addEventListener('hashchange', () => {
    if (window.location.hash && window.location.hash.length > 1) {
      const parts = window.location.hash.slice(1).split('/');
      if (applyRouteParts(parts[0], parts[1], parts[2])) {
        validateRouteWithState();
        render();
        if (ui.tab === 'patrol' && authToken) fetchPatrol(true);
        if (ui.tab === 'tower' && authToken) fetchTower(true);
      }
    }
  });
  bootGame();
  setInterval(() => {
    if (!state || !$('authModal').hidden) return;
    const prev = state.energy;
    const fullSec = syncEnergy();
    const vEl = $('hudEnVal'), tEl = $('hudEnTimer'), bEl = $('hudEnBar');
    const maxEn = getMaxEnergy();
    if (vEl && tEl && bEl) {
      vEl.textContent = `${state.energy}/${maxEn}`;
      tEl.textContent = fmtEnergyFullTimer(fullSec);
      bEl.style.width = `${clamp(state.energy / maxEn * 100, 0, 100)}%`;
    }
    if (state.energy !== prev && ui.tab === 'citadel' && !replay) render();
    const ptEl = $('citPatrolTimer');
    const pRemEl = $('patrolPageRem');
    const pBarEl = $('patrolPageBar');
    if (patrolData) {
      const pLive = calcPatrolLive();
      if (pLive) {
        if (pLive.status === 'running') {
          if (ptEl) ptEl.textContent = `В пути: ${fmtHM(pLive.remainingSec)}`;
          if (pRemEl) pRemEl.textContent = fmtHMS(pLive.remainingSec);
          if (pBarEl) pBarEl.style.width = `${pLive.totalSec > 0 ? Math.min(100, Math.round((pLive.elapsedSec / pLive.totalSec) * 100)) : 0}%`;
        } else if (pLive.status === 'ready' && ((ptEl && ui.tab === 'citadel') || (pRemEl && ui.tab === 'patrol')) && !replay) {
          render();
        }
      }
    }
    if (minesData && ui.tab === 'mines' && !replay) {
      (minesData.mines || []).forEach(m => {
        if (!m.unlocked) return;
        const l = calcMineLive(m);
        const sEl = $('mineShift_' + m.mine_key);
        const aEl = $('mineAcc_' + m.mine_key);
        const fEl = $('mineFill_' + m.mine_key);
        const bEl = $('mineBar_' + m.mine_key);
        const boEl = $('mineBoost_' + m.mine_key);
        if (sEl && l.active) sEl.textContent = `Смена: ${fmtHMS(l.shiftLeftSec)}`;
        if (aEl) aEl.innerHTML = rich(`${fmt(l.acc)} / ${fmt(m.cap_amount)} ${gIcon(MINE_RES_ICONS[m.res] || 'resources/coins.webp', 'sm')}`);
        if (fEl) fEl.textContent = `${l.fillPct}%`;
        if (bEl) bEl.style.width = `${l.fillPct}%`;
        if (boEl && l.boostLeft > 0) boEl.textContent = `×${l.boostMult} ${fmtBoostTimer(l.boostLeft)}`;
        else if (boEl && l.boostLeft <= 0) render();
      });
    }
  }, 1000);
}
