"""Merge raw Claude and ChatGPT exports into normalized conversation records."""

import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import PurePath
from typing import Any


ROLE_MAP_CLAUDE = {
    "human": "user",
    "user": "user",
    "assistant": "assistant",
}
ROLE_MAP_GPT = {
    "user": "user",
    "assistant": "assistant",
}


def _parse_timestamp(value: Any) -> datetime | None:
    if value is None or value == "":
        return None

    if isinstance(value, (int, float)):
        if value <= 0:
            return None
        timestamp = float(value)
        if timestamp > 100_000_000_000:
            timestamp /= 1000.0
        return datetime.fromtimestamp(timestamp, timezone.utc)

    text = str(value).strip()
    if not text:
        return None

    try:
        timestamp = float(text)
        if timestamp <= 0:
            return None
        if timestamp > 100_000_000_000:
            timestamp /= 1000.0
        return datetime.fromtimestamp(timestamp, timezone.utc)
    except ValueError:
        pass

    normalized = text[:-1] + "+00:00" if text.endswith("Z") else text
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError:
        for fmt in (
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%d %H:%M:%S.%f",
            "%Y/%m/%d %H:%M:%S",
            "%Y-%m-%d",
        ):
            try:
                parsed = datetime.strptime(text, fmt)
                break
            except ValueError:
                parsed = None
        if parsed is None:
            return None

    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def _iso_timestamp(value: Any) -> str:
    parsed = _parse_timestamp(value)
    if parsed is None:
        return ""
    return parsed.isoformat(timespec="microseconds").replace("+00:00", "Z")


def _normalize_text(value: Any) -> str:
    if value is None:
        return ""
    text = str(value).replace("\r\n", "\n").replace("\r", "\n")
    return "\n".join(line.rstrip() for line in text.splitlines()).strip()


