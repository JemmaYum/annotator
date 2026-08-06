# Agent Guide

This file gives future coding agents the local context needed to work on Annotator without rediscovering the whole project.

## Project Snapshot

Annotator is a local FastAPI + SQLite + vanilla JavaScript app for annotating Markdown source text. Users place `.md` files in `inbox/`, import them into SQLite, annotate selected spans in a browser UI, add nested replies, and export structured JSON grouped by source block.

The app is intentionally small and local-first. Avoid introducing a frontend build system, auth layer, external service, or background worker unless the user explicitly asks for that direction.

## Important Paths

- `main.py`: FastAPI app creation, lifespan DB initialization, router registration, static file mounting.
- `database.py`: SQLite database path and schema creation.
- `core/md_parser.py`: Markdown-to-block parser.
- `routers/sources.py`: inbox listing, safe Markdown import, source listing.
- `routers/annotations.py`: block retrieval, annotation CRUD, nested reply trees, export JSON.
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
- `inbox/` is ignored and stores local Markdown inputs plus imported originals.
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
- Validate file imports defensively. `sources.py` currently only accepts plain `.md` filenames from `inbox/`, not paths.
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
- After changing layout or highlight behavior, manually test selection, card placement, connector lines, and export.

## Validation Checklist

Run at least:

```bash
python -m compileall .
```

For behavior changes, also start the app and manually verify:

- inbox file appears
- Markdown import succeeds
- source blocks render in order
- text selection creates a top-level annotation
- replies can be added
- edit and delete work
- connector lines align after scrolling
- export JSON contains the expected nested structure

## Documentation Updates

Update `README.md` when changing setup, launch behavior, API routes, database shape, import rules, export shape, or user-facing workflow.

