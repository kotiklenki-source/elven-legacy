from pathlib import Path
from fastapi import FastAPI
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
UNITS_DIR = STATIC_DIR / "assets" / "units"

STATIC_DIR.mkdir(parents=True, exist_ok=True)
UNITS_DIR.mkdir(parents=True, exist_ok=True)

app = FastAPI(
    title="Наследие Эльфов — Elven Legacy: Rift Awakening",
    version="1.0.0",
)


@app.middleware("http")
async def no_cache_code_assets(request, call_next):
    response = await call_next(request)
    if request.url.path.endswith((".js", ".css", ".html")) or request.url.path == "/":
        response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
    return response


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/")
async def index():
    return FileResponse(
        str(BASE_DIR / "templates" / "index.html"),
        headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
    )


@app.get("/api/assets")
async def list_unit_assets():
    """Return available .webp unit icons so the client renders real assets without 404s."""
    files = sorted(p.stem for p in UNITS_DIR.glob("*.webp") if p.is_file())
    return JSONResponse({"units": files, "count": len(files)})


@app.get("/api/health")
async def health():
    return {"status": "ok", "game": "Elven Legacy: Rift Awakening"}


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
