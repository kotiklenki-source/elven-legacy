import hashlib
import hmac
import io
import json
import math
import random
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import Depends, FastAPI, File, Header, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from PIL import Image, ImageOps
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
UNITS_DIR = STATIC_DIR / "assets" / "units"
AVATARS_DIR = STATIC_DIR / "uploads" / "avatars"
DB_PATH = BASE_DIR / "game.db"

STATIC_DIR.mkdir(parents=True, exist_ok=True)
UNITS_DIR.mkdir(parents=True, exist_ok=True)
AVATARS_DIR.mkdir(parents=True, exist_ok=True)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def utc_now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


@contextmanager
def get_db():
    conn = sqlite3.connect(str(DB_PATH), timeout=10.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout = 5000")
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_hash TEXT NOT NULL,
                lord_level INTEGER NOT NULL DEFAULT 1,
                total_power INTEGER NOT NULL DEFAULT 0,
                save_json TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        ucols = {r["name"] for r in conn.execute("PRAGMA table_info(users)").fetchall()}
        if "avatar_url" not in ucols:
            conn.execute("ALTER TABLE users ADD COLUMN avatar_url TEXT NOT NULL DEFAULT ''")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS lord_equipment (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                slot_key TEXT NOT NULL,
                name TEXT NOT NULL,
                rarity INTEGER NOT NULL DEFAULT 1,
                enhance_level INTEGER NOT NULL DEFAULT 0,
                polish_pct INTEGER NOT NULL DEFAULT 60,
                bonus_stat_type TEXT NOT NULL DEFAULT 'hp',
                bonus_stat_val REAL NOT NULL DEFAULT 0,
                pending_polish_pct INTEGER,
                pending_bonus_type TEXT,
                pending_bonus_val REAL,
                req_level INTEGER NOT NULL DEFAULT 1,
                tier_index INTEGER NOT NULL DEFAULT 0,
                UNIQUE(user_id, slot_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(lord_equipment)").fetchall()}
        if "req_level" not in cols:
            conn.execute("ALTER TABLE lord_equipment ADD COLUMN req_level INTEGER NOT NULL DEFAULT 1")
        if "tier_index" not in cols:
            conn.execute("ALTER TABLE lord_equipment ADD COLUMN tier_index INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS patrol_state (
                user_id INTEGER PRIMARY KEY,
                last_claim_ts INTEGER NOT NULL,
                quick_runs_today INTEGER NOT NULL DEFAULT 0,
                last_quick_date TEXT NOT NULL DEFAULT '',
                active_location TEXT NOT NULL DEFAULT 'grove',
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        pcols = {r["name"] for r in conn.execute("PRAGMA table_info(patrol_state)").fetchall()}
        if "active_location" not in pcols:
            conn.execute("ALTER TABLE patrol_state ADD COLUMN active_location TEXT NOT NULL DEFAULT 'grove'")
        if "status" not in pcols:
            conn.execute("ALTER TABLE patrol_state ADD COLUMN status TEXT NOT NULL DEFAULT 'idle'")
        if "duration_hours" not in pcols:
            conn.execute("ALTER TABLE patrol_state ADD COLUMN duration_hours INTEGER NOT NULL DEFAULT 2")
        if "patrol_start_ts" not in pcols:
            conn.execute("ALTER TABLE patrol_state ADD COLUMN patrol_start_ts INTEGER NOT NULL DEFAULT 0")
        if "patrol_end_ts" not in pcols:
            conn.execute("ALTER TABLE patrol_state ADD COLUMN patrol_end_ts INTEGER NOT NULL DEFAULT 0")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_reagents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                reagent_key TEXT NOT NULL,
                amount INTEGER NOT NULL DEFAULT 0,
                UNIQUE(user_id, reagent_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_mines (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                mine_key TEXT NOT NULL,
                level INTEGER NOT NULL DEFAULT 1,
                last_claim_ts INTEGER NOT NULL,
                boost_until_ts INTEGER NOT NULL DEFAULT 0,
                UNIQUE(user_id, mine_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        mcols = {r["name"] for r in conn.execute("PRAGMA table_info(user_mines)").fetchall()}
        migrated_mines = False
        if "rate_level" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN rate_level INTEGER NOT NULL DEFAULT 1")
            migrated_mines = True
        if "cart_level" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN cart_level INTEGER NOT NULL DEFAULT 1")
            migrated_mines = True
        if "mine_start_ts" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN mine_start_ts INTEGER NOT NULL DEFAULT 0")
        if "mine_end_ts" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN mine_end_ts INTEGER NOT NULL DEFAULT 0")
        if "boost_mult" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN boost_mult INTEGER NOT NULL DEFAULT 1")
            conn.execute("UPDATE user_mines SET boost_mult = 2 WHERE boost_until_ts > 0")
        if "stored_amount" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN stored_amount REAL NOT NULL DEFAULT 0")
        if "boost_x2_until_ts" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN boost_x2_until_ts INTEGER NOT NULL DEFAULT 0")
        if "boost_x3_until_ts" not in mcols:
            conn.execute("ALTER TABLE user_mines ADD COLUMN boost_x3_until_ts INTEGER NOT NULL DEFAULT 0")
        if "boost_x2_until_ts" not in mcols or "boost_x3_until_ts" not in mcols:
            conn.execute(
                "UPDATE user_mines SET boost_x3_until_ts = boost_until_ts WHERE boost_until_ts > 0 AND boost_mult >= 3 AND boost_x3_until_ts = 0"
            )
            conn.execute(
                "UPDATE user_mines SET boost_x2_until_ts = boost_until_ts WHERE boost_until_ts > 0 AND boost_mult < 3 AND boost_x2_until_ts = 0"
            )
        if migrated_mines:
            conn.execute("UPDATE user_mines SET rate_level = level, cart_level = level WHERE level > 1")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_dig_state (
                user_id INTEGER PRIMARY KEY,
                dig_date TEXT NOT NULL DEFAULT '',
                digs_used INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_arena_state (
                user_id INTEGER PRIMARY KEY,
                tickets INTEGER NOT NULL DEFAULT 5,
                ticket_day TEXT NOT NULL DEFAULT '',
                ad_claims INTEGER NOT NULL DEFAULT 0,
                ad_day TEXT NOT NULL DEFAULT '',
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_tower_state (
                user_id INTEGER PRIMARY KEY,
                tower_max_floor INTEGER NOT NULL DEFAULT 0,
                tower_best_at INTEGER,
                tower_dust INTEGER NOT NULL DEFAULT 0,
                rune_shards INTEGER NOT NULL DEFAULT 0,
                tower_daily_day TEXT NOT NULL DEFAULT '',
                tower_defeat_tries INTEGER NOT NULL DEFAULT 3,
                tower_free_sweep_used INTEGER NOT NULL DEFAULT 0,
                tower_paid_sweeps_used INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        tcols = {r["name"] for r in conn.execute("PRAGMA table_info(user_tower_state)").fetchall()}
        for col_name, col_ddl in [
            ("tower_max_floor", "INTEGER NOT NULL DEFAULT 0"),
            ("tower_best_at", "INTEGER"),
            ("tower_dust", "INTEGER NOT NULL DEFAULT 0"),
            ("rune_shards", "INTEGER NOT NULL DEFAULT 0"),
            ("tower_daily_day", "TEXT NOT NULL DEFAULT ''"),
            ("tower_defeat_tries", "INTEGER NOT NULL DEFAULT 3"),
            ("tower_free_sweep_used", "INTEGER NOT NULL DEFAULT 0"),
            ("tower_paid_sweeps_used", "INTEGER NOT NULL DEFAULT 0"),
        ]:
            if col_name not in tcols:
                conn.execute(f"ALTER TABLE user_tower_state ADD COLUMN {col_name} {col_ddl}")
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_runes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                rune_type TEXT NOT NULL,
                rarity TEXT NOT NULL DEFAULT 'common',
                level INTEGER NOT NULL DEFAULT 1,
                socket_index INTEGER,
                created_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_user_runes_user ON user_runes(user_id)")
        conn.execute(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_user_runes_socket
            ON user_runes(user_id, socket_index) WHERE socket_index IS NOT NULL
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_slot_enchants (
                user_id INTEGER NOT NULL,
                slot_key TEXT NOT NULL,
                tier INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, slot_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS user_companions (
                user_id INTEGER NOT NULL,
                kind TEXT NOT NULL,
                item_key TEXT NOT NULL,
                level INTEGER NOT NULL DEFAULT 1,
                stars INTEGER NOT NULL DEFAULT 1,
                equipped INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (user_id, kind, item_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS lord_talents (
                user_id INTEGER PRIMARY KEY,
                talents_json TEXT NOT NULL DEFAULT '{}',
                reset_count INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        for urow in conn.execute("SELECT id, save_json FROM users WHERE save_json IS NOT NULL").fetchall():
            try:
                sobj = json.loads(urow["save_json"])
                if migrate_campaign_11_save(sobj):
                    conn.execute(
                        "UPDATE users SET save_json = ? WHERE id = ?",
                        (json.dumps(sobj, ensure_ascii=False), urow["id"]),
                    )
            except Exception:
                pass
        conn.commit()
        try:
            jm = conn.execute("PRAGMA journal_mode").fetchone()
            if jm and str(jm[0]).lower() == "wal":
                conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        except Exception:
            pass


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
    return f"{salt.hex()}:{dk.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_hex, dk_hex = stored_hash.split(":", 1)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(dk_hex)
        actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 120_000)
        return hmac.compare_digest(actual, expected)
    except Exception:
        return False


def create_session(conn: sqlite3.Connection, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)",
        (token, user_id, utc_now_iso()),
    )
    return token


def get_current_user(authorization: Optional[str] = Header(default=None)) -> sqlite3.Row:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Требуется авторизация")
    token = authorization[7:].strip()
    if not token:
        raise HTTPException(status_code=401, detail="Пустой токен")
    with get_db() as conn:
        row = conn.execute(
            """
            SELECT u.*
            FROM sessions s
            JOIN users u ON u.id = s.user_id
            WHERE s.token = ?
            """,
            (token,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=401, detail="Сессия недействительна или истекла")
    return row


class RegisterPayload(BaseModel):
    username: str
    password: str
    initial_save: Optional[dict[str, Any]] = None
    lord_level: int = 1
    total_power: int = 0


class LoginPayload(BaseModel):
    username: str
    password: str


class SavePayload(BaseModel):
    save_json: dict[str, Any]
    lord_level: int = 1
    total_power: int = 0
    force: bool = False


class AdRewardPayload(BaseModel):
    reward_type: str = "arena_ticket"


class EquipSlotPayload(BaseModel):
    slot_key: str


class EquipPolishApplyPayload(BaseModel):
    slot_key: str
    accept: bool = True


class EquipShopBuyPayload(BaseModel):
    slot_key: str
    req_level: int


EQUIP_SETS = [
    {
        "key": "scout", "name": "Кожа следопыта", "color": "#22c55e", "lvl_range": "1–20 ур.",
        "thresholds": [
            {"count": 4,  "hp_pct": 4.0,  "atk_pct": 0.0,  "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+4% HP"},
            {"count": 8,  "hp_pct": 0.0,  "atk_pct": 6.0,  "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+6% Атаки"},
            {"count": 14, "hp_pct": 0.0,  "atk_pct": 0.0,  "armor_pct": 6.0,  "crit_pct": 4.0,  "label": "+4% Крита, +6% Брони"},
        ],
    },
    {
        "key": "warden", "name": "Сталь стража", "color": "#94a3b8", "lvl_range": "30–40 ур.",
        "thresholds": [
            {"count": 4,  "hp_pct": 6.0,  "atk_pct": 0.0,  "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+6% HP"},
            {"count": 8,  "hp_pct": 0.0,  "atk_pct": 0.0,  "armor_pct": 8.0,  "crit_pct": 0.0,  "label": "+8% Брони"},
            {"count": 14, "hp_pct": 0.0,  "atk_pct": 9.0,  "armor_pct": 0.0,  "crit_pct": 6.0,  "label": "+6% Крита, +9% Атаки"},
        ],
    },
    {
        "key": "mithril", "name": "Мифрил рощи", "color": "#2dd4bf", "lvl_range": "50–60 ур.",
        "thresholds": [
            {"count": 4,  "hp_pct": 8.0,  "atk_pct": 0.0,  "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+8% HP"},
            {"count": 8,  "hp_pct": 0.0,  "atk_pct": 10.0, "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+10% Атаки"},
            {"count": 14, "hp_pct": 0.0,  "atk_pct": 0.0,  "armor_pct": 10.0, "crit_pct": 8.0,  "label": "+8% Крита, +10% Брони"},
        ],
    },
    {
        "key": "ancients", "name": "Золото Древних", "color": "#facc15", "lvl_range": "70–80 ур.",
        "thresholds": [
            {"count": 4,  "hp_pct": 10.0, "atk_pct": 0.0,  "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+10% HP"},
            {"count": 8,  "hp_pct": 0.0,  "atk_pct": 13.0, "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+13% Атаки"},
            {"count": 14, "hp_pct": 0.0,  "atk_pct": 0.0,  "armor_pct": 13.0, "crit_pct": 10.0, "label": "+10% Крита, +13% Брони"},
        ],
    },
    {
        "key": "abyss", "name": "Сет Бездны", "color": "#c026d3", "lvl_range": "90–100 ур.",
        "thresholds": [
            {"count": 4,  "hp_pct": 13.0, "atk_pct": 0.0,  "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+13% HP"},
            {"count": 8,  "hp_pct": 0.0,  "atk_pct": 16.0, "armor_pct": 0.0,  "crit_pct": 0.0,  "label": "+16% Атаки"},
            {"count": 14, "hp_pct": 0.0,  "atk_pct": 0.0,  "armor_pct": 16.0, "crit_pct": 14.0, "label": "+14% Крита, +16% Брони"},
        ],
    },
]
EQUIP_SET_MAP = {s["key"]: s for s in EQUIP_SETS}

EQUIP_TIERS = [
    {"tier_index": 0,  "req_level": 1,   "set_key": "scout",    "epoch": "Кожа следопыта",  "color": "#22c55e"},
    {"tier_index": 1,  "req_level": 10,  "set_key": "scout",    "epoch": "Кожа следопыта",  "color": "#22c55e"},
    {"tier_index": 2,  "req_level": 20,  "set_key": "scout",    "epoch": "Кожа следопыта",  "color": "#22c55e"},
    {"tier_index": 3,  "req_level": 30,  "set_key": "warden",   "epoch": "Сталь стража",    "color": "#94a3b8"},
    {"tier_index": 4,  "req_level": 40,  "set_key": "warden",   "epoch": "Сталь стража",    "color": "#94a3b8"},
    {"tier_index": 5,  "req_level": 50,  "set_key": "mithril",  "epoch": "Мифрил рощи",     "color": "#2dd4bf"},
    {"tier_index": 6,  "req_level": 60,  "set_key": "mithril",  "epoch": "Мифрил рощи",     "color": "#2dd4bf"},
    {"tier_index": 7,  "req_level": 70,  "set_key": "ancients", "epoch": "Золото Древних",  "color": "#facc15"},
    {"tier_index": 8,  "req_level": 80,  "set_key": "ancients", "epoch": "Золото Древних",  "color": "#facc15"},
    {"tier_index": 9,  "req_level": 90,  "set_key": "abyss",    "epoch": "Сет Бездны",      "color": "#c026d3"},
    {"tier_index": 10, "req_level": 100, "set_key": "abyss",    "epoch": "Сет Бездны",      "color": "#c026d3"},
]
EQUIP_TIER_BY_LVL = {t["req_level"]: t for t in EQUIP_TIERS}
EQUIP_TIER_BY_IDX = {t["tier_index"]: t for t in EQUIP_TIERS}


def equip_tier_mult(tier_idx: int) -> float:
    return 1.0 + tier_idx * 0.55 + (tier_idx * tier_idx) * 0.08


def equip_shop_cost(tier_idx: int) -> dict[str, int]:
    if tier_idx <= 0:
        return {"gold": 0, "ore": 0, "ingots": 0}
    return {
        "gold": 300 + tier_idx * 550 + (tier_idx * tier_idx) * 180,
        "ore": 5 + tier_idx * 8,
        "ingots": 0 if tier_idx < 5 else (tier_idx - 4) * 2,
    }


def equip_item_name(slot: dict[str, Any], tier_idx: int) -> str:
    if tier_idx <= 0:
        return slot["starter"]
    t = EQUIP_TIER_BY_IDX.get(tier_idx, EQUIP_TIERS[0])
    return f"{slot['label']} ({t['epoch']}, Ур.{t['req_level']})"


EQUIP_MAX_ENHANCE = 15
EQUIP_RARITIES = {
    1: {"name": "Обычная",     "color": "#22c55e", "mult": 1.0},
    2: {"name": "Необычная",   "color": "#10b981", "mult": 1.2},
    3: {"name": "Редкая",      "color": "#38bdf8", "mult": 1.45},
    4: {"name": "Эпическая",   "color": "#a855f7", "mult": 1.75},
    5: {"name": "Легендарная", "color": "#facc15", "mult": 2.15},
}

EQUIP_SLOTS = [
    {"key": "helmet",    "side": "left",  "label": "Шлем",        "starter": "Шлем Следопыта",       "emoji": "🪖", "stat": "armor", "base": 4,   "per": 3,   "def_bonus": ("hp", 20)},
    {"key": "shoulders", "side": "left",  "label": "Наплечники",  "starter": "Наплечники Листвы",    "emoji": "🦺", "stat": "hp",    "base": 45,  "per": 24,  "def_bonus": ("armor", 2)},
    {"key": "chest",     "side": "left",  "label": "Нагрудник",   "starter": "Кираса Пограничья",    "emoji": "🥋", "stat": "hp",    "base": 70,  "per": 36,  "def_bonus": ("armor", 3)},
    {"key": "cloak",     "side": "left",  "label": "Плащ",        "starter": "Плащ Сумрака",         "emoji": "🧥", "stat": "armor", "base": 3,   "per": 2,   "def_bonus": ("hp", 25)},
    {"key": "gloves",    "side": "left",  "label": "Перчатки",    "starter": "Перчатки Ловчего",     "emoji": "🧤", "stat": "atk",   "base": 6,   "per": 4,   "def_bonus": ("crit", 0.6)},
    {"key": "belt",      "side": "left",  "label": "Пояс",        "starter": "Пояс Стража",          "emoji": "🎗️", "stat": "hp",    "base": 40,  "per": 20,  "def_bonus": ("armor", 2)},
    {"key": "boots",     "side": "left",  "label": "Сапоги",      "starter": "Сапоги Ветра",         "emoji": "👢", "stat": "hp",    "base": 35,  "per": 18,  "def_bonus": ("crit", 0.5)},
    {"key": "weapon",    "side": "right", "label": "Оружие",      "starter": "Клинок Эльфов",        "emoji": "⚔️", "stat": "atk",   "base": 12,  "per": 7,   "def_bonus": ("crit", 0.8)},
    {"key": "offhand",   "side": "right", "label": "Щит",         "starter": "Щит Рощи",             "emoji": "🛡️", "stat": "armor", "base": 6,   "per": 4,   "def_bonus": ("hp", 30)},
    {"key": "amulet",    "side": "right", "label": "Амулет",      "starter": "Амулет Зари",          "emoji": "📿", "stat": "hp",    "base": 50,  "per": 26,  "def_bonus": ("atk", 4)},
    {"key": "ring1",     "side": "right", "label": "Кольцо I",    "starter": "Кольцо Меткости",      "emoji": "💍", "stat": "crit",  "base": 1.5, "per": 0.6, "def_bonus": ("atk", 3)},
    {"key": "ring2",     "side": "right", "label": "Кольцо II",   "starter": "Перстень Силы",        "emoji": "💎", "stat": "atk",   "base": 9,   "per": 5,   "def_bonus": ("hp", 20)},
    {"key": "bracelet",  "side": "right", "label": "Браслет",     "starter": "Браслет Древних",      "emoji": "🧿", "stat": "crit",  "base": 1.2, "per": 0.5, "def_bonus": ("armor", 2)},
    {"key": "relic",     "side": "right", "label": "Реликвия",    "starter": "Реликвия Миродрева",   "emoji": "🏺", "stat": "atk",   "base": 11,  "per": 6,   "def_bonus": ("hp", 35)},
]
EQUIP_SLOT_MAP = {s["key"]: s for s in EQUIP_SLOTS}


def equip_rarity_for_level(enh: int) -> int:
    if enh >= 15:
        return 5
    if enh >= 10:
        return 4
    if enh >= 5:
        return 3
    if enh >= 3:
        return 2
    return 1


def equip_enhance_cost(enh: int) -> tuple[int, int]:
    gold = 120 + enh * 95 + (enh * enh) * 18
    ore = 2 + enh * 2
    return gold, ore


def equip_polish_cost(enh: int) -> tuple[int, int]:
    gold = 150 + enh * 50
    ingots = 1 + (1 if enh >= 10 else 0)
    return gold, ingots


def calc_equip_bonus_value(btype: str, rarity: int, enh: int, tier_idx: int, polish_pct: int, jitter: float = 1.0) -> float:
    """Честный расчёт доп. стата строго от качества (60–100%), ранга, заточки и тира."""
    q_mult = max(0.60, min(1.0, float(polish_pct) / 100.0))
    rar_mult = EQUIP_RARITIES.get(rarity, EQUIP_RARITIES[1])["mult"]
    enh_mult = 1.0 + max(0, int(enh)) * 0.08
    tier_mult = 1.0 + max(0, int(tier_idx)) * 0.25
    if btype == "hp":
        return float(max(10, int(round(36.0 * q_mult * rar_mult * enh_mult * tier_mult * jitter))))
    if btype == "atk":
        return float(max(2, int(round(6.5 * q_mult * rar_mult * enh_mult * tier_mult * jitter))))
    if btype == "armor":
        return float(max(2, int(round(4.5 * q_mult * rar_mult * enh_mult * tier_mult * jitter))))
    # crit %
    crit_mult = 1.0 + (max(1, int(rarity)) - 1) * 0.25 + max(0, int(enh)) * 0.04
    crit_tier = 1.0 + max(0, int(tier_idx)) * 0.08
    return round(max(0.4, 1.35 * q_mult * crit_mult * crit_tier * jitter), 1)


def roll_equip_bonus_tiered(rarity: int, enh: int, tier_idx: int, polish_pct: int = 80) -> tuple[str, float]:
    btype = random.choice(["hp", "atk", "armor", "crit"])
    # Небольшой контролируемый разброс ±4% вокруг точного коэффициента качества
    jitter = random.uniform(0.96, 1.04)
    val = calc_equip_bonus_value(btype, rarity, enh, tier_idx, polish_pct, jitter)
    return btype, val


def ensure_user_equipment(conn: sqlite3.Connection, user_id: int) -> None:
    existing = {
        r["slot_key"]
        for r in conn.execute("SELECT slot_key FROM lord_equipment WHERE user_id = ?", (user_id,)).fetchall()
    }
    for s in EQUIP_SLOTS:
        if s["key"] not in existing:
            btype, bval = s["def_bonus"]
            conn.execute(
                """
                INSERT INTO lord_equipment
                (user_id, slot_key, name, rarity, enhance_level, polish_pct, bonus_stat_type, bonus_stat_val)
                VALUES (?, ?, ?, 1, 0, 60, ?, ?)
                """,
                (user_id, s["key"], s["starter"], btype, float(bval)),
            )


def calc_equip_pure_base_val(slot: dict[str, Any], tier_idx: int) -> float:
    """Чистый базовый стат предмета по тиру (без заточки слота, шлифовки, чар и рун)."""
    raw = slot["base"] * equip_tier_mult(tier_idx)
    return round(raw, 1) if slot["stat"] == "crit" else int(round(raw))


def calc_equip_main_val(slot: dict[str, Any], enh: int, tier_idx: int, rar_mult: float, polish_pct: int) -> float:
    t_mult = equip_tier_mult(tier_idx)
    raw = (slot["base"] + enh * slot["per"]) * t_mult * rar_mult * (polish_pct / 100.0)
    return round(raw, 1) if slot["stat"] == "crit" else int(round(raw))


def serialize_equip_item(row: sqlite3.Row, base_lord_stats: Optional[dict[str, float]] = None) -> dict[str, Any]:
    slot = EQUIP_SLOT_MAP[row["slot_key"]]
    rar = EQUIP_RARITIES.get(row["rarity"], EQUIP_RARITIES[1])
    enh = int(row["enhance_level"])
    polish = int(row["polish_pct"])
    tier_idx = int(row["tier_index"] or 0)
    req_lvl = int(row["req_level"] or 1)
    t_info = EQUIP_TIER_BY_IDX.get(tier_idx, EQUIP_TIERS[0])
    main_val = calc_equip_main_val(slot, enh, tier_idx, rar["mult"], polish)
    btype = row["bonus_stat_type"]
    bval = round(float(row["bonus_stat_val"]), 1) if btype == "crit" else int(round(float(row["bonus_stat_val"])))

    pending = None
    if row["pending_polish_pct"] is not None:
        ppol = int(row["pending_polish_pct"])
        pmain_val = calc_equip_main_val(slot, enh, tier_idx, rar["mult"], ppol)
        pbtype = row["pending_bonus_type"] or "hp"
        pbval = round(float(row["pending_bonus_val"] or 0), 1) if pbtype == "crit" else int(round(float(row["pending_bonus_val"] or 0)))

        # Точная дельта Силы Лорда с учётом изменения базы И доп. стата
        cur_lp = 0
        pend_lp = 0
        if base_lord_stats is not None:
            def _apply_delta(stats: dict[str, float], st_type: str, st_val: float, sign: float) -> None:
                if st_type == "crit":
                    stats["crit"] = max(0.0, stats["crit"] + sign * (float(st_val) / 100.0))
                elif st_type in stats:
                    stats[st_type] = max(0.0, stats[st_type] + sign * float(st_val))

            cur_s = dict(base_lord_stats)
            pend_s = dict(base_lord_stats)
            _apply_delta(pend_s, slot["stat"], main_val, -1.0)
            _apply_delta(pend_s, btype, bval, -1.0)
            _apply_delta(pend_s, slot["stat"], pmain_val, 1.0)
            _apply_delta(pend_s, pbtype, pbval, 1.0)
            cur_lp = calc_lord_power_from_stats(cur_s)
            pend_lp = calc_lord_power_from_stats(pend_s)
            power_delta = pend_lp - cur_lp
        else:
            # Fallback delta if base_lord_stats not provided
            def _slot_pow(mt: str, mv: float, bt: str, bv: float) -> int:
                hp = (mv if mt == "hp" else 0) + (bv if bt == "hp" else 0)
                atk = (mv if mt == "atk" else 0) + (bv if bt == "atk" else 0)
                arm = (mv if mt == "armor" else 0) + (bv if bt == "armor" else 0)
                cr = ((mv if mt == "crit" else 0) + (bv if bt == "crit" else 0)) / 100.0
                return int(round(hp * 0.25 + atk * 3.0 + arm * 2.0 + cr * 40.0))

            power_delta = _slot_pow(slot["stat"], pmain_val, pbtype, pbval) - _slot_pow(slot["stat"], main_val, btype, bval)

        pending = {
            "polish_pct": ppol,
            "main_stat_type": slot["stat"],
            "main_stat_val": pmain_val,
            "bonus_stat_type": pbtype,
            "bonus_stat_val": pbval,
            "power_delta": int(power_delta),
            "current_lord_power": int(cur_lp),
            "pending_lord_power": int(pend_lp),
        }

    next_gold, next_ore = equip_enhance_cost(enh) if enh < EQUIP_MAX_ENHANCE else (0, 0)
    pol_gold, pol_ingots = equip_polish_cost(enh)
    return {
        "slot_key": row["slot_key"],
        "side": slot["side"],
        "label": slot["label"],
        "emoji": slot["emoji"],
        "name": row["name"],
        "req_level": req_lvl,
        "tier_index": tier_idx,
        "set_key": t_info["set_key"],
        "epoch_name": t_info["epoch"],
        "epoch_color": t_info["color"],
        "rarity": int(row["rarity"]),
        "rarity_name": rar["name"],
        "rarity_color": rar["color"],
        "enhance_level": enh,
        "polish_pct": polish,
        "main_stat_type": slot["stat"],
        "main_stat_val": main_val,
        "base_main_stat_val": calc_equip_pure_base_val(slot, tier_idx),
        "bonus_stat_type": btype,
        "bonus_stat_val": bval,
        "pending": pending,
        "enhance_cost": {"gold": next_gold, "ore": next_ore},
        "polish_cost": {"gold": pol_gold, "ingots": pol_ingots},
    }


def calc_lord_power_from_stats(stats: dict[str, float]) -> int:
    return int(
        round(
            float(stats.get("hp", 0.0)) * 0.25
            + float(stats.get("atk", 0.0)) * 3.0
            + float(stats.get("armor", 0.0)) * 2.0
            + min(1.5, max(0.0, float(stats.get("crit", 0.0)))) * 40.0
            + float(stats.get("execute_pct", 0.0)) * 18.0
            + float(stats.get("double_strike_pct", 0.0)) * 28.0
            + float(stats.get("evasion_pct", 0.0)) * 30.0
            + float(stats.get("regen_pct", 0.0)) * 42.0
        )
    )


def get_user_equipment_payload(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: Optional[dict[str, Any]] = None,
    fallback_lord_lvl: int = 1,
) -> dict[str, Any]:
    ensure_user_equipment(conn, user_id)
    rows = conn.execute("SELECT * FROM lord_equipment WHERE user_id = ?", (user_id,)).fetchall()
    by_key = {r["slot_key"]: r for r in rows}

    # First pass for totals & sets (track items-only vs sets-only for honest power_breakdown)
    raw_items = [serialize_equip_item(by_key[s["key"]]) for s in EQUIP_SLOTS if s["key"] in by_key]
    items_only_totals = {"hp": 0, "atk": 0, "armor": 0, "crit_pct": 0.0, "set_hp_pct": 0.0, "set_atk_pct": 0.0, "set_armor_pct": 0.0, "set_crit_pct": 0.0}
    for it in raw_items:
        mt, mv = it["main_stat_type"], it["main_stat_val"]
        if mt == "crit":
            items_only_totals["crit_pct"] = round(items_only_totals["crit_pct"] + float(mv), 1)
        else:
            items_only_totals[mt] += int(mv)
        bt, bv = it["bonus_stat_type"], it["bonus_stat_val"]
        if bt == "crit":
            items_only_totals["crit_pct"] = round(items_only_totals["crit_pct"] + float(bv), 1)
        elif bt in items_only_totals:
            items_only_totals[bt] += int(bv)
    totals = dict(items_only_totals)
    set_counts = {s["key"]: 0 for s in EQUIP_SETS}
    for it in raw_items:
        sk = it.get("set_key") or "scout"
        if sk in set_counts:
            set_counts[sk] += 1

    sets_payload = []
    for s in EQUIP_SETS:
        cnt = set_counts[s["key"]]
        th_list = []
        for th in s["thresholds"]:
            active = cnt >= th["count"]
            if active:
                totals["set_hp_pct"] = round(totals["set_hp_pct"] + float(th.get("hp_pct", 0.0)), 1)
                totals["set_atk_pct"] = round(totals["set_atk_pct"] + float(th.get("atk_pct", 0.0)), 1)
                totals["set_armor_pct"] = round(totals["set_armor_pct"] + float(th.get("armor_pct", 0.0)), 1)
                totals["set_crit_pct"] = round(totals["set_crit_pct"] + float(th.get("crit_pct", 0.0)), 1)
            th_list.append({"count": th["count"], "label": th["label"], "active": active})
        sets_payload.append({
            "key": s["key"],
            "name": s["name"],
            "color": s["color"],
            "lvl_range": s["lvl_range"],
            "equipped_count": cnt,
            "thresholds": th_list,
        })

    # Compute full unified Lord stats (with runes, enchants & talents) + honest power_breakdown
    base_lord_stats = None
    lord_power_val = 0
    showcase = None
    if save_obj is None:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user_id,)).fetchone()
        if urow:
            save_obj = json.loads(urow["save_json"]) if urow["save_json"] else {}
            fallback_lord_lvl = int(urow["lord_level"] or 1)
    if save_obj is not None:
        base_lord_stats = compute_lord_stats(conn, user_id, save_obj, fallback_lord_lvl, equip_totals_override=totals)
        lord_power_val = calc_lord_power_from_stats(base_lord_stats)
        items = [serialize_equip_item(by_key[s["key"]], base_lord_stats) for s in EQUIP_SLOTS if s["key"] in by_key]
        showcase = build_lord_showcase(conn, user_id, save_obj, fallback_lord_lvl, items_only_totals, totals, sets_payload)
    else:
        items = raw_items

    shop_tiers = [
        {**t, "mult": round(equip_tier_mult(t["tier_index"]), 2), "cost": equip_shop_cost(t["tier_index"])}
        for t in EQUIP_TIERS
    ]
    return {
        "items": items,
        "totals": totals,
        "sets": sets_payload,
        "shop_tiers": shop_tiers,
        "lord_power": lord_power_val,
        "showcase": showcase,
    }


# ============ ПАТРУЛИРОВАНИЕ (Выбор локации -> длительность -> таймер -> сбор) ============
PATROL_DURATIONS = {
    2:  {"hours": 2,  "energy": 15, "scale": 2.0,  "chest_chance": 0.10, "ingot_chance": 0.20, "bonus_label": ""},
    4:  {"hours": 4,  "energy": 25, "scale": 4.3,  "chest_chance": 0.20, "ingot_chance": 0.40, "bonus_label": ""},
    8:  {"hours": 8,  "energy": 45, "scale": 9.2,  "chest_chance": 0.38, "ingot_chance": 0.75, "bonus_label": "+бонус"},
    12: {"hours": 12, "energy": 60, "scale": 14.5, "chest_chance": 0.60, "ingot_chance": 1.00, "bonus_label": "+макс."},
}

REAGENT_DEFS = [
    {"key": "herb",          "name": "Травы рощи",       "emoji": "🌿", "icon": "reagents/herb.webp"},
    {"key": "ash_dust",      "name": "Огненная пыль",    "emoji": "🔥", "icon": "reagents/ash_dust.webp"},
    {"key": "stone_essence", "name": "Каменная эссенция","emoji": "🪨", "icon": "reagents/stone_essence.webp"},
    {"key": "rune_powder",   "name": "Рунический порошок","emoji": "✨", "icon": "reagents/rune_powder.webp"},
]
REAGENT_MAP = {r["key"]: r for r in REAGENT_DEFS}

PATROL_LOCATIONS = [
    {"key": "grove",         "name": "Лесная роща",       "req_ch": 0,  "mult": 1.0,  "chest_tier": 0, "reagent": "herb",          "reagent_hr": 2, "icon": "locations/patrol_grove.webp"},
    {"key": "ashlands",      "name": "Пепельные пустоши", "req_ch": 5,  "mult": 1.40, "chest_tier": 0, "reagent": "ash_dust",      "reagent_hr": 2, "icon": "locations/patrol_ashlands.webp"},
    {"key": "deep_caves",    "name": "Глубинные копи",    "req_ch": 10, "mult": 1.85, "chest_tier": 1, "reagent": "stone_essence", "reagent_hr": 2, "icon": "locations/patrol_deep_caves.webp"},
    {"key": "ancient_ruins", "name": "Древние руины",     "req_ch": 15, "mult": 2.40, "chest_tier": 2, "reagent": "rune_powder",   "reagent_hr": 2, "icon": "locations/patrol_ancient_ruins.webp"},
]
PATROL_LOC_MAP = {l["key"]: l for l in PATROL_LOCATIONS}
PATROL_CHEST_TYPES = {
    0: {"name": "Походный ящик",    "icon": "resources/chest_common.webp", "color": "#22c55e"},
    1: {"name": "Королевский ящик", "icon": "resources/chest_silver.webp", "color": "#38bdf8"},
    2: {"name": "Древний ящик",     "icon": "resources/chest_gold.webp",   "color": "#facc15"},
}

ALCHEMY_RECIPES = {
    "heal": {"gold": 60,  "reagent": "herb",          "reagent_cost": 2},
    "bomb": {"gold": 80,  "reagent": "ash_dust",      "reagent_cost": 2},
    "skin": {"gold": 75,  "reagent": "stone_essence", "reagent_cost": 2},
    "rage": {"gold": 100, "reagent": "rune_powder",   "reagent_cost": 2},
}


class PatrolSelectPayload(BaseModel):
    location_key: str
    duration_hours: Optional[int] = None


class PatrolStartPayload(BaseModel):
    location_key: str
    duration_hours: int


class AlchemyCraftPayload(BaseModel):
    potion_key: str

MINE_MAX_LEVEL = 35
MINE_SHIFT_BASE_MS = 4 * 3600 * 1000
MINE_SHIFT_EXTEND_MS = 4 * 3600 * 1000
MINE_SHIFT_MAX_MS = 12 * 3600 * 1000
MINE_EXTEND_GEM_COST = 10
MINE_BOOST_ENERGY_COST = 15
MINE_BOOST3_GEM_COST = 15
MINE_BOOST_DURATION_MS = 2 * 3600 * 1000
MINE_BOOST_MAX_MS = 12 * 3600 * 1000
MINE_DIG_DAILY_MAX = 5
ARENA_BASE_DAILY_TICKETS = 5
ARENA_MAX_DAILY_ADS = 3
MINE_DEFS = [
    {"key": "gold_mine",   "name": "Золотой прииск",    "emoji": "🪙", "res": "gold", "res_label": "Золото",       "base_hr": 160.0, "per_lvl_hr": 55.0, "req_ch": 0, "req_lvl": 1},
    {"key": "iron_mine",   "name": "Железная жила",     "emoji": "⛏️", "res": "ore",  "res_label": "Железная руда","base_hr": 4.0,   "per_lvl_hr": 1.6,  "req_ch": 0, "req_lvl": 1},
    {"key": "timber_camp", "name": "Лесопилка рощи",    "emoji": "🪵", "res": "wood", "res_label": "Древесина",    "base_hr": 45.0,  "per_lvl_hr": 18.0, "req_ch": 0, "req_lvl": 1},
    {"key": "gem_quarry",  "name": "Кристальный карьер","emoji": "💎", "res": "gems", "res_label": "Самоцветы",    "base_hr": 2.0,   "per_lvl_hr": 0.65, "req_ch": 5, "req_lvl": 15},
]
MINE_DEF_MAP = {m["key"]: m for m in MINE_DEFS}


def get_server_day(now_dt: Optional[datetime] = None) -> str:
    dt = now_dt or datetime.now(timezone.utc)
    return (dt - timedelta(hours=4)).strftime("%Y-%m-%d")


class MineActionPayload(BaseModel):
    mine_key: str = "all"


class MineUpgradePayload(BaseModel):
    mine_key: str
    upgrade_type: str = "rate"


class MineBoostPayload(BaseModel):
    mine_key: str
    mult: int = 2


STAGES_PER_CHAPTER = 11
TOTAL_CAMPAIGN_STAGES = 20 * STAGES_PER_CHAPTER


def migrate_campaign_11_save(save_obj: Optional[dict[str, Any]]) -> bool:
    if not isinstance(save_obj, dict):
        return False
    camp = save_obj.get("campaign")
    if not isinstance(camp, dict):
        camp = {"cleared": 0}
        save_obj["campaign"] = camp
    if camp.get("v11"):
        return False
    old_cleared = max(0, int(camp.get("cleared") or 0))
    if old_cleared > 0:
        old_ch = old_cleared // 10
        old_st = old_cleared % 10
        camp["cleared"] = min(TOTAL_CAMPAIGN_STAGES, old_ch * STAGES_PER_CHAPTER + old_st)
    camp["v11"] = True
    return True


def _eff_levels(lvl: int) -> int:
    lvl = max(0, int(lvl or 0))
    return lvl + (lvl // 5)


ENERGY_FULL_REGEN_SEC = 7200.0
ENERGY_BASE = 100
ENERGY_PER_ACC_LVL = 2


def calc_max_energy(save_obj: Optional[dict[str, Any]], user_lord_lvl: int = 1) -> int:
    s = save_obj or {}
    acc_lvl = max(1, int((s.get("player") or {}).get("level") or user_lord_lvl or 1))
    stam = max(0, int(((s.get("training") or {}).get("stamina")) or 0))
    return ENERGY_BASE + max(0, acc_lvl - 1) * ENERGY_PER_ACC_LVL + _eff_levels(stam) * 3


def sync_energy_state(save_obj: Optional[dict[str, Any]], user_lord_lvl: int, now_ms: int) -> dict[str, Any]:
    max_en = calc_max_energy(save_obj, user_lord_lvl)
    sec_per_energy = ENERGY_FULL_REGEN_SEC / float(max(1, max_en))
    step_ms = sec_per_energy * 1000.0
    energy_per_min = round(60.0 / sec_per_energy, 3)

    if not isinstance(save_obj, dict):
        return {
            "max_energy": max_en,
            "sec_per_energy": round(sec_per_energy, 4),
            "energy_full_in_sec": 0,
            "energy_per_min": energy_per_min,
            "changed": False,
        }

    changed = False
    raw_en = save_obj.get("energy")
    cur_en = max(0, int(raw_en)) if raw_en is not None else max_en
    if raw_en is None:
        changed = True

    raw_ts = save_obj.get("energyTs")
    energy_ts = float(raw_ts) if isinstance(raw_ts, (int, float)) else float(now_ms)
    if energy_ts > now_ms:
        energy_ts = float(now_ms)
        changed = True

    if cur_en >= max_en:
        # Не срезаем оверкап, если энергии уже больше максимума
        if energy_ts != float(now_ms):
            energy_ts = float(now_ms)
            changed = True
        full_in_sec = 0
    else:
        elapsed_ms = max(0.0, float(now_ms) - energy_ts)
        gained = int((elapsed_ms / 1000.0) / sec_per_energy)
        if gained > 0:
            cur_en = min(max_en, cur_en + gained)
            if cur_en >= max_en:
                energy_ts = float(now_ms)
            else:
                energy_ts = energy_ts + gained * step_ms
            changed = True
        if cur_en >= max_en:
            full_in_sec = 0
        else:
            missing = max_en - cur_en
            rem_cur_sec = max(0.0, sec_per_energy - ((float(now_ms) - energy_ts) / 1000.0))
            full_in_sec = max(1, int(math.ceil(rem_cur_sec + (missing - 1) * sec_per_energy)))

    save_obj["energy"] = cur_en
    save_obj["energyTs"] = energy_ts
    return {
        "max_energy": max_en,
        "sec_per_energy": round(sec_per_energy, 4),
        "energy_full_in_sec": full_in_sec,
        "energy_per_min": energy_per_min,
        "changed": changed,
    }


LORD_TALENT_MAX_LVL = 20
LORD_TALENT_NODES = [
    {"key": "resilience", "name": "Стойкость",      "max_rank": LORD_TALENT_MAX_LVL},
    {"key": "armor",      "name": "Стальной щит",   "max_rank": LORD_TALENT_MAX_LVL},
    {"key": "armor_pen",  "name": "Пробитие брони", "max_rank": LORD_TALENT_MAX_LVL},
    {"key": "crit_dmg",   "name": "Крит. урон",     "max_rank": LORD_TALENT_MAX_LVL},
    {"key": "army_boost", "name": "Усиление Армии", "max_rank": LORD_TALENT_MAX_LVL},
]
LORD_TALENT_MAP = {n["key"]: n for n in LORD_TALENT_NODES}


def talent_upgrade_cost(cur_lvl: int) -> int:
    return int(round(80 * (1.35 ** max(0, int(cur_lvl))) / 5.0)) * 5


class TalentUpgradePayload(BaseModel):
    node_key: str


def get_lord_talents_payload(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: Optional[dict[str, Any]],
    user_lord_lvl: int = 1,
) -> dict[str, Any]:
    lord_lvl = max(1, int(((save_obj or {}).get("player") or {}).get("level") or user_lord_lvl or 1))
    row = conn.execute(
        "SELECT talents_json FROM lord_talents WHERE user_id = ?", (user_id,)
    ).fetchone()
    now_iso = utc_now_iso()
    if row is None:
        init_ranks = {}
        if isinstance(save_obj, dict) and isinstance(save_obj.get("lord_talents"), dict):
            for k, v in save_obj["lord_talents"].items():
                if k in LORD_TALENT_MAP:
                    init_ranks[k] = max(0, min(LORD_TALENT_MAX_LVL, int(v or 0)))
        conn.execute(
            "INSERT INTO lord_talents (user_id, talents_json, reset_count, updated_at) VALUES (?, ?, 0, ?)",
            (user_id, json.dumps(init_ranks), now_iso),
        )
        ranks_raw = init_ranks
    else:
        try:
            ranks_raw = json.loads(row["talents_json"] or "{}")
        except Exception:
            ranks_raw = {}

    ranks = {
        n["key"]: max(0, min(LORD_TALENT_MAX_LVL, int(ranks_raw.get(n["key"]) or 0)))
        for n in LORD_TALENT_NODES
    }
    talent_cap = min(LORD_TALENT_MAX_LVL, max(1, lord_lvl // 5))
    next_limit_lvl = ((talent_cap + 1) * 5) if talent_cap < LORD_TALENT_MAX_LVL else None
    costs = {
        n["key"]: (talent_upgrade_cost(ranks[n["key"]]) if ranks[n["key"]] < LORD_TALENT_MAX_LVL else 0)
        for n in LORD_TALENT_NODES
    }
    bonuses = {
        "resilience_lord": round(ranks["resilience"] * 0.02, 4),
        "resilience_army": round(ranks["resilience"] * 0.01, 4),
        "armor_lord": ranks["armor"] * 8,
        "armor_army": ranks["armor"] * 4,
        "armor_pen_lord": round(ranks["armor_pen"] * 0.025, 4),
        "armor_pen_army": round(ranks["armor_pen"] * 0.015, 4),
        "crit_dmg_lord": round(ranks["crit_dmg"] * 0.06, 4),
        "crit_dmg_army": round(ranks["crit_dmg"] * 0.03, 4),
        "army_hp_pct": round(ranks["army_boost"] * 0.03, 4),
        "army_atk_pct": round(ranks["army_boost"] * 0.03, 4),
    }
    return {
        "ranks": ranks,
        "max_level": LORD_TALENT_MAX_LVL,
        "talent_cap": talent_cap,
        "next_limit_lvl": next_limit_lvl,
        "costs": costs,
        "bonuses": bonuses,
    }


def _progress_from_save(save_obj: Optional[dict[str, Any]], user_lord_lvl: int = 1) -> tuple[int, int]:
    s = save_obj or {}
    migrate_campaign_11_save(s)
    lvl = max(1, int((s.get("player") or {}).get("level") or user_lord_lvl or 1))
    cleared = int((s.get("campaign") or {}).get("cleared") or 0)
    chapters = cleared // STAGES_PER_CHAPTER
    return lvl, chapters


def ensure_user_reagents(conn: sqlite3.Connection, user_id: int) -> None:
    existing = {
        r["reagent_key"]
        for r in conn.execute("SELECT reagent_key FROM user_reagents WHERE user_id = ?", (user_id,)).fetchall()
    }
    for rg in REAGENT_DEFS:
        if rg["key"] not in existing:
            conn.execute(
                "INSERT INTO user_reagents (user_id, reagent_key, amount) VALUES (?, ?, 0)",
                (user_id, rg["key"]),
            )


def get_user_reagents(conn: sqlite3.Connection, user_id: int) -> dict[str, int]:
    ensure_user_reagents(conn, user_id)
    rows = conn.execute("SELECT reagent_key, amount FROM user_reagents WHERE user_id = ?", (user_id,)).fetchall()
    res = {r["key"]: 0 for r in REAGENT_DEFS}
    for row in rows:
        if row["reagent_key"] in res:
            res[row["reagent_key"]] = int(row["amount"])
    return res


def patrol_hourly_rates(lord_lvl: int, chapters: int, loc_key: str = "grove") -> dict[str, int]:
    loc = PATROL_LOC_MAP.get(loc_key, PATROL_LOCATIONS[0])
    m = loc["mult"]
    return {
        "gold": int(round((120 + lord_lvl * 18 + chapters * 45) * m)),
        "xp": int(round((30 + lord_lvl * 6 + chapters * 14) * m)),
        "ore": int(round((3 + chapters + lord_lvl // 4) * m)),
        "scrolls": int(round((2 + chapters // 2 + lord_lvl // 8) * m)),
        "wood": int(round((24 + chapters * 8 + lord_lvl * 2) * m)),
        "reagent": int(loc["reagent_hr"]),
    }


def patrol_duration_preview(lord_lvl: int, chapters: int, loc_key: str, dur_hours: int) -> dict[str, Any]:
    loc = PATROL_LOC_MAP.get(loc_key, PATROL_LOCATIONS[0])
    dur = PATROL_DURATIONS.get(dur_hours, PATROL_DURATIONS[2])
    rates = patrol_hourly_rates(lord_lvl, chapters, loc["key"])
    sc = dur["scale"]
    chest_chance = min(0.85, round(dur["chest_chance"] + loc["req_ch"] * 0.01, 2))
    chest_info = PATROL_CHEST_TYPES[loc["chest_tier"]]
    return {
        "hours": dur["hours"],
        "energy": dur["energy"],
        "bonus_label": dur["bonus_label"],
        "gold": int(round(rates["gold"] * sc)),
        "xp": int(round(rates["xp"] * sc)),
        "ore": int(round(rates["ore"] * sc)),
        "scrolls": int(round(rates["scrolls"] * sc)),
        "wood": int(round(rates["wood"] * sc)),
        "reagent": max(1, int(round(rates["reagent"] * dur["hours"]))),
        "chest_chance_pct": int(round(chest_chance * 100)),
        "chest_name": chest_info["name"],
        "chest_icon": chest_info["icon"],
        "ingot_chance_pct": int(round(dur["ingot_chance"] * 100)),
        "guaranteed_ingots": 1 if dur["ingot_chance"] >= 1.0 else 0,
    }


def ensure_patrol_state(conn: sqlite3.Connection, user_id: int, now_ms: int) -> sqlite3.Row:
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    row = conn.execute("SELECT * FROM patrol_state WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        conn.execute(
            """
            INSERT INTO patrol_state
            (user_id, last_claim_ts, quick_runs_today, last_quick_date, active_location, status, duration_hours, patrol_start_ts, patrol_end_ts)
            VALUES (?, ?, 0, ?, 'grove', 'idle', 2, 0, 0)
            """,
            (user_id, now_ms, today),
        )
        row = conn.execute("SELECT * FROM patrol_state WHERE user_id = ?", (user_id,)).fetchone()
    elif row["last_quick_date"] != today:
        conn.execute(
            "UPDATE patrol_state SET quick_runs_today = 0, last_quick_date = ? WHERE user_id = ?",
            (today, user_id),
        )
        row = conn.execute("SELECT * FROM patrol_state WHERE user_id = ?", (user_id,)).fetchone()
    return row


def _patrol_live_status(row: sqlite3.Row, now_ms: int) -> tuple[str, int, int]:
    raw_status = row["status"] if "status" in row.keys() else "idle"
    start_ts = int(row["patrol_start_ts"] or 0) if "patrol_start_ts" in row.keys() else 0
    end_ts = int(row["patrol_end_ts"] or 0) if "patrol_end_ts" in row.keys() else 0
    if raw_status == "active" and end_ts > 0:
        if now_ms < end_ts:
            rem = max(1, int(math.ceil((end_ts - now_ms) / 1000.0)))
            tot = max(1, int(round((end_ts - start_ts) / 1000.0)))
            return "running", rem, tot
        tot = max(1, int(round((end_ts - start_ts) / 1000.0)))
        return "ready", 0, tot
    return "idle", 0, 0


def get_patrol_payload(conn: sqlite3.Connection, user_id: int, save_obj: Optional[dict[str, Any]], user_lord_lvl: int = 1) -> dict[str, Any]:
    now_ms = utc_now_ms()
    row = ensure_patrol_state(conn, user_id, now_ms)
    reagents = get_user_reagents(conn, user_id)
    lord_lvl, chapters = _progress_from_save(save_obj, user_lord_lvl)
    active_loc_key = row["active_location"] if (row["active_location"] in PATROL_LOC_MAP) else "grove"
    active_loc = PATROL_LOC_MAP[active_loc_key]
    dur_hours = int(row["duration_hours"] or 2) if "duration_hours" in row.keys() else 2
    if dur_hours not in PATROL_DURATIONS:
        dur_hours = 2

    live_status, remaining_sec, total_sec = _patrol_live_status(row, now_ms)
    preview = patrol_duration_preview(lord_lvl, chapters, active_loc_key, dur_hours)
    durations = [patrol_duration_preview(lord_lvl, chapters, active_loc_key, h) for h in (2, 4, 8, 12)]

    locations = []
    for l in PATROL_LOCATIONS:
        rg = REAGENT_MAP[l["reagent"]]
        locations.append({
            **l,
            "unlocked": chapters >= l["req_ch"],
            "reagent_name": rg["name"],
            "reagent_icon": rg["icon"],
            "chest_name": PATROL_CHEST_TYPES[l["chest_tier"]]["name"],
        })
    rg_active = REAGENT_MAP[active_loc["reagent"]]
    return {
        "status": live_status,
        "locked": live_status != "idle",
        "active_location": active_loc_key,
        "duration_hours": dur_hours,
        "patrol_start_ts": int(row["patrol_start_ts"] or 0),
        "patrol_end_ts": int(row["patrol_end_ts"] or 0),
        "remaining_sec": remaining_sec,
        "total_sec": total_sec,
        "active_reagent": {"key": rg_active["key"], "name": rg_active["name"], "icon": rg_active["icon"]},
        "locations": locations,
        "reagents": reagents,
        "preview": preview,
        "durations": durations,
        "server_time_ms": now_ms,
    }


def ensure_user_mines(conn: sqlite3.Connection, user_id: int, now_ms: int) -> None:
    existing = {
        r["mine_key"]
        for r in conn.execute("SELECT mine_key FROM user_mines WHERE user_id = ?", (user_id,)).fetchall()
    }
    for m in MINE_DEFS:
        if m["key"] not in existing:
            conn.execute(
                """
                INSERT INTO user_mines
                (user_id, mine_key, level, rate_level, cart_level, last_claim_ts, boost_until_ts, boost_mult, boost_x2_until_ts, boost_x3_until_ts, mine_start_ts, mine_end_ts, stored_amount)
                VALUES (?, ?, 1, 1, 1, ?, 0, 1, 0, 0, 0, 0, 0)
                """,
                (user_id, m["key"], now_ms),
            )


def sync_arena_state(conn: sqlite3.Connection, user_id: int, save_obj: Optional[dict[str, Any]]) -> dict[str, Any]:
    """Single source of truth in game.db for Arena tickets & daily bonus (reset at 04:00 UTC)."""
    srv_day = get_server_day()
    row = conn.execute("SELECT * FROM user_arena_state WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        seed_t = 5
        seed_td = srv_day
        seed_ac = 0
        seed_ad = srv_day
        if isinstance(save_obj, dict):
            if save_obj.get("arena_tickets") is not None:
                seed_t = max(0, int(save_obj.get("arena_tickets") or 0))
            if save_obj.get("arena_ticket_day"):
                seed_td = str(save_obj.get("arena_ticket_day"))
            if save_obj.get("ad_ticket_claims") is not None:
                seed_ac = max(0, min(ARENA_MAX_DAILY_ADS, int(save_obj.get("ad_ticket_claims") or 0)))
            if save_obj.get("ad_ticket_day"):
                seed_ad = str(save_obj.get("ad_ticket_day"))
        conn.execute(
            "INSERT INTO user_arena_state (user_id, tickets, ticket_day, ad_claims, ad_day) VALUES (?, ?, ?, ?, ?)",
            (user_id, seed_t, seed_td, seed_ac, seed_ad),
        )
        row = conn.execute("SELECT * FROM user_arena_state WHERE user_id = ?", (user_id,)).fetchone()

    tickets = max(0, int(row["tickets"] or 0))
    ticket_day = str(row["ticket_day"] or "")
    ad_claims = max(0, int(row["ad_claims"] or 0))
    ad_day = str(row["ad_day"] or "")
    changed = False

    if ticket_day != srv_day:
        ticket_day = srv_day
        if tickets < ARENA_BASE_DAILY_TICKETS:
            tickets = ARENA_BASE_DAILY_TICKETS
        changed = True
    if ad_day != srv_day:
        ad_day = srv_day
        ad_claims = 0
        changed = True

    if changed:
        conn.execute(
            "UPDATE user_arena_state SET tickets = ?, ticket_day = ?, ad_claims = ?, ad_day = ? WHERE user_id = ?",
            (tickets, ticket_day, ad_claims, ad_day, user_id),
        )

    if isinstance(save_obj, dict):
        if (
            save_obj.get("arena_tickets") != tickets
            or save_obj.get("arena_ticket_day") != ticket_day
            or save_obj.get("ad_ticket_claims") != ad_claims
            or save_obj.get("ad_ticket_day") != ad_day
        ):
            save_obj["arena_tickets"] = tickets
            save_obj["arena_ticket_day"] = ticket_day
            save_obj["ad_ticket_claims"] = ad_claims
            save_obj["ad_ticket_day"] = ad_day
            changed = True

    return {
        "arena_tickets": tickets,
        "arena_ticket_day": ticket_day,
        "ad_ticket_claims": ad_claims,
        "ad_ticket_day": ad_day,
        "ad_left": max(0, ARENA_MAX_DAILY_ADS - ad_claims),
        "changed": changed,
    }


def ensure_dig_state(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row:
    srv_day = get_server_day()
    row = conn.execute("SELECT * FROM user_dig_state WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        conn.execute(
            "INSERT INTO user_dig_state (user_id, dig_date, digs_used) VALUES (?, ?, 0)",
            (user_id, srv_day),
        )
        row = conn.execute("SELECT * FROM user_dig_state WHERE user_id = ?", (user_id,)).fetchone()
    elif row["dig_date"] != srv_day:
        conn.execute(
            "UPDATE user_dig_state SET dig_date = ?, digs_used = 0 WHERE user_id = ?",
            (srv_day, user_id),
        )
        row = conn.execute("SELECT * FROM user_dig_state WHERE user_id = ?", (user_id,)).fetchone()
    return row


def mine_upgrade_cost(mdef: dict[str, Any], lvl: int, upgrade_type: str = "rate") -> dict[str, int]:
    base_gold = 220 if upgrade_type == "rate" else 180
    step_gold = 140 if upgrade_type == "rate" else 115
    quad_gold = 20 if upgrade_type == "rate" else 16
    gold = base_gold + lvl * step_gold + (lvl * lvl) * quad_gold
    if mdef["key"] == "timber_camp":
        return {"gold": gold, "ore": 4 + lvl * 3, "wood": 0}
    return {"gold": gold, "wood": 40 + lvl * 25, "ore": 0}


def _mine_boost_bounds(row: sqlite3.Row) -> tuple[int, int]:
    keys = row.keys()
    b2 = int(row["boost_x2_until_ts"] or 0) if "boost_x2_until_ts" in keys else 0
    b3 = int(row["boost_x3_until_ts"] or 0) if "boost_x3_until_ts" in keys else 0
    if b2 == 0 and b3 == 0:
        legacy_u = int(row["boost_until_ts"] or 0)
        legacy_m = int(row["boost_mult"] or 1) if "boost_mult" in keys else 1
        if legacy_u > 0:
            if legacy_m >= 3:
                b3 = legacy_u
            else:
                b2 = legacy_u
    return b2, b3


def _calc_mine_live_acc(row: sqlite3.Row, mdef: dict[str, Any], rate_hr: float, cap_amount: int, now_ms: int) -> tuple[float, int, int]:
    last_ts = int(row["last_claim_ts"] or 0)
    start_ts = int(row["mine_start_ts"] or 0) if "mine_start_ts" in row.keys() else 0
    end_ts = int(row["mine_end_ts"] or 0) if "mine_end_ts" in row.keys() else 0
    stored = float(row["stored_amount"] or 0.0) if "stored_amount" in row.keys() else 0.0
    b2_until, b3_until = _mine_boost_bounds(row)

    eff_hours = 0.0
    if start_ts > 0 and end_ts > start_ts:
        prod_start = max(last_ts, start_ts)
        prod_end = min(now_ms, end_ts)
        if prod_end > prod_start:
            # Independent boost intervals: highest active multiplier wins, never carries x2 time into x3.
            t3 = min(prod_end, max(prod_start, b3_until)) if b3_until > prod_start else prod_start
            t2 = min(prod_end, max(t3, b2_until)) if b2_until > t3 else t3
            base_ms = prod_end - prod_start
            extra_ms = (t3 - prod_start) * 2 + (t2 - t3) * 1
            eff_hours = (base_ms + extra_ms) / 3600000.0

    raw_acc = min(float(cap_amount), stored + rate_hr * eff_hours)
    accumulated = min(cap_amount, int(raw_acc))
    bonus_ingots = 0
    if mdef["key"] == "gem_quarry" and raw_acc > 0:
        bonus_ingots = min(3, int((raw_acc / max(0.1, rate_hr)) // 4))
    return raw_acc, accumulated, bonus_ingots


def _materialize_mine(conn: sqlite3.Connection, row: sqlite3.Row, user_id: int, now_ms: int) -> None:
    mdef = MINE_DEF_MAP[row["mine_key"]]
    rate_lvl = int(row["rate_level"]) if "rate_level" in row.keys() else int(row["level"])
    cart_lvl = int(row["cart_level"]) if "cart_level" in row.keys() else int(row["level"])
    rate_hr = round(mdef["base_hr"] + (rate_lvl - 1) * mdef["per_lvl_hr"], 2)
    cap_hours = round(4.0 + (cart_lvl - 1) * 0.6, 2)
    cap_amount = max(1, int(round(rate_hr * cap_hours)))
    raw_acc, _, _ = _calc_mine_live_acc(row, mdef, rate_hr, cap_amount, now_ms)
    conn.execute(
        "UPDATE user_mines SET stored_amount = ?, last_claim_ts = ? WHERE user_id = ? AND mine_key = ?",
        (raw_acc, now_ms, user_id, row["mine_key"]),
    )


def serialize_mine(row: sqlite3.Row, lord_lvl: int, chapters: int, now_ms: int) -> dict[str, Any]:
    mdef = MINE_DEF_MAP[row["mine_key"]]
    rate_lvl = int(row["rate_level"]) if "rate_level" in row.keys() else int(row["level"])
    cart_lvl = int(row["cart_level"]) if "cart_level" in row.keys() else int(row["level"])
    unlocked = (chapters >= mdef["req_ch"]) or (lord_lvl >= mdef["req_lvl"])
    rate_hr = round(mdef["base_hr"] + (rate_lvl - 1) * mdef["per_lvl_hr"], 2)
    cap_hours = round(4.0 + (cart_lvl - 1) * 0.6, 2)
    cap_amount = max(1, int(round(rate_hr * cap_hours)))

    start_ts = int(row["mine_start_ts"] or 0) if "mine_start_ts" in row.keys() else 0
    end_ts = int(row["mine_end_ts"] or 0) if "mine_end_ts" in row.keys() else 0
    is_running = unlocked and end_ts > 0 and now_ms < end_ts
    shift_rem_sec = max(0, int(math.ceil((end_ts - now_ms) / 1000.0))) if is_running else 0
    shift_total_sec = max(1, int(round((end_ts - start_ts) / 1000.0))) if is_running else int(MINE_SHIFT_BASE_MS // 1000)
    can_extend = is_running and (end_ts - now_ms) <= (MINE_SHIFT_MAX_MS - MINE_SHIFT_EXTEND_MS)

    b2_until, b3_until = _mine_boost_bounds(row)
    boost_x3_active = b3_until > now_ms
    boost_x2_active = b2_until > now_ms
    boost_active = boost_x3_active or boost_x2_active
    boost_mult = 3 if boost_x3_active else (2 if boost_x2_active else 1)
    boost_until = b3_until if boost_x3_active else (b2_until if boost_x2_active else 0)
    b2_rem_ms = max(0, b2_until - now_ms)
    b3_rem_ms = max(0, b3_until - now_ms)
    can_boost_x2 = unlocked and (not boost_x3_active) and (b2_rem_ms < MINE_BOOST_MAX_MS - 5000)
    can_boost_x3 = unlocked and (b3_rem_ms < MINE_BOOST_MAX_MS - 5000)

    if not unlocked:
        raw_acc, accumulated, bonus_ingots, fill_pct = 0.0, 0, 0, 0
    else:
        raw_acc, accumulated, bonus_ingots = _calc_mine_live_acc(row, mdef, rate_hr, cap_amount, now_ms)
        fill_pct = min(100, int(round((accumulated / cap_amount) * 100))) if cap_amount > 0 else 0

    return {
        "mine_key": mdef["key"],
        "name": mdef["name"],
        "emoji": mdef["emoji"],
        "res": mdef["res"],
        "res_label": mdef["res_label"],
        "rate_level": rate_lvl,
        "cart_level": cart_lvl,
        "max_level": MINE_MAX_LEVEL,
        "unlocked": unlocked,
        "req_ch": mdef["req_ch"],
        "req_lvl": mdef["req_lvl"],
        "rate_hr": rate_hr,
        "cap_hours": cap_hours,
        "cap_amount": cap_amount,
        "stored_amount": round(float(row["stored_amount"] or 0.0), 4),
        "accumulated": accumulated,
        "bonus_ingots": bonus_ingots,
        "fill_pct": fill_pct,
        "is_running": is_running,
        "can_extend": can_extend,
        "mine_start_ts": start_ts,
        "mine_end_ts": end_ts,
        "shift_rem_sec": shift_rem_sec,
        "shift_total_sec": shift_total_sec,
        "last_claim_ts": int(row["last_claim_ts"] or 0),
        "boost_until_ts": boost_until,
        "boost_x2_until_ts": b2_until,
        "boost_x3_until_ts": b3_until,
        "boost_active": boost_active,
        "boost_mult": boost_mult,
        "boost_x2_active": boost_x2_active,
        "boost_x3_active": boost_x3_active,
        "boost_left_sec": max(0, int(math.ceil((boost_until - now_ms) / 1000.0))) if boost_active else 0,
        "boost_x2_left_sec": max(0, int(math.ceil(b2_rem_ms / 1000.0))) if boost_x2_active else 0,
        "boost_x3_left_sec": max(0, int(math.ceil(b3_rem_ms / 1000.0))) if boost_x3_active else 0,
        "can_boost_x2": can_boost_x2,
        "can_boost_x3": can_boost_x3,
        "boost_max_hours": int(MINE_BOOST_MAX_MS // 3600000),
        "rate_upgrade_cost": mine_upgrade_cost(mdef, rate_lvl, "rate") if rate_lvl < MINE_MAX_LEVEL else {"gold": 0, "wood": 0, "ore": 0},
        "cart_upgrade_cost": mine_upgrade_cost(mdef, cart_lvl, "cart") if cart_lvl < MINE_MAX_LEVEL else {"gold": 0, "wood": 0, "ore": 0},
    }


def get_mines_payload(conn: sqlite3.Connection, user_id: int, save_obj: Optional[dict[str, Any]], user_lord_lvl: int = 1) -> dict[str, Any]:
    now_ms = utc_now_ms()
    ensure_user_mines(conn, user_id, now_ms)
    dig_row = ensure_dig_state(conn, user_id)
    lord_lvl, chapters = _progress_from_save(save_obj, user_lord_lvl)
    rows = conn.execute("SELECT * FROM user_mines WHERE user_id = ?", (user_id,)).fetchall()
    by_key = {r["mine_key"]: r for r in rows}
    mines = [serialize_mine(by_key[m["key"]], lord_lvl, chapters, now_ms) for m in MINE_DEFS if m["key"] in by_key]
    unlocked_mines = [m for m in mines if m["unlocked"]]
    avg_fill = int(round(sum(m["fill_pct"] for m in unlocked_mines) / len(unlocked_mines))) if unlocked_mines else 0
    any_ready_20 = any(m["fill_pct"] >= 20 and m["accumulated"] > 0 for m in unlocked_mines)
    any_idle = any(not m["is_running"] and m["accumulated"] < m["cap_amount"] for m in unlocked_mines)
    digs_used = int(dig_row["digs_used"] or 0)
    return {
        "mines": mines,
        "unlocked_count": len(unlocked_mines),
        "active_count": sum(1 for m in unlocked_mines if m["is_running"]),
        "any_idle": any_idle,
        "avg_fill_pct": avg_fill,
        "any_ready_20": any_ready_20,
        "boost_energy_cost": MINE_BOOST_ENERGY_COST,
        "boost3_gem_cost": MINE_BOOST3_GEM_COST,
        "extend_gem_cost": MINE_EXTEND_GEM_COST,
        "dig_used": digs_used,
        "dig_max": MINE_DIG_DAILY_MAX,
        "dig_left": max(0, MINE_DIG_DAILY_MAX - digs_used),
        "dig_day": dig_row["dig_date"],
        "server_time_ms": now_ms,
    }


app = FastAPI(
    title="Наследие Эльфов — Elven Legacy: Rift Awakening",
    version="1.1.0",
)

init_db()


@app.middleware("http")
async def no_cache_code_assets(request, call_next):
    response = await call_next(request)
    if request.url.path.endswith((".js", ".css", ".html")) or request.url.path == "/":
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return response


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")
templates = Jinja2Templates(directory=str(BASE_DIR / "templates"))


@app.get("/")
async def index(request: Request):
    return templates.TemplateResponse(
        request,
        "index.html",
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )


@app.get("/api/assets")
async def list_unit_assets():
    """Return available .webp unit icons so the client renders real assets without 404s."""
    files = sorted(p.stem for p in UNITS_DIR.glob("*.webp") if p.is_file())
    return JSONResponse({"units": files, "count": len(files)})


@app.get("/api/health")
async def health():
    return {"status": "ok", "game": "Elven Legacy: Rift Awakening", "server_time_ms": utc_now_ms()}


@app.post("/api/register")
async def register(payload: RegisterPayload):
    username = payload.username.strip()
    if len(username) < 3 or len(username) > 20:
        raise HTTPException(status_code=400, detail="Логин должен быть от 3 до 20 символов")
    if len(payload.password) < 4:
        raise HTTPException(status_code=400, detail="Пароль должен быть не короче 4 символов")

    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = payload.initial_save
    if save_obj is not None:
        if typeof_energy := save_obj.get("energyTs"):
            if isinstance(typeof_energy, (int, float)) and typeof_energy > now_ms:
                save_obj["energyTs"] = now_ms
        lord_lvl = int((save_obj.get("player") or {}).get("level") or payload.lord_level or 1)
    else:
        lord_lvl = max(1, int(payload.lord_level or 1))
    total_power = max(0, int(payload.total_power or 0))
    if save_obj is not None:
        migrate_campaign_11_save(save_obj)
        en_meta = sync_energy_state(save_obj, lord_lvl, now_ms)
    else:
        en_meta = sync_energy_state(None, lord_lvl, now_ms)
    save_text = json.dumps(save_obj, ensure_ascii=False) if save_obj is not None else None

    with get_db() as conn:
        exists = conn.execute(
            "SELECT id FROM users WHERE username = ? COLLATE NOCASE", (username,)
        ).fetchone()
        if exists:
            raise HTTPException(status_code=409, detail="Имя Лорда уже занято")

        cur = conn.execute(
            """
            INSERT INTO users (username, password_hash, lord_level, total_power, save_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (username, hash_password(payload.password), lord_lvl, total_power, save_text, now_iso, now_iso),
        )
        user_id = cur.lastrowid
        token = create_session(conn, user_id)
        sync_arena_state(conn, user_id, save_obj)
        equip_payload = get_user_equipment_payload(conn, user_id)
        patrol_payload = get_patrol_payload(conn, user_id, save_obj, lord_lvl)
        mines_payload = get_mines_payload(conn, user_id, save_obj, lord_lvl)
        talents_payload = get_lord_talents_payload(conn, user_id, save_obj, lord_lvl)
        conn.commit()

    return {
        "token": token,
        "user_id": user_id,
        "username": username,
        "avatar_url": "",
        "lord_level": lord_lvl,
        "total_power": total_power,
        "save_json": save_obj,
        "equipment": equip_payload,
        "patrol": patrol_payload,
        "mines": mines_payload,
        "talents": talents_payload,
        "energy_meta": en_meta,
        "server_time_ms": now_ms,
    }


@app.post("/api/login")
async def login(payload: LoginPayload):
    username = payload.username.strip()
    if not username or not payload.password:
        raise HTTPException(status_code=400, detail="Введите логин и пароль")

    with get_db() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE username = ? COLLATE NOCASE", (username,)
        ).fetchone()
        if not user or not verify_password(payload.password, user["password_hash"]):
            raise HTTPException(status_code=401, detail="Неверный логин или пароль")

        now_ms = utc_now_ms()
        token = create_session(conn, user["id"])
        equip_payload = get_user_equipment_payload(conn, user["id"])
        save_obj = json.loads(user["save_json"]) if user["save_json"] else None
        en_meta = sync_energy_state(save_obj, user["lord_level"], now_ms)
        arena_meta = sync_arena_state(conn, user["id"], save_obj)
        if save_obj is not None and (en_meta["changed"] or arena_meta["changed"]):
            conn.execute(
                "UPDATE users SET save_json = ? WHERE id = ?",
                (json.dumps(save_obj, ensure_ascii=False), user["id"]),
            )
        patrol_payload = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        mines_payload = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        talents_payload = get_lord_talents_payload(conn, user["id"], save_obj, user["lord_level"])
        tower_payload = get_tower_state_payload(conn, user["id"], save_obj, user["lord_level"])
        runes_payload = get_user_runes_payload(conn, user["id"], save_obj, user["lord_level"])
        enchants_payload = get_user_enchants_payload(conn, user["id"], save_obj, user["lord_level"])
        companions_payload = get_user_companions_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {
        "token": token,
        "user_id": user["id"],
        "username": user["username"],
        "avatar_url": str(user["avatar_url"] or ""),
        "lord_level": user["lord_level"],
        "total_power": user["total_power"],
        "save_json": save_obj,
        "equipment": equip_payload,
        "patrol": patrol_payload,
        "mines": mines_payload,
        "talents": talents_payload,
        "tower": tower_payload,
        "runes": runes_payload,
        "enchants": enchants_payload,
        "companions": companions_payload,
        "showcase": equip_payload.get("showcase"),
        "energy_meta": en_meta,
        "server_time_ms": now_ms,
    }


@app.get("/api/me")
async def me(user: sqlite3.Row = Depends(get_current_user)):
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else None
    with get_db() as conn:
        en_meta = sync_energy_state(save_obj, user["lord_level"], now_ms)
        arena_meta = sync_arena_state(conn, user["id"], save_obj)
        if save_obj is not None and (en_meta["changed"] or arena_meta["changed"]):
            conn.execute(
                "UPDATE users SET save_json = ? WHERE id = ?",
                (json.dumps(save_obj, ensure_ascii=False), user["id"]),
            )
        equip_payload = get_user_equipment_payload(conn, user["id"])
        patrol_payload = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        mines_payload = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        talents_payload = get_lord_talents_payload(conn, user["id"], save_obj, user["lord_level"])
        tower_payload = get_tower_state_payload(conn, user["id"], save_obj, user["lord_level"])
        runes_payload = get_user_runes_payload(conn, user["id"], save_obj, user["lord_level"])
        enchants_payload = get_user_enchants_payload(conn, user["id"], save_obj, user["lord_level"])
        companions_payload = get_user_companions_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return {
        "user_id": user["id"],
        "username": user["username"],
        "avatar_url": str(user["avatar_url"] or ""),
        "lord_level": user["lord_level"],
        "total_power": user["total_power"],
        "save_json": save_obj,
        "equipment": equip_payload,
        "patrol": patrol_payload,
        "mines": mines_payload,
        "talents": talents_payload,
        "tower": tower_payload,
        "runes": runes_payload,
        "enchants": enchants_payload,
        "companions": companions_payload,
        "showcase": equip_payload.get("showcase"),
        "energy_meta": en_meta,
        "server_time_ms": now_ms,
    }


USER_RESET_CHILD_TABLES = (
    "lord_equipment",
    "patrol_state",
    "user_reagents",
    "user_mines",
    "user_dig_state",
    "user_arena_state",
    "user_tower_state",
    "user_runes",
    "user_slot_enchants",
    "user_companions",
    "lord_talents",
)


class ResetProgressPayload(BaseModel):
    initial_save: Optional[dict[str, Any]] = None


@app.post("/api/reset")
async def reset_progress(
    payload: Optional[ResetProgressPayload] = None,
    user: sqlite3.Row = Depends(get_current_user),
):
    """Полный атомарный сброс прогресса игрока во всех таблицах БД до состояния нового аккаунта Ур. 1."""
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    avatar_url = str(user["avatar_url"] or "")

    save_obj: Optional[dict[str, Any]] = None
    if payload and isinstance(payload.initial_save, dict):
        save_obj = dict(payload.initial_save)
        save_obj["player"] = {"level": 1, "xp": 0}
        save_obj["training"] = {"stamina": 0, "hp": 0, "atk": 0, "armor": 0, "crit": 0}
        save_obj["lord_talents"] = {}
        save_obj["clan"] = None
        save_obj["arena"] = {"rating": 1000, "wins": 0, "losses": 0}
        prof = save_obj.get("profile")
        if not isinstance(prof, dict):
            prof = {}
            save_obj["profile"] = prof
        prof["avatar_url"] = avatar_url
        save_obj["_rev"] = 1

    with get_db() as conn:
        for tbl in USER_RESET_CHILD_TABLES:
            conn.execute(f"DELETE FROM {tbl} WHERE user_id = ?", (user["id"],))

        en_meta = sync_energy_state(save_obj, 1, now_ms)
        sync_arena_state(conn, user["id"], save_obj)
        save_text = json.dumps(save_obj, ensure_ascii=False) if save_obj is not None else None
        conn.execute(
            """
            UPDATE users
            SET lord_level = 1, total_power = 0, save_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (save_text, now_iso, user["id"]),
        )

        # Переинициализация всех стартовых записей теми же функциями, что при регистрации нового игрока
        equip_payload = get_user_equipment_payload(conn, user["id"], save_obj or {}, 1)
        patrol_payload = get_patrol_payload(conn, user["id"], save_obj, 1)
        mines_payload = get_mines_payload(conn, user["id"], save_obj, 1)
        talents_payload = get_lord_talents_payload(conn, user["id"], save_obj, 1)
        tower_payload = get_tower_state_payload(conn, user["id"], save_obj, 1)
        runes_payload = get_user_runes_payload(conn, user["id"], save_obj, 1)
        enchants_payload = get_user_enchants_payload(conn, user["id"], save_obj, 1)
        companions_payload = get_user_companions_payload(conn, user["id"], save_obj, 1)
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj or {}, 1)
        showcase = build_lord_showcase(conn, user["id"], save_obj or {}, 1)
        conn.commit()

    return {
        "ok": True,
        "user_id": user["id"],
        "username": user["username"],
        "avatar_url": avatar_url,
        "lord_level": 1,
        "total_power": total_pow,
        "save_json": save_obj,
        "equipment": equip_payload,
        "patrol": patrol_payload,
        "mines": mines_payload,
        "talents": talents_payload,
        "tower": tower_payload,
        "runes": runes_payload,
        "enchants": enchants_payload,
        "companions": companions_payload,
        "showcase": showcase,
        "energy_meta": en_meta,
        "server_time_ms": now_ms,
    }


AVATAR_MAX_BYTES = 2 * 1024 * 1024
AVATAR_ALLOWED_MIME = {"image/png", "image/jpeg", "image/jpg", "image/webp"}


class AvatarPresetPayload(BaseModel):
    avatar_id: str


@app.post("/api/profile/avatar/upload")
async def upload_profile_avatar(
    file: UploadFile = File(...),
    user: sqlite3.Row = Depends(get_current_user),
):
    ctype = (file.content_type or "").lower().strip()
    if ctype and ctype not in AVATAR_ALLOWED_MIME:
        raise HTTPException(status_code=400, detail="Поддерживаются только PNG, JPG или WebP")
    raw = await file.read(AVATAR_MAX_BYTES + 1)
    if not raw:
        raise HTTPException(status_code=400, detail="Пустой файл изображения")
    if len(raw) > AVATAR_MAX_BYTES:
        raise HTTPException(status_code=400, detail="Размер фото не должен превышать 2 МБ")

    try:
        with Image.open(io.BytesIO(raw)) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGBA")
            if im.mode == "RGBA":
                bg = Image.new("RGB", im.size, (10, 14, 23))
                bg.paste(im, mask=im.split()[3])
                im = bg
            else:
                im = im.convert("RGB")
            square = ImageOps.fit(im, (256, 256), method=Image.Resampling.LANCZOS)
            out_path = AVATARS_DIR / f"{user['id']}.webp"
            square.save(out_path, format="WEBP", quality=88, method=6)
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail="Не удалось обработать изображение")

    ts = utc_now_ms()
    avatar_url = f"/static/uploads/avatars/{user['id']}.webp?t={ts}"
    now_iso = utc_now_iso()
    with get_db() as conn:
        row = conn.execute("SELECT save_json FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(row["save_json"]) if (row and row["save_json"]) else None
        if isinstance(save_obj, dict):
            prof = save_obj.get("profile")
            if not isinstance(prof, dict):
                prof = {}
                save_obj["profile"] = prof
            prof["avatar_url"] = avatar_url
            conn.execute(
                "UPDATE users SET avatar_url = ?, save_json = ?, updated_at = ? WHERE id = ?",
                (avatar_url, json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
            )
        else:
            conn.execute(
                "UPDATE users SET avatar_url = ?, updated_at = ? WHERE id = ?",
                (avatar_url, now_iso, user["id"]),
            )
        conn.commit()
    return {"ok": True, "avatar_url": avatar_url}


@app.post("/api/profile/avatar/preset")
async def set_profile_avatar_preset(
    payload: AvatarPresetPayload,
    user: sqlite3.Row = Depends(get_current_user),
):
    avatar_id = (payload.avatar_id or "").strip()[:48]
    if not avatar_id:
        raise HTTPException(status_code=400, detail="Укажите пресет аватара")
    now_iso = utc_now_iso()
    with get_db() as conn:
        row = conn.execute("SELECT save_json FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(row["save_json"]) if (row and row["save_json"]) else None
        if isinstance(save_obj, dict):
            prof = save_obj.get("profile")
            if not isinstance(prof, dict):
                prof = {}
                save_obj["profile"] = prof
            prof["avatar_id"] = avatar_id
            prof["avatar_url"] = ""
            conn.execute(
                "UPDATE users SET avatar_url = '', save_json = ?, updated_at = ? WHERE id = ?",
                (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
            )
        else:
            conn.execute(
                "UPDATE users SET avatar_url = '', updated_at = ? WHERE id = ?",
                (now_iso, user["id"]),
            )
        conn.commit()
    return {"ok": True, "avatar_id": avatar_id, "avatar_url": ""}


@app.post("/api/save")
async def save_progress(payload: SavePayload, user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = dict(payload.save_json)
    migrate_campaign_11_save(save_obj)
    lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or payload.lord_level or 1))
    en_meta = sync_energy_state(save_obj, lord_lvl, now_ms)

    incoming_rev = int(save_obj.get("_rev") or 0)
    total_power = max(0, int(payload.total_power or 0))

    with get_db() as conn:
        row = conn.execute("SELECT save_json FROM users WHERE id = ?", (user["id"],)).fetchone()
        cur_obj = json.loads(row["save_json"]) if (row and row["save_json"]) else {}
        cur_rev = int(cur_obj.get("_rev") or 0)

        if not payload.force and cur_rev > 0 and incoming_rev < cur_rev:
            return {
                "ok": False,
                "stale": True,
                "save_json": cur_obj,
                "_rev": cur_rev,
                "energy_meta": sync_energy_state(cur_obj, user["lord_level"], now_ms),
                "server_time_ms": now_ms,
            }

        # Arena tickets are server-authoritative (game.db user_arena_state); never let client save overwrite them.
        arena_meta = sync_arena_state(conn, user["id"], save_obj)
        new_rev = max(cur_rev, incoming_rev) + 1
        save_obj["_rev"] = new_rev
        save_text = json.dumps(save_obj, ensure_ascii=False)
        conn.execute(
            """
            UPDATE users
            SET lord_level = ?, total_power = ?, save_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (lord_lvl, total_power, save_text, now_iso, user["id"]),
        )
        talents_payload = get_lord_talents_payload(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {
        "ok": True,
        "_rev": new_rev,
        "energy_meta": en_meta,
        "arena_tickets": arena_meta["arena_tickets"],
        "arena_ticket_day": arena_meta["arena_ticket_day"],
        "ad_ticket_claims": arena_meta["ad_ticket_claims"],
        "ad_ticket_day": arena_meta["ad_ticket_day"],
        "talents": talents_payload,
        "server_time_ms": now_ms,
    }


@app.get("/api/talents")
async def api_get_talents(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        t = get_lord_talents_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return t


@app.post("/api/talents/upgrade")
async def api_upgrade_talent(payload: TalentUpgradePayload, user: sqlite3.Row = Depends(get_current_user)):
    node = LORD_TALENT_MAP.get(payload.node_key)
    if not node:
        raise HTTPException(status_code=400, detail="Неизвестный талант")
    now_iso = utc_now_iso()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        t = get_lord_talents_payload(conn, user["id"], save_obj, user["lord_level"])
        cur_lvl = t["ranks"][payload.node_key]
        if cur_lvl >= LORD_TALENT_MAX_LVL:
            raise HTTPException(status_code=400, detail="Достигнут максимальный уровень таланта (20)")
        if cur_lvl >= t["talent_cap"]:
            req_lvl = (cur_lvl + 1) * 5
            raise HTTPException(status_code=400, detail=f"Нужен {req_lvl} уровень Лорда для следующего ранга")

        cost = int(t["costs"][payload.node_key])
        cur_gems = int(save_obj.get("gems") or 0)
        if cur_gems < cost:
            raise HTTPException(status_code=400, detail=f"Недостаточно самоцветов (нужно {cost})")

        new_ranks = dict(t["ranks"])
        new_ranks[payload.node_key] = cur_lvl + 1
        save_obj["gems"] = cur_gems - cost
        save_obj["lord_talents"] = new_ranks
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE lord_talents SET talents_json = ?, updated_at = ? WHERE user_id = ?",
            (json.dumps(new_ranks), now_iso, user["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_t = get_lord_talents_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return {"ok": True, "talents": new_t, "gems": save_obj["gems"], "_rev": save_obj["_rev"]}


@app.post("/api/claim-ad-reward")
async def claim_ad_reward(payload: AdRewardPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.reward_type != "arena_ticket":
        raise HTTPException(status_code=400, detail="Неизвестный тип награды")

    now_iso = utc_now_iso()
    now_ms = utc_now_ms()

    with get_db() as conn:
        row = conn.execute("SELECT save_json FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(row["save_json"]) if (row and row["save_json"]) else {}
        arena_meta = sync_arena_state(conn, user["id"], save_obj)
        claims = int(arena_meta["ad_ticket_claims"])
        if claims >= ARENA_MAX_DAILY_ADS:
            raise HTTPException(status_code=429, detail="Дневной лимит бонусных билетов исчерпан (3/3)")

        new_tickets = int(arena_meta["arena_tickets"]) + 1
        new_claims = claims + 1
        srv_day = arena_meta["ad_ticket_day"]
        conn.execute(
            "UPDATE user_arena_state SET tickets = ?, ad_claims = ? WHERE user_id = ?",
            (new_tickets, new_claims, user["id"]),
        )
        save_obj["arena_tickets"] = new_tickets
        save_obj["arena_ticket_day"] = arena_meta["arena_ticket_day"]
        save_obj["ad_ticket_claims"] = new_claims
        save_obj["ad_ticket_day"] = srv_day
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        conn.commit()

    return {
        "ok": True,
        "arena_tickets": new_tickets,
        "arena_ticket_day": arena_meta["arena_ticket_day"],
        "ad_ticket_claims": new_claims,
        "ad_ticket_day": srv_day,
        "ad_left": max(0, ARENA_MAX_DAILY_ADS - new_claims),
        "_rev": save_obj["_rev"],
        "server_time_ms": now_ms,
    }


@app.post("/api/arena/spend-ticket")
async def spend_arena_ticket(user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    with get_db() as conn:
        row = conn.execute("SELECT save_json FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(row["save_json"]) if (row and row["save_json"]) else {}
        arena_meta = sync_arena_state(conn, user["id"], save_obj)
        cur_tickets = int(arena_meta["arena_tickets"])
        if cur_tickets < 1:
            raise HTTPException(status_code=400, detail="Нет Билетов Арены! Возьмите бонус дня или ждите 04:00 UTC.")

        new_tickets = cur_tickets - 1
        conn.execute(
            "UPDATE user_arena_state SET tickets = ? WHERE user_id = ?",
            (new_tickets, user["id"]),
        )
        save_obj["arena_tickets"] = new_tickets
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        conn.commit()

    return {
        "ok": True,
        "arena_tickets": new_tickets,
        "arena_ticket_day": arena_meta["arena_ticket_day"],
        "ad_ticket_claims": arena_meta["ad_ticket_claims"],
        "ad_ticket_day": arena_meta["ad_ticket_day"],
        "_rev": save_obj["_rev"],
        "server_time_ms": now_ms,
    }


@app.get("/api/equipment")
async def get_equipment(user: sqlite3.Row = Depends(get_current_user)):
    with get_db() as conn:
        payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()
    return {**payload, "server_time_ms": utc_now_ms()}


@app.post("/api/equipment/enhance")
async def enhance_equipment(payload: EquipSlotPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.slot_key not in EQUIP_SLOT_MAP:
        raise HTTPException(status_code=400, detail="Неизвестный слот экипировки")

    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        ensure_user_equipment(conn, user["id"])
        row = conn.execute(
            "SELECT * FROM lord_equipment WHERE user_id = ? AND slot_key = ?",
            (user["id"], payload.slot_key),
        ).fetchone()
        enh = int(row["enhance_level"])
        if enh >= EQUIP_MAX_ENHANCE:
            raise HTTPException(status_code=400, detail="Достигнут максимальный уровень заточки (+15)")

        cost_gold, cost_ore = equip_enhance_cost(enh)
        cur_gold = int(save_obj.get("gold") or 0)
        cur_ore = int(save_obj.get("ore") or 0)
        if cur_gold < cost_gold or cur_ore < cost_ore:
            raise HTTPException(status_code=400, detail=f"Нужно {cost_gold} золота и {cost_ore} руды")

        save_obj["gold"] = cur_gold - cost_gold
        save_obj["ore"] = cur_ore - cost_ore
        new_enh = enh + 1
        new_rar = equip_rarity_for_level(new_enh)

        conn.execute(
            "UPDATE lord_equipment SET enhance_level = ?, rarity = ? WHERE id = ?",
            (new_enh, new_rar, row["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        eq_payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()

    item = next((x for x in eq_payload["items"] if x["slot_key"] == payload.slot_key), None)
    return {
        "ok": True,
        "item": item,
        **eq_payload,
        "gold": save_obj["gold"],
        "ore": save_obj["ore"],
        "promoted": new_rar > int(row["rarity"]),
        "server_time_ms": now_ms,
    }


@app.post("/api/equipment/polish")
async def polish_equipment(payload: EquipSlotPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.slot_key not in EQUIP_SLOT_MAP:
        raise HTTPException(status_code=400, detail="Неизвестный слот экипировки")

    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        ensure_user_equipment(conn, user["id"])
        row = conn.execute(
            "SELECT * FROM lord_equipment WHERE user_id = ? AND slot_key = ?",
            (user["id"], payload.slot_key),
        ).fetchone()
        enh = int(row["enhance_level"])
        rar = int(row["rarity"])
        cost_gold, cost_ingots = equip_polish_cost(enh)
        cur_gold = int(save_obj.get("gold") or 0)
        cur_ingots = int(save_obj.get("ingots") or 0)
        if cur_gold < cost_gold or cur_ingots < cost_ingots:
            raise HTTPException(status_code=400, detail=f"Нужно {cost_gold} золота и {cost_ingots} слитк.")

        save_obj["gold"] = cur_gold - cost_gold
        save_obj["ingots"] = cur_ingots - cost_ingots
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        pend_pct = random.randint(60, 100)
        pend_btype, pend_bval = roll_equip_bonus_tiered(rar, enh, int(row["tier_index"] or 0), pend_pct)

        conn.execute(
            """
            UPDATE lord_equipment
            SET pending_polish_pct = ?, pending_bonus_type = ?, pending_bonus_val = ?
            WHERE id = ?
            """,
            (pend_pct, pend_btype, pend_bval, row["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        eq_payload = get_user_equipment_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    item = next((x for x in eq_payload["items"] if x["slot_key"] == payload.slot_key), None)
    return {
        "ok": True,
        "item": item,
        **eq_payload,
        "gold": save_obj["gold"],
        "ingots": save_obj["ingots"],
        "_rev": save_obj["_rev"],
        "server_time_ms": now_ms,
    }


@app.post("/api/equipment/polish/apply")
async def apply_polish_equipment(payload: EquipPolishApplyPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.slot_key not in EQUIP_SLOT_MAP:
        raise HTTPException(status_code=400, detail="Неизвестный слот экипировки")

    with get_db() as conn:
        ensure_user_equipment(conn, user["id"])
        row = conn.execute(
            "SELECT * FROM lord_equipment WHERE user_id = ? AND slot_key = ?",
            (user["id"], payload.slot_key),
        ).fetchone()
        if row["pending_polish_pct"] is None:
            raise HTTPException(status_code=400, detail="Нет ожидающего результата шлифовки")

        if payload.accept:
            conn.execute(
                """
                UPDATE lord_equipment
                SET polish_pct = ?, bonus_stat_type = ?, bonus_stat_val = ?,
                    pending_polish_pct = NULL, pending_bonus_type = NULL, pending_bonus_val = NULL
                WHERE id = ?
                """,
                (row["pending_polish_pct"], row["pending_bonus_type"], row["pending_bonus_val"], row["id"]),
            )
        else:
            conn.execute(
                """
                UPDATE lord_equipment
                SET pending_polish_pct = NULL, pending_bonus_type = NULL, pending_bonus_val = NULL
                WHERE id = ?
                """,
                (row["id"],),
            )
        eq_payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()

    item = next((x for x in eq_payload["items"] if x["slot_key"] == payload.slot_key), None)
    return {"ok": True, "accepted": payload.accept, "item": item, **eq_payload, "server_time_ms": utc_now_ms()}


@app.post("/api/equipment/shop/buy")
async def buy_equipment_tier(payload: EquipShopBuyPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.slot_key not in EQUIP_SLOT_MAP:
        raise HTTPException(status_code=400, detail="Неизвестный слот экипировки")
    if payload.req_level not in EQUIP_TIER_BY_LVL:
        raise HTTPException(status_code=400, detail="Неизвестный тир комплекта")

    tier_info = EQUIP_TIER_BY_LVL[payload.req_level]
    tier_idx = tier_info["tier_index"]
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or user["lord_level"] or 1))
    if lord_lvl < payload.req_level:
        raise HTTPException(status_code=400, detail=f"Требуется {payload.req_level} уровень Лорда")

    with get_db() as conn:
        ensure_user_equipment(conn, user["id"])
        row = conn.execute(
            "SELECT * FROM lord_equipment WHERE user_id = ? AND slot_key = ?",
            (user["id"], payload.slot_key),
        ).fetchone()
        cur_tier = int(row["tier_index"] or 0)
        if tier_idx <= cur_tier:
            raise HTTPException(status_code=400, detail="Этот тир уже надет или пройден")

        cost = equip_shop_cost(tier_idx)
        cur_gold = int(save_obj.get("gold") or 0)
        cur_ore = int(save_obj.get("ore") or 0)
        cur_ingots = int(save_obj.get("ingots") or 0)
        if cur_gold < cost["gold"] or cur_ore < cost["ore"] or cur_ingots < cost["ingots"]:
            raise HTTPException(status_code=400, detail="Недостаточно ресурсов для покупки комплекта")

        save_obj["gold"] = cur_gold - cost["gold"]
        save_obj["ore"] = cur_ore - cost["ore"]
        save_obj["ingots"] = cur_ingots - cost["ingots"]

        slot = EQUIP_SLOT_MAP[payload.slot_key]
        new_name = equip_item_name(slot, tier_idx)
        btype, _ = slot["def_bonus"]
        scaled_bval = calc_equip_bonus_value(btype, int(row["rarity"]), int(row["enhance_level"]), tier_idx, 60)

        # Сохраняем enhance_level и rarity; сбрасываем шлифовку на 60% и pending
        conn.execute(
            """
            UPDATE lord_equipment
            SET name = ?, req_level = ?, tier_index = ?,
                polish_pct = 60, bonus_stat_type = ?, bonus_stat_val = ?,
                pending_polish_pct = NULL, pending_bonus_type = NULL, pending_bonus_val = NULL
            WHERE id = ?
            """,
            (new_name, payload.req_level, tier_idx, btype, scaled_bval, row["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        eq_payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()

    item = next((x for x in eq_payload["items"] if x["slot_key"] == payload.slot_key), None)
    return {
        "ok": True,
        "item": item,
        **eq_payload,
        "gold": save_obj["gold"],
        "ore": save_obj["ore"],
        "ingots": save_obj["ingots"],
        "server_time_ms": now_ms,
    }


@app.get("/api/patrol")
async def get_patrol(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        payload = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return payload


@app.post("/api/patrol/select")
async def select_patrol_location(payload: PatrolSelectPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.location_key not in PATROL_LOC_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная локация патруля")

    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    _, chapters = _progress_from_save(save_obj, user["lord_level"])
    loc = PATROL_LOC_MAP[payload.location_key]
    if chapters < loc["req_ch"]:
        raise HTTPException(status_code=400, detail=f"Откроется после {loc['req_ch']} главы Похода")

    dur_hours = payload.duration_hours
    if dur_hours is not None and dur_hours not in PATROL_DURATIONS:
        raise HTTPException(status_code=400, detail="Недопустимая длительность патруля")

    with get_db() as conn:
        patrol = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        if patrol["status"] != "idle":
            raise HTTPException(status_code=400, detail="Нельзя менять локацию или время, пока патруль активен или не собран")
        new_dur = dur_hours if dur_hours is not None else patrol["duration_hours"]
        conn.execute(
            "UPDATE patrol_state SET active_location = ?, duration_hours = ? WHERE user_id = ?",
            (payload.location_key, new_dur, user["id"]),
        )
        new_patrol = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {"ok": True, "patrol": new_patrol, "server_time_ms": now_ms}


@app.post("/api/patrol/start")
async def start_patrol(payload: PatrolStartPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.location_key not in PATROL_LOC_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная локация патруля")
    if payload.duration_hours not in PATROL_DURATIONS:
        raise HTTPException(status_code=400, detail="Выберите длительность 2, 4, 8 или 12 часов")

    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    lord_lvl, chapters = _progress_from_save(save_obj, user["lord_level"])
    loc = PATROL_LOC_MAP[payload.location_key]
    if chapters < loc["req_ch"]:
        raise HTTPException(status_code=400, detail=f"Локация откроется после {loc['req_ch']} главы Похода")

    dur = PATROL_DURATIONS[payload.duration_hours]
    cost_en = int(dur["energy"])

    with get_db() as conn:
        patrol = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        if patrol["status"] != "idle":
            raise HTTPException(status_code=400, detail="Текущий патруль ещё не завершён или награда не забрана")

        en_meta = sync_energy_state(save_obj, lord_lvl, now_ms)
        cur_en = int(save_obj.get("energy") or 0)
        if cur_en < cost_en:
            raise HTTPException(status_code=400, detail=f"Недостаточно энергии (нужно {cost_en})")

        if cur_en >= en_meta["max_energy"]:
            save_obj["energyTs"] = now_ms
        save_obj["energy"] = cur_en - cost_en
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        en_meta = sync_energy_state(save_obj, lord_lvl, now_ms)

        end_ms = now_ms + payload.duration_hours * 3600 * 1000
        conn.execute(
            """
            UPDATE patrol_state
            SET active_location = ?, duration_hours = ?, status = 'active', patrol_start_ts = ?, patrol_end_ts = ?
            WHERE user_id = ?
            """,
            (payload.location_key, payload.duration_hours, now_ms, end_ms, user["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_patrol = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {
        "ok": True,
        "energy": save_obj["energy"],
        "energy_meta": en_meta,
        "_rev": save_obj["_rev"],
        "patrol": new_patrol,
        "server_time_ms": now_ms,
    }


@app.post("/api/patrol/claim")
async def claim_patrol(user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        patrol = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        if patrol["status"] == "idle":
            raise HTTPException(status_code=400, detail="Нет активного патруля для сбора")
        if patrol["status"] == "running":
            raise HTTPException(status_code=400, detail="Патруль ещё в пути")

        loc = PATROL_LOC_MAP[patrol["active_location"]]
        dur_h = patrol["duration_hours"]
        dur = PATROL_DURATIONS.get(dur_h, PATROL_DURATIONS[2])
        prev = patrol["preview"]
        rg_key = patrol["active_reagent"]["key"]

        ingots_gain = int(prev.get("guaranteed_ingots") or 0)
        if ingots_gain == 0 and random.random() < float(dur["ingot_chance"]):
            ingots_gain = 1

        chest_dropped = None
        if random.random() < (float(prev["chest_chance_pct"]) / 100.0):
            ctype = PATROL_CHEST_TYPES[loc["chest_tier"]]
            chest_obj = {
                "id": f"pat_{now_ms}_{secrets.token_hex(2)}",
                "chIdx": max(0, loc["req_ch"]),
                "name": ctype["name"],
                "icon": ctype["icon"],
                "color": ctype["color"],
            }
            inv = save_obj.get("inventory")
            if not isinstance(inv, dict):
                inv = {"chests": []}
                save_obj["inventory"] = inv
            chests = inv.get("chests")
            if not isinstance(chests, list):
                chests = []
                inv["chests"] = chests
            chests.append(chest_obj)
            save_obj["keys"] = int(save_obj.get("keys") or 0) + 1
            chest_dropped = chest_obj

        save_obj["gold"] = int(save_obj.get("gold") or 0) + prev["gold"]
        save_obj["ore"] = int(save_obj.get("ore") or 0) + prev["ore"]
        save_obj["scrolls"] = int(save_obj.get("scrolls") or 0) + prev["scrolls"]
        save_obj["wood"] = int(save_obj.get("wood") or 0) + prev["wood"]
        save_obj["ingots"] = int(save_obj.get("ingots") or 0) + ingots_gain
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1

        conn.execute(
            "UPDATE user_reagents SET amount = amount + ? WHERE user_id = ? AND reagent_key = ?",
            (int(prev["reagent"]), user["id"], rg_key),
        )
        conn.execute(
            "UPDATE patrol_state SET status = 'idle', patrol_start_ts = 0, patrol_end_ts = 0, last_claim_ts = ? WHERE user_id = ?",
            (now_ms, user["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_patrol = get_patrol_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    claimed_summary = {
        "gold": prev["gold"],
        "xp": prev["xp"],
        "ore": prev["ore"],
        "scrolls": prev["scrolls"],
        "wood": prev["wood"],
        "reagent": prev["reagent"],
        "reagent_key": rg_key,
        "reagent_icon": patrol["active_reagent"]["icon"],
        "reagent_name": patrol["active_reagent"]["name"],
        "ingots": ingots_gain,
        "chest": chest_dropped,
    }
    return {
        "ok": True,
        "claimed": claimed_summary,
        "gold": save_obj["gold"],
        "ore": save_obj["ore"],
        "scrolls": save_obj["scrolls"],
        "wood": save_obj["wood"],
        "ingots": save_obj["ingots"],
        "keys": int(save_obj.get("keys") or 0),
        "inventory": save_obj.get("inventory"),
        "_rev": save_obj["_rev"],
        "patrol": new_patrol,
        "server_time_ms": now_ms,
    }


@app.post("/api/alchemy/craft")
async def craft_alchemy_potion(payload: AlchemyCraftPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.potion_key not in ALCHEMY_RECIPES:
        raise HTTPException(status_code=400, detail="Неизвестный рецепт алхимии")

    rec = ALCHEMY_RECIPES[payload.potion_key]
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        reagents = get_user_reagents(conn, user["id"])
        cur_gold = int(save_obj.get("gold") or 0)
        cur_rg = int(reagents.get(rec["reagent"]) or 0)
        if cur_gold < rec["gold"] or cur_rg < rec["reagent_cost"]:
            rg_info = REAGENT_MAP[rec["reagent"]]
            raise HTTPException(
                status_code=400,
                detail=f"Нужно {rec['reagent_cost']} {rg_info['name']} и {rec['gold']} золота",
            )

        save_obj["gold"] = cur_gold - rec["gold"]
        potions = dict(save_obj.get("potions") or {"heal": 0, "bomb": 0, "skin": 0, "rage": 0})
        potions[payload.potion_key] = int(potions.get(payload.potion_key) or 0) + 1
        save_obj["potions"] = potions

        conn.execute(
            "UPDATE user_reagents SET amount = amount - ? WHERE user_id = ? AND reagent_key = ?",
            (rec["reagent_cost"], user["id"], rec["reagent"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_reagents = get_user_reagents(conn, user["id"])
        conn.commit()

    return {
        "ok": True,
        "potion_key": payload.potion_key,
        "gold": save_obj["gold"],
        "potions": save_obj["potions"],
        "reagents": new_reagents,
        "server_time_ms": now_ms,
    }


@app.get("/api/mines")
async def get_mines(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        payload = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return payload


@app.post("/api/mines/claim")
async def claim_mines(payload: MineActionPayload, user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    if payload.mine_key != "all" and payload.mine_key not in MINE_DEF_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная шахта")

    gained = {"gold": 0, "ore": 0, "wood": 0, "gems": 0, "ingots": 0}
    with get_db() as conn:
        mines_data = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        targets = [
            m for m in mines_data["mines"]
            if m["unlocked"] and (payload.mine_key == "all" or m["mine_key"] == payload.mine_key) and (m["accumulated"] > 0 or m["bonus_ingots"] > 0)
        ]
        if not targets:
            raise HTTPException(status_code=400, detail="Пока нечего собирать")

        for m in targets:
            res_key = m["res"]
            gained[res_key] += int(m["accumulated"])
            gained["ingots"] += int(m["bonus_ingots"])
            conn.execute(
                "UPDATE user_mines SET stored_amount = 0, last_claim_ts = ? WHERE user_id = ? AND mine_key = ?",
                (now_ms, user["id"], m["mine_key"]),
            )

        for rk, val in gained.items():
            if val > 0:
                save_obj[rk] = int(save_obj.get(rk) or 0) + val
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1

        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_mines = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {
        "ok": True,
        "gained": gained,
        "gold": int(save_obj.get("gold") or 0),
        "ore": int(save_obj.get("ore") or 0),
        "wood": int(save_obj.get("wood") or 0),
        "gems": int(save_obj.get("gems") or 0),
        "ingots": int(save_obj.get("ingots") or 0),
        "_rev": save_obj["_rev"],
        **new_mines,
    }


@app.post("/api/mines/start")
async def start_mines(payload: MineActionPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.mine_key != "all" and payload.mine_key not in MINE_DEF_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная шахта")
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        mines_data = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        targets = [
            m for m in mines_data["mines"]
            if m["unlocked"] and (payload.mine_key == "all" or m["mine_key"] == payload.mine_key) and not m["is_running"] and m["accumulated"] < m["cap_amount"]
        ]
        if not targets:
            raise HTTPException(status_code=400, detail="Все доступные шахты уже работают или вагонетка заполнена")

        end_ms = now_ms + MINE_SHIFT_BASE_MS
        for m in targets:
            row = conn.execute("SELECT * FROM user_mines WHERE user_id = ? AND mine_key = ?", (user["id"], m["mine_key"])).fetchone()
            if row:
                _materialize_mine(conn, row, user["id"], now_ms)
            conn.execute(
                "UPDATE user_mines SET mine_start_ts = ?, mine_end_ts = ?, last_claim_ts = ? WHERE user_id = ? AND mine_key = ?",
                (now_ms, end_ms, now_ms, user["id"], m["mine_key"]),
            )
        new_mines = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {"ok": True, "started_count": len(targets), **new_mines}


@app.post("/api/mines/extend")
async def extend_mine(payload: MineActionPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.mine_key not in MINE_DEF_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная шахта")
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        mines_data = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        m = next((x for x in mines_data["mines"] if x["mine_key"] == payload.mine_key), None)
        if not m or not m["unlocked"]:
            raise HTTPException(status_code=400, detail="Шахта ещё закрыта")
        if not m["is_running"]:
            raise HTTPException(status_code=400, detail="Сначала запустите смену шахты")
        if not m["can_extend"]:
            raise HTTPException(status_code=400, detail="Смена уже продлена до максимума (12 ч)")

        cur_gems = int(save_obj.get("gems") or 0)
        if cur_gems < MINE_EXTEND_GEM_COST:
            raise HTTPException(status_code=400, detail=f"Недостаточно самоцветов (нужно {MINE_EXTEND_GEM_COST})")

        save_obj["gems"] = cur_gems - MINE_EXTEND_GEM_COST
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        new_end = min(now_ms + MINE_SHIFT_MAX_MS, int(m["mine_end_ts"]) + MINE_SHIFT_EXTEND_MS)
        conn.execute(
            "UPDATE user_mines SET mine_end_ts = ? WHERE user_id = ? AND mine_key = ?",
            (new_end, user["id"], payload.mine_key),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_mines = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {"ok": True, "gems": save_obj["gems"], "_rev": save_obj["_rev"], **new_mines}


@app.post("/api/mines/upgrade")
async def upgrade_mine(payload: MineUpgradePayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.mine_key not in MINE_DEF_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная шахта")
    utype = "cart" if payload.upgrade_type == "cart" else "rate"
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        mines_data = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        m = next((x for x in mines_data["mines"] if x["mine_key"] == payload.mine_key), None)
        if not m or not m["unlocked"]:
            raise HTTPException(status_code=400, detail="Шахта ещё закрыта")
        cur_lvl = int(m["cart_level"] if utype == "cart" else m["rate_level"])
        if cur_lvl >= MINE_MAX_LEVEL:
            raise HTTPException(status_code=400, detail="Достигнут максимальный уровень")

        cost = m["cart_upgrade_cost"] if utype == "cart" else m["rate_upgrade_cost"]
        cur_gold = int(save_obj.get("gold") or 0)
        cur_wood = int(save_obj.get("wood") or 0)
        cur_ore = int(save_obj.get("ore") or 0)
        if cur_gold < cost["gold"] or cur_wood < cost["wood"] or cur_ore < cost["ore"]:
            raise HTTPException(status_code=400, detail="Недостаточно ресурсов для улучшения")

        row = conn.execute("SELECT * FROM user_mines WHERE user_id = ? AND mine_key = ?", (user["id"], payload.mine_key)).fetchone()
        if row:
            _materialize_mine(conn, row, user["id"], now_ms)

        save_obj["gold"] = cur_gold - cost["gold"]
        save_obj["wood"] = cur_wood - cost["wood"]
        save_obj["ore"] = cur_ore - cost["ore"]
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        col = "cart_level" if utype == "cart" else "rate_level"
        conn.execute(
            f"UPDATE user_mines SET {col} = {col} + 1 WHERE user_id = ? AND mine_key = ?",
            (user["id"], payload.mine_key),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_mines = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {
        "ok": True,
        "upgrade_type": utype,
        "gold": save_obj["gold"],
        "wood": save_obj["wood"],
        "ore": save_obj["ore"],
        "_rev": save_obj["_rev"],
        **new_mines,
    }


@app.post("/api/mines/boost")
async def boost_mine(payload: MineBoostPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.mine_key not in MINE_DEF_MAP:
        raise HTTPException(status_code=400, detail="Неизвестная шахта")
    mult = 3 if payload.mult == 3 else 2
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    with get_db() as conn:
        mines_data = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        m = next((x for x in mines_data["mines"] if x["mine_key"] == payload.mine_key), None)
        if not m or not m["unlocked"]:
            raise HTTPException(status_code=400, detail="Шахта ещё закрыта")

        row = conn.execute("SELECT * FROM user_mines WHERE user_id = ? AND mine_key = ?", (user["id"], payload.mine_key)).fetchone()
        if row:
            _materialize_mine(conn, row, user["id"], now_ms)

        b2_until, b3_until = _mine_boost_bounds(row) if row else (0, 0)
        b3_active = b3_until > now_ms

        if mult == 3:
            b3_rem = max(0, b3_until - now_ms)
            if b3_rem >= MINE_BOOST_MAX_MS - 5000:
                raise HTTPException(status_code=400, detail="Достигнут лимит буста ×3 (12 ч)")
            cur_gems = int(save_obj.get("gems") or 0)
            if cur_gems < MINE_BOOST3_GEM_COST:
                raise HTTPException(status_code=400, detail=f"Нужно {MINE_BOOST3_GEM_COST} самоцветов")
            save_obj["gems"] = cur_gems - MINE_BOOST3_GEM_COST
            new_b2 = b2_until
            new_b3 = min(now_ms + MINE_BOOST_MAX_MS, max(now_ms, b3_until) + MINE_BOOST_DURATION_MS)
            new_mult = 3
        else:
            if b3_active:
                raise HTTPException(status_code=400, detail="На шахте уже активен буст ×3")
            b2_rem = max(0, b2_until - now_ms)
            if b2_rem >= MINE_BOOST_MAX_MS - 5000:
                raise HTTPException(status_code=400, detail="Достигнут лимит буста ×2 (12 ч)")
            en_meta = sync_energy_state(save_obj, user["lord_level"], now_ms)
            cur_en = int(save_obj.get("energy") or 0)
            if cur_en < MINE_BOOST_ENERGY_COST:
                raise HTTPException(status_code=400, detail=f"Нужно {MINE_BOOST_ENERGY_COST} энергии")
            if cur_en >= en_meta["max_energy"]:
                save_obj["energyTs"] = now_ms
            save_obj["energy"] = cur_en - MINE_BOOST_ENERGY_COST
            new_b2 = min(now_ms + MINE_BOOST_MAX_MS, max(now_ms, b2_until) + MINE_BOOST_DURATION_MS)
            new_b3 = b3_until
            new_mult = 2

        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        legacy_until = max(new_b2, new_b3)
        conn.execute(
            "UPDATE user_mines SET boost_until_ts = ?, boost_mult = ?, boost_x2_until_ts = ?, boost_x3_until_ts = ? WHERE user_id = ? AND mine_key = ?",
            (legacy_until, new_mult, new_b2, new_b3, user["id"], payload.mine_key),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_mines = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {
        "ok": True,
        "mult": new_mult,
        "energy": int(save_obj.get("energy") or 0),
        "gems": int(save_obj.get("gems") or 0),
        "_rev": save_obj["_rev"],
        **new_mines,
    }


@app.post("/api/mines/dig")
async def dig_mines(user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    lord_lvl, chapters = _progress_from_save(save_obj, user["lord_level"])

    with get_db() as conn:
        mines_cur = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        if int(mines_cur.get("active_count") or 0) < 1:
            raise HTTPException(status_code=400, detail="Сначала запустите хотя бы одну шахту")
        dig_row = ensure_dig_state(conn, user["id"])
        used = int(dig_row["digs_used"] or 0)
        if used >= MINE_DIG_DAILY_MAX:
            raise HTTPException(status_code=400, detail="Попытки разведки шахт на сегодня исчерпаны (сброс в 04:00 UTC)")

        scale = 1.0 + lord_lvl * 0.08 + chapters * 0.12
        gold_gain = int(round(random.randint(140, 240) * scale))
        ore_gain = max(2, int(round(random.randint(3, 6) * (1 + chapters * 0.1))))
        gems_gain = random.randint(3, 8) if random.random() < 0.55 else 0
        ingots_gain = 1 if random.random() < 0.28 else 0
        scrolls_gain = random.randint(2, 4) if random.random() < 0.30 else 0

        save_obj["gold"] = int(save_obj.get("gold") or 0) + gold_gain
        save_obj["ore"] = int(save_obj.get("ore") or 0) + ore_gain
        save_obj["gems"] = int(save_obj.get("gems") or 0) + gems_gain
        save_obj["ingots"] = int(save_obj.get("ingots") or 0) + ingots_gain
        save_obj["scrolls"] = int(save_obj.get("scrolls") or 0) + scrolls_gain
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1

        conn.execute(
            "UPDATE user_dig_state SET digs_used = digs_used + 1 WHERE user_id = ?",
            (user["id"],),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_mines = get_mines_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()

    return {
        "ok": True,
        "reward": {
            "gold": gold_gain,
            "ore": ore_gain,
            "gems": gems_gain,
            "ingots": ingots_gain,
            "scrolls": scrolls_gain,
        },
        "gold": save_obj["gold"],
        "ore": save_obj["ore"],
        "gems": save_obj["gems"],
        "ingots": save_obj["ingots"],
        "scrolls": save_obj["scrolls"],
        "_rev": save_obj["_rev"],
        **new_mines,
    }


# ===================== БАШНЯ ИСПЫТАНИЙ 2.0 (БЕСКОНЕЧНАЯ) =====================

TOWER_DAILY_DEFEAT_TRIES = 3
TOWER_PAID_SWEEP_MAX = 2
TOWER_PAID_SWEEP_COSTS = [20, 40]

TOWER_ELEMENTS = {
    "common":   {"name": "Базовый",  "mult": 1.00, "strong_vs": None,       "fx": {"regen": 0.05}},
    "frost":    {"name": "Ледяной",  "mult": 1.25, "strong_vs": "infernal", "fx": {"dmgReduce": 0.20, "resilience": 0.12}},
    "infernal": {"name": "Огненный", "mult": 1.30, "strong_vs": "frost",    "fx": {"critDmg": 0.25}},
    "ancient":  {"name": "Древний",  "mult": 1.35, "strong_vs": "void",     "fx": {"allyHeal": 0.30}},
    "void":     {"name": "Теневой",  "mult": 1.45, "strong_vs": "ancient",  "fx": {"lifesteal": 0.25}},
}
TOWER_ELEMENT_ORDER = ["common", "frost", "infernal", "ancient", "void"]

TOWER_UNITS = [
    {"id": "arc_t1", "cls": "archers", "tier": 1, "name": "Лесной разведчик",       "file": "archers_t1_forest_scout",      "hp": 90,   "atk": 24,  "armor": 6},
    {"id": "arc_t2", "cls": "archers", "tier": 2, "name": "Лесной лучник",          "file": "archers_t2_sylvan_bowman",     "hp": 130,  "atk": 36,  "armor": 9},
    {"id": "arc_t3", "cls": "archers", "tier": 3, "name": "Теневой ассасин",        "file": "archers_t3_shadow_assassin",   "hp": 175,  "atk": 55,  "armor": 12},
    {"id": "arc_t4", "cls": "archers", "tier": 4, "name": "Следопыт ветра",         "file": "archers_t4_wind_ranger",       "hp": 240,  "atk": 78,  "armor": 15},
    {"id": "arc_t5", "cls": "archers", "tier": 5, "name": "Лунный стрелок",         "file": "archers_t5_moon_marksman",     "hp": 330,  "atk": 110, "armor": 18},
    {"id": "arc_t6", "cls": "archers", "tier": 6, "name": "Снайпер звёзд",          "file": "archers_t6_starlight_sniper",  "hp": 450,  "atk": 155, "armor": 21},
    {"id": "arc_t7", "cls": "archers", "tier": 7, "name": "Владыка Вечной Охоты",   "file": "archers_t7_eternal_hunt_lord", "hp": 650,  "atk": 230, "armor": 24},
    {"id": "ent_t1", "cls": "ents",    "tier": 1, "name": "Лесной росток",          "file": "ents_t1_forest_sprout",        "hp": 160,  "atk": 14,  "armor": 14},
    {"id": "ent_t2", "cls": "ents",    "tier": 2, "name": "Шипастый страж",         "file": "ents_t2_thorn_guardian",       "hp": 240,  "atk": 22,  "armor": 20},
    {"id": "ent_t3", "cls": "ents",    "tier": 3, "name": "Мшистый голем",          "file": "ents_t3_moss_golem",           "hp": 360,  "atk": 32,  "armor": 26},
    {"id": "ent_t4", "cls": "ents",    "tier": 4, "name": "Лозовый охотник",        "file": "ents_t4_vine_stalker",         "hp": 510,  "atk": 48,  "armor": 32},
    {"id": "ent_t5", "cls": "ents",    "tier": 5, "name": "Древний дуб",            "file": "ents_t5_ancient_oak",          "hp": 750,  "atk": 68,  "armor": 38},
    {"id": "ent_t6", "cls": "ents",    "tier": 6, "name": "Хранитель рощи",         "file": "ents_t6_grove_keeper",         "hp": 1080, "atk": 95,  "armor": 44},
    {"id": "ent_t7", "cls": "ents",    "tier": 7, "name": "Владыка Мирового Древа", "file": "ents_t7_worldtree_avatar",     "hp": 1600, "atk": 140, "armor": 50},
]
TOWER_UNIT_MAP = {u["id"]: u for u in TOWER_UNITS}

TOWER_CARD_RARITY_MULT = {1: 1.00, 2: 1.18, 3: 1.40, 4: 1.75, 5: 2.25, 6: 3.00}
TOWER_SQUAD_SLOT_REQS = [1, 1, 1, 10, 20, 35, 50, 70, 85, 100]
TOWER_CARD_TALENT_FX = {
    "a5a":  {"critDmg": 0.50},
    "a5b":  {"doubleShot": 0.20},
    "a15a": {"armorPen": 0.40},
    "a15b": {"atkPct": 0.20},
    "a25a": {"critChance": 0.20, "critDmg": 0.30},
    "a25b": {"doubleShot": 0.25},
    "e5a":  {"thorns": 0.25},
    "e5b":  {"dmgReduce": 0.15},
    "e15a": {"healAura": 0.04},
    "e15b": {"hpPct": 0.25},
    "e25a": {"thorns": 0.35},
    "e25b": {"dmgReduce": 0.20, "healAura": 0.03},
}

TOWER_BOSS_NAMES = [
    "Страж Нижних Врат",
    "Хранитель Морозного Шпиля",
    "Вестник Пепельного Зала",
    "Архонт Золотых Колонн",
    "Владыка Теневого Бастиона",
    "Древний Голем Мировых Корней",
    "Палач Небесного Купола",
    "Повелитель Звёздного Разлома",
    "Князь Затмения",
    "Бессмертный Титан Башни",
]


class TowerSweepPayload(BaseModel):
    paid: bool = False


def _eff_levels(lvl: int) -> int:
    lvl = max(0, int(lvl or 0))
    return lvl + (lvl // 5)


def _account_xp_need(lvl: int) -> int:
    return int(round(80 + 5 * (max(1, int(lvl)) ** 2.38)))


def _apply_server_account_xp(save_obj: dict[str, Any], xp_gain: int) -> int:
    player = save_obj.setdefault("player", {"level": 1, "xp": 0})
    lvl = max(1, int(player.get("level") or 1))
    xp = max(0, int(player.get("xp") or 0)) + max(0, int(xp_gain))
    ups = 0
    while xp >= _account_xp_need(lvl):
        xp -= _account_xp_need(lvl)
        lvl += 1
        ups += 1
        save_obj["gold"] = int(save_obj.get("gold") or 0) + 250
        save_obj["gems"] = int(save_obj.get("gems") or 0) + 5
        save_obj["keys"] = int(save_obj.get("keys") or 0) + 1
        save_obj["rift_stones"] = int(save_obj.get("rift_stones") or 0) + 1
        save_obj["ingots"] = int(save_obj.get("ingots") or 0) + 2
    player["level"] = lvl
    player["xp"] = xp
    return ups


def _make_server_fighter(
    unit_id: str,
    name: str,
    cls: str,
    element: str,
    hp: float,
    atk: float,
    armor: float,
    crit: float,
    fx: dict[str, float],
    side: str,
    row: str = "front",
    file: str = "archers_t1_forest_scout",
    rarity_rank: int = 1,
    is_boss: bool = False,
) -> dict[str, Any]:
    el = TOWER_ELEMENTS.get(element, TOWER_ELEMENTS["common"])
    max_hp = max(1, int(round(hp * (1.0 + fx.get("hpPct", 0.0)))))
    return {
        "uid": unit_id,
        "name": name,
        "file": file,
        "cls": cls,
        "element": element,
        "strong_vs": el["strong_vs"],
        "max_hp": max_hp,
        "hp": float(max_hp),
        "atk": max(1, int(round(atk * (1.0 + fx.get("atkPct", 0.0))))),
        "armor": max(0, int(round(armor))),
        "crit": max(0.0, float(crit) + fx.get("critChance", 0.0)),
        "crit_dmg": 1.5 + fx.get("critDmg", 0.0),
        "resilience": max(0.0, fx.get("resilience", 0.0)),
        "double_shot": fx.get("doubleShot", 0.0),
        "armor_pen": min(0.95, fx.get("armorPen", 0.0)),
        "thorns": fx.get("thorns", 0.0),
        "dmg_reduce": min(0.75, fx.get("dmgReduce", 0.0)),
        "heal_aura": fx.get("healAura", 0.0),
        "lifesteal": fx.get("lifesteal", 0.0),
        "regen": fx.get("regen", 0.0),
        "ally_heal": fx.get("allyHeal", 0.0),
        "execute": min(0.40, max(0.0, fx.get("execute", 0.0))),
        "double_strike": min(0.28, max(0.0, fx.get("doubleStrike", 0.0))),
        "evasion": min(0.25, max(0.0, fx.get("evasion", 0.0))),
        "boss_dmg_pct": max(0.0, fx.get("bossDmgPct", 0.0)),
        "pet_skill": fx.get("petSkill") if isinstance(fx.get("petSkill"), dict) else None,
        "side": side,
        "row": row,
        "rarity_rank": rarity_rank,
        "is_boss": is_boss,
    }


def _fighter_power(f: dict[str, Any]) -> int:
    return int(round(f["max_hp"] * 0.25 + f["atk"] * 3 + f["armor"] * 2 + min(1.5, f["crit"]) * 40))


def compute_lord_stats(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: dict[str, Any],
    fallback_lord_lvl: int = 1,
    equip_totals_override: Optional[dict[str, Any]] = None,
    rune_totals_override: Optional[dict[str, Any]] = None,
    enchant_totals_override: Optional[dict[str, Any]] = None,
    companion_totals_override: Optional[dict[str, Any]] = None,
) -> dict[str, float]:
    """Единая формула итоговых статов Лорда: база + тренировка + 14 слотов + сеты (%) + руны + чары + знамя/маунты/питомец + таланты."""
    p = save_obj.get("player") or {}
    lord_lvl = max(1, int(p.get("level") or fallback_lord_lvl or 1))
    tr = save_obj.get("training") or {}
    tr_hp = int(tr.get("hp") or 0)
    tr_atk = int(tr.get("atk") or 0)
    tr_arm = int(tr.get("armor") or 0)
    tr_crit = int(tr.get("crit") or 0)

    if equip_totals_override is not None:
        eq = equip_totals_override
    else:
        eq = get_user_equipment_payload(conn, user_id, save_obj, lord_lvl).get("totals") or {}

    if rune_totals_override is not None:
        rn = rune_totals_override
    else:
        rn = get_user_runes_totals(conn, user_id)

    if enchant_totals_override is not None:
        en = enchant_totals_override
    else:
        en = get_user_enchants_totals(conn, user_id)

    if companion_totals_override is not None:
        cp = companion_totals_override
    else:
        cp = get_user_companions_totals(conn, user_id)

    tal_payload = get_lord_talents_payload(conn, user_id, save_obj, lord_lvl)
    tb = tal_payload.get("bonuses") or {}

    hp_flat = 360 + (lord_lvl - 1) * 55 + _eff_levels(tr_hp) * 65 + float(eq.get("hp") or 0) + float(rn.get("hp") or 0) + float(en.get("hp") or 0) + float(cp.get("hp") or 0)
    atk_flat = 52 + (lord_lvl - 1) * 9 + _eff_levels(tr_atk) * 12 + float(eq.get("atk") or 0) + float(rn.get("atk") or 0) + float(en.get("atk") or 0) + float(cp.get("atk") or 0)
    armor_flat = (
        16
        + (lord_lvl - 1) * 3
        + _eff_levels(tr_arm) * 5
        + float(eq.get("armor") or 0)
        + float(rn.get("armor") or 0)
        + float(en.get("armor") or 0)
        + float(cp.get("armor") or 0)
        + float(tb.get("armor_lord") or 0)
    )
    set_hp_pct = float(eq.get("set_hp_pct") or 0.0) + float(cp.get("hp_pct") or 0.0)
    set_atk_pct = float(eq.get("set_atk_pct") or 0.0) + float(cp.get("atk_pct") or 0.0)
    set_arm_pct = float(eq.get("set_armor_pct") or 0.0) + float(cp.get("armor_pct") or 0.0)
    set_crit_pct = float(eq.get("set_crit_pct") or 0.0)

    hp = hp_flat * (1.0 + set_hp_pct / 100.0)
    atk = atk_flat * (1.0 + set_atk_pct / 100.0)
    armor = armor_flat * (1.0 + set_arm_pct / 100.0)
    crit = (
        0.08
        + tr_crit * 0.002
        + (float(eq.get("crit_pct") or 0) + set_crit_pct + float(rn.get("crit_pct") or 0)) / 100.0
    )
    return {
        "lord_lvl": lord_lvl,
        "hp": float(hp),
        "atk": float(atk),
        "armor": float(armor),
        "crit": float(crit),
        "crit_dmg_extra": _eff_levels(tr_crit) * 0.01 + float(tb.get("crit_dmg_lord") or 0),
        "armor_pen": float(tb.get("armor_pen_lord") or 0),
        "resilience": float(tb.get("resilience_lord") or 0),
        "execute_pct": float(rn.get("execute_pct") or 0.0),
        "double_strike_pct": float(rn.get("double_strike_pct") or 0.0),
        "evasion_pct": float(rn.get("evasion_pct") or 0.0),
        "regen_pct": float(rn.get("regen_pct") or 0.0),
        "boss_dmg_pct": float(cp.get("boss_dmg_pct") or 0.0),
        "loot_pct": float(cp.get("loot_pct") or 0.0),
    }


def build_player_tower_team(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: dict[str, Any],
    fallback_lord_lvl: int = 1,
) -> list[dict[str, Any]]:
    p = save_obj.get("player") or {}
    lord_lvl = max(1, int(p.get("level") or fallback_lord_lvl or 1))
    tr = save_obj.get("training") or {}
    tr_hp = int(tr.get("hp") or 0)
    tr_atk = int(tr.get("atk") or 0)
    tr_arm = int(tr.get("armor") or 0)
    tr_crit = int(tr.get("crit") or 0)

    tal_payload = get_lord_talents_payload(conn, user_id, save_obj, lord_lvl)
    tb = tal_payload.get("bonuses") or {}
    ls = compute_lord_stats(conn, user_id, save_obj, lord_lvl)

    prof = save_obj.get("profile") or {}
    lord_name = (prof.get("lord_name") or "").strip() or "Эльфийский Лорд"
    cp_totals = get_user_companions_totals(conn, user_id)
    lord_fx = {
        "regen": 0.03 + min(0.12, float(ls.get("regen_pct") or 0.0) / 100.0),
        "critDmg": ls["crit_dmg_extra"],
        "armorPen": ls["armor_pen"],
        "resilience": ls["resilience"],
        "execute": min(0.40, float(ls.get("execute_pct") or 0.0) / 100.0),
        "doubleStrike": min(0.28, float(ls.get("double_strike_pct") or 0.0) / 100.0),
        "evasion": min(0.25, float(ls.get("evasion_pct") or 0.0) / 100.0),
        "bossDmgPct": float(ls.get("boss_dmg_pct") or 0.0) / 100.0,
        "petSkill": cp_totals.get("active_pet_skill"),
    }
    team = [
        _make_server_fighter(
            "player_lord", lord_name, "archers", "common",
            ls["hp"], ls["atk"], ls["armor"], ls["crit"], lord_fx, "a", "front",
            file="archers_t7_eternal_hunt_lord", rarity_rank=5,
        )
    ]

    cards = save_obj.get("cards") or {}
    squad_raw = save_obj.get("squad") or []
    max_slots = sum(1 for req in TOWER_SQUAD_SLOT_REQS if lord_lvl >= req)
    slot_ids = []
    if isinstance(squad_raw, list):
        for idx, uid in enumerate(squad_raw[:max_slots]):
            if uid and uid in cards and uid in TOWER_UNIT_MAP:
                slot_ids.append((idx, uid))
    if not slot_ids:
        for idx, uid in enumerate(["ent_t1", "arc_t1"]):
            if uid in cards and uid in TOWER_UNIT_MAP:
                slot_ids.append((idx, uid))

    for slot_idx, uid in slot_ids:
        u = TOWER_UNIT_MAP[uid]
        c = cards[uid] or {}
        c_lvl = max(1, int(c.get("level") or 1))
        c_rank = max(1, min(6, int(c.get("rank") or 1)))
        c_stars = max(0, int(c.get("stars") or 0))
        c_polish = max(0, int(c.get("polish") or 0))
        c_el = c.get("element") if c.get("element") in TOWER_ELEMENTS else "common"
        el_info = TOWER_ELEMENTS[c_el]

        base_mult = (1.0 + 0.08 * (c_lvl - 1)) * TOWER_CARD_RARITY_MULT.get(c_rank, 1.0) * (1.0 + 0.05 * c_stars) * el_info["mult"]
        fx = dict(el_info["fx"])
        c_tals = c.get("talents") or {}
        for tier_req in (5, 15, 25):
            if c_lvl >= tier_req:
                tid = c_tals.get(str(tier_req)) or c_tals.get(tier_req)
                if tid in TOWER_CARD_TALENT_FX:
                    for fk, fv in TOWER_CARD_TALENT_FX[tid].items():
                        fx[fk] = fx.get(fk, 0.0) + fv
        fx["critDmg"] = fx.get("critDmg", 0.0) + _eff_levels(tr_crit) * 0.015 + float(tb.get("crit_dmg_army") or 0)
        fx["armorPen"] = fx.get("armorPen", 0.0) + float(tb.get("armor_pen_army") or 0)
        fx["hpPct"] = fx.get("hpPct", 0.0) + float(tb.get("army_hp_pct") or 0)
        fx["atkPct"] = fx.get("atkPct", 0.0) + float(tb.get("army_atk_pct") or 0)
        fx["resilience"] = fx.get("resilience", 0.0) + float(tb.get("resilience_army") or 0)

        hp_val = u["hp"] * base_mult + _eff_levels(tr_hp) * 20
        atk_val = u["atk"] * base_mult * (1.0 + 0.03 * c_polish) + _eff_levels(tr_atk) * 4
        arm_val = u["armor"] + 2 * c_polish + _eff_levels(tr_arm) * 2 + float(tb.get("armor_army") or 0)
        crit_val = 0.05 + 0.01 * c_polish + tr_crit * 0.0035
        row_pos = "back" if slot_idx >= 5 else "front"
        team.append(
            _make_server_fighter(
                f"player_{slot_idx}_{uid}", u["name"], u["cls"], c_el,
                hp_val, atk_val, arm_val, crit_val, fx, "a", row_pos,
                file=u["file"], rarity_rank=c_rank,
            )
        )

    return team


def tower_floor_target_power(floor: int) -> int:
    """Бесконечная плавная кривая силы: ~2200 -> ~6900 (эт. 1-10), далее +6.2%/этаж (с мягким сглаживанием >150 эт. от переполнения), Босс +14% каждые 5 этажей."""
    f = max(1, int(floor))
    if f <= 150:
        base = 2200.0 * (1.062 ** (f - 1)) + 260.0 * (f - 1)
    elif f <= 300:
        b150 = 2200.0 * (1.062 ** 149) + 260.0 * 149
        base = b150 * (1.03 ** (f - 150))
    else:
        b150 = 2200.0 * (1.062 ** 149) + 260.0 * 149
        b300 = b150 * (1.03 ** 150)
        base = b300 * (1.012 ** min(f - 300, 1500))
    if f % 5 == 0:
        base *= 1.14
    return int(round(base))


def tower_floor_rewards(floor: int) -> dict[str, int]:
    f = max(1, int(floor))
    is_boss = (f % 5 == 0)
    gold = int(round(500 + f * 220 + (f ** 1.4) * 28))
    xp = int(round(45 + f * 15))
    dust = int(round(14 + f * 4))
    shards = int(round(5 + f * 1.2))
    gems = 0
    ingots = 0
    scrolls = 0
    if is_boss:
        gold = int(round(gold * 1.8))
        xp = int(round(xp * 1.8))
        dust = int(round(dust * 2.2))
        shards = int(round(shards * 2.2))
        gems = 10 + min(60, (f // 5) * 2)
        if f % 50 == 0:
            gems += 50
        elif f % 25 == 0:
            gems += 25
        elif f % 10 == 0:
            gems += 10
        ingots = 2 + min(25, f // 5)
        scrolls = 4 + min(50, (f // 5) * 2)
    return {
        "gold": gold,
        "xp": xp,
        "tower_dust": dust,
        "rune_shards": shards,
        "gems": gems,
        "ingots": ingots,
        "scrolls": scrolls,
    }


def tower_sweep_rewards(max_floor: int) -> dict[str, int]:
    mf = max(0, int(max_floor))
    if mf < 1:
        return {"gold": 0, "tower_dust": 0, "rune_shards": 0}
    return {
        "gold": 350 * mf,
        "tower_dust": 10 * mf,
        "rune_shards": 4 * mf,
    }


def build_tower_floor_enemies(floor: int) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    f = max(1, int(floor))
    is_boss = (f % 5 == 0)
    target_pow = tower_floor_target_power(f)
    el_key = TOWER_ELEMENT_ORDER[(f - 1) % len(TOWER_ELEMENT_ORDER)]
    boss_idx = (f // 5) - 1 if is_boss else -1
    boss_cycle = (boss_idx // len(TOWER_BOSS_NAMES)) + 1 if is_boss else 1
    boss_base_name = TOWER_BOSS_NAMES[boss_idx % len(TOWER_BOSS_NAMES)] if is_boss else ""
    title = (f"{boss_base_name} {['', 'II', 'III', 'IV', 'V'][min(4, boss_cycle - 1)]}".strip() if boss_cycle > 1 else boss_base_name) if is_boss else f"Стража {f}-го яруса"

    tier = max(1, min(7, 1 + (f - 1) // 8))
    rng = random.Random(7919 * f + 101)
    # Deterministic 5-enemy squad (2 frontline ents + 3 archers)
    ent_pool = [u for u in TOWER_UNITS if u["cls"] == "ents" and abs(u["tier"] - tier) <= 1] or [TOWER_UNIT_MAP["ent_t1"]]
    arc_pool = [u for u in TOWER_UNITS if u["cls"] == "archers" and abs(u["tier"] - tier) <= 1] or [TOWER_UNIT_MAP["arc_t1"]]
    chosen = [rng.choice(ent_pool), rng.choice(ent_pool), rng.choice(arc_pool), rng.choice(arc_pool), rng.choice(arc_pool)]
    if is_boss:
        chosen[0] = dict(chosen[0])
        chosen[0]["name"] = title

    raw_fighters = []
    for idx, u in enumerate(chosen):
        u_el = el_key if (idx == 0 or is_boss) else TOWER_ELEMENT_ORDER[(f + idx) % len(TOWER_ELEMENT_ORDER)]
        el_info = TOWER_ELEMENTS[u_el]
        fx = dict(el_info["fx"])
        if is_boss and idx == 0:
            fx["resilience"] = fx.get("resilience", 0.0) + 0.10
        row_pos = "front" if idx < 2 else "back"
        raw_fighters.append(
            _make_server_fighter(
                f"enemy_{idx}_f{f}",
                u["name"],
                u["cls"],
                u_el,
                u["hp"] * el_info["mult"] * (1.45 if (is_boss and idx == 0) else 1.0),
                u["atk"] * el_info["mult"] * (1.25 if (is_boss and idx == 0) else 1.0),
                u["armor"] + f * 1.5,
                0.05 + (0.05 if is_boss else 0.0),
                fx,
                "e",
                row_pos,
                file=u["file"],
                rarity_rank=min(6, 1 + f // 10),
                is_boss=(is_boss and idx == 0),
            )
        )

    raw_pow = max(1, sum(_fighter_power(x) for x in raw_fighters))
    scale = max(0.35, target_pow / float(raw_pow))
    enemies = []
    for rf in raw_fighters:
        ef = dict(rf)
        ef["max_hp"] = max(20, int(round(rf["max_hp"] * scale)))
        ef["hp"] = float(ef["max_hp"])
        ef["atk"] = max(5, int(round(rf["atk"] * scale)))
        ef["armor"] = max(2, int(round(rf["armor"] * (0.7 + 0.3 * min(4.0, scale)))))
        enemies.append(ef)

    actual_pow = sum(_fighter_power(x) for x in enemies)
    meta = {
        "floor": f,
        "name": title,
        "is_boss": is_boss,
        "element": el_key,
        "element_name": TOWER_ELEMENTS[el_key]["name"],
        "power": actual_pow,
        "rewards": tower_floor_rewards(f),
    }
    return meta, enemies


def run_tower_battle(allies: list[dict[str, Any]], enemies: list[dict[str, Any]]) -> dict[str, Any]:
    """Server-authoritative battle reusing the exact combat formula from game.js."""
    def alive_list(group: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [x for x in group if x["hp"] > 0]

    def pick_target(foes: list[dict[str, Any]], prefer_front: bool) -> dict[str, Any]:
        pool = [x for x in foes if x["row"] == "front"] if prefer_front else foes
        if not pool:
            pool = foes
        weights = [2.5 if x["cls"] == "ents" else 1.0 for x in pool]
        total_w = sum(weights)
        r = random.random() * total_w
        for x, w in zip(pool, weights):
            r -= w
            if r <= 0:
                return x
        return pool[-1]

    def serialize_roster(group: list[dict[str, Any]], side_label: str) -> list[dict[str, Any]]:
        return [
            {
                "uid": x["uid"],
                "side": side_label,
                "name": x["name"],
                "file": x.get("file") or "archers_t1_forest_scout",
                "cls": x["cls"],
                "element": x["element"],
                "max_hp": int(x["max_hp"]),
                "power": _fighter_power(x),
                "rarity_rank": int(x.get("rarity_rank") or 1),
                "is_boss": bool(x.get("is_boss")),
            }
            for x in group
        ]

    allies_init = serialize_roster(allies, "player")
    enemies_init = serialize_roster(enemies, "enemy")
    ally_power = sum(x["power"] for x in allies_init)
    enemy_power = sum(x["power"] for x in enemies_init)
    events: list[dict[str, Any]] = []
    highlights: list[dict[str, Any]] = []
    rounds = 0
    total_ally_dmg = 0
    total_enemy_dmg = 0

    for rnd in range(1, 31):
        rounds = rnd
        for side in ("a", "e"):
            group = allies if side == "a" else enemies
            opp_group = enemies if side == "a" else allies
            att_side = "player" if side == "a" else "enemy"
            tgt_side = "enemy" if side == "a" else "player"
            for f in group:
                if f["hp"] <= 0:
                    continue
                if not alive_list(opp_group):
                    break
                mates = alive_list(group)
                regen_healed = 0
                if f["regen"] > 0 and f["hp"] < f["max_hp"]:
                    before_hp = f["hp"]
                    f["hp"] = min(float(f["max_hp"]), f["hp"] + f["max_hp"] * f["regen"])
                    regen_healed = int(round(f["hp"] - before_hp))
                if f["heal_aura"] > 0:
                    for m in mates:
                        if m["hp"] > 0:
                            m["hp"] = min(float(m["max_hp"]), m["hp"] + m["max_hp"] * f["heal_aura"])
                # Навык активного питомца: срабатывает каждые 3 раунда (3, 6, 9, ...)
                pskill = f.get("pet_skill")
                if pskill and rnd % 3 == 0 and f["hp"] > 0:
                    foes_pet = alive_list(opp_group)
                    mates_pet = alive_list(group)
                    if foes_pet:
                        pet_dmg = 0
                        pet_heal = 0
                        hit_count = 0
                        kills_count = 0
                        healed_count = 0
                        healed_name = ""
                        aoe_dmg = bool(pskill.get("aoe_dmg"))
                        aoe_heal = bool(pskill.get("aoe_heal"))
                        target_hps: dict[str, int] = {}
                        ally_hps: dict[str, int] = {}

                        if float(pskill.get("heal_pct") or 0) > 0 and mates_pet:
                            hpct = float(pskill["heal_pct"]) / 100.0
                            if aoe_heal:
                                for m in mates_pet:
                                    before_h = m["hp"]
                                    m["hp"] = min(float(m["max_hp"]), m["hp"] + m["max_hp"] * hpct)
                                    h_delta = int(round(m["hp"] - before_h))
                                    pet_heal += h_delta
                                    healed_count += 1
                                    ally_hps[m["uid"]] = int(round(m["hp"]))
                            else:
                                # Соло-хил: лечит самого раненого живого союзника
                                ht = min(mates_pet, key=lambda m: m["hp"] / max(1.0, float(m["max_hp"])))
                                before_h = ht["hp"]
                                ht["hp"] = min(float(ht["max_hp"]), ht["hp"] + ht["max_hp"] * hpct)
                                pet_heal = int(round(ht["hp"] - before_h))
                                healed_count = 1
                                healed_name = ht["name"]
                                ally_hps[ht["uid"]] = int(round(ht["hp"]))

                        primary_tgt = foes_pet[0]
                        if float(pskill.get("dmg_pct") or 0) > 0:
                            pen = min(0.95, float(pskill.get("armor_pen") or 0.0))
                            dmg_targets = foes_pet if aoe_dmg else [primary_tgt]
                            for dt in dmg_targets:
                                raw_pd = f["atk"] * (float(pskill["dmg_pct"]) / 100.0)
                                raw_pd *= 100.0 / (100.0 + dt["armor"] * (1.0 - pen))
                                one_dmg = max(1, int(round(raw_pd)))
                                dt["hp"] = max(0.0, dt["hp"] - one_dmg)
                                pet_dmg += one_dmg
                                hit_count += 1
                                if dt["hp"] <= 0:
                                    kills_count += 1
                                target_hps[dt["uid"]] = int(round(dt["hp"]))
                            if side == "a":
                                total_ally_dmg += pet_dmg
                            else:
                                total_enemy_dmg += pet_dmg

                        events.append({
                            "round": rnd,
                            "attacker_uid": f["uid"],
                            "attacker_name": pskill.get("pet_name") or "Питомец",
                            "attacker_side": att_side,
                            "target_uid": primary_tgt["uid"],
                            "target_name": primary_tgt["name"],
                            "target_side": tgt_side,
                            "damage": pet_dmg,
                            "pet_heal": pet_heal,
                            "pet_skill_name": pskill.get("skill_name") or "Навык питомца",
                            "is_pet_skill": True,
                            "aoe_dmg": aoe_dmg,
                            "aoe_heal": aoe_heal,
                            "hit_count": hit_count,
                            "kills": kills_count,
                            "healed_count": healed_count,
                            "healed_name": healed_name,
                            "target_hps": target_hps,
                            "ally_hps": ally_hps,
                            "is_crit": False,
                            "is_supercrit": False,
                            "is_double": False,
                            "is_evaded": False,
                            "is_execute": False,
                            "killed": kills_count > 0,
                            "reflect": 0,
                            "attacker_hp": int(round(f["hp"])),
                            "target_hp": int(round(primary_tgt["hp"])),
                        })
                # Основные удары (1 + double_shot лучников) + доп. удар от Руны Бури (55% урона)
                shot_mults = [1.0]
                if f["double_shot"] > 0 and random.random() < f["double_shot"]:
                    shot_mults.append(1.0)
                if f.get("double_strike", 0.0) > 0 and random.random() < f["double_strike"]:
                    shot_mults.append(0.55)
                for shot_idx, dmg_scale in enumerate(shot_mults):
                    if f["hp"] <= 0:
                        break
                    foes = alive_list(opp_group)
                    if not foes:
                        break
                    t = foes[0] if side == "a" else pick_target(foes, True)
                    # Руна Тени: шанс полностью уклониться от атаки
                    if t.get("evasion", 0.0) > 0 and random.random() < t["evasion"]:
                        ev = {
                            "round": rnd,
                            "attacker_uid": f["uid"],
                            "attacker_name": f["name"],
                            "attacker_side": att_side,
                            "target_uid": t["uid"],
                            "target_name": t["name"],
                            "target_side": tgt_side,
                            "damage": 0,
                            "is_crit": False,
                            "is_supercrit": False,
                            "is_double": shot_idx > 0,
                            "is_evaded": True,
                            "is_execute": False,
                            "regen_healed": regen_healed if shot_idx == 0 else 0,
                            "killed": False,
                            "reflect": 0,
                            "attacker_hp": int(round(f["hp"])),
                            "target_hp": int(round(t["hp"])),
                        }
                        events.append(ev)
                        continue
                    dmg = f["atk"] * (0.9 + random.random() * 0.2) * dmg_scale
                    if f["strong_vs"] and f["strong_vs"] == t["element"]:
                        dmg *= 1.5
                    if f.get("boss_dmg_pct", 0.0) > 0 and t.get("is_boss"):
                        dmg *= (1.0 + f["boss_dmg_pct"])
                    is_execute = False
                    if f.get("execute", 0.0) > 0 and t["hp"] < t["max_hp"] * 0.35:
                        dmg *= (1.0 + f["execute"])
                        is_execute = True
                    eff_crit = max(0.0, f["crit"] - t["resilience"])
                    is_crit = False
                    is_supercrit = False
                    if eff_crit >= 1.0 or random.random() < eff_crit:
                        is_crit = True
                        super_ch = max(0.0, eff_crit - 1.0)
                        if super_ch > 0 and (super_ch >= 1.0 or random.random() < super_ch):
                            dmg *= (f["crit_dmg"] + 0.5)
                            is_supercrit = True
                        else:
                            dmg *= f["crit_dmg"]
                    dmg *= 100.0 / (100.0 + t["armor"] * (1.0 - f["armor_pen"]))
                    dmg *= (1.0 - t["dmg_reduce"])
                    dmg_i = max(1, int(round(dmg)))
                    t["hp"] = max(0.0, t["hp"] - dmg_i)
                    if side == "a":
                        total_ally_dmg += dmg_i
                    else:
                        total_enemy_dmg += dmg_i

                    refl = 0
                    if t["thorns"] > 0 and t["hp"] > 0:
                        refl = int(round(dmg_i * t["thorns"]))
                        f["hp"] = max(0.0, f["hp"] - refl)
                    # Only heal if attacker survived thorns!
                    if f["hp"] > 0 and f["lifesteal"] > 0:
                        f["hp"] = min(float(f["max_hp"]), f["hp"] + dmg_i * f["lifesteal"])
                    if f["hp"] > 0 and f["ally_heal"] > 0:
                        living_mates = alive_list(group)
                        if living_mates:
                            weakest = min(living_mates, key=lambda x: x["hp"] / max(1, x["max_hp"]))
                            weakest["hp"] = min(float(weakest["max_hp"]), weakest["hp"] + dmg_i * f["ally_heal"])

                    ev = {
                        "round": rnd,
                        "attacker_uid": f["uid"],
                        "attacker_name": f["name"],
                        "attacker_side": att_side,
                        "target_uid": t["uid"],
                        "target_name": t["name"],
                        "target_side": tgt_side,
                        "damage": dmg_i,
                        "is_crit": is_crit,
                        "is_supercrit": is_supercrit,
                        "is_double": shot_idx > 0,
                        "is_evaded": False,
                        "is_execute": is_execute,
                        "regen_healed": regen_healed if shot_idx == 0 else 0,
                        "killed": t["hp"] <= 0,
                        "target_hp": int(round(max(0.0, t["hp"]))),
                        "attacker_hp": int(round(max(0.0, f["hp"]))),
                        "thorns_dmg": refl,
                        "attacker_killed": f["hp"] <= 0,
                    }
                    events.append(ev)
                    if len(highlights) < 16 and (ev["killed"] or ev["attacker_killed"] or is_crit):
                        highlights.append(ev)
        if not alive_list(enemies) or not alive_list(allies):
            break

    allies_left = len(alive_list(allies))
    enemies_left = len(alive_list(enemies))
    win = enemies_left == 0 and allies_left > 0
    return {
        "win": win,
        "rounds": rounds,
        "allies": allies_init,
        "enemies": enemies_init,
        "events": events,
        "allies_left": allies_left,
        "allies_total": len(allies),
        "enemies_left": enemies_left,
        "enemies_total": len(enemies),
        "player_power": ally_power,
        "enemy_power": enemy_power,
        "total_ally_dmg": total_ally_dmg,
        "total_enemy_dmg": total_enemy_dmg,
        "highlights": highlights,
    }


def ensure_tower_state(conn: sqlite3.Connection, user_id: int) -> sqlite3.Row:
    srv_day = get_server_day()
    row = conn.execute("SELECT * FROM user_tower_state WHERE user_id = ?", (user_id,)).fetchone()
    if not row:
        conn.execute(
            """
            INSERT INTO user_tower_state
            (user_id, tower_max_floor, tower_best_at, tower_dust, rune_shards, tower_daily_day, tower_defeat_tries, tower_free_sweep_used, tower_paid_sweeps_used)
            VALUES (?, 0, NULL, 0, 0, ?, ?, 0, 0)
            """,
            (user_id, srv_day, TOWER_DAILY_DEFEAT_TRIES),
        )
        row = conn.execute("SELECT * FROM user_tower_state WHERE user_id = ?", (user_id,)).fetchone()
    elif str(row["tower_daily_day"] or "") != srv_day:
        conn.execute(
            """
            UPDATE user_tower_state
            SET tower_daily_day = ?, tower_defeat_tries = ?, tower_free_sweep_used = 0, tower_paid_sweeps_used = 0
            WHERE user_id = ?
            """,
            (srv_day, TOWER_DAILY_DEFEAT_TRIES, user_id),
        )
        row = conn.execute("SELECT * FROM user_tower_state WHERE user_id = ?", (user_id,)).fetchone()
    return row


def get_tower_state_payload(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: Optional[dict[str, Any]],
    fallback_lord_lvl: int = 1,
) -> dict[str, Any]:
    row = ensure_tower_state(conn, user_id)
    max_floor = max(0, int(row["tower_max_floor"] or 0))
    next_floor = max_floor + 1

    preview_floors = []
    for fl in range(next_floor, next_floor + 5):
        meta, _ = build_tower_floor_enemies(fl)
        meta["is_current"] = (fl == next_floor)
        preview_floors.append(meta)

    free_used = int(row["tower_free_sweep_used"] or 0)
    paid_used = int(row["tower_paid_sweeps_used"] or 0)
    paid_left = max(0, TOWER_PAID_SWEEP_MAX - paid_used)
    next_paid_cost = TOWER_PAID_SWEEP_COSTS[min(paid_used, len(TOWER_PAID_SWEEP_COSTS) - 1)] if paid_left > 0 else 0

    team = build_player_tower_team(conn, user_id, save_obj or {}, fallback_lord_lvl)
    player_power = sum(_fighter_power(x) for x in team)

    return {
        "tower_max_floor": max_floor,
        "tower_best_at": row["tower_best_at"],
        "next_floor": next_floor,
        "tower_dust": int(row["tower_dust"] or 0),
        "rune_shards": int(row["rune_shards"] or 0),
        "tower_daily_day": row["tower_daily_day"],
        "tower_defeat_tries": int(row["tower_defeat_tries"] or 0),
        "tower_defeat_tries_max": TOWER_DAILY_DEFEAT_TRIES,
        "tower_free_sweep_used": free_used,
        "tower_paid_sweeps_used": paid_used,
        "tower_paid_sweeps_max": TOWER_PAID_SWEEP_MAX,
        "paid_sweeps_left": paid_left,
        "next_paid_sweep_cost": next_paid_cost,
        "sweep_rewards": tower_sweep_rewards(max_floor),
        "preview_floors": preview_floors,
        "player_power": player_power,
        "server_time_ms": utc_now_ms(),
    }


@app.get("/api/tower/state")
async def api_tower_state(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        payload = get_tower_state_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return payload


@app.post("/api/tower/fight")
async def api_tower_fight(user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()

    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        trow = ensure_tower_state(conn, user["id"])
        cur_max = max(0, int(trow["tower_max_floor"] or 0))

        tries_left = int(trow["tower_defeat_tries"] or 0)
        if tries_left <= 0:
            raise HTTPException(status_code=400, detail="Попытки поражений на сегодня исчерпаны (сброс в 04:00 UTC)")

        target_floor = cur_max + 1
        floor_meta, enemies = build_tower_floor_enemies(target_floor)
        allies = build_player_tower_team(conn, user["id"], save_obj, urow["lord_level"] if urow else 1)
        battle = run_tower_battle(allies, enemies)

        rewards_given = {"gold": 0, "xp": 0, "tower_dust": 0, "rune_shards": 0, "gems": 0, "ingots": 0, "scrolls": 0}
        level_ups = 0
        if battle["win"]:
            rewards_given = floor_meta["rewards"]
            new_dust = int(trow["tower_dust"] or 0) + rewards_given["tower_dust"]
            new_shards = int(trow["rune_shards"] or 0) + rewards_given["rune_shards"]
            conn.execute(
                """
                UPDATE user_tower_state
                SET tower_max_floor = ?, tower_best_at = ?, tower_dust = ?, rune_shards = ?
                WHERE user_id = ?
                """,
                (target_floor, now_ms, new_dust, new_shards, user["id"]),
            )
            save_obj["gold"] = int(save_obj.get("gold") or 0) + rewards_given["gold"]
            if rewards_given.get("gems"):
                save_obj["gems"] = int(save_obj.get("gems") or 0) + rewards_given["gems"]
            if rewards_given.get("ingots"):
                save_obj["ingots"] = int(save_obj.get("ingots") or 0) + rewards_given["ingots"]
            if rewards_given.get("scrolls"):
                save_obj["scrolls"] = int(save_obj.get("scrolls") or 0) + rewards_given["scrolls"]
            level_ups = _apply_server_account_xp(save_obj, rewards_given["xp"])
            save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
            new_lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or 1))
            conn.execute(
                "UPDATE users SET lord_level = ?, total_power = ?, save_json = ?, updated_at = ? WHERE id = ?",
                (new_lord_lvl, battle["player_power"], json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
            )
        else:
            conn.execute(
                "UPDATE user_tower_state SET tower_defeat_tries = ? WHERE user_id = ?",
                (max(0, tries_left - 1), user["id"]),
            )

        new_state = get_tower_state_payload(conn, user["id"], save_obj, int((save_obj.get("player") or {}).get("level") or user["lord_level"]))
        conn.commit()

    return {
        "ok": True,
        "floor": target_floor,
        "floor_meta": floor_meta,
        "battle": battle,
        "rewards": rewards_given,
        "level_ups": level_ups,
        "player": save_obj.get("player"),
        "gold": int(save_obj.get("gold") or 0),
        "gems": int(save_obj.get("gems") or 0),
        "ingots": int(save_obj.get("ingots") or 0),
        "scrolls": int(save_obj.get("scrolls") or 0),
        "keys": int(save_obj.get("keys") or 0),
        "rift_stones": int(save_obj.get("rift_stones") or 0),
        "_rev": int(save_obj.get("_rev") or 0),
        "state": new_state,
    }


@app.post("/api/tower/sweep")
async def api_tower_sweep(payload: TowerSweepPayload, user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()

    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        trow = ensure_tower_state(conn, user["id"])
        max_floor = max(0, int(trow["tower_max_floor"] or 0))
        if max_floor < 1:
            raise HTTPException(status_code=400, detail="Сначала пройдите хотя бы 1-й этаж Башни")

        free_used = int(trow["tower_free_sweep_used"] or 0)
        paid_used = int(trow["tower_paid_sweeps_used"] or 0)
        gem_cost = 0

        if not payload.paid:
            if free_used >= 1:
                raise HTTPException(status_code=400, detail="Бесплатный Блиц Башни на сегодня уже использован")
            new_free_used = 1
            new_paid_used = paid_used
        else:
            if free_used < 1:
                raise HTTPException(status_code=400, detail="Сначала используйте бесплатный Блиц дня")
            if paid_used >= TOWER_PAID_SWEEP_MAX:
                raise HTTPException(status_code=400, detail="Лимит платных Блицев Башни исчерпан (2/2)")
            gem_cost = TOWER_PAID_SWEEP_COSTS[min(paid_used, len(TOWER_PAID_SWEEP_COSTS) - 1)]
            cur_gems = int(save_obj.get("gems") or 0)
            if cur_gems < gem_cost:
                raise HTTPException(status_code=400, detail=f"Недостаточно самоцветов (нужно {gem_cost})")
            save_obj["gems"] = cur_gems - gem_cost
            new_free_used = free_used
            new_paid_used = paid_used + 1

        rewards = tower_sweep_rewards(max_floor)
        new_dust = int(trow["tower_dust"] or 0) + rewards["tower_dust"]
        new_shards = int(trow["rune_shards"] or 0) + rewards["rune_shards"]
        save_obj["gold"] = int(save_obj.get("gold") or 0) + rewards["gold"]
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1

        conn.execute(
            """
            UPDATE user_tower_state
            SET tower_dust = ?, rune_shards = ?, tower_free_sweep_used = ?, tower_paid_sweeps_used = ?
            WHERE user_id = ?
            """,
            (new_dust, new_shards, new_free_used, new_paid_used, user["id"]),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_state = get_tower_state_payload(conn, user["id"], save_obj, urow["lord_level"] if urow else 1)
        conn.commit()

    return {
        "ok": True,
        "paid": bool(payload.paid),
        "gem_cost": gem_cost,
        "rewards": rewards,
        "gold": int(save_obj.get("gold") or 0),
        "gems": int(save_obj.get("gems") or 0),
        "_rev": int(save_obj.get("_rev") or 0),
        "state": new_state,
    }


@app.get("/api/tower/leaderboard")
async def api_tower_leaderboard(user: sqlite3.Row = Depends(get_current_user)):
    with get_db() as conn:
        rows = conn.execute(
            """
            SELECT u.id AS user_id, u.username, u.lord_level, u.total_power,
                   t.tower_max_floor, t.tower_best_at
            FROM user_tower_state t
            JOIN users u ON u.id = t.user_id
            WHERE t.tower_max_floor > 0
            ORDER BY t.tower_max_floor DESC, COALESCE(t.tower_best_at, 9999999999999) ASC
            LIMIT 20
            """
        ).fetchall()
    board = []
    for idx, r in enumerate(rows, start=1):
        board.append({
            "rank": idx,
            "user_id": int(r["user_id"]),
            "username": r["username"],
            "lord_level": int(r["lord_level"] or 1),
            "total_power": int(r["total_power"] or 0),
            "tower_max_floor": int(r["tower_max_floor"] or 0),
            "tower_best_at": r["tower_best_at"],
            "is_me": int(r["user_id"]) == int(user["id"]),
        })
    return {"ok": True, "entries": board, "server_time_ms": utc_now_ms()}


# ===================== СИСТЕМА РУН (6 ТИПОВ, 6 ГНЁЗД) =====================

RUNE_MAX_LEVEL = 10
RUNE_CRAFT_SHARDS_COST = 10
RUNE_SOCKET_UNLOCK_LVLS = [10, 15, 20, 25, 30, 35, 45, 55, 65, 75]
RUNE_LATE_UNLOCK_LVL = 40
RUNE_STAT_CAPS = {
    "execute_pct": 40.0,
    "double_strike_pct": 28.0,
    "evasion_pct": 25.0,
    "regen_pct": 12.0,
}

RUNE_RARITIES = {
    "common":    {"key": "common",    "name": "Обычная",     "color": "#94a3b8", "mult": 1.00, "weight": 55, "rank": 1, "base_dismantle": 4,  "cost_mult": 1.00},
    "rare":      {"key": "rare",      "name": "Редкая",      "color": "#2dd4bf", "mult": 1.45, "weight": 28, "rank": 2, "base_dismantle": 6,  "cost_mult": 1.00},
    "epic":      {"key": "epic",      "name": "Эпическая",   "color": "#c084fc", "mult": 2.05, "weight": 13, "rank": 3, "base_dismantle": 9,  "cost_mult": 1.00},
    "legendary": {"key": "legendary", "name": "Легендарная", "color": "#facc15", "mult": 2.90, "weight": 4,  "rank": 4, "base_dismantle": 14, "cost_mult": 1.00},
    "mythic":    {"key": "mythic",    "name": "Мифическая",  "color": "#f43f5e", "mult": 4.05, "weight": 0,  "rank": 5, "base_dismantle": 24, "cost_mult": 1.35},
    "ancient":   {"key": "ancient",   "name": "Древняя",     "color": "#22d3ee", "mult": 5.65, "weight": 0,  "rank": 6, "base_dismantle": 40, "cost_mult": 1.75},
}
RUNE_CRAFT_RARITIES = ["common", "rare", "epic", "legendary"]
RUNE_RARITY_ORDER = ["common", "rare", "epic", "legendary", "mythic", "ancient"]

# 6 базовых + 4 лейт-руны (открываются в ковке с Ур. 40+) строго по статам боевого движка Лорда
RUNE_TYPES = {
    "fury":          {"key": "fury",          "name": "Руна Ярости",    "short": "Ярость",    "base": {"atk": 22},               "late": False},
    "titan":         {"key": "titan",         "name": "Руна Титана",    "short": "Титан",     "base": {"hp": 190},               "late": False},
    "bastion":       {"key": "bastion",       "name": "Руна Бастиона",  "short": "Бастион",   "base": {"armor": 16},             "late": False},
    "falcon":        {"key": "falcon",        "name": "Руна Сокола",    "short": "Сокол",     "base": {"crit_pct": 2.5},         "late": False},
    "might":         {"key": "might",         "name": "Руна Мощи",      "short": "Мощь",      "base": {"atk": 13, "hp": 110},    "late": False},
    "guardian":      {"key": "guardian",      "name": "Руна Стойкости", "short": "Стойкость", "base": {"hp": 115, "armor": 10},  "late": False},
    "execute":       {"key": "execute",       "name": "Руна Палача",    "short": "Казнь",     "base": {"execute_pct": 1.6},      "late": True},
    "double_strike": {"key": "double_strike", "name": "Руна Бури",      "short": "Буря",      "base": {"double_strike_pct": 1.0},"late": True},
    "evasion":       {"key": "evasion",       "name": "Руна Тени",      "short": "Тень",      "base": {"evasion_pct": 0.9},      "late": True},
    "regen":         {"key": "regen",         "name": "Руна Источника", "short": "Исток",     "base": {"regen_pct": 0.4},        "late": True},
}
RUNE_BASE_TYPES = ["fury", "titan", "bastion", "falcon", "might", "guardian"]
RUNE_LATE_TYPES = ["execute", "double_strike", "evasion", "regen"]
RUNE_TYPE_ORDER = RUNE_BASE_TYPES + RUNE_LATE_TYPES


class RuneCraftPayload(BaseModel):
    count: int = 1


class RuneEquipPayload(BaseModel):
    rune_id: int
    socket_index: int


class RuneUnequipPayload(BaseModel):
    socket_index: int


class RuneIdPayload(BaseModel):
    rune_id: int


class RuneMergePayload(BaseModel):
    rune_ids: list[int]


class RuneMergeBatchPayload(BaseModel):
    mode: str = "group"  # "group" | "all"
    rune_type: str | None = None
    rarity: str | None = None
    all: bool = True
    count: int | None = None
    max_target_rarity: str | None = "ancient"


def rune_upgrade_cost(cur_lvl: int, rarity: str = "common") -> dict[str, int]:
    lvl = max(1, int(cur_lvl))
    if lvl >= RUNE_MAX_LEVEL:
        return {"shards": 0, "gold": 0}
    cm = float(RUNE_RARITIES.get(rarity, RUNE_RARITIES["common"]).get("cost_mult", 1.0))
    return {
        "shards": int(round((6 + lvl * 4) * cm)),
        "gold": int(round((400 + lvl * 350) * cm / 10.0) * 10),
    }


def rune_dismantle_shards(rarity: str, level: int) -> int:
    rar = RUNE_RARITIES.get(rarity, RUNE_RARITIES["common"])
    invested = sum(rune_upgrade_cost(lv, rarity)["shards"] for lv in range(1, max(1, int(level))))
    return int(rar["base_dismantle"] + round(invested * 0.45))


def calc_rune_stats(rune_type: str, rarity: str, level: int) -> dict[str, float]:
    rt = RUNE_TYPES.get(rune_type, RUNE_TYPES["fury"])
    rar = RUNE_RARITIES.get(rarity, RUNE_RARITIES["common"])
    lvl_mult = 1.0 + (max(1, int(level)) - 1) * 0.22
    m = rar["mult"] * lvl_mult
    out: dict[str, float] = {
        "hp": 0,
        "atk": 0,
        "armor": 0,
        "crit_pct": 0.0,
        "execute_pct": 0.0,
        "double_strike_pct": 0.0,
        "evasion_pct": 0.0,
        "regen_pct": 0.0,
    }
    pct_keys = {"crit_pct", "execute_pct", "double_strike_pct", "evasion_pct", "regen_pct"}
    for k, v in rt["base"].items():
        if k in pct_keys:
            val = round(float(v) * m, 1)
            if k in RUNE_STAT_CAPS:
                val = min(RUNE_STAT_CAPS[k], val)
            out[k] = val
        else:
            out[k] = int(round(float(v) * m))
    return out


def _rune_stats_power(stats: dict[str, float]) -> int:
    return int(
        round(
            float(stats.get("hp", 0)) * 0.25
            + float(stats.get("atk", 0)) * 3.0
            + float(stats.get("armor", 0)) * 2.0
            + (float(stats.get("crit_pct", 0.0)) / 100.0) * 40.0
            + float(stats.get("execute_pct", 0.0)) * 18.0
            + float(stats.get("double_strike_pct", 0.0)) * 28.0
            + float(stats.get("evasion_pct", 0.0)) * 30.0
            + float(stats.get("regen_pct", 0.0)) * 42.0
        )
    )


def serialize_rune(row: sqlite3.Row) -> dict[str, Any]:
    rtype = str(row["rune_type"])
    rarity = str(row["rarity"])
    lvl = max(1, min(RUNE_MAX_LEVEL, int(row["level"] or 1)))
    rt = RUNE_TYPES.get(rtype, RUNE_TYPES["fury"])
    rar = RUNE_RARITIES.get(rarity, RUNE_RARITIES["common"])
    stats = calc_rune_stats(rtype, rarity, lvl)
    next_stats = calc_rune_stats(rtype, rarity, lvl + 1) if lvl < RUNE_MAX_LEVEL else None
    stat_power = _rune_stats_power(stats)
    return {
        "id": int(row["id"]),
        "rune_type": rtype,
        "name": rt["name"],
        "short": rt["short"],
        "rarity": rarity,
        "rarity_name": rar["name"],
        "rarity_color": rar["color"],
        "rarity_rank": rar["rank"],
        "level": lvl,
        "max_level": RUNE_MAX_LEVEL,
        "socket_index": int(row["socket_index"]) if row["socket_index"] is not None else None,
        "stats": stats,
        "next_stats": next_stats,
        "power": stat_power,
        "upgrade_cost": rune_upgrade_cost(lvl, rarity),
        "dismantle_shards": rune_dismantle_shards(rarity, lvl),
    }


def get_user_runes_totals(conn: sqlite3.Connection, user_id: int) -> dict[str, float]:
    rows = conn.execute(
        "SELECT rune_type, rarity, level FROM user_runes WHERE user_id = ? AND socket_index IS NOT NULL",
        (user_id,),
    ).fetchall()
    totals: dict[str, float] = {
        "hp": 0,
        "atk": 0,
        "armor": 0,
        "crit_pct": 0.0,
        "execute_pct": 0.0,
        "double_strike_pct": 0.0,
        "evasion_pct": 0.0,
        "regen_pct": 0.0,
    }
    for r in rows:
        st = calc_rune_stats(r["rune_type"], r["rarity"], int(r["level"] or 1))
        totals["hp"] += int(st["hp"])
        totals["atk"] += int(st["atk"])
        totals["armor"] += int(st["armor"])
        totals["crit_pct"] = round(totals["crit_pct"] + float(st["crit_pct"]), 1)
        for pk in ("execute_pct", "double_strike_pct", "evasion_pct", "regen_pct"):
            totals[pk] = round(min(RUNE_STAT_CAPS[pk], totals[pk] + float(st.get(pk, 0.0))), 1)
    return totals


def build_lord_showcase(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: dict[str, Any],
    fallback_lord_lvl: int = 1,
    items_only_totals: Optional[dict[str, Any]] = None,
    equip_all_totals: Optional[dict[str, Any]] = None,
    sets_payload: Optional[list[dict[str, Any]]] = None,
) -> dict[str, Any]:
    """Единая честная разбивка Силы Лорда и боевых статов для Витрины Лорда (#hero)."""
    p = save_obj.get("player") or {}
    lord_lvl = max(1, int(p.get("level") or fallback_lord_lvl or 1))
    zero_rn = {"hp": 0, "atk": 0, "armor": 0, "crit_pct": 0.0, "execute_pct": 0.0, "double_strike_pct": 0.0, "evasion_pct": 0.0, "regen_pct": 0.0}
    zero_en = {"hp": 0, "atk": 0, "armor": 0}

    if items_only_totals is None or equip_all_totals is None:
        # Compute directly from lord_equipment rows without recursion
        ensure_user_equipment(conn, user_id)
        rows = conn.execute("SELECT * FROM lord_equipment WHERE user_id = ?", (user_id,)).fetchall()
        by_key = {r["slot_key"]: r for r in rows}
        raw_items = [serialize_equip_item(by_key[s["key"]]) for s in EQUIP_SLOTS if s["key"] in by_key]
        items_only_totals = {"hp": 0, "atk": 0, "armor": 0, "crit_pct": 0.0, "set_hp_pct": 0.0, "set_atk_pct": 0.0, "set_armor_pct": 0.0, "set_crit_pct": 0.0}
        for it in raw_items:
            mt, mv = it["main_stat_type"], it["main_stat_val"]
            if mt == "crit":
                items_only_totals["crit_pct"] = round(items_only_totals["crit_pct"] + float(mv), 1)
            else:
                items_only_totals[mt] += int(mv)
            bt, bv = it["bonus_stat_type"], it["bonus_stat_val"]
            if bt == "crit":
                items_only_totals["crit_pct"] = round(items_only_totals["crit_pct"] + float(bv), 1)
            elif bt in items_only_totals:
                items_only_totals[bt] += int(bv)
        equip_all_totals = dict(items_only_totals)
        set_counts = {s["key"]: 0 for s in EQUIP_SETS}
        for it in raw_items:
            sk = it.get("set_key") or "scout"
            if sk in set_counts:
                set_counts[sk] += 1
        sets_payload = []
        for s in EQUIP_SETS:
            cnt = set_counts[s["key"]]
            th_list = []
            for th in s["thresholds"]:
                active = cnt >= th["count"]
                if active:
                    equip_all_totals["set_hp_pct"] = round(equip_all_totals["set_hp_pct"] + float(th.get("hp_pct", 0.0)), 1)
                    equip_all_totals["set_atk_pct"] = round(equip_all_totals["set_atk_pct"] + float(th.get("atk_pct", 0.0)), 1)
                    equip_all_totals["set_armor_pct"] = round(equip_all_totals["set_armor_pct"] + float(th.get("armor_pct", 0.0)), 1)
                    equip_all_totals["set_crit_pct"] = round(equip_all_totals["set_crit_pct"] + float(th.get("crit_pct", 0.0)), 1)
                th_list.append({"count": th["count"], "label": th["label"], "active": active})
            sets_payload.append({"key": s["key"], "name": s["name"], "color": s["color"], "equipped_count": cnt, "thresholds": th_list})

    rn_totals = get_user_runes_totals(conn, user_id)
    en_totals = get_user_enchants_totals(conn, user_id)
    cp_totals = get_user_companions_totals(conn, user_id)
    zero_cp = {"hp": 0, "atk": 0, "armor": 0, "hp_pct": 0.0, "atk_pct": 0.0, "armor_pct": 0.0, "boss_dmg_pct": 0.0, "loot_pct": 0.0}

    st_base_eq = compute_lord_stats(conn, user_id, save_obj, lord_lvl, equip_totals_override=items_only_totals, rune_totals_override=zero_rn, enchant_totals_override=zero_en, companion_totals_override=zero_cp)
    st_ench = compute_lord_stats(conn, user_id, save_obj, lord_lvl, equip_totals_override=items_only_totals, rune_totals_override=zero_rn, enchant_totals_override=en_totals, companion_totals_override=zero_cp)
    st_runes = compute_lord_stats(conn, user_id, save_obj, lord_lvl, equip_totals_override=items_only_totals, rune_totals_override=rn_totals, enchant_totals_override=en_totals, companion_totals_override=zero_cp)
    st_comp = compute_lord_stats(conn, user_id, save_obj, lord_lvl, equip_totals_override=items_only_totals, rune_totals_override=rn_totals, enchant_totals_override=en_totals, companion_totals_override=cp_totals)
    st_full = compute_lord_stats(conn, user_id, save_obj, lord_lvl, equip_totals_override=equip_all_totals, rune_totals_override=rn_totals, enchant_totals_override=en_totals, companion_totals_override=cp_totals)

    p_base_eq = calc_lord_power_from_stats(st_base_eq)
    p_ench = calc_lord_power_from_stats(st_ench)
    p_runes = calc_lord_power_from_stats(st_runes)
    p_comp = calc_lord_power_from_stats(st_comp)
    p_total = calc_lord_power_from_stats(st_full)

    emap = get_user_enchants_map(conn, user_id)
    active_tiers = [t for t in emap.values() if t > 0]
    max_tier = max(active_tiers) if active_tiers else 0
    min_tier = min(active_tiers) if active_tiers else 0
    max_rank = ENCHANT_RANK_BY_TIER.get(max_tier)

    used_runes = conn.execute(
        "SELECT COUNT(*) FROM user_runes WHERE user_id = ? AND socket_index IS NOT NULL",
        (user_id,),
    ).fetchone()[0]
    unlocked_sockets = sum(1 for req in RUNE_SOCKET_UNLOCK_LVLS if lord_lvl >= req)

    trow = ensure_tower_state(conn, user_id)
    tower_floor = int(trow["tower_max_floor"] or 0)
    arena_rating = int((save_obj.get("arena") or {}).get("rating") or 1000)

    clan_raw = save_obj.get("clan") if isinstance(save_obj, dict) else None
    clan_info = None
    if isinstance(clan_raw, dict) and str(clan_raw.get("name") or "").strip():
        clan_info = {
            "name": str(clan_raw.get("name")).strip(),
            "role": str(clan_raw.get("role") or "Участник").strip(),
            "level": max(1, int(clan_raw.get("level") or 1)),
        }

    active_sets = []
    for s in (sets_payload or []):
        act = [th for th in (s.get("thresholds") or []) if th.get("active")]
        if act:
            active_sets.append({
                "name": s["name"],
                "color": s["color"],
                "equipped_count": s["equipped_count"],
                "bonuses": [f"{th['count']}/14: {th['label']}" for th in act],
            })

    return {
        "power_total": p_total,
        "power_sources": {
            "base_and_equip": p_base_eq,
            "sets": max(0, p_total - p_comp),
            "enchants": max(0, p_ench - p_base_eq),
            "runes": max(0, p_runes - p_ench),
            "companions": max(0, p_comp - p_runes),
        },
        "combat_stats": {
            "hp": int(round(st_full["hp"])),
            "atk": int(round(st_full["atk"])),
            "armor": int(round(st_full["armor"])),
            "crit_chance": round(st_full["crit"] * 100.0, 1),
            "execute": round(float(st_full.get("execute_pct") or 0.0), 1),
            "double_strike": round(float(st_full.get("double_strike_pct") or 0.0), 1),
            "evasion": round(float(st_full.get("evasion_pct") or 0.0), 1),
            "regen": round(3.0 + min(12.0, float(st_full.get("regen_pct") or 0.0)), 1),
            "regen_rune": round(float(st_full.get("regen_pct") or 0.0), 1),
        },
        "enchant_summary": {
            "enchanted_count": len(active_tiers),
            "total_slots": len(EQUIP_SLOTS),
            "min_tier": min_tier,
            "max_tier": max_tier,
            "max_rank_name": max_rank["name"] if max_rank else "Нет",
            "max_rank_color": max_rank["color"] if max_rank else "#64748b",
        },
        "runes_summary": {
            "used": int(used_runes),
            "unlocked": unlocked_sockets,
            "total": len(RUNE_SOCKET_UNLOCK_LVLS),
        },
        "ratings": {
            "tower_floor": tower_floor,
            "arena_rating": arena_rating,
        },
        "clan": clan_info,
        "active_sets": active_sets,
    }


def _update_user_lord_total_power(conn: sqlite3.Connection, user_id: int, save_obj: dict[str, Any], fallback_lord_lvl: int = 1) -> int:
    team = build_player_tower_team(conn, user_id, save_obj, fallback_lord_lvl)
    total_pow = sum(_fighter_power(x) for x in team)
    conn.execute("UPDATE users SET total_power = ? WHERE id = ?", (total_pow, user_id))
    return total_pow


def get_user_runes_payload(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: Optional[dict[str, Any]] = None,
    fallback_lord_lvl: int = 1,
) -> dict[str, Any]:
    trow = ensure_tower_state(conn, user_id)
    if save_obj is None:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user_id,)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        fallback_lord_lvl = int(urow["lord_level"] or 1) if urow else 1
    lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or fallback_lord_lvl or 1))

    rows = conn.execute("SELECT * FROM user_runes WHERE user_id = ? ORDER BY id DESC", (user_id,)).fetchall()
    all_runes = [serialize_rune(r) for r in rows]
    by_socket = {r["socket_index"]: r for r in all_runes if r["socket_index"] is not None}
    inventory = sorted(
        [r for r in all_runes if r["socket_index"] is None],
        key=lambda x: (-x["rarity_rank"], -x["level"], -x["power"], -x["id"]),
    )

    sockets = []
    for idx, req_lvl in enumerate(RUNE_SOCKET_UNLOCK_LVLS, start=1):
        sockets.append({
            "socket_index": idx,
            "unlock_level": req_lvl,
            "unlocked": lord_lvl >= req_lvl,
            "rune": by_socket.get(idx),
        })

    totals = get_user_runes_totals(conn, user_id)
    ls_with = compute_lord_stats(conn, user_id, save_obj, lord_lvl, rune_totals_override=totals)
    ls_without = compute_lord_stats(conn, user_id, save_obj, lord_lvl, rune_totals_override={"hp": 0, "atk": 0, "armor": 0, "crit_pct": 0.0})
    lord_pow_with = calc_lord_power_from_stats(ls_with)
    lord_pow_without = calc_lord_power_from_stats(ls_without)

    return {
        "rune_shards": int(trow["rune_shards"] or 0),
        "gold": int(save_obj.get("gold") or 0),
        "lord_level": lord_lvl,
        "lord_power": lord_pow_with,
        "runes_power_bonus": max(0, lord_pow_with - lord_pow_without),
        "totals": totals,
        "sockets": sockets,
        "inventory": inventory,
        "config": {
            "craft_cost_1": RUNE_CRAFT_SHARDS_COST,
            "craft_cost_5": RUNE_CRAFT_SHARDS_COST * 5,
            "craft_cost_10": RUNE_CRAFT_SHARDS_COST * 10,
            "craft_cost_100": RUNE_CRAFT_SHARDS_COST * 100,
            "type_names": {k: RUNE_TYPES[k]["short"] for k in RUNE_TYPE_ORDER},
            "max_level": RUNE_MAX_LEVEL,
            "socket_unlock_levels": RUNE_SOCKET_UNLOCK_LVLS,
            "late_unlock_level": RUNE_LATE_UNLOCK_LVL,
            "late_unlocked": lord_lvl >= RUNE_LATE_UNLOCK_LVL,
            "caps": RUNE_STAT_CAPS,
        },
        "server_time_ms": utc_now_ms(),
    }


def _roll_rune_rarity() -> str:
    weights = [RUNE_RARITIES[k]["weight"] for k in RUNE_CRAFT_RARITIES]
    return random.choices(RUNE_CRAFT_RARITIES, weights=weights, k=1)[0]


@app.get("/api/runes/state")
async def api_runes_state(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        payload = get_user_runes_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return payload


@app.post("/api/runes/craft")
async def api_runes_craft(payload: RuneCraftPayload, user: sqlite3.Row = Depends(get_current_user)):
    cnt = int(payload.count or 1)
    if cnt not in (1, 5, 10, 100):
        raise HTTPException(status_code=400, detail="Допустимое количество ковки: 1, 10 или 100")
    cost_shards = RUNE_CRAFT_SHARDS_COST * cnt
    now_iso = utc_now_iso()

    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        trow = ensure_tower_state(conn, user["id"])
        cur_shards = int(trow["rune_shards"] or 0)
        if cur_shards < cost_shards:
            missing = cost_shards - cur_shards
            raise HTTPException(
                status_code=400,
                detail=f"Недостаточно Рунных осколков: нужно {cost_shards}, не хватает {missing}",
            )

        conn.execute(
            "UPDATE user_tower_state SET rune_shards = ? WHERE user_id = ?",
            (cur_shards - cost_shards, user["id"]),
        )
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        craft_pool = RUNE_TYPE_ORDER if lord_lvl >= RUNE_LATE_UNLOCK_LVL else RUNE_BASE_TYPES
        by_rarity: dict[str, int] = {r: 0 for r in RUNE_RARITY_ORDER}
        by_type: dict[str, int] = {}
        crafted_ids: list[int] = []
        for _ in range(cnt):
            rtype = random.choice(craft_pool)
            rar = _roll_rune_rarity()
            by_rarity[rar] = by_rarity.get(rar, 0) + 1
            by_type[rtype] = by_type.get(rtype, 0) + 1
            cur = conn.execute(
                "INSERT INTO user_runes (user_id, rune_type, rarity, level, socket_index, created_at) VALUES (?, ?, ?, 1, NULL, ?)",
                (user["id"], rtype, rar, now_iso),
            )
            crafted_ids.append(int(cur.lastrowid))

        placeholders = ",".join("?" for _ in crafted_ids)
        crows = conn.execute(f"SELECT * FROM user_runes WHERE id IN ({placeholders})", crafted_ids).fetchall()
        all_crafted = [serialize_rune(r) for r in crows]
        all_crafted.sort(key=lambda x: (-int(x.get("rarity_rank") or 0), -int(x.get("id") or 0)))
        top_runes = all_crafted[:12]
        summary = {
            "total": cnt,
            "cost_shards": cost_shards,
            "by_rarity": by_rarity,
            "by_type": by_type,
            "type_names": {k: RUNE_TYPES[k]["short"] for k in RUNE_TYPE_ORDER},
            "top_runes": top_runes,
        }
        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {"ok": True, "crafted": top_runes, "summary": summary, "state": new_state}


@app.post("/api/runes/equip")
async def api_runes_equip(payload: RuneEquipPayload, user: sqlite3.Row = Depends(get_current_user)):
    sock = int(payload.socket_index)
    if sock < 1 or sock > len(RUNE_SOCKET_UNLOCK_LVLS):
        raise HTTPException(status_code=400, detail=f"Неверный номер рунического гнезда (1–{len(RUNE_SOCKET_UNLOCK_LVLS)})")

    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        req_lvl = RUNE_SOCKET_UNLOCK_LVLS[sock - 1]
        if lord_lvl < req_lvl:
            raise HTTPException(status_code=400, detail=f"Гнездо {sock} откроется на {req_lvl} уровне Лорда")

        rune_row = conn.execute(
            "SELECT * FROM user_runes WHERE id = ? AND user_id = ?", (payload.rune_id, user["id"])
        ).fetchone()
        if not rune_row:
            raise HTTPException(status_code=404, detail="Руна не найдена")

        # Освободить целевое гнездо (если там уже стоит руна) и текущее гнездо этой руны
        conn.execute(
            "UPDATE user_runes SET socket_index = NULL WHERE user_id = ? AND socket_index = ?",
            (user["id"], sock),
        )
        conn.execute(
            "UPDATE user_runes SET socket_index = ? WHERE id = ? AND user_id = ?",
            (sock, payload.rune_id, user["id"]),
        )
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {"ok": True, "total_power": total_pow, "state": new_state, "showcase": showcase}


@app.post("/api/runes/unequip")
async def api_runes_unequip(payload: RuneUnequipPayload, user: sqlite3.Row = Depends(get_current_user)):
    sock = int(payload.socket_index)
    if sock < 1 or sock > len(RUNE_SOCKET_UNLOCK_LVLS):
        raise HTTPException(status_code=400, detail="Неверный номер рунического гнезда")

    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        cur = conn.execute(
            "UPDATE user_runes SET socket_index = NULL WHERE user_id = ? AND socket_index = ?",
            (user["id"], sock),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=400, detail="В этом гнезде нет руны")
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {"ok": True, "total_power": total_pow, "state": new_state, "showcase": showcase}


@app.post("/api/runes/upgrade")
async def api_runes_upgrade(payload: RuneIdPayload, user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        trow = ensure_tower_state(conn, user["id"])
        rune_row = conn.execute(
            "SELECT * FROM user_runes WHERE id = ? AND user_id = ?", (payload.rune_id, user["id"])
        ).fetchone()
        if not rune_row:
            raise HTTPException(status_code=404, detail="Руна не найдена")

        cur_lvl = int(rune_row["level"] or 1)
        if cur_lvl >= RUNE_MAX_LEVEL:
            raise HTTPException(status_code=400, detail=f"Руна уже на максимальном уровне ({RUNE_MAX_LEVEL})")

        cost = rune_upgrade_cost(cur_lvl, str(rune_row["rarity"]))
        cur_shards = int(trow["rune_shards"] or 0)
        cur_gold = int(save_obj.get("gold") or 0)
        if cur_shards < cost["shards"]:
            raise HTTPException(status_code=400, detail=f"Недостаточно Рунных осколков (нужно {cost['shards']})")
        if cur_gold < cost["gold"]:
            raise HTTPException(status_code=400, detail=f"Недостаточно золота (нужно {cost['gold']})")

        conn.execute(
            "UPDATE user_tower_state SET rune_shards = ? WHERE user_id = ?",
            (cur_shards - cost["shards"], user["id"]),
        )
        conn.execute(
            "UPDATE user_runes SET level = ? WHERE id = ? AND user_id = ?",
            (cur_lvl + 1, payload.rune_id, user["id"]),
        )
        save_obj["gold"] = cur_gold - cost["gold"]
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        updated_row = conn.execute("SELECT * FROM user_runes WHERE id = ?", (payload.rune_id,)).fetchone()
        updated_rune = serialize_rune(updated_row)
        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {
        "ok": True,
        "rune": updated_rune,
        "gold": save_obj["gold"],
        "_rev": save_obj["_rev"],
        "total_power": total_pow,
        "state": new_state,
        "showcase": showcase,
    }


@app.post("/api/runes/dismantle")
async def api_runes_dismantle(payload: RuneIdPayload, user: sqlite3.Row = Depends(get_current_user)):
    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        trow = ensure_tower_state(conn, user["id"])
        rune_row = conn.execute(
            "SELECT * FROM user_runes WHERE id = ? AND user_id = ?", (payload.rune_id, user["id"])
        ).fetchone()
        if not rune_row:
            raise HTTPException(status_code=404, detail="Руна не найдена")
        if rune_row["socket_index"] is not None:
            raise HTTPException(status_code=400, detail="Сначала снимите руну из гнезда, чтобы разобрать её")

        refund = rune_dismantle_shards(rune_row["rarity"], int(rune_row["level"] or 1))
        conn.execute("DELETE FROM user_runes WHERE id = ? AND user_id = ?", (payload.rune_id, user["id"]))
        conn.execute(
            "UPDATE user_tower_state SET rune_shards = ? WHERE user_id = ?",
            (int(trow["rune_shards"] or 0) + refund, user["id"]),
        )
        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {"ok": True, "refund_shards": refund, "state": new_state}


@app.post("/api/runes/merge")
async def api_runes_merge(payload: RuneMergePayload, user: sqlite3.Row = Depends(get_current_user)):
    ids = [int(x) for x in (payload.rune_ids or [])]
    if len(ids) != 3 or len(set(ids)) != 3:
        raise HTTPException(status_code=400, detail="Для слияния нужны ровно 3 разные руны")

    now_iso = utc_now_iso()
    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        trow = ensure_tower_state(conn, user["id"])

        placeholders = ",".join("?" for _ in ids)
        rows = conn.execute(
            f"SELECT * FROM user_runes WHERE user_id = ? AND id IN ({placeholders})",
            [user["id"], *ids],
        ).fetchall()
        if len(rows) != 3:
            raise HTTPException(status_code=404, detail="Одна или несколько выбранных рун не найдены")

        rtypes = {str(r["rune_type"]) for r in rows}
        rars = {str(r["rarity"]) for r in rows}
        if any(r["socket_index"] is not None for r in rows):
            raise HTTPException(status_code=400, detail="Нельзя сливать надетые руны — сначала снимите их из гнёзд")
        if len(rtypes) != 1 or len(rars) != 1:
            raise HTTPException(status_code=400, detail="Все 3 руны должны быть одного типа и одной редкости")

        rtype = next(iter(rtypes))
        cur_rar = next(iter(rars))
        if cur_rar not in RUNE_RARITY_ORDER or cur_rar == "ancient":
            raise HTTPException(status_code=400, detail="Древние руны уже имеют максимальную редкость")

        next_rar = RUNE_RARITY_ORDER[RUNE_RARITY_ORDER.index(cur_rar) + 1]

        # Возвращаем 50% вложенных осколков за прокачку (level > 1) у поглощённых рун
        invested_shards = 0
        for r in rows:
            lv = max(1, int(r["level"] or 1))
            if lv > 1:
                invested_shards += sum(rune_upgrade_cost(k, cur_rar)["shards"] for k in range(1, lv))
        refund_shards = int(round(invested_shards * 0.5))

        conn.execute(
            f"DELETE FROM user_runes WHERE user_id = ? AND id IN ({placeholders})",
            [user["id"], *ids],
        )
        cur = conn.execute(
            "INSERT INTO user_runes (user_id, rune_type, rarity, level, socket_index, created_at) VALUES (?, ?, ?, 1, NULL, ?)",
            (user["id"], rtype, next_rar, now_iso),
        )
        new_id = cur.lastrowid
        if refund_shards > 0:
            conn.execute(
                "UPDATE user_tower_state SET rune_shards = ? WHERE user_id = ?",
                (int(trow["rune_shards"] or 0) + refund_shards, user["id"]),
            )

        merged_row = conn.execute("SELECT * FROM user_runes WHERE id = ?", (new_id,)).fetchone()
        merged_rune = serialize_rune(merged_row)
        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {
        "ok": True,
        "merged_rune": merged_rune,
        "refund_shards": refund_shards,
        "state": new_state,
    }


@app.post("/api/runes/merge_batch")
async def api_runes_merge_batch(payload: RuneMergeBatchPayload, user: sqlite3.Row = Depends(get_current_user)):
    mode = str(payload.mode or "group").strip().lower()
    if mode not in ("group", "all"):
        raise HTTPException(status_code=400, detail="Неверный режим слияния (ожидается group или all)")

    now_iso = utc_now_iso()
    created_by_rarity: dict[str, int] = {}
    used_count = 0
    created_count = 0
    invested_shards_total = 0
    first_created_id: int | None = None
    remaining_in_group: int | None = None

    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        trow = ensure_tower_state(conn, user["id"])

        def _merge_one_group(rtype: str, cur_rar: str, limit_triples: int | None = None) -> tuple[int, int, int, int | None]:
            next_rar = RUNE_RARITY_ORDER[RUNE_RARITY_ORDER.index(cur_rar) + 1]
            rows = conn.execute(
                """
                SELECT id, level FROM user_runes
                WHERE user_id = ? AND rune_type = ? AND rarity = ? AND socket_index IS NULL
                ORDER BY level ASC, id ASC
                """,
                (user["id"], rtype, cur_rar),
            ).fetchall()
            max_triples = len(rows) // 3
            if max_triples <= 0:
                return 0, 0, 0, None
            triples = max_triples if limit_triples is None else max(0, min(max_triples, int(limit_triples)))
            if triples <= 0:
                return 0, 0, 0, None

            consume = rows[: triples * 3]
            consume_ids = [int(r["id"]) for r in consume]
            inv_sh = 0
            for r in consume:
                lv = max(1, int(r["level"] or 1))
                if lv > 1:
                    inv_sh += sum(rune_upgrade_cost(k, cur_rar)["shards"] for k in range(1, lv))

            placeholders = ",".join("?" for _ in consume_ids)
            conn.execute(
                f"DELETE FROM user_runes WHERE user_id = ? AND id IN ({placeholders})",
                [user["id"], *consume_ids],
            )
            first_id = None
            for _ in range(triples):
                cur = conn.execute(
                    "INSERT INTO user_runes (user_id, rune_type, rarity, level, socket_index, created_at) VALUES (?, ?, ?, 1, NULL, ?)",
                    (user["id"], rtype, next_rar, now_iso),
                )
                if first_id is None:
                    first_id = cur.lastrowid

            created_by_rarity[next_rar] = created_by_rarity.get(next_rar, 0) + triples
            return triples * 3, triples, inv_sh, first_id

        if mode == "group":
            rtype = str(payload.rune_type or "").strip()
            cur_rar = str(payload.rarity or "").strip()
            if rtype not in RUNE_TYPES:
                raise HTTPException(status_code=400, detail="Неизвестный тип руны")
            if cur_rar not in RUNE_RARITY_ORDER or cur_rar == "ancient":
                raise HTTPException(status_code=400, detail="Древние руны уже имеют максимальную редкость")

            limit_t = None if (payload.all or payload.count is None) else max(1, int(payload.count))
            u, cr, inv_sh, fid = _merge_one_group(rtype, cur_rar, limit_t)
            if cr <= 0:
                raise HTTPException(status_code=400, detail="Недостаточно свободных рун для слияния (нужно минимум 3)")
            used_count, created_count, invested_shards_total, first_created_id = u, cr, inv_sh, fid
            remaining_in_group = conn.execute(
                """
                SELECT COUNT(*) FROM user_runes
                WHERE user_id = ? AND rune_type = ? AND rarity = ? AND socket_index IS NULL
                """,
                (user["id"], rtype, cur_rar),
            ).fetchone()[0]
        else:
            target_rar = str(payload.max_target_rarity or "ancient").strip()
            if target_rar not in RUNE_RARITY_ORDER[1:]:
                raise HTTPException(status_code=400, detail="Неверный лимит редкости для массового слияния")
            target_idx = RUNE_RARITY_ORDER.index(target_rar)
            for cur_idx in range(0, target_idx):
                cur_rar = RUNE_RARITY_ORDER[cur_idx]
                for rtype in RUNE_TYPE_ORDER:
                    u, cr, inv_sh, fid = _merge_one_group(rtype, cur_rar, None)
                    used_count += u
                    created_count += cr
                    invested_shards_total += inv_sh
                    if first_created_id is None and fid is not None:
                        first_created_id = fid
            if created_count <= 0:
                raise HTTPException(status_code=400, detail="Нет доступных троек для слияния до выбранной редкости")

        refund_shards = int(round(invested_shards_total * 0.5))
        if refund_shards > 0:
            conn.execute(
                "UPDATE user_tower_state SET rune_shards = ? WHERE user_id = ?",
                (int(trow["rune_shards"] or 0) + refund_shards, user["id"]),
            )

        new_state = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {
        "ok": True,
        "mode": mode,
        "used_count": used_count,
        "created_count": created_count,
        "created_by_rarity": created_by_rarity,
        "refund_shards": refund_shards,
        "remaining_in_group": remaining_in_group,
        "first_created_id": first_created_id,
        "state": new_state,
    }


# ============ ЗАЧАРОВАНИЕ 14 СЛОТОВ (привязано к слоту, накопительная цена 1–9 в слитках + фикс 10 000 на 10 ранг) ============
ENCHANT_MAX_TIER = 10
ENCHANT_CRIT_CHANCE = 0.12  # 12% шанс получить бесплатный +1 бонусный ранг (строго при target_tier < 9, НЕ на 10-й ранг)
ENCHANT_TIER10_COST = 10000
ENCHANT_RANKS: list[dict[str, Any]] = [
    {"tier": 1,  "key": "junk",       "name": "Хлам",        "short": "Хлам",  "color": "#94a3b8", "hp": 20,   "atk": 3,    "armor": 2,   "total_cost": 50,    "fixed_cost": False},
    {"tier": 2,  "key": "common",     "name": "Обычная",     "short": "Обыч.", "color": "#cbd5e1", "hp": 50,   "atk": 7,    "armor": 5,   "total_cost": 120,   "fixed_cost": False},
    {"tier": 3,  "key": "uncommon",   "name": "Необычная",   "short": "Необ.", "color": "#4ade80", "hp": 100,  "atk": 14,   "armor": 10,  "total_cost": 240,   "fixed_cost": False},
    {"tier": 4,  "key": "rare",       "name": "Редкая",      "short": "Редк.", "color": "#38bdf8", "hp": 180,  "atk": 25,   "armor": 18,  "total_cost": 420,   "fixed_cost": False},
    {"tier": 5,  "key": "epic",       "name": "Эпическая",   "short": "Эпич.", "color": "#c084fc", "hp": 300,  "atk": 42,   "armor": 30,  "total_cost": 700,   "fixed_cost": False},
    {"tier": 6,  "key": "legendary",  "name": "Легендарная", "short": "Лег.",  "color": "#facc15", "hp": 500,  "atk": 70,   "armor": 50,  "total_cost": 1150,  "fixed_cost": False},
    {"tier": 7,  "key": "mythic",     "name": "Мифическая",  "short": "Миф.",  "color": "#f43f5e", "hp": 850,  "atk": 120,  "armor": 85,  "total_cost": 1850,  "fixed_cost": False},
    {"tier": 8,  "key": "ancient",    "name": "Древняя",     "short": "Древ.", "color": "#22d3ee", "hp": 1400, "atk": 200,  "armor": 140, "total_cost": 2900,  "fixed_cost": False},
    {"tier": 9,  "key": "celestial",  "name": "Небесная",    "short": "Неб.",  "color": "#fef08a", "hp": 2200, "atk": 320,  "armor": 220, "total_cost": 4500,  "fixed_cost": False},
    {"tier": 10, "key": "primordial", "name": "Первородная", "short": "Перв.", "color": "#fffbeb", "hp": 7700, "atk": 1120, "armor": 770, "total_cost": 10000, "fixed_cost": True},
]
ENCHANT_RANK_BY_TIER: dict[int, dict[str, Any]] = {r["tier"]: r for r in ENCHANT_RANKS}
ENCHANT_TOTAL_COST: dict[int, int] = {0: 0, **{r["tier"]: r["total_cost"] for r in ENCHANT_RANKS}}


class EnchantUpgradePayload(BaseModel):
    slot_key: str
    target_tier: int


def enchant_tier_stats(tier: int) -> dict[str, int]:
    r = ENCHANT_RANK_BY_TIER.get(int(tier or 0))
    if not r:
        return {"hp": 0, "atk": 0, "armor": 0}
    return {"hp": int(r["hp"]), "atk": int(r["atk"]), "armor": int(r["armor"])}


def enchant_tier_power(tier: int) -> int:
    st = enchant_tier_stats(tier)
    return int(round(st["hp"] * 0.25 + st["atk"] * 3.0 + st["armor"] * 2.0))


def get_user_enchants_map(conn: sqlite3.Connection, user_id: int) -> dict[str, int]:
    rows = conn.execute(
        "SELECT slot_key, tier FROM user_slot_enchants WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    out: dict[str, int] = {}
    for r in rows:
        sk = str(r["slot_key"])
        if sk in EQUIP_SLOT_MAP:
            out[sk] = max(0, min(ENCHANT_MAX_TIER, int(r["tier"] or 0)))
    return out


def get_user_enchants_totals(conn: sqlite3.Connection, user_id: int) -> dict[str, int]:
    emap = get_user_enchants_map(conn, user_id)
    totals = {"hp": 0, "atk": 0, "armor": 0}
    for tier in emap.values():
        if tier > 0:
            st = enchant_tier_stats(tier)
            totals["hp"] += st["hp"]
            totals["atk"] += st["atk"]
            totals["armor"] += st["armor"]
    return totals


def get_user_enchants_payload(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: Optional[dict[str, Any]] = None,
    fallback_lord_lvl: int = 1,
) -> dict[str, Any]:
    if save_obj is None:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user_id,)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        fallback_lord_lvl = int(urow["lord_level"] or 1) if urow else fallback_lord_lvl
    emap = get_user_enchants_map(conn, user_id)
    totals = {"hp": 0, "atk": 0, "armor": 0}
    slots_list = []
    for s in EQUIP_SLOTS:
        sk = s["key"]
        cur_tier = emap.get(sk, 0)
        r_info = ENCHANT_RANK_BY_TIER.get(cur_tier)
        st = enchant_tier_stats(cur_tier)
        totals["hp"] += st["hp"]
        totals["atk"] += st["atk"]
        totals["armor"] += st["armor"]
        slots_list.append({
            "slot_key": sk,
            "label": s["label"],
            "side": s["side"],
            "tier": cur_tier,
            "rank_key": r_info["key"] if r_info else "none",
            "rank_name": r_info["name"] if r_info else "Без чар",
            "rank_short": r_info["short"] if r_info else "",
            "rank_color": r_info["color"] if r_info else "#475569",
            "current_total_cost": ENCHANT_TOTAL_COST[cur_tier],
            "stats": st,
            "power": enchant_tier_power(cur_tier),
        })
    power_bonus = int(round(totals["hp"] * 0.25 + totals["atk"] * 3.0 + totals["armor"] * 2.0))
    ranks_cfg = [
        {**r, "power": enchant_tier_power(r["tier"])}
        for r in ENCHANT_RANKS
    ]
    return {
        "currency": "ingots",
        "ingots": int((save_obj or {}).get("ingots") or 0),
        "crit_chance_pct": int(round(ENCHANT_CRIT_CHANCE * 100)),
        "ranks": ranks_cfg,
        "slots": slots_list,
        "totals": totals,
        "power_bonus": power_bonus,
    }


@app.get("/api/enchants/state")
async def api_enchants_state(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        payload = get_user_enchants_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return payload


@app.post("/api/enchants/upgrade")
async def api_enchants_upgrade(payload: EnchantUpgradePayload, user: sqlite3.Row = Depends(get_current_user)):
    slot_key = str(payload.slot_key or "").strip()
    if slot_key not in EQUIP_SLOT_MAP:
        raise HTTPException(status_code=400, detail="Неизвестный слот экипировки")
    target_tier = int(payload.target_tier or 0)
    if target_tier < 1 or target_tier > ENCHANT_MAX_TIER:
        raise HTTPException(status_code=400, detail=f"Неверный ранг зачарования (1–{ENCHANT_MAX_TIER})")

    now_iso = utc_now_iso()
    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))

        row = conn.execute(
            "SELECT tier FROM user_slot_enchants WHERE user_id = ? AND slot_key = ?",
            (user["id"], slot_key),
        ).fetchone()
        cur_tier = max(0, min(ENCHANT_MAX_TIER, int(row["tier"] or 0))) if row else 0
        if target_tier <= cur_tier:
            raise HTTPException(status_code=400, detail="Этот или более высокий ранг уже открыт для слота")

        if target_tier == 10:
            if cur_tier < 9:
                raise HTTPException(status_code=400, detail="Для ранга Первородная (10) сначала нужен ранг Небесная (9)")
            cost = ENCHANT_TIER10_COST
        else:
            cost = ENCHANT_TOTAL_COST[target_tier] - ENCHANT_TOTAL_COST[cur_tier]

        cur_ingots = int(save_obj.get("ingots") or 0)
        if cur_ingots < cost:
            raise HTTPException(status_code=400, detail=f"Недостаточно золотых слитков (нужно {cost})")

        is_crit = False
        final_tier = target_tier
        # Крит-прок работает строго для рангов 1..8 (в 10-й ранг критом попасть нельзя!)
        if target_tier < 9 and random.random() < ENCHANT_CRIT_CHANCE:
            is_crit = True
            final_tier = min(9, target_tier + 1)

        pow_before = calc_lord_power_from_stats(compute_lord_stats(conn, user["id"], save_obj, lord_lvl))

        conn.execute(
            """
            INSERT INTO user_slot_enchants (user_id, slot_key, tier)
            VALUES (?, ?, ?)
            ON CONFLICT(user_id, slot_key) DO UPDATE SET tier = excluded.tier
            """,
            (user["id"], slot_key, final_tier),
        )
        save_obj["ingots"] = cur_ingots - cost
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        delta_power = total_pow - pow_before
        new_state = get_user_enchants_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()

    return {
        "ok": True,
        "slot_key": slot_key,
        "upgraded_from": cur_tier,
        "upgraded_to": final_tier,
        "target_tier": target_tier,
        "paid": cost,
        "is_crit": is_crit,
        "delta_power": delta_power,
        "ingots": save_obj["ingots"],
        "_rev": save_obj["_rev"],
        "total_power": total_pow,
        "state": new_state,
        "showcase": showcase,
    }


@app.post("/api/dev/grant_test_resources")
async def api_dev_grant_test_resources(user: sqlite3.Row = Depends(get_current_user)):
    """Атомарная выдача серверных тест-ресурсов (+10 000 rune_shards, +5 000 000 gold, +600 ingots, +5 000 gems)."""
    grant_shards = 10000
    grant_gold = 5000000
    grant_ingots = 600
    grant_gems = 5000
    now_iso = utc_now_iso()
    with get_db() as conn:
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        trow = ensure_tower_state(conn, user["id"])
        new_shards = int(trow["rune_shards"] or 0) + grant_shards
        conn.execute(
            "UPDATE user_tower_state SET rune_shards = ? WHERE user_id = ?",
            (new_shards, user["id"]),
        )
        new_gold = int(save_obj.get("gold") or 0) + grant_gold
        new_ingots = int(save_obj.get("ingots") or 0) + grant_ingots
        new_gems = int(save_obj.get("gems") or 0) + grant_gems
        save_obj["gold"] = new_gold
        save_obj["ingots"] = new_ingots
        save_obj["gems"] = new_gems
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        new_runes = get_user_runes_payload(conn, user["id"], save_obj, lord_lvl)
        conn.commit()
    return {
        "ok": True,
        "granted": {"gold": grant_gold, "rune_shards": grant_shards, "ingots": grant_ingots, "gems": grant_gems},
        "gold": new_gold,
        "ingots": new_ingots,
        "gems": new_gems,
        "rune_shards": new_shards,
        "_rev": save_obj["_rev"],
        "runes": new_runes,
    }


# ============ ЗНАМЁНА, МАУНТЫ И ПИТОМЦЫ (3 коллекции в #hero/banners, #hero/mounts, #hero/pets) ============
COMPANION_MAX_LEVEL = 20
COMPANION_RARITY_META = {
    "common":    {"name": "Обыч.",  "color": "#94a3b8", "rank": 1},
    "rare":      {"name": "Редк.",  "color": "#38bdf8", "rank": 2},
    "epic":      {"name": "Эпич.",  "color": "#c084fc", "rank": 3},
    "legendary": {"name": "Лег.",   "color": "#facc15", "rank": 4},
    "mythic":    {"name": "Миф.",   "color": "#f43f5e", "rank": 5},
}

COMPANION_CATALOG: dict[str, list[dict[str, Any]]] = {
    "banner": [
        {"key": "banner_grove",     "name": "Стяг Рощи",            "rarity": "common",    "starter": True,  "unlock": {"gold": 0,     "ingots": 0},    "hp_pct": 3.0,  "atk_pct": 2.0,  "armor_pct": 2.0,  "boss_dmg_pct": 0.0,  "icon": "battle/war_banner.webp"},
        {"key": "banner_hunt",      "name": "Знамя Охотников",      "rarity": "rare",      "starter": False, "unlock": {"gold": 15000, "ingots": 0},    "hp_pct": 4.0,  "atk_pct": 5.0,  "armor_pct": 3.0,  "boss_dmg_pct": 0.0,  "icon": "companions/banner_hunt.webp"},
        {"key": "banner_citadel",   "name": "Штандарт Цитадели",    "rarity": "epic",      "starter": False, "unlock": {"gold": 0,     "ingots": 120},  "hp_pct": 7.0,  "atk_pct": 5.0,  "armor_pct": 7.0,  "boss_dmg_pct": 4.0,  "icon": "companions/banner_citadel.webp"},
        {"key": "banner_sun",       "name": "Стяг Золотого Солнца", "rarity": "legendary", "starter": False, "unlock": {"gold": 0,     "ingots": 450},  "hp_pct": 10.0, "atk_pct": 9.0,  "armor_pct": 8.0,  "boss_dmg_pct": 8.0,  "icon": "companions/banner_sun.webp"},
        {"key": "banner_worldtree", "name": "Знамя Миродрева",      "rarity": "mythic",    "starter": False, "unlock": {"gold": 0,     "ingots": 1200}, "hp_pct": 14.0, "atk_pct": 13.0, "armor_pct": 12.0, "boss_dmg_pct": 15.0, "icon": "companions/banner_worldtree.webp"},
    ],
    "mount": [
        {"key": "mount_stag",    "name": "Лесной Олень",       "rarity": "common",    "starter": True,  "unlock": {"gold": 0,     "ingots": 0},    "loot_pct": 5.0,  "hp": 60,  "atk": 8,  "armor": 5,  "p_hp": 30,  "p_atk": 4,  "p_armor": 2,  "icon": "companions/mount_stag.webp"},
        {"key": "mount_wolf",    "name": "Лютоволк Сумрака",   "rarity": "rare",      "starter": False, "unlock": {"gold": 18000, "ingots": 0},    "loot_pct": 9.0,  "hp": 110, "atk": 18, "armor": 9,  "p_hp": 55,  "p_atk": 9,  "p_armor": 5,  "icon": "companions/mount_wolf.webp"},
        {"key": "mount_panther", "name": "Теневая Пантера",    "rarity": "epic",      "starter": False, "unlock": {"gold": 0,     "ingots": 150},  "loot_pct": 14.0, "hp": 190, "atk": 32, "armor": 15, "p_hp": 95,  "p_atk": 16, "p_armor": 8,  "icon": "companions/mount_panther.webp"},
        {"key": "mount_griffin", "name": "Королевский Грифон", "rarity": "legendary", "starter": False, "unlock": {"gold": 0,     "ingots": 500},  "loot_pct": 20.0, "hp": 320, "atk": 55, "armor": 28, "p_hp": 160, "p_atk": 28, "p_armor": 14, "icon": "companions/mount_griffin.webp"},
        {"key": "mount_dragon",  "name": "Изумрудный Дрейк",   "rarity": "mythic",    "starter": False, "unlock": {"gold": 0,     "ingots": 1400}, "loot_pct": 28.0, "hp": 520, "atk": 90, "armor": 48, "p_hp": 260, "p_atk": 45, "p_armor": 24, "icon": "companions/mount_dragon.webp"},
    ],
    "pet": [
        {"key": "pet_wisp",    "name": "Светляк Рощи",    "rarity": "common",    "starter": True,  "unlock": {"gold": 0,     "ingots": 0},    "hp": 50,  "atk": 6,  "armor": 4,  "skill_name": "Исцеление Рощи", "heal_pct": 10.0, "dmg_pct": 0.0,   "armor_pen": 0.0,  "aoe_dmg": False, "aoe_heal": False, "icon": "companions/pet_wisp.webp"},
        {"key": "pet_owl",     "name": "Лунная Сова",     "rarity": "rare",      "starter": False, "unlock": {"gold": 18000, "ingots": 0},    "hp": 80,  "atk": 14, "armor": 6,  "skill_name": "Взор Луны",      "heal_pct": 0.0,  "dmg_pct": 115.0, "armor_pen": 0.40, "aoe_dmg": False, "aoe_heal": False, "icon": "companions/pet_owl.webp"},
        {"key": "pet_golem",   "name": "Дух-Хранитель",   "rarity": "epic",      "starter": False, "unlock": {"gold": 0,     "ingots": 150},  "hp": 160, "atk": 14, "armor": 18, "skill_name": "Каменный щит",   "heal_pct": 6.0,  "dmg_pct": 95.0,  "armor_pen": 0.25, "aoe_dmg": False, "aoe_heal": True,  "icon": "companions/pet_golem.webp"},
        {"key": "pet_phoenix", "name": "Огненный Феникс", "rarity": "legendary", "starter": False, "unlock": {"gold": 0,     "ingots": 500},  "hp": 220, "atk": 42, "armor": 15, "skill_name": "Пламя Феникса",  "heal_pct": 0.0,  "dmg_pct": 75.0,  "armor_pen": 0.50, "aoe_dmg": True,  "aoe_heal": False, "icon": "companions/pet_phoenix.webp"},
        {"key": "pet_wyrm",    "name": "Древний Змей",    "rarity": "mythic",    "starter": False, "unlock": {"gold": 0,     "ingots": 1400}, "hp": 380, "atk": 70, "armor": 30, "skill_name": "Ярость Бездны",  "heal_pct": 7.0,  "dmg_pct": 90.0,  "armor_pen": 0.65, "aoe_dmg": True,  "aoe_heal": True,  "icon": "companions/pet_wyrm.webp"},
    ],
}
COMPANION_BY_KEY: dict[tuple[str, str], dict[str, Any]] = {
    (kind, item["key"]): item
    for kind, lst in COMPANION_CATALOG.items()
    for item in lst
}


class CompanionActionPayload(BaseModel):
    kind: str
    item_key: str


def companion_stars_for_level(level: int) -> int:
    lvl = max(1, int(level))
    if lvl >= 20:
        return 5
    if lvl >= 15:
        return 4
    if lvl >= 10:
        return 3
    if lvl >= 5:
        return 2
    return 1


def companion_upgrade_cost(rarity: str, cur_lvl: int) -> dict[str, int]:
    lvl = max(1, int(cur_lvl))
    if lvl >= COMPANION_MAX_LEVEL:
        return {"gold": 0, "ingots": 0}
    if rarity == "common":
        return {"gold": 1200 + lvl * 900, "ingots": 0}
    if rarity == "rare":
        return {"gold": int(round((1200 + lvl * 900) * 1.4)), "ingots": 0}
    mult = {"epic": 1.0, "legendary": 1.6, "mythic": 2.3}.get(rarity, 1.0)
    return {
        "gold": int(round((3000 + lvl * 1800) * mult)),
        "ingots": int(round((12 + lvl * 6) * mult)),
    }


def ensure_user_companions(conn: sqlite3.Connection, user_id: int) -> None:
    rows = conn.execute(
        "SELECT kind, item_key, equipped FROM user_companions WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    by_kind: dict[str, list[sqlite3.Row]] = {"banner": [], "mount": [], "pet": []}
    for r in rows:
        if r["kind"] in by_kind:
            by_kind[r["kind"]].append(r)
    for kind in ("banner", "mount", "pet"):
        if not by_kind[kind]:
            starter = COMPANION_CATALOG[kind][0]
            conn.execute(
                """
                INSERT OR IGNORE INTO user_companions (user_id, kind, item_key, level, stars, equipped)
                VALUES (?, ?, ?, 1, 1, 1)
                """,
                (user_id, kind, starter["key"]),
            )


def get_user_companions_totals(conn: sqlite3.Connection, user_id: int) -> dict[str, Any]:
    ensure_user_companions(conn, user_id)
    rows = conn.execute(
        "SELECT kind, item_key, level, stars, equipped FROM user_companions WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    totals: dict[str, Any] = {
        "hp": 0,
        "atk": 0,
        "armor": 0,
        "hp_pct": 0.0,
        "atk_pct": 0.0,
        "armor_pct": 0.0,
        "boss_dmg_pct": 0.0,
        "loot_pct": 0.0,
        "active_pet_skill": None,
    }
    for r in rows:
        kind = str(r["kind"])
        key = str(r["item_key"])
        cfg = COMPANION_BY_KEY.get((kind, key))
        if not cfg:
            continue
        lvl = max(1, min(COMPANION_MAX_LEVEL, int(r["level"] or 1)))
        eq = bool(r["equipped"])
        lm = 1.0 + (lvl - 1) * 0.12
        if kind == "banner" and eq:
            totals["hp_pct"] = round(totals["hp_pct"] + cfg["hp_pct"] * lm, 1)
            totals["atk_pct"] = round(totals["atk_pct"] + cfg["atk_pct"] * lm, 1)
            totals["armor_pct"] = round(totals["armor_pct"] + cfg["armor_pct"] * lm, 1)
            totals["boss_dmg_pct"] = round(totals["boss_dmg_pct"] + cfg["boss_dmg_pct"] * lm, 1)
        elif kind == "mount":
            # Коллекционный пассив от каждого открытого маунта
            totals["hp"] += int(round(cfg["p_hp"] * lm))
            totals["atk"] += int(round(cfg["p_atk"] * lm))
            totals["armor"] += int(round(cfg["p_armor"] * lm))
            if eq:
                totals["hp"] += int(round(cfg["hp"] * lm))
                totals["atk"] += int(round(cfg["atk"] * lm))
                totals["armor"] += int(round(cfg["armor"] * lm))
                totals["loot_pct"] = round(cfg["loot_pct"] * lm, 1)
        elif kind == "pet" and eq:
            totals["hp"] += int(round(cfg["hp"] * lm))
            totals["atk"] += int(round(cfg["atk"] * lm))
            totals["armor"] += int(round(cfg["armor"] * lm))
            totals["active_pet_skill"] = {
                "pet_key": key,
                "pet_name": cfg["name"],
                "skill_name": cfg["skill_name"],
                "heal_pct": round(cfg["heal_pct"] * (1.0 + (lvl - 1) * 0.08), 1) if cfg["heal_pct"] > 0 else 0.0,
                "dmg_pct": round(cfg["dmg_pct"] * (1.0 + (lvl - 1) * 0.08), 1) if cfg["dmg_pct"] > 0 else 0.0,
                "armor_pen": float(cfg["armor_pen"]),
                "aoe_dmg": bool(cfg.get("aoe_dmg")),
                "aoe_heal": bool(cfg.get("aoe_heal")),
                "cooldown": 3,
            }
    return totals


def get_user_companions_payload(
    conn: sqlite3.Connection,
    user_id: int,
    save_obj: Optional[dict[str, Any]] = None,
    fallback_lord_lvl: int = 1,
) -> dict[str, Any]:
    ensure_user_companions(conn, user_id)
    rows = conn.execute(
        "SELECT kind, item_key, level, stars, equipped FROM user_companions WHERE user_id = ?",
        (user_id,),
    ).fetchall()
    owned_map = {(str(r["kind"]), str(r["item_key"])): r for r in rows}

    collections: dict[str, list[dict[str, Any]]] = {"banner": [], "mount": [], "pet": []}
    equipped_summary: dict[str, Any] = {"banner": None, "mount": None, "pet": None}

    for kind in ("banner", "mount", "pet"):
        for cfg in COMPANION_CATALOG[kind]:
            row = owned_map.get((kind, cfg["key"]))
            owned = row is not None
            lvl = max(1, min(COMPANION_MAX_LEVEL, int(row["level"] or 1))) if owned else 1
            stars = companion_stars_for_level(lvl) if owned else 1
            eq = bool(row["equipped"]) if owned else False
            lm = 1.0 + (lvl - 1) * 0.12
            rmeta = COMPANION_RARITY_META[cfg["rarity"]]
            entry: dict[str, Any] = {
                "kind": kind,
                "item_key": cfg["key"],
                "name": cfg["name"],
                "rarity": cfg["rarity"],
                "rarity_name": rmeta["name"],
                "rarity_color": rmeta["color"],
                "icon": cfg["icon"],
                "owned": owned,
                "equipped": eq,
                "level": lvl,
                "max_level": COMPANION_MAX_LEVEL,
                "stars": stars,
                "unlock_cost": cfg["unlock"],
                "upgrade_cost": companion_upgrade_cost(cfg["rarity"], lvl) if owned else {"gold": 0, "ingots": 0},
            }
            if kind == "banner":
                entry["stats"] = {
                    "hp_pct": round(cfg["hp_pct"] * lm, 1),
                    "atk_pct": round(cfg["atk_pct"] * lm, 1),
                    "armor_pct": round(cfg["armor_pct"] * lm, 1),
                    "boss_dmg_pct": round(cfg["boss_dmg_pct"] * lm, 1),
                }
            elif kind == "mount":
                entry["stats"] = {
                    "loot_pct": round(cfg["loot_pct"] * lm, 1),
                    "hp": int(round(cfg["hp"] * lm)),
                    "atk": int(round(cfg["atk"] * lm)),
                    "armor": int(round(cfg["armor"] * lm)),
                }
                entry["passive"] = {
                    "hp": int(round(cfg["p_hp"] * lm)),
                    "atk": int(round(cfg["p_atk"] * lm)),
                    "armor": int(round(cfg["p_armor"] * lm)),
                }
            elif kind == "pet":
                entry["stats"] = {
                    "hp": int(round(cfg["hp"] * lm)),
                    "atk": int(round(cfg["atk"] * lm)),
                    "armor": int(round(cfg["armor"] * lm)),
                }
                entry["skill"] = {
                    "name": cfg["skill_name"],
                    "cooldown": 3,
                    "heal_pct": round(cfg["heal_pct"] * (1.0 + (lvl - 1) * 0.08), 1) if cfg["heal_pct"] > 0 else 0.0,
                    "dmg_pct": round(cfg["dmg_pct"] * (1.0 + (lvl - 1) * 0.08), 1) if cfg["dmg_pct"] > 0 else 0.0,
                    "armor_pen_pct": int(round(cfg["armor_pen"] * 100)),
                    "aoe_dmg": bool(cfg.get("aoe_dmg")),
                    "aoe_heal": bool(cfg.get("aoe_heal")),
                }
            collections[kind].append(entry)
            if eq:
                equipped_summary[kind] = entry

    totals = get_user_companions_totals(conn, user_id)
    return {
        "collections": collections,
        "equipped": equipped_summary,
        "totals": totals,
    }


@app.get("/api/companions/state")
async def api_companions_state(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}
    with get_db() as conn:
        payload = get_user_companions_payload(conn, user["id"], save_obj, user["lord_level"])
        conn.commit()
    return payload


@app.post("/api/companions/unlock")
async def api_companions_unlock(payload: CompanionActionPayload, user: sqlite3.Row = Depends(get_current_user)):
    kind = str(payload.kind or "").strip().lower()
    key = str(payload.item_key or "").strip()
    cfg = COMPANION_BY_KEY.get((kind, key))
    if not cfg:
        raise HTTPException(status_code=400, detail="Неизвестный элемент коллекции")
    now_iso = utc_now_iso()
    with get_db() as conn:
        ensure_user_companions(conn, user["id"])
        existing = conn.execute(
            "SELECT 1 FROM user_companions WHERE user_id = ? AND kind = ? AND item_key = ?",
            (user["id"], kind, key),
        ).fetchone()
        if existing:
            raise HTTPException(status_code=400, detail="Уже открыто")
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        cost_g = int(cfg["unlock"].get("gold", 0))
        cost_i = int(cfg["unlock"].get("ingots", 0))
        cur_g = int(save_obj.get("gold") or 0)
        cur_i = int(save_obj.get("ingots") or 0)
        if cur_g < cost_g:
            raise HTTPException(status_code=400, detail=f"Недостаточно золота (нужно {cost_g})")
        if cur_i < cost_i:
            raise HTTPException(status_code=400, detail=f"Недостаточно золотых слитков (нужно {cost_i})")
        save_obj["gold"] = cur_g - cost_g
        save_obj["ingots"] = cur_i - cost_i
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "INSERT INTO user_companions (user_id, kind, item_key, level, stars, equipped) VALUES (?, ?, ?, 1, 1, 0)",
            (user["id"], kind, key),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        state_p = get_user_companions_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()
    return {
        "ok": True,
        "gold": save_obj["gold"],
        "ingots": save_obj["ingots"],
        "_rev": save_obj["_rev"],
        "total_power": total_pow,
        "state": state_p,
        "showcase": showcase,
    }


@app.post("/api/companions/equip")
async def api_companions_equip(payload: CompanionActionPayload, user: sqlite3.Row = Depends(get_current_user)):
    kind = str(payload.kind or "").strip().lower()
    key = str(payload.item_key or "").strip()
    if (kind, key) not in COMPANION_BY_KEY:
        raise HTTPException(status_code=400, detail="Неизвестный элемент коллекции")
    with get_db() as conn:
        ensure_user_companions(conn, user["id"])
        row = conn.execute(
            "SELECT 1 FROM user_companions WHERE user_id = ? AND kind = ? AND item_key = ?",
            (user["id"], kind, key),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=400, detail="Сначала откройте этот предмет")
        conn.execute("UPDATE user_companions SET equipped = 0 WHERE user_id = ? AND kind = ?", (user["id"], kind))
        conn.execute("UPDATE user_companions SET equipped = 1 WHERE user_id = ? AND kind = ? AND item_key = ?", (user["id"], kind, key))
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        state_p = get_user_companions_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()
    return {"ok": True, "total_power": total_pow, "state": state_p, "showcase": showcase}


@app.post("/api/companions/upgrade")
async def api_companions_upgrade(payload: CompanionActionPayload, user: sqlite3.Row = Depends(get_current_user)):
    kind = str(payload.kind or "").strip().lower()
    key = str(payload.item_key or "").strip()
    cfg = COMPANION_BY_KEY.get((kind, key))
    if not cfg:
        raise HTTPException(status_code=400, detail="Неизвестный элемент коллекции")
    now_iso = utc_now_iso()
    with get_db() as conn:
        ensure_user_companions(conn, user["id"])
        row = conn.execute(
            "SELECT level FROM user_companions WHERE user_id = ? AND kind = ? AND item_key = ?",
            (user["id"], kind, key),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=400, detail="Сначала откройте этот предмет")
        cur_lvl = max(1, int(row["level"] or 1))
        if cur_lvl >= COMPANION_MAX_LEVEL:
            raise HTTPException(status_code=400, detail=f"Достигнут макс. уровень ({COMPANION_MAX_LEVEL})")
        cost = companion_upgrade_cost(cfg["rarity"], cur_lvl)
        urow = conn.execute("SELECT save_json, lord_level FROM users WHERE id = ?", (user["id"],)).fetchone()
        save_obj = json.loads(urow["save_json"]) if (urow and urow["save_json"]) else {}
        lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or (urow["lord_level"] if urow else 1)))
        cur_g = int(save_obj.get("gold") or 0)
        cur_i = int(save_obj.get("ingots") or 0)
        if cur_g < cost["gold"]:
            raise HTTPException(status_code=400, detail=f"Недостаточно золота (нужно {cost['gold']})")
        if cur_i < cost["ingots"]:
            raise HTTPException(status_code=400, detail=f"Недостаточно золотых слитков (нужно {cost['ingots']})")
        new_lvl = cur_lvl + 1
        new_stars = companion_stars_for_level(new_lvl)
        save_obj["gold"] = cur_g - cost["gold"]
        save_obj["ingots"] = cur_i - cost["ingots"]
        save_obj["_rev"] = int(save_obj.get("_rev") or 0) + 1
        conn.execute(
            "UPDATE user_companions SET level = ?, stars = ? WHERE user_id = ? AND kind = ? AND item_key = ?",
            (new_lvl, new_stars, user["id"], kind, key),
        )
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(save_obj, ensure_ascii=False), now_iso, user["id"]),
        )
        total_pow = _update_user_lord_total_power(conn, user["id"], save_obj, lord_lvl)
        state_p = get_user_companions_payload(conn, user["id"], save_obj, lord_lvl)
        showcase = build_lord_showcase(conn, user["id"], save_obj, lord_lvl)
        conn.commit()
    return {
        "ok": True,
        "level": new_lvl,
        "stars": new_stars,
        "gold": save_obj["gold"],
        "ingots": save_obj["ingots"],
        "_rev": save_obj["_rev"],
        "total_power": total_pow,
        "state": state_p,
        "showcase": showcase,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
