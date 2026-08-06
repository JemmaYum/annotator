# Agent Guide

This file gives future coding agents the local context needed to work on Annotator without rediscovering the whole project.

## Project Snapshot

Annotator is a local FastAPI + SQLite + vanilla JavaScript app for annotating Markdown source text and JSONL LLM conversation exports. Users import `.md`, `.jsonl`, or `.json` files from the top toolbar, annotate selected spans in a browser UI, add nested replies, export structured JSON, and archive selected conversation snippets as Obsidian-ready Markdown. The `inbox/` folder remains available for manual use but is not rendered or polled by the UI.

## Recent Update (2026-08-06)

- Import is now driven by the top toolbar file picker (`.md`, `.jsonl`, `.json`); the inbox folder is no longer polled or rendered as a left panel.
- The source list is full width, independently scrollable, paginated in batches of 50, and supports load-more without replacing existing items.
- Sources track reading/viewed/completed state. The default list hides completed conversations; the toolbar can reveal them. Annotated sources have priority over viewed/unread styling.
- Conversation view supports previous/next navigation within the active list filter, centered delete confirmation, manual completion, background annotation archive, and full-conversation archive.
- Annotation capture accepts an empty note when a quote is selected. Highlights search the visible rendered text rather than slicing raw Markdown offsets; cross-block selection shows a toast and remains unsupported.
- JSONL parsing accepts `text` with `text_clean` fallback. `role` takes priority for speaker detection, with `assistant`/`user` support and `chatgpt`/`claude`/`gpt` source compatibility. AI Markdown supports fenced code, inline code, bold, and italic rendering.
- Archive settings are global `localStorage` values. Archive jobs run in the background and expose `/api/archive/status/{job_id}`. Incremental annotation archive uses `annotations.archived_at`, and successful archive actions update `sources.completed_at`.
- Archive Markdown stores the user annotation in YAML `note`, omits the old note callout, and always includes empty `type` and `aliases` fields. Full-conversation archive uses one file and summarizes with one LLM call.
- `_call_llm` accepts an explicit endpoint, model, and request-scoped API key, sends `max_tokens: 512`, and uses a 60-second timeout. Add `Authorization: Bearer ...` only when a key is supplied. Never include API keys in logs, archive files, database fields, or error details. Send `thinking: {"type": "disabled"}` only for local Qwen endpoints; cloud/custom providers must not receive it. Keep persistent diagnostics in `logs/archive.log`, including raw responses on parse/shape failures.
- Raw Claude/GPT import accepts one Claude JSON file plus multiple GPT export JSON files, merges them in memory through `core/raw_export_merger.py`, and imports the temporary normalized JSONL through `_import_jsonl()`. It must not depend on an absolute path outside this repository or leave merged output in the project root.

The app is intentionally small and local-first. Avoid introducing a frontend build system, auth layer, external service, or background worker unless the user explicitly asks for that direction.

## Important Paths

- `main.py`: FastAPI app creation, lifespan DB initialization, router registration, static file mounting.
- `database.py`: SQLite database path and schema creation.
- `core/md_parser.py`: Markdown-to-block parser.
- `core/jsonl_parser.py`: JSONL conversation grouping and turn-to-block parser.
- `core/raw_export_merger.py`: in-memory Claude/GPT raw export merger used by the upload pipeline.
- `routers/sources.py`: uploaded Markdown/JSON import, paginated source listing, source deletion, completion state, reading progress.
- `routers/annotations.py`: block retrieval, annotation CRUD, nested reply trees, export JSON, background Obsidian archive jobs and status.
- `static/app.js`: global state, shared helpers, app bootstrap.
- `static/views.js`: file manager and annotation view orchestration.
- `static/renderer.js`: source block rendering and text highlight markup.
- `static/annotations.js`: annotation card rendering and interactions.
- `static/positions.js`, `static/connectors.js`, `static/scroll.js`: layout alignment, SVG lines, scrolling behavior.
- `launcher.py`, `launch.bat`: Windows app-mode launcher.

## Runtime

Use Python 3.12+.

```bash
python -m pip install -r requirements.txt
python main.py
```

Open `http://localhost:8000`.

Windows app launch:

```bat
launch.bat
```

## Data Rules

