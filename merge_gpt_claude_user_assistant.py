#!/usr/bin/env python3
import argparse
import json
import os
import sys
from datetime import datetime, timezone


BASE_DIR = os.path.dirname(os.path.abspath(__file__))

DEFAULT_CLAUDE_INPUT = os.path.join(BASE_DIR, "conversations.json")
DEFAULT_GPT_INPUT = os.path.join(BASE_DIR, "gpt-guanfangdaochu")
DEFAULT_OUTPUT = os.path.join(
    BASE_DIR, "gpt_claude_user_assistant_messages_merged.jsonl"
)
DEFAULT_STATS_OUTPUT = os.path.join(
    BASE_DIR, "gpt_claude_user_assistant_messages_merged_stats.json"
)

ROLE_MAP_CLAUDE = {
    "human": "user",
    "user": "user",
    "assistant": "assistant",
}
ROLE_MAP_GPT = {
    "user": "user",
    "assistant": "assistant",
}


def warn(message):
    print("Warning: %s" % message, file=sys.stderr)


def parse_timestamp(value):
    if value is None or value == "":
        return None

    if isinstance(value, (int, float)):
        if value <= 0:
            return None
        return datetime.fromtimestamp(float(value), timezone.utc)

    text = str(value).strip()
    if not text:
        return None

    try:
        number = float(text)
        if number <= 0:
            return None
        if number > 100000000000:
            number = number / 1000.0
        return datetime.fromtimestamp(number, timezone.utc)
    except ValueError:
        pass

    normalized = text
    if normalized.endswith("Z"):
        normalized = normalized[:-1] + "+00:00"

    try:
        dt = datetime.fromisoformat(normalized)
    except ValueError:
        for fmt in (
            "%Y-%m-%d %H:%M:%S",
            "%Y-%m-%d %H:%M:%S.%f",
            "%Y/%m/%d %H:%M:%S",
            "%Y-%m-%d",
        ):
            try:
                dt = datetime.strptime(text, fmt)
                break
            except ValueError:
                dt = None
        if dt is None:
            return None

    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def iso_utc(value):
    dt = parse_timestamp(value)
    if dt is None:
        return ""
    return dt.isoformat(timespec="microseconds").replace("+00:00", "Z")


def normalize_text(value):
    if value is None:
        return ""
    text = str(value)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = "\n".join(line.rstrip() for line in text.splitlines())
    return text.strip()


def load_json_list(path):
    with open(path, "r", encoding="utf-8") as f:
        data = json.load(f)
    if not isinstance(data, list):
        raise ValueError("%s must be a JSON list" % path)
    return data


def gpt_conversation_files(path):
    if not os.path.exists(path):
        return []

    if os.path.isfile(path):
        return [path]

    files = []
    for name in os.listdir(path):
        if name.startswith("conversations-") and name.endswith(".json"):
            files.append(os.path.join(path, name))
    files.sort()

    fallback = os.path.join(path, "conversations.json")
    if not files and os.path.exists(fallback):
        files.append(fallback)

    return files


def iter_gpt_mainline_nodes(conversation):
    mapping = conversation.get("mapping") or {}
    if not isinstance(mapping, dict):
        return

    current_node = conversation.get("current_node")
    seen = set()
    nodes = []

    while current_node and current_node not in seen:
        seen.add(current_node)
        node = mapping.get(current_node)
        if not isinstance(node, dict):
            break
        nodes.append(node)
        current_node = node.get("parent")

    nodes.reverse()
    for node in nodes:
        yield node


def extract_gpt_text_from_content(content):
    if not isinstance(content, dict):
        return ""

    text_parts = []
    direct_text = content.get("text")
    if isinstance(direct_text, str):
        text_parts.append(direct_text)

    parts = content.get("parts") or []
    if isinstance(parts, list):
        for part in parts:
            if isinstance(part, str):
                text_parts.append(part)
            elif isinstance(part, dict):
                part_text = part.get("text")
                if isinstance(part_text, str):
                    text_parts.append(part_text)
                elif part.get("content_type") == "audio_transcription":
                    transcript = part.get("text")
                    if isinstance(transcript, str):
                        text_parts.append(transcript)

    return normalize_text("\n".join(part for part in text_parts if part))


