import hashlib
import hmac
import json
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
        conn.commit()

    return {
        "token": token,
        "username": username,
        "lord_level": lord_lvl,
        "total_power": total_power,
        "save_json": save_obj,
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
        conn.commit()

    save_obj = json.loads(user["save_json"]) if user["save_json"] else None
    return {
        "token": token,
        "username": user["username"],
        "lord_level": user["lord_level"],
        "total_power": user["total_power"],
        "save_json": save_obj,
        "server_time_ms": utc_now_ms(),
    }


@app.get("/api/me")
async def me(user: sqlite3.Row = Depends(get_current_user)):
    save_obj = json.loads(user["save_json"]) if user["save_json"] else None
    return {
        "username": user["username"],
        "lord_level": user["lord_level"],
        "total_power": user["total_power"],
        "save_json": save_obj,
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


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
