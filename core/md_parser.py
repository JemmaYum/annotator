from pathlib import Path


def parse_md_to_blocks(file_path: str) -> list[dict]:
    path = Path(file_path)
    text = path.read_text(encoding="utf-8")

    blocks: list[dict] = []
    current_lines: list[str] = []

    def flush_current() -> None:
        if not current_lines:
            return

        content = "\n".join(current_lines).strip()
        current_lines.clear()

        if content:
            blocks.append(
                {
                    "block_index": len(blocks),
                    "content": content,
                }
            )

    for line in text.splitlines():
        stripped = line.strip()

        if not stripped:
            flush_current()
            continue

        if stripped.startswith(("# ", "## ", "### ")):
            flush_current()
            blocks.append(
                {
                    "block_index": len(blocks),
                    "content": stripped,
                }
            )
            continue

        current_lines.append(line)

    flush_current()
    return blocks
