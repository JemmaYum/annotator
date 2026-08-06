from collections import defaultdict
import asyncio
from datetime import datetime, timezone
import json
import logging
from pathlib import Path
import re
from time import perf_counter
from typing import Any
import urllib.error
import urllib.request
from urllib.parse import urlparse
from uuid import uuid4

import aiosqlite
from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel

from database import DB_PATH


router = APIRouter()
archive_jobs: dict[str, dict[str, Any]] = {}
LOG_DIR = Path(__file__).resolve().parent.parent / "logs"
LOG_DIR.mkdir(parents=True, exist_ok=True)
archive_logger = logging.getLogger("annotator.archive")
if not archive_logger.handlers:
    archive_handler = logging.FileHandler(LOG_DIR / "archive.log", encoding="utf-8")
    archive_handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    archive_logger.addHandler(archive_handler)
    archive_logger.setLevel(logging.INFO)
    archive_logger.propagate = False


class CreateAnnotationRequest(BaseModel):
    source_id: int
    block_id: int
    parent_id: int | None = None
    start_offset: int | None = None
    end_offset: int | None = None
    quote: str | None = None
    content: str


class UpdateAnnotationRequest(BaseModel):
    content: str


class ArchiveAnnotationRequest(BaseModel):
    obsidian_dir: str
    endpoint: str
    model_name: str
    api_key: str = ""


def _row_to_annotation(row: aiosqlite.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "parent_id": row["parent_id"],
        "start_offset": row["start_offset"],
        "end_offset": row["end_offset"],
        "quote": row["quote"],
        "content": row["content"],
        "created_at": row["created_at"],
        "archived_at": row["archived_at"],
        "replies": [],
    }


def _build_replies(
    parent_id: int | None,
    children_by_parent: dict[int | None, list[aiosqlite.Row]],
) -> list[dict[str, Any]]:
    replies = []
    for row in children_by_parent.get(parent_id, []):
        annotation = _row_to_annotation(row)
        annotation["replies"] = _build_replies(row["id"], children_by_parent)
        replies.append(annotation)
    return replies


def _collect_annotation_ids(
    annotation_id: int,
    children_by_parent: dict[int | None, list[int]],
) -> list[int]:
    ids = [annotation_id]
    for child_id in children_by_parent.get(annotation_id, []):
        ids.extend(_collect_annotation_ids(child_id, children_by_parent))
    return ids


def _to_export_reply(annotation: dict[str, Any]) -> dict[str, Any]:
    return {
        "content": annotation["content"],
        "created_at": annotation["created_at"],
        "replies": [_to_export_reply(reply) for reply in annotation["replies"]],
    }


def _sanitize_filename(value: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\r\n]+', "_", value).strip(" ._")
    return cleaned[:80] or "待补充"


def _yaml_string(value: Any) -> str:
    return json.dumps(str(value or ""), ensure_ascii=False)


def _archive_date(timestamp: str | None) -> str:
    if not timestamp:
        return datetime.now().date().isoformat()
    normalized = timestamp.replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(normalized).date().isoformat()
    except ValueError:
        return timestamp[:10] if len(timestamp) >= 10 else datetime.now().date().isoformat()


def _completion_endpoint(base_url: str) -> str:
    url = (base_url or "http://localhost:1234").strip().rstrip("/")
    if url.endswith("/v1/chat/completions"):
        return url
    if url.endswith("/v1"):
        return f"{url}/chat/completions"
    if url in {"http://localhost:1234", "http://127.0.0.1:1234", "http://localhost:11434", "http://127.0.0.1:11434"}:
        return f"{url}/v1/chat/completions"
    return url


def _is_local_qwen_model(endpoint: str, model_name: str) -> bool:
    hostname = (urlparse(endpoint).hostname or "").lower()
    local_endpoint = hostname in {"localhost", "127.0.0.1", "::1"}
    return local_endpoint and "qwen" in model_name.lower()


def _parse_llm_json(content: str) -> dict[str, Any]:
    stripped = content.strip()
    if stripped.startswith("```"):
        stripped = re.sub(r"^```(?:json)?", "", stripped, flags=re.IGNORECASE).strip()
        stripped = re.sub(r"```$", "", stripped).strip()
    data = json.loads(stripped)
    topic = str(data.get("topic") or "待补充").strip() or "待补充"
    tags = data.get("tags") if isinstance(data.get("tags"), list) else []
    return {"topic": topic[:60], "tags": [str(tag) for tag in tags[:5] if str(tag).strip()]}


