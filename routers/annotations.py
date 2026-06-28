from collections import defaultdict
from datetime import datetime
from typing import Any

import aiosqlite
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from database import DB_PATH


router = APIRouter()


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


def _row_to_annotation(row: aiosqlite.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "parent_id": row["parent_id"],
        "start_offset": row["start_offset"],
        "end_offset": row["end_offset"],
        "quote": row["quote"],
        "content": row["content"],
        "created_at": row["created_at"],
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


@router.get("/api/sources/{source_id}/blocks")
async def get_source_blocks(source_id: int) -> list[dict[str, Any]]:
    async with aiosqlite.connect(DB_PATH) as db:
        db.row_factory = aiosqlite.Row

        blocks_cursor = await db.execute(
            """
            SELECT id, block_index, content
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
                   quote, content, created_at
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
                      end_offset, quote, content, created_at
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
