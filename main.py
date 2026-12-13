import hashlib
import hmac
import json
import random
import secrets
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from pydantic import BaseModel

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
UNITS_DIR = STATIC_DIR / "assets" / "units"
DB_PATH = BASE_DIR / "game.db"

STATIC_DIR.mkdir(parents=True, exist_ok=True)
UNITS_DIR.mkdir(parents=True, exist_ok=True)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def utc_now_ms() -> int:
    return int(datetime.now(timezone.utc).timestamp() * 1000)


def get_db() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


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
                UNIQUE(user_id, slot_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            )
            """
        )
        conn.commit()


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


class AdRewardPayload(BaseModel):
    reward_type: str = "arena_ticket"


class EquipSlotPayload(BaseModel):
    slot_key: str


class EquipPolishApplyPayload(BaseModel):
    slot_key: str
    accept: bool = True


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


def roll_equip_bonus(rarity: int, enh: int) -> tuple[str, float]:
    btype = random.choice(["hp", "atk", "armor", "crit"])
    mult = EQUIP_RARITIES[rarity]["mult"] * (1 + enh * 0.08)
    if btype == "hp":
        val = float(round(random.randint(18, 42) * mult))
    elif btype == "atk":
        val = float(round(random.randint(3, 8) * mult))
    elif btype == "armor":
        val = float(round(random.randint(2, 5) * mult))
    else:
        val = round(random.uniform(0.5, 1.6) * (1 + (rarity - 1) * 0.25 + enh * 0.04), 1)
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


def serialize_equip_item(row: sqlite3.Row) -> dict[str, Any]:
    slot = EQUIP_SLOT_MAP[row["slot_key"]]
    rar = EQUIP_RARITIES.get(row["rarity"], EQUIP_RARITIES[1])
    enh = int(row["enhance_level"])
    polish = int(row["polish_pct"])
    raw_base = (slot["base"] + enh * slot["per"]) * rar["mult"] * (polish / 100.0)
    main_val = round(raw_base, 1) if slot["stat"] == "crit" else int(round(raw_base))
    btype = row["bonus_stat_type"]
    bval = round(float(row["bonus_stat_val"]), 1) if btype == "crit" else int(round(float(row["bonus_stat_val"])))

    pending = None
    if row["pending_polish_pct"] is not None:
        pbtype = row["pending_bonus_type"] or "hp"
        pbval = round(float(row["pending_bonus_val"] or 0), 1) if pbtype == "crit" else int(round(float(row["pending_bonus_val"] or 0)))
        pending = {
            "polish_pct": int(row["pending_polish_pct"]),
            "bonus_stat_type": pbtype,
            "bonus_stat_val": pbval,
        }

    next_gold, next_ore = equip_enhance_cost(enh) if enh < EQUIP_MAX_ENHANCE else (0, 0)
    pol_gold, pol_ingots = equip_polish_cost(enh)
    return {
        "slot_key": row["slot_key"],
        "side": slot["side"],
        "label": slot["label"],
        "emoji": slot["emoji"],
        "name": row["name"],
        "rarity": int(row["rarity"]),
        "rarity_name": rar["name"],
        "rarity_color": rar["color"],
        "enhance_level": enh,
        "polish_pct": polish,
        "main_stat_type": slot["stat"],
        "main_stat_val": main_val,
        "bonus_stat_type": btype,
        "bonus_stat_val": bval,
        "pending": pending,
        "enhance_cost": {"gold": next_gold, "ore": next_ore},
        "polish_cost": {"gold": pol_gold, "ingots": pol_ingots},
    }


def get_user_equipment_payload(conn: sqlite3.Connection, user_id: int) -> dict[str, Any]:
    ensure_user_equipment(conn, user_id)
    rows = conn.execute("SELECT * FROM lord_equipment WHERE user_id = ?", (user_id,)).fetchall()
    by_key = {r["slot_key"]: r for r in rows}
    items = [serialize_equip_item(by_key[s["key"]]) for s in EQUIP_SLOTS if s["key"] in by_key]
    totals = {"hp": 0, "atk": 0, "armor": 0, "crit_pct": 0.0}
    for it in items:
        mt, mv = it["main_stat_type"], it["main_stat_val"]
        if mt == "crit":
            totals["crit_pct"] = round(totals["crit_pct"] + float(mv), 1)
        else:
            totals[mt] += int(mv)
        bt, bv = it["bonus_stat_type"], it["bonus_stat_val"]
        if bt == "crit":
            totals["crit_pct"] = round(totals["crit_pct"] + float(bv), 1)
        elif bt in totals:
            totals[bt] += int(bv)
    return {"items": items, "totals": totals}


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
        equip_payload = get_user_equipment_payload(conn, user_id)
        conn.commit()

    return {
        "token": token,
        "username": username,
        "lord_level": lord_lvl,
        "total_power": total_power,
        "save_json": save_obj,
        "equipment": equip_payload,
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

        token = create_session(conn, user["id"])
        equip_payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()

    save_obj = json.loads(user["save_json"]) if user["save_json"] else None
    return {
        "token": token,
        "username": user["username"],
        "lord_level": user["lord_level"],
        "total_power": user["total_power"],
        "save_json": save_obj,
        "equipment": equip_payload,
        "server_time_ms": utc_now_ms(),
    }


@app.get("/api/me")
async def me(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else None
    with get_db() as conn:
        equip_payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()
    return {
        "username": user["username"],
        "lord_level": user["lord_level"],
        "total_power": user["total_power"],
        "save_json": save_obj,
        "equipment": equip_payload,
        "server_time_ms": utc_now_ms(),
    }


@app.post("/api/save")
async def save_progress(payload: SavePayload, user: sqlite3.Row = Depends(get_current_user)):
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = payload.save_json
    if isinstance(save_obj.get("energyTs"), (int, float)) and save_obj["energyTs"] > now_ms:
        save_obj["energyTs"] = now_ms

    lord_lvl = max(1, int((save_obj.get("player") or {}).get("level") or payload.lord_level or 1))
    total_power = max(0, int(payload.total_power or 0))
    save_text = json.dumps(save_obj, ensure_ascii=False)

    with get_db() as conn:
        conn.execute(
            """
            UPDATE users
            SET lord_level = ?, total_power = ?, save_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (lord_lvl, total_power, save_text, now_iso, user["id"]),
        )
        conn.commit()

    return {"ok": True, "server_time_ms": now_ms}


