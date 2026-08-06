import asyncio
from datetime import datetime
import json
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from typing import Any
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, BackgroundTasks, File, HTTPException, Query, Request, UploadFile
from pydantic import BaseModel

from core.jsonl_parser import parse_jsonl_to_conversations
from core.md_parser import parse_md_to_blocks
from core.raw_export_merger import merge_records
from database import DB_PATH


router = APIRouter()

BASE_DIR = Path(__file__).resolve().parent.parent
INBOX_DIR = BASE_DIR / "inbox"
IMPORTED_DIR = INBOX_DIR / "imported"
raw_import_jobs: dict[str, dict[str, Any]] = {}


class ImportSourceRequest(BaseModel):
    filename: str


class SaveProgressRequest(BaseModel):
    last_viewed_block_index: int


def _safe_inbox_file(filename: str) -> Path:
    path = Path(filename)
    if path.name != filename or path.suffix.lower() not in {".md", ".jsonl", ".json"}:
        raise HTTPException(status_code=400, detail="Invalid import filename")

    file_path = INBOX_DIR / filename
    if not file_path.is_file():
        raise HTTPException(status_code=404, detail="Import file not found")

    return file_path


async def _import_markdown(
    db: aiosqlite.Connection,
    file_path: Path,
    created_at: str,
    source_file_path: str | None = None,
    title: str | None = None,
) -> tuple[list[int], int]:
    blocks = parse_md_to_blocks(str(file_path))
    cursor = await db.execute(
        """
        INSERT INTO sources (title, file_path, created_at, source_type)
        VALUES (?, ?, ?, ?)
        """,
        (
            title or file_path.name,
            source_file_path or str(file_path.relative_to(BASE_DIR)),
            created_at,
            "md",
        ),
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
    return [source_id], len(blocks)


async def _import_jsonl(
    db: aiosqlite.Connection,
    file_path: Path,
    created_at: str,
    source_file_path: str | None = None,
) -> tuple[list[int], int]:
    try:
        conversations = parse_jsonl_to_conversations(str(file_path))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not conversations:
        raise HTTPException(status_code=400, detail="JSONL file has no conversation turns")

    source_ids = []
    total_blocks = 0
    for conversation in conversations:
        title = conversation["conversation_name"] or conversation["conversation_id"]
        cursor = await db.execute(
            """
            INSERT INTO sources (title, file_path, created_at, source_type)
            VALUES (?, ?, ?, ?)
            """,
            (title, source_file_path or str(file_path.relative_to(BASE_DIR)), created_at, "jsonl"),
        )
        source_id = cursor.lastrowid
        source_ids.append(source_id)

        blocks = conversation["blocks"]
        total_blocks += len(blocks)
        await db.executemany(
            """
            INSERT INTO blocks (
                source_id, block_index, content, speaker, message_timestamp,
                message_id, source, conversation_id, conversation_name
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [
                (
                    source_id,
                    block["block_index"],
                    block["text"],
                    block["speaker"],
                    block["timestamp"],
                    block["message_id"],
                    block["source"],
                    block["conversation_id"],
                    block["conversation_name"],
                )
                for block in blocks
            ],
        )

    return source_ids, total_blocks


async def _import_file(
    file_path: Path,
    created_at: str,
    source_file_path: str | None = None,
    title: str | None = None,
) -> tuple[list[int], int]:
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON")
        if file_path.suffix.lower() in {".jsonl", ".json"}:
            source_ids, block_count = await _import_jsonl(
                db,
                file_path,
                created_at,
                source_file_path,
            )
        else:
            source_ids, block_count = await _import_markdown(
                db,
                file_path,
                created_at,
                source_file_path,
                title,
            )
        await db.commit()
    return source_ids, block_count


@router.post("/api/sources/import")
async def import_source(payload: ImportSourceRequest) -> dict:
    file_path = _safe_inbox_file(payload.filename)
    created_at = datetime.now().isoformat(timespec="seconds")

    source_ids, block_count = await _import_file(file_path, created_at)

    IMPORTED_DIR.mkdir(parents=True, exist_ok=True)
    destination = IMPORTED_DIR / payload.filename
    if destination.exists():
        timestamp = datetime.now().strftime("%Y%m%d%H%M%S")
        destination = IMPORTED_DIR / f"{file_path.stem}_{timestamp}{file_path.suffix}"

    shutil.move(str(file_path), str(destination))

    return {
        "source_id": source_ids[0] if source_ids else None,
        "source_ids": source_ids,
        "source_count": len(source_ids),
        "block_count": block_count,
    }


@router.post("/api/sources/upload")
async def upload_source_file(request: Request, filename: str = Query(min_length=1)) -> dict:
    upload_name = Path(filename)
    if upload_name.name != filename or upload_name.suffix.lower() not in {".md", ".jsonl", ".json"}:
        raise HTTPException(status_code=400, detail="Invalid upload filename")

    contents = await request.body()
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    temp_dir = BASE_DIR / "data"
    temp_dir.mkdir(parents=True, exist_ok=True)
    temp_path = temp_dir / f".upload-{uuid4().hex}{upload_name.suffix.lower()}"
    temp_path.write_bytes(contents)
    try:
        source_ids, block_count = await _import_file(
            temp_path,
            datetime.now().isoformat(timespec="seconds"),
            source_file_path=f"uploaded/{upload_name.name}",
            title=upload_name.name,
        )
    finally:
        temp_path.unlink(missing_ok=True)

    return {
        "source_id": source_ids[0] if source_ids else None,
        "source_ids": source_ids,
        "source_count": len(source_ids),
        "block_count": block_count,
    }


async def _run_raw_import_job(
    job_id: str,
    claude_file_content: bytes,
    gpt_files: dict[str, bytes],
) -> None:
    job = raw_import_jobs[job_id]
    try:
        job["phase"] = "merging"
        records = await asyncio.to_thread(
            merge_records,
            claude_file_content,
            gpt_files,
        )
        job["total"] = len(records)

        source_keys = {
            (record["source"], record["conversation_id"])
            for record in records
        }
        by_source: dict[str, int] = {}
        by_role: dict[str, int] = {}
        for record in records:
            by_source[record["source"]] = by_source.get(record["source"], 0) + 1
            by_role[record["role"]] = by_role.get(record["role"], 0) + 1
        job["stats"] = {
            "conversation_count": len(source_keys),
            "message_count": len(records),
            "by_source": by_source,
            "by_role": by_role,
        }

        with TemporaryDirectory(prefix="annotator-raw-import-") as temp_dir:
            merged_path = Path(temp_dir) / "merged.jsonl"
            merged_path.write_text(
                "\n".join(
                    json.dumps(record, ensure_ascii=False)
                    for record in records
                )
                + "\n",
                encoding="utf-8",
            )

            job["phase"] = "importing"
            async with aiosqlite.connect(DB_PATH) as db:
                await db.execute("PRAGMA foreign_keys = ON")
                _, block_count = await _import_jsonl(
                    db,
                    merged_path,
                    datetime.now().isoformat(timespec="seconds"),
                    source_file_path="uploaded/raw-gpt-claude-merged.jsonl",
                )
                await db.commit()

        job["completed"] = block_count
        job["phase"] = "done"
        job["done"] = True
    except Exception as exc:
        job["phase"] = "error"
        job["error"] = str(exc)
        job["done"] = True


@router.post("/api/sources/import/raw")
async def import_raw_exports(
    background_tasks: BackgroundTasks,
    claude_file: UploadFile = File(...),
    gpt_files: list[UploadFile] = File(...),
) -> dict[str, str]:
    claude_name = Path(claude_file.filename or "").name
    if Path(claude_name).suffix.lower() != ".json":
        raise HTTPException(status_code=400, detail="Claude 文件必须是 JSON")
    if not gpt_files:
        raise HTTPException(status_code=400, detail="请选择 GPT 导出目录")

    claude_file_content = await claude_file.read()
    if not claude_file_content:
        raise HTTPException(status_code=400, detail="Claude 文件为空")

    gpt_payload: dict[str, bytes] = {}
    for index, upload in enumerate(gpt_files):
        filename = upload.filename or f"gpt-{index}.json"
        gpt_payload[filename] = await upload.read()
    gpt_payload = {
        filename: content
        for filename, content in gpt_payload.items()
        if content
    }
    if not gpt_payload:
        raise HTTPException(status_code=400, detail="GPT 导出目录为空")

    job_id = uuid4().hex
    raw_import_jobs[job_id] = {
        "phase": "uploading",
        "total": 0,
        "completed": 0,
        "done": False,
        "error": None,
        "stats": None,
    }
    background_tasks.add_task(
        _run_raw_import_job,
        job_id,
        claude_file_content,
        gpt_payload,
    )
    return {"job_id": job_id}


@router.get("/api/import/status/{job_id}")
async def get_raw_import_status(job_id: str) -> dict[str, Any]:
    job = raw_import_jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Import job not found")
    return {
        "phase": job["phase"],
        "total": int(job["total"]),
        "completed": int(job["completed"]),
        "done": bool(job["done"]),
        "error": job["error"],
        "stats": job["stats"],
    }


@router.get("/api/sources")
async def list_sources(
    offset: int = Query(default=0, ge=0),
    limit: int = Query(default=50, ge=1, le=100),
    include_completed: bool = Query(default=False),
) -> list[dict]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute(
            """
            SELECT
                sources.id,
                sources.title,
                sources.created_at,
                sources.source_type,
                sources.last_viewed_block_index,
                sources.last_viewed_at,
                sources.completed_at,
                EXISTS(
                    SELECT 1
                    FROM annotations
                    WHERE annotations.source_id = sources.id
                ) AS has_annotations,
                (
                    SELECT COUNT(*)
                    FROM annotations
                    WHERE annotations.source_id = sources.id
                ) AS annotation_count
            FROM sources
            WHERE ? OR sources.completed_at IS NULL
            ORDER BY sources.id DESC
            LIMIT ? OFFSET ?
            """
            ,
            (1 if include_completed else 0, limit, offset),
        )
        rows = await cursor.fetchall()

    return [
        {
            **dict(row),
            "has_annotations": bool(row["has_annotations"]),
        }
        for row in rows
    ]


@router.delete("/api/sources/{source_id}")
async def delete_source(source_id: int) -> dict[str, bool]:
    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON")
        cursor = await db.execute("DELETE FROM sources WHERE id = ?", (source_id,))
        await db.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Source not found")

    return {"success": True}


@router.post("/api/sources/{source_id}/complete")
async def mark_source_completed(source_id: int) -> dict[str, str]:
    completed_at = datetime.now().isoformat(timespec="seconds")
    async with aiosqlite.connect(DB_PATH) as db:
        cursor = await db.execute(
            "UPDATE sources SET completed_at = ? WHERE id = ?",
            (completed_at, source_id),
        )
        await db.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Source not found")

    return {"completed_at": completed_at}


@router.get("/api/sources/{source_id}/progress")
async def get_source_progress(source_id: int) -> dict[str, int]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute(
            "SELECT last_viewed_block_index FROM sources WHERE id = ?",
            (source_id,),
        )
        row = await cursor.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="Source not found")

    return {"last_viewed_block_index": row["last_viewed_block_index"] or 0}


@router.get("/api/sources/{source_id}/navigation")
async def get_source_navigation(
    source_id: int,
    include_completed: bool = Query(default=False),
) -> dict:
    filter_value = 1 if include_completed else 0
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        source_cursor = await db.execute(
            "SELECT id, title, source_type, completed_at FROM sources WHERE id = ?",
            (source_id,),
        )
        source = await source_cursor.fetchone()
        if source is None:
            raise HTTPException(status_code=404, detail="Source not found")

        total_cursor = await db.execute(
            "SELECT COUNT(*) FROM sources WHERE ? OR completed_at IS NULL",
            (filter_value,),
        )
        total = (await total_cursor.fetchone())[0]

        visible_cursor = await db.execute(
            "SELECT id FROM sources WHERE id = ? AND (? OR completed_at IS NULL)",
            (source_id, filter_value),
        )
        if await visible_cursor.fetchone() is None:
            return {
                "current": dict(source),
                "previous": None,
                "next": None,
                "position": 0,
                "total": total,
            }

        position_cursor = await db.execute(
            """
            SELECT COUNT(*)
            FROM sources
            WHERE (? OR completed_at IS NULL) AND id >= ?
            """,
            (filter_value, source_id),
        )
        position = (await position_cursor.fetchone())[0]

        previous_cursor = await db.execute(
            """
            SELECT id, title, source_type, completed_at
            FROM sources
            WHERE (? OR completed_at IS NULL) AND id > ?
            ORDER BY id ASC
            LIMIT 1
            """,
            (filter_value, source_id),
        )
        next_cursor = await db.execute(
            """
            SELECT id, title, source_type, completed_at
            FROM sources
            WHERE (? OR completed_at IS NULL) AND id < ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (filter_value, source_id),
        )
        previous = await previous_cursor.fetchone()
        next_source = await next_cursor.fetchone()

    return {
        "current": dict(source),
        "previous": dict(previous) if previous else None,
        "next": dict(next_source) if next_source else None,
        "position": position,
        "total": total,
    }


@router.post("/api/sources/{source_id}/view")
async def mark_source_viewed(source_id: int) -> dict[str, str | None]:
    viewed_at = datetime.now().isoformat(timespec="seconds")
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute(
            """
            UPDATE sources
            SET last_viewed_at = COALESCE(last_viewed_at, ?)
            WHERE id = ?
            RETURNING last_viewed_at
            """,
            (viewed_at, source_id),
        )
        row = await cursor.fetchone()
        await db.commit()

    if row is None:
        raise HTTPException(status_code=404, detail="Source not found")

    return {"last_viewed_at": row["last_viewed_at"]}


@router.post("/api/sources/{source_id}/progress")
async def save_source_progress(
    source_id: int,
    payload: SaveProgressRequest,
) -> dict[str, int]:
    last_index = max(0, payload.last_viewed_block_index)
    async with aiosqlite.connect(DB_PATH) as db:
        cursor = await db.execute(
            """
            UPDATE sources
            SET last_viewed_block_index = ?
            WHERE id = ?
            """,
            (last_index, source_id),
        )
        await db.commit()

    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Source not found")

    return {"last_viewed_block_index": last_index}