def iter_gpt_messages(path):
    files = gpt_conversation_files(path)
    if not files:
        warn("ChatGPT input not found or contains no conversations JSON: %s" % path)
        return

    for source_file in files:
        conversations = load_json_list(source_file)
        for conversation_index, conversation in enumerate(conversations):
            conversation_id = (
                conversation.get("conversation_id") or conversation.get("id") or ""
            )
            conversation_name = conversation.get("title") or ""
            conversation_time = conversation.get("create_time")

            for message_order, node in enumerate(iter_gpt_mainline_nodes(conversation)):
                message = node.get("message")
                if not isinstance(message, dict):
                    continue

                author = message.get("author") or {}
                role = ROLE_MAP_GPT.get(author.get("role"))
                if role is None:
                    continue

                timestamp = message.get("create_time")
                if not timestamp:
                    timestamp = conversation_time

                text = extract_gpt_text_from_content(message.get("content"))
                yield {
                    "source": "chatgpt",
                    "conversation_id": conversation_id,
                    "conversation_name": conversation_name,
                    "conversation_index": conversation_index,
                    "message_id": message.get("id") or node.get("id") or "",
                    "message_order": message_order,
                    "role": role,
                    "timestamp": iso_utc(timestamp),
                    "text": text,
                    "char_count": len(text),
                    "source_file": os.path.relpath(source_file, BASE_DIR),
                    "content_type": (message.get("content") or {}).get("content_type", ""),
                    "model_slug": message.get("metadata", {}).get("model_slug", ""),
                }


def iter_claude_messages(path):
    if not os.path.exists(path):
        warn("Claude input not found: %s" % path)
        return

    conversations = load_json_list(path)
    source_file = os.path.relpath(path, BASE_DIR)

    for conversation_index, conversation in enumerate(conversations):
        conversation_id = conversation.get("uuid") or conversation.get("id") or ""
        conversation_name = conversation.get("name") or conversation.get("title") or ""
        messages = conversation.get("chat_messages") or []

        for message_order, message in enumerate(messages):
            if not isinstance(message, dict):
                continue

            role = ROLE_MAP_CLAUDE.get(message.get("sender"))
            if role is None:
                continue

            text = normalize_text(message.get("text") or "")
            yield {
                "source": "claude",
                "conversation_id": conversation_id,
                "conversation_name": conversation_name,
                "conversation_index": conversation_index,
                "message_id": message.get("uuid") or message.get("id") or "",
                "message_order": message_order,
                "role": role,
                "timestamp": iso_utc(message.get("created_at")),
                "text": text,
                "char_count": len(text),
                "source_file": source_file,
                "content_type": "text",
                "model_slug": "",
            }


def sort_key(record):
    timestamp = parse_timestamp(record.get("timestamp"))
    if timestamp is None:
        timestamp = datetime.max.replace(tzinfo=timezone.utc)
    return (
        timestamp,
        record.get("source") or "",
        str(record.get("conversation_id") or ""),
        int(record.get("message_order") or 0),
        str(record.get("message_id") or ""),
    )