@app.post("/api/claim-ad-reward")
async def claim_ad_reward(payload: AdRewardPayload, user: sqlite3.Row = Depends(get_current_user)):
    if payload.reward_type != "arena_ticket":
        raise HTTPException(status_code=400, detail="Неизвестный тип награды")

    today_utc = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    now_iso = utc_now_iso()
    now_ms = utc_now_ms()
    save_obj = json.loads(user["save_json"]) if user["save_json"] else {}

    if save_obj.get("ad_ticket_day") != today_utc:
        save_obj["ad_ticket_day"] = today_utc
        save_obj["ad_ticket_claims"] = 0

    claims = int(save_obj.get("ad_ticket_claims") or 0)
    if claims >= 3:
        raise HTTPException(status_code=429, detail="Дневной лимит бонусных билетов исчерпан (3/3)")

    tickets = int(save_obj.get("arena_tickets") if save_obj.get("arena_tickets") is not None else 5)
    save_obj["arena_tickets"] = tickets + 1
    save_obj["ad_ticket_claims"] = claims + 1
    save_text = json.dumps(save_obj, ensure_ascii=False)

    with get_db() as conn:
        conn.execute(
            "UPDATE users SET save_json = ?, updated_at = ? WHERE id = ?",
            (save_text, now_iso, user["id"]),
        )
        conn.commit()

    return {
        "ok": True,
        "arena_tickets": save_obj["arena_tickets"],
        "ad_ticket_claims": save_obj["ad_ticket_claims"],
        "ad_ticket_day": today_utc,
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
        pend_pct = random.randint(60, 100)
        pend_btype, pend_bval = roll_equip_bonus(rar, enh)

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
        eq_payload = get_user_equipment_payload(conn, user["id"])
        conn.commit()

    item = next((x for x in eq_payload["items"] if x["slot_key"] == payload.slot_key), None)
    return {
        "ok": True,
        "item": item,
        **eq_payload,
        "gold": save_obj["gold"],
        "ingots": save_obj["ingots"],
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


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
