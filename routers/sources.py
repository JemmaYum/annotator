from datetime import datetime
from pathlib import Path
import shutil

import aiosqlite
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from core.md_parser import parse_md_to_blocks
from database import DB_PATH


router = APIRouter()

BASE_DIR = Path(__file__).resolve().parent.parent
INBOX_DIR = BASE_DIR / "inbox"
IMPORTED_DIR = INBOX_DIR / "imported"


class ImportSourceRequest(BaseModel):
    filename: str


def _safe_inbox_file(filename: str) -> Path:
    path = Path(filename)
    if path.name != filename or path.suffix.lower() != ".md":
        raise HTTPException(status_code=400, detail="Invalid markdown filename")

    file_path = INBOX_DIR / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Markdown file not found")

    return file_path


@router.get("/api/inbox")
async def list_inbox_files() -> list[str]:
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    IMPORTED_DIR.mkdir(parents=True, exist_ok=True)

    return sorted(
        path.name
        for path in INBOX_DIR.iterdir()
        if path.is_file() and path.suffix.lower() == ".md"
    )


@router.post("/api/sources/import")
async def import_source(payload: ImportSourceRequest) -> dict:
    file_path = _safe_inbox_file(payload.filename)
    blocks = parse_md_to_blocks(str(file_path))
    created_at = datetime.now().isoformat(timespec="seconds")

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON")
        cursor = await db.execute(
            """
            INSERT INTO sources (title, file_path, created_at)
            VALUES (?, ?, ?)
            """,
            (payload.filename, str(file_path.relative_to(BASE_DIR)), created_at),
        )
        source_id = cursor.lastrowid

        await db.executemany(
            """
            INSERT INTO blocks (source_id, block_index, content)
            VALUES (?, ?, ?)
            """,
            [
                (source_id, block["block_index"], block["content"])
                for block in blocks
            ],
        )
        await db.commit()

    IMPORTED_DIR.mkdir(parents=True, exist_ok=True)
    destination = IMPORTED_DIR / payload.filename
    if destination.exists():
        timestamp = datetime.now().strftime("%Y%m%d%H%M%S")
        destination = IMPORTED_DIR / f"{file_path.stem}_{timestamp}{file_path.suffix}"

    shutil.move(str(file_path), str(destination))

    return {"source_id": source_id, "block_count": len(blocks)}


@router.get("/api/sources")
async def list_sources() -> list[dict]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute(
            """
            SELECT id, title, created_at
            FROM sources
            ORDER BY id DESC
            """
        )
        rows = await cursor.fetchall()

    return [dict(row) for row in rows]