def build_stats(records, skipped_empty_messages=0):
    stats = {
        "total_messages": len(records),
        "empty_text_messages": 0,
        "skipped_empty_messages": skipped_empty_messages,
        "by_source": {},
        "by_role": {"user": 0, "assistant": 0},
        "by_source_role": {},
        "conversation_count_by_source": {},
        "start_timestamp": None,
        "end_timestamp": None,
    }

    timestamps = []
    conversations_by_source = {}

    for record in records:
        source = record.get("source") or "unknown"
        role = record.get("role") or "unknown"
        stats["by_source"][source] = stats["by_source"].get(source, 0) + 1
        stats["by_role"][role] = stats["by_role"].get(role, 0) + 1

        source_role = stats["by_source_role"].setdefault(
            source, {"user": 0, "assistant": 0}
        )
        source_role[role] = source_role.get(role, 0) + 1

        if not record.get("text"):
            stats["empty_text_messages"] += 1

        conversation_id = record.get("conversation_id")
        if conversation_id:
            conversations_by_source.setdefault(source, set()).add(conversation_id)

        timestamp = record.get("timestamp")
        if timestamp:
            timestamps.append(timestamp)

    for source, conversation_ids in conversations_by_source.items():
        stats["conversation_count_by_source"][source] = len(conversation_ids)

    if timestamps:
        timestamps.sort()
        stats["start_timestamp"] = timestamps[0]
        stats["end_timestamp"] = timestamps[-1]

    return stats


def write_outputs(records, output_path, stats_path, skipped_empty_messages=0):
    records.sort(key=sort_key)

    with open(output_path, "w", encoding="utf-8") as out:
        for record in records:
            out.write(json.dumps(record, ensure_ascii=False) + "\n")

    stats = build_stats(records, skipped_empty_messages)
    with open(stats_path, "w", encoding="utf-8") as f:
        json.dump(stats, f, ensure_ascii=False, indent=2)
        f.write("\n")

    return stats


def print_stats(stats, output_path, stats_path):
    print("=== GPT + Claude user/assistant merge ===", file=sys.stderr)
    print("total_messages: %d" % stats["total_messages"], file=sys.stderr)
    print("empty_text_messages: %d" % stats["empty_text_messages"], file=sys.stderr)
    print("by_source:", file=sys.stderr)
    for source in sorted(stats["by_source"]):
        print("  %s: %d" % (source, stats["by_source"][source]), file=sys.stderr)
    print("by_source_role:", file=sys.stderr)
    for source in sorted(stats["by_source_role"]):
        counts = stats["by_source_role"][source]
        print(
            "  %s: user=%d, assistant=%d"
            % (source, counts.get("user", 0), counts.get("assistant", 0)),
            file=sys.stderr,
        )
    print("start_timestamp: %s" % (stats["start_timestamp"] or ""), file=sys.stderr)
    print("end_timestamp: %s" % (stats["end_timestamp"] or ""), file=sys.stderr)
    print("output: %s" % output_path, file=sys.stderr)
    print("stats: %s" % stats_path, file=sys.stderr)


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=(
            "Parse ChatGPT and Claude exports, keep user + assistant messages, "
            "and merge them into one time-sorted JSONL file."
        )
    )
    parser.add_argument("--gpt", default=DEFAULT_GPT_INPUT, help="ChatGPT export dir/file")
    parser.add_argument("--claude", default=DEFAULT_CLAUDE_INPUT, help="Claude export JSON")
    parser.add_argument("--out", default=DEFAULT_OUTPUT, help="merged JSONL output path")
    parser.add_argument(
        "--stats",
        default=DEFAULT_STATS_OUTPUT,
        help="summary stats JSON output path",
    )
    parser.add_argument(
        "--include-empty",
        action="store_true",
        help="keep user/assistant records whose extracted text is empty",
    )

    args = parser.parse_args(argv)

    records = []
    records.extend(iter_claude_messages(args.claude) or [])
    records.extend(iter_gpt_messages(args.gpt) or [])

    skipped_empty_messages = 0
    if not args.include_empty:
        before_count = len(records)
        records = [record for record in records if record.get("text")]
        skipped_empty_messages = before_count - len(records)

    if not records:
        print("Error: no user/assistant messages found", file=sys.stderr)
        return 1

    stats = write_outputs(records, args.out, args.stats, skipped_empty_messages)
    print_stats(stats, args.out, args.stats)
    return 0


if __name__ == "__main__":
    sys.exit(main())