def _load_json(content: bytes, label: str) -> list[dict[str, Any]]:
    try:
        payload = json.loads(content.decode("utf-8-sig"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise ValueError(f"无法解析 {label}: {exc}") from exc

    if not isinstance(payload, list):
        raise ValueError(f"{label} 必须是 JSON 数组")
    return [
        item
        for item in payload
        if isinstance(item, dict)
    ]


def _conversation_key(source: str, conversation_id: str) -> tuple[str, str]:
    return source, conversation_id


def _extract_gpt_text(content: Any) -> str:
    if not isinstance(content, dict):
        return ""

    parts: list[str] = []
    direct_text = content.get("text")
    if isinstance(direct_text, str):
        parts.append(direct_text)

    content_parts = content.get("parts") or []
    if isinstance(content_parts, list):
        for part in content_parts:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                part_text = part.get("text")
                if isinstance(part_text, str):
                    parts.append(part_text)
                elif part.get("content_type") == "audio_transcription":
                    transcript = part.get("text")
                    if isinstance(transcript, str):
                        parts.append(transcript)

    return _normalize_text("\n".join(part for part in parts if part))


def _iter_gpt_mainline(conversation: dict[str, Any]):
    mapping = conversation.get("mapping") or {}
    if not isinstance(mapping, dict):
        return

    current_node = conversation.get("current_node")
    seen: set[str] = set()
    nodes: list[dict[str, Any]] = []
    while current_node and current_node not in seen:
        seen.add(current_node)
        node = mapping.get(current_node)
        if not isinstance(node, dict):
            break
        nodes.append(node)
        current_node = node.get("parent")

    for node in reversed(nodes):
        yield node


def _gpt_file_names(gpt_files: dict[str, bytes]) -> list[str]:
    conversation_files = [
        name
        for name in gpt_files
        if PurePath(name).suffix.lower() == ".json"
        and PurePath(name).name.startswith("conversations-")
    ]
    if conversation_files:
        return sorted(conversation_files)

    fallback = [
        name
        for name in gpt_files
        if PurePath(name).name.lower() == "conversations.json"
    ]
    return sorted(fallback)


def _append_record(
    grouped: dict[tuple[str, str], list[dict[str, Any]]],
    record: dict[str, Any],
) -> None:
    if not record["text"]:
        return
    key = _conversation_key(record["source"], record["conversation_id"])
    grouped[key].append(record)


def merge_records(
    claude_file_content: bytes,
    gpt_files: dict[str, bytes],
) -> list[dict[str, Any]]:
    """Return non-empty, time-sorted, normalized records from both exports."""

    grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)

    claude_conversations = _load_json(claude_file_content, "Claude conversations.json")
    for conversation_index, conversation in enumerate(claude_conversations):
        conversation_id = str(
            conversation.get("uuid")
            or conversation.get("id")
            or f"claude-{conversation_index}"
        )
        conversation_name = str(
            conversation.get("name") or conversation.get("title") or conversation_id
        )
        messages = conversation.get("chat_messages") or []
        if not isinstance(messages, list):
            continue

        for message_order, message in enumerate(messages):
            if not isinstance(message, dict):
                continue
            role = ROLE_MAP_CLAUDE.get(str(message.get("sender") or "").lower())
            if role is None:
                continue
            text = _normalize_text(message.get("text"))
            _append_record(
                grouped,
                {
                    "source": "claude",
                    "conversation_id": conversation_id,
                    "conversation_name": conversation_name,
                    "conversation_index": conversation_index,
                    "message_id": message.get("uuid") or message.get("id") or "",
                    "message_order": message_order,
                    "role": role,
                    "timestamp": _iso_timestamp(message.get("created_at")),
                    "text": text,
                    "char_count": len(text),
                    "source_file": "conversations.json",
                    "content_type": "text",
                    "model_slug": "",
                },
            )

    conversation_names = _gpt_file_names(gpt_files)
    if not conversation_names:
        raise ValueError("GPT 导出目录中没有找到 conversations-*.json 或 conversations.json")

    for source_file in conversation_names:
        conversations = _load_json(gpt_files[source_file], source_file)
        for conversation_index, conversation in enumerate(conversations):
            conversation_id = str(
                conversation.get("conversation_id")
                or conversation.get("id")
                or f"chatgpt-{PurePath(source_file).stem}-{conversation_index}"
            )
            conversation_name = str(conversation.get("title") or conversation_id)
            conversation_time = conversation.get("create_time")
            for message_order, node in enumerate(_iter_gpt_mainline(conversation)):
                message = node.get("message")
                if not isinstance(message, dict):
                    continue
                author = message.get("author") or {}
                role = ROLE_MAP_GPT.get(str(author.get("role") or "").lower())
                if role is None:
                    continue
                timestamp = message.get("create_time") or conversation_time
                text = _extract_gpt_text(message.get("content"))
                _append_record(
                    grouped,
                    {
                        "source": "chatgpt",
                        "conversation_id": conversation_id,
                        "conversation_name": conversation_name,
                        "conversation_index": conversation_index,
                        "message_id": message.get("id") or node.get("id") or "",
                        "message_order": message_order,
                        "role": role,
                        "timestamp": _iso_timestamp(timestamp),
                        "text": text,
                        "char_count": len(text),
                        "source_file": source_file,
                        "content_type": (message.get("content") or {}).get(
                            "content_type", ""
                        ),
                        "model_slug": (message.get("metadata") or {}).get(
                            "model_slug", ""
                        ),
                    },
                )

    records = [record for conversation in grouped.values() for record in conversation]

    def sort_key(record: dict[str, Any]):
        timestamp = _parse_timestamp(record.get("timestamp"))
        if timestamp is None:
            timestamp = datetime.max.replace(tzinfo=timezone.utc)
        return (
            timestamp,
            _conversation_key(record["source"], record["conversation_id"]),
            int(record.get("message_order") or 0),
            str(record.get("message_id") or ""),
        )

    records.sort(key=sort_key)
    if not records:
        raise ValueError("没有找到可导入的 Claude/GPT user 或 assistant 消息")
    return records