- `data/` is ignored and stores local SQLite state.
- `inbox/` is ignored and may store local Markdown inputs or imported originals, but the normal UI flow uploads files directly.
- JSONL imports are grouped by `conversation_id`; one JSONL file may create multiple source records.
- Do not commit `data/annotator.db`, user Markdown files, `__pycache__/`, or `*.pyc`.
- Imported source content is treated as immutable once written to the database. Editing the original file after import does not update existing blocks.

## Backend Conventions

- Keep routers small and route-focused.
- Use `aiosqlite` for database access.
- Enable `PRAGMA foreign_keys = ON` before writes that rely on cascading behavior.
- Preserve the nested annotation model:
  - top-level annotations have `parent_id = NULL`
  - replies point to another annotation via `parent_id`
  - deleting a parent should delete the full reply subtree
- Validate file imports defensively. The upload route accepts `.md`, `.jsonl`, and `.json`; never trust a client-provided path.
- The raw upload route accepts multipart `claude_file` plus repeated `gpt_files` entries. GPT directory uploads may include relative filenames; use them only for selecting `conversations-*.json` / `conversations.json`, never as filesystem paths.
- Keep raw import jobs in memory with phases `uploading`, `merging`, `importing`, `done` (or `error`) and expose stats through `/api/import/status/{job_id}`.
- Preserve `source_type = "md" | "jsonl"`, `last_viewed_block_index`, `last_viewed_at`, and nullable `completed_at` on `sources`.
- Preserve JSONL metadata fields on `blocks`: `speaker`, `message_timestamp`, `message_id`, `source`, `conversation_id`, `conversation_name`.
- Preserve nullable `archived_at` on `annotations` and use it for incremental archive filtering.
- LM Studio archive calls should use the OpenAI-compatible `/v1/chat/completions` endpoint with thinking disabled, `max_tokens: 512`, and a 60-second timeout. If the call fails, still write the Markdown archive with `topic: "待补充"` and empty tags, and keep persistent diagnostics in `logs/archive.log`.
- Keep exported JSON stable unless the user explicitly asks to change downstream format.

## Frontend Conventions

- The frontend uses vanilla JavaScript namespaces on `window`.
- Keep modules focused:
  - rendering in `Renderer`
  - card interactions in `Annotations`
  - view switching in `Views`
  - layout math in `Positions`
  - line drawing in `Connectors`
  - scroll behavior in `Scroll`
- Avoid adding package managers, bundlers, or framework code for small UI changes.
- For JSONL sources, render block content inside chat bubbles while keeping `.block-content` as the selectable text container.
- Keep User and AI conversation bubbles left-aligned and full width; use background color to distinguish speakers. AI content may contain Markdown code fences and inline formatting.
- Reading progress is saved on scroll via `/api/sources/{source_id}/progress` and restored after opening a source.
- Archive settings live in `localStorage`.
- LLM settings use `annotator.llmProvider`, `annotator.llmEndpoint`, `annotator.llmApiKey`, and `annotator.modelName`. The legacy `annotator.lmstudioUrl` value is read only for migration. Provider defaults are LM Studio, Ollama, OpenAI, and Custom.
- Archive status is a persistent bottom status bar, not a blocking modal; users can navigate while jobs run.
- Raw import uses a modal with a single-file Claude picker and `webkitdirectory` GPT picker. It polls the import status endpoint and reports conversation/message totals after completion.
- After changing layout or highlight behavior, manually test selection, card placement, connector lines, and export.

## Validation Checklist

Run at least:

```bash
python -m compileall .
node --check static/renderer.js
node --check static/views.js
node --check static/scroll.js
node --check static/annotations.js
```

For behavior changes, also start the app and manually verify:

- inbox file appears
- Markdown import succeeds
- JSONL import groups conversations by `conversation_id`
- source blocks render in order
- text selection creates a top-level annotation
- replies can be added
- edit and delete work
- connector lines align after scrolling
- reading progress restores on reopen
- archive writes a Markdown file even when LM Studio is unavailable
- annotation archive omits the body callout when the note is empty and includes YAML `note`, `type`, and `aliases`
- LM Studio request logs contain timing, fallback state, and raw response for parse failures
- export JSON contains the expected nested structure

## Documentation Updates

Update `README.md` when changing setup, launch behavior, API routes, database shape, import rules, JSONL shape, archive shape, export shape, or user-facing workflow.