def _call_llm(
    endpoint: str,
    model_name: str,
    api_key: str,
    quote: str,
    note: str = "",
) -> dict[str, Any]:
    started = perf_counter()
    raw_response = ""
    annotation_context = note.strip() or "无"
    prompt = f"""
以下是一段对话摘录，以及用户的批注说明。
根据这两者生成：
1. topic: 核心论点（15字以内）
2. tags: 3-5个关键词

摘录内容：
{quote}

用户批注：
{annotation_context}

只返回JSON：{{"topic": "...", "tags": ["...", "..."]}}
""".strip()
    model = model_name or "qwen-7b"
    request_body = {
        "model": model,
        "messages": [
            {
                "role": "system",
                "content": "你只输出JSON，不思考，不解释，不加任何其他内容。",
            },
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.2,
        "max_tokens": 512,
    }
    if _is_local_qwen_model(endpoint, model):
        request_body["thinking"] = {"type": "disabled"}

    body = json.dumps(request_body, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(
        _completion_endpoint(endpoint),
        data=body,
        headers={
            "Content-Type": "application/json",
            **(
                {"Authorization": f"Bearer {api_key.strip()}"}
                if api_key.strip()
                else {}
            ),
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            raw_response = response.read().decode("utf-8")

        payload = json.loads(raw_response)
        content = payload["choices"][0]["message"]["content"]
        result = _parse_llm_json(content)
    except Exception as exc:
        elapsed_ms = round((perf_counter() - started) * 1000)
        log_fields = {
            "quote_length": len(quote),
            "response_time_ms": elapsed_ms,
            "success": False,
            "fallback": True,
            "error_type": type(exc).__name__,
            "error": str(exc),
        }
        if raw_response:
            log_fields["raw_response"] = raw_response
        archive_logger.error("LM Studio archive metadata failed %s", json.dumps(log_fields, ensure_ascii=False))
        raise

    archive_logger.info(
        "LM Studio archive metadata succeeded %s",
        json.dumps(
            {
                "quote_length": len(quote),
                "response_time_ms": round((perf_counter() - started) * 1000),
                "success": True,
                "fallback": False,
            },
            ensure_ascii=False,
        ),
    )
    return result


def _unique_archive_path(directory: Path, topic: str) -> Path:
    base_name = _sanitize_filename(topic)
    candidate = directory / f"{base_name}.md"
    counter = 2
    while candidate.exists():
        candidate = directory / f"{base_name}-{counter}.md"
        counter += 1
    return candidate


@router.get("/api/sources/{source_id}/blocks")
async def get_source_blocks(source_id: int) -> list[dict[str, Any]]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        blocks_cursor = await db.execute(
            """
            SELECT id, block_index, content, speaker, message_timestamp,
                   message_id, source, conversation_id, conversation_name
            FROM blocks
            WHERE source_id = ?
            ORDER BY block_index
            """,
            (source_id,),
        )
        blocks = await blocks_cursor.fetchall()

        annotations_cursor = await db.execute(
            """
            SELECT id, source_id, block_id, parent_id, start_offset, end_offset,
                   quote, content, created_at, archived_at
            FROM annotations
            WHERE source_id = ?
            ORDER BY id
            """,
            (source_id,),
        )
        annotations = await annotations_cursor.fetchall()

    annotations_by_block: dict[int, list[aiosqlite.Row]] = defaultdict(list)
    for row in annotations:
        annotations_by_block[row["block_id"]].append(row)

    result = []
    for block in blocks:
        children_by_parent: dict[int | None, list[aiosqlite.Row]] = defaultdict(list)
        for annotation in annotations_by_block[block["id"]]:
            children_by_parent[annotation["parent_id"]].append(annotation)

        result.append(
            {
                "id": block["id"],
                "block_index": block["block_index"],
                "content": block["content"],
                "speaker": block["speaker"],
                "message_timestamp": block["message_timestamp"],
                "message_id": block["message_id"],
                "source": block["source"],
                "conversation_id": block["conversation_id"],
                "conversation_name": block["conversation_name"],
                "annotations": _build_replies(None, children_by_parent),
            }
        )

    return result


@router.post("/api/annotations")
async def create_annotation(payload: CreateAnnotationRequest) -> dict[str, Any]:
    created_at = datetime.now().isoformat(timespec="seconds")

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON")
        cursor = await db.execute(
            """
            INSERT INTO annotations (
                source_id, block_id, parent_id, start_offset, end_offset,
                quote, content, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                payload.source_id,
                payload.block_id,
                payload.parent_id,
                payload.start_offset,
                payload.end_offset,
                payload.quote,
                payload.content,
                created_at,
            ),
        )
        await db.commit()

    return {"id": cursor.lastrowid, "created_at": created_at}


@router.patch("/api/annotations/{annotation_id}")
async def update_annotation(
    annotation_id: int,
    payload: UpdateAnnotationRequest,
) -> dict[str, Any]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute(
            """
            UPDATE annotations
            SET content = ?
            WHERE id = ?
            RETURNING id, source_id, block_id, parent_id, start_offset,
                      end_offset, quote, content, created_at, archived_at
            """,
            (payload.content, annotation_id),
        )
        row = await cursor.fetchone()
        await db.commit()

    if row is None:
        raise HTTPException(status_code=404, detail="Annotation not found")

    return dict(row)


@router.delete("/api/annotations/{annotation_id}")
async def delete_annotation(annotation_id: int) -> dict[str, list[int]]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        exists_cursor = await db.execute(
            "SELECT id FROM annotations WHERE id = ?",
            (annotation_id,),
        )
        if await exists_cursor.fetchone() is None:
            raise HTTPException(status_code=404, detail="Annotation not found")

        rows_cursor = await db.execute("SELECT id, parent_id FROM annotations")
        rows = await rows_cursor.fetchall()

        children_by_parent: dict[int | None, list[int]] = defaultdict(list)
        for row in rows:
            children_by_parent[row["parent_id"]].append(row["id"])

        deleted_ids = _collect_annotation_ids(annotation_id, children_by_parent)
        await db.executemany(
            "DELETE FROM annotations WHERE id = ?",
            [(item_id,) for item_id in reversed(deleted_ids)],
        )
        await db.commit()

    return {"deleted_ids": deleted_ids}


@router.get("/api/sources/{source_id}/export")
async def export_source_annotations(source_id: int) -> dict[str, Any]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        source_cursor = await db.execute(
            "SELECT id, title FROM sources WHERE id = ?",
            (source_id,),
        )
        source = await source_cursor.fetchone()
        if source is None:
            raise HTTPException(status_code=404, detail="Source not found")

        blocks_cursor = await db.execute(
            """
            SELECT DISTINCT blocks.id, blocks.block_index, blocks.content
            FROM blocks
            JOIN annotations ON annotations.block_id = blocks.id
            WHERE blocks.source_id = ?
              AND annotations.parent_id IS NULL
            ORDER BY blocks.block_index
            """,
            (source_id,),
        )
        blocks = await blocks_cursor.fetchall()

        annotations_cursor = await db.execute(
            """
            SELECT id, block_id, parent_id, quote, content, created_at
            FROM annotations
            WHERE source_id = ?
            ORDER BY created_at, id
            """,
            (source_id,),
        )
        annotations = await annotations_cursor.fetchall()

    children_by_parent: dict[int | None, list[aiosqlite.Row]] = defaultdict(list)
    top_annotations_by_block: dict[int, list[aiosqlite.Row]] = defaultdict(list)
    for annotation in annotations:
        children_by_parent[annotation["parent_id"]].append(annotation)
        if annotation["parent_id"] is None:
            top_annotations_by_block[annotation["block_id"]].append(annotation)

    def build_reply_tree(parent_id: int) -> list[dict[str, Any]]:
        return [
            {
                "content": reply["content"],
                "created_at": reply["created_at"],
                "replies": build_reply_tree(reply["id"]),
            }
            for reply in children_by_parent.get(parent_id, [])
        ]

    exported_blocks = []
    for block in blocks:
        annotations_list = []
        for annotation in top_annotations_by_block[block["id"]]:
            annotations_list.append(
                {
                    "quote": annotation["quote"],
                    "annotation": annotation["content"],
                    "created_at": annotation["created_at"],
                    "replies": build_reply_tree(annotation["id"]),
                }
            )

        exported_blocks.append(
            {
                "block_index": block["block_index"],
                "block_content": block["content"],
                "annotations": annotations_list,
            }
        )

    return {
        "title": source["title"],
        "exported_at": datetime.now().isoformat(timespec="seconds"),
        "annotations": exported_blocks,
    }


async def _archive_annotation(
    annotation_id: int,
    payload: ArchiveAnnotationRequest,
) -> dict[str, Any]:
    if not payload.obsidian_dir.strip():
        raise HTTPException(status_code=400, detail="obsidian_dir is required")

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        cursor = await db.execute(
            """
            SELECT
                annotations.id,
                annotations.source_id,
                annotations.quote,
                annotations.content AS annotation_content,
                blocks.content AS block_content,
                blocks.message_timestamp,
                blocks.source,
                blocks.conversation_id,
                blocks.conversation_name
            FROM annotations
            JOIN blocks ON blocks.id = annotations.block_id
            WHERE annotations.id = ?
            """,
            (annotation_id,),
        )
        row = await cursor.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="Annotation not found")

    quote = (row["quote"] or row["block_content"] or "").strip()
    if not quote:
        raise HTTPException(status_code=400, detail="Annotation has no text to archive")

    note = (row["annotation_content"] or "").strip()
    metadata = {"topic": "待补充", "tags": []}
    try:
        metadata = await asyncio.to_thread(
            _call_llm,
            payload.endpoint,
            payload.model_name,
            payload.api_key,
            quote,
            note,
        )
    except (OSError, urllib.error.URLError, KeyError, IndexError, json.JSONDecodeError, TimeoutError) as exc:
        print(f"LM Studio archive metadata failed for annotation {annotation_id}: {exc}")

    archived_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    message_timestamp = row["message_timestamp"] or ""
    archive_day = _archive_date(message_timestamp)
    conversation_name = row["conversation_name"] or "unknown"
    conversation_id = row["conversation_id"] or "unknown"
    tags = json.dumps(metadata["tags"], ensure_ascii=False)

    frontmatter = [
        "---",
        f"title: {_yaml_string(f'llm对话归档-{archive_day}')}",
        f"topic: {_yaml_string(metadata['topic'])}",
        f"tags: {tags}",
        f"note: {_yaml_string(note)}",
        f"source_conversation: {_yaml_string(f'{conversation_name} ({conversation_id})')}",
        f"respondent: {_yaml_string(row['source'] or '')}",
        f"date: {_yaml_string(message_timestamp)}",
        f"archived_at: {_yaml_string(archived_at)}",
        'type: ""',
        "aliases: []",
        "---",
        "",
        quote,
        "",
    ]

    obsidian_dir = Path(payload.obsidian_dir).expanduser()
    obsidian_dir.mkdir(parents=True, exist_ok=True)
    filepath = _unique_archive_path(obsidian_dir, metadata["topic"])
    filepath.write_text("\n".join(frontmatter), encoding="utf-8")

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "UPDATE annotations SET archived_at = ? WHERE id = ?",
            (archived_at, annotation_id),
        )
        await db.execute(
            "UPDATE sources SET completed_at = ? WHERE id = ?",
            (archived_at, row["source_id"]),
        )
        await db.commit()

    return {"success": True, "filepath": str(filepath), "archived_at": archived_at}


async def _run_archive_job(
    job_id: str,
    annotation_ids: list[int],
    payload: ArchiveAnnotationRequest,
) -> None:
    job = archive_jobs[job_id]
    for annotation_id in annotation_ids:
        try:
            await _archive_annotation(annotation_id, payload)
            job["completed"] = int(job["completed"]) + 1
        except Exception as exc:
            job["failed"] = int(job["failed"]) + 1
            print(f"Archive job {job_id} failed for annotation {annotation_id}: {exc}")
    job["done"] = True


async def _archive_full_source(
    source_id: int,
    payload: ArchiveAnnotationRequest,
) -> dict[str, Any]:
    if not payload.obsidian_dir.strip():
        raise HTTPException(status_code=400, detail="obsidian_dir is required")

    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row
        source_cursor = await db.execute(
            "SELECT id, title FROM sources WHERE id = ?",
            (source_id,),
        )
        source = await source_cursor.fetchone()
        if source is None:
            raise HTTPException(status_code=404, detail="Source not found")

        blocks_cursor = await db.execute(
            """
            SELECT content, speaker, message_timestamp, source,
                   conversation_id, conversation_name
            FROM blocks
            WHERE source_id = ?
            ORDER BY block_index
            """,
            (source_id,),
        )
        blocks = await blocks_cursor.fetchall()

    if not blocks:
        raise HTTPException(status_code=400, detail="Source has no blocks to archive")

    first_block = blocks[0]
    conversation_name = first_block["conversation_name"] or source["title"] or "unknown"
    conversation_id = first_block["conversation_id"] or "unknown"
    first_timestamp = first_block["message_timestamp"] or ""
    summary_text = "\n\n".join(
        f"{block['speaker'] or 'User'}: {block['content'] or ''}"
        for block in blocks
    )[:500]

    metadata = {"topic": "待补充", "tags": []}
    try:
        metadata = await asyncio.to_thread(
            _call_llm,
            payload.endpoint,
            payload.model_name,
            payload.api_key,
            summary_text,
            "",
        )
    except (OSError, urllib.error.URLError, KeyError, IndexError, json.JSONDecodeError, TimeoutError) as exc:
        print(f"LM Studio full archive metadata failed for source {source_id}: {exc}")

    archived_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    archive_day = _archive_date(first_timestamp)
    frontmatter = [
        "---",
        f"title: {_yaml_string(f'llm对话归档-{archive_day}')}",
        f"topic: {_yaml_string(metadata['topic'])}",
        f"tags: {json.dumps(metadata['tags'], ensure_ascii=False)}",
        'note: ""',
        f"source_conversation: {_yaml_string(f'{conversation_name} ({conversation_id})')}",
        f"respondent: {_yaml_string(first_block['source'] or '')}",
        f"date: {_yaml_string(first_timestamp)}",
        f"archived_at: {_yaml_string(archived_at)}",
        'type: ""',
        "aliases: []",
        "---",
        "",
    ]
    conversation = []
    for block in blocks:
        speaker = block["speaker"] or "User"
        timestamp = block["message_timestamp"] or ""
        conversation.extend(
            [
                f"**{speaker}** · {timestamp}",
                block["content"] or "",
                "",
                "---",
                "",
            ]
        )

    obsidian_dir = Path(payload.obsidian_dir).expanduser()
    obsidian_dir.mkdir(parents=True, exist_ok=True)
    filepath = _unique_archive_path(obsidian_dir, conversation_name)
    filepath.write_text("\n".join(frontmatter + conversation), encoding="utf-8")

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute(
            "UPDATE sources SET completed_at = ? WHERE id = ?",
            (archived_at, source_id),
        )
        await db.commit()

    return {"success": True, "filepath": str(filepath)}


async def _run_full_archive_job(
    job_id: str,
    source_id: int,
    payload: ArchiveAnnotationRequest,
) -> None:
    job = archive_jobs[job_id]
    try:
        result = await _archive_full_source(source_id, payload)
        job["filepath"] = result["filepath"]
        job["completed"] = 1
    except Exception as exc:
        job["failed"] = 1
        print(f"Full archive job {job_id} failed for source {source_id}: {exc}")
    job["done"] = True


@router.post("/api/annotations/{annotation_id}/archive")
async def archive_annotation(
    annotation_id: int,
    payload: ArchiveAnnotationRequest,
) -> dict[str, Any]:
    return await _archive_annotation(annotation_id, payload)


@router.post("/api/sources/{source_id}/archive")
async def archive_source_annotations(
    source_id: int,
    payload: ArchiveAnnotationRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, str]:
    if not payload.obsidian_dir.strip():
        raise HTTPException(status_code=400, detail="obsidian_dir is required")

    async with aiosqlite.connect(DB_PATH) as db:
        source_cursor = await db.execute("SELECT id FROM sources WHERE id = ?", (source_id,))
        if await source_cursor.fetchone() is None:
            raise HTTPException(status_code=404, detail="Source not found")

        annotations_cursor = await db.execute(
            """
            SELECT id
            FROM annotations
            WHERE source_id = ? AND archived_at IS NULL
            ORDER BY id
            """,
            (source_id,),
        )
        annotation_ids = [row[0] for row in await annotations_cursor.fetchall()]

    job_id = uuid4().hex
    archive_jobs[job_id] = {
        "total": len(annotation_ids),
        "completed": 0,
        "failed": 0,
        "done": False,
    }
    background_tasks.add_task(_run_archive_job, job_id, annotation_ids, payload)
    return {"job_id": job_id}


@router.post("/api/sources/{source_id}/archive_full")
async def archive_full_source(
    source_id: int,
    payload: ArchiveAnnotationRequest,
    background_tasks: BackgroundTasks,
) -> dict[str, str]:
    if not payload.obsidian_dir.strip():
        raise HTTPException(status_code=400, detail="obsidian_dir is required")

    job_id = uuid4().hex
    archive_jobs[job_id] = {
        "total": 1,
        "completed": 0,
        "failed": 0,
        "done": False,
        "filepath": None,
    }
    background_tasks.add_task(_run_full_archive_job, job_id, source_id, payload)
    return {"job_id": job_id}


@router.get("/api/archive/status/{job_id}")
async def get_archive_status(job_id: str) -> dict[str, int | bool | str | None]:
    job = archive_jobs.get(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Archive job not found")
    return {
        "total": int(job["total"]),
        "completed": int(job["completed"]),
        "failed": int(job["failed"]),
        "done": bool(job["done"]),
        "filepath": job.get("filepath"),
    }
