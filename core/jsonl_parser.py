import json
from collections import OrderedDict
from pathlib import Path
from typing import Any


AI_SOURCES = {"claude", "gpt", "chatgpt"}


def _speaker_for_source(source: str, role: str) -> str:
    if role.lower() == "assistant":
        return "AI"
    if role.lower() == "user":
        return "User"
    return "AI" if source.lower() in AI_SOURCES else "User"


def _load_conversation_records(path: Path) -> list[tuple[int, dict[str, Any]]]:
    raw = path.read_text(encoding="utf-8")
    if path.suffix.lower() == ".json":
        try:
            payload = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSON: {exc.msg}") from exc

        if isinstance(payload, dict):
            records = [payload]
        elif isinstance(payload, list):
            records = payload
        else:
            raise ValueError("JSON conversation export must be an object or array")
        return [(index, item) for index, item in enumerate(records, start=1)]

    records = []
    for line_number, line in enumerate(raw.splitlines(), start=1):
        if not line.strip():
            continue
        try:
            records.append((line_number, json.loads(line)))
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSONL on line {line_number}: {exc.msg}") from exc
    return records


def parse_jsonl_to_conversations(file_path: str) -> list[dict[str, Any]]:
    path = Path(file_path)
    conversations: OrderedDict[tuple[str, str], dict[str, Any]] = OrderedDict()

    for line_number, item in _load_conversation_records(path):
        if not isinstance(item, dict):
            raise ValueError(f"Invalid conversation record at item {line_number}")

        conversation_id = str(item.get("conversation_id") or "unknown")
        conversation_name = str(item.get("conversation_name") or conversation_id)
        source = str(item.get("source") or "")
        role = str(item.get("role") or "")
        text = str(item.get("text") or item.get("text_clean") or "")

        conversation = conversations.setdefault(
            (source, conversation_id),
            {
                "conversation_id": conversation_id,
                "conversation_name": conversation_name,
                "source": source,
                "blocks": [],
            },
        )

        block_index = len(conversation["blocks"])
        conversation["blocks"].append(
            {
                "block_index": block_index,
                "speaker": _speaker_for_source(source, role),
                "timestamp": item.get("timestamp"),
                "text": text,
                "message_id": item.get("message_id"),
                "source": source,
                "conversation_id": conversation_id,
                "conversation_name": conversation_name,
                "content": text,
            }
        )

    return list(conversations.values())
