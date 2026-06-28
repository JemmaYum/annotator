from pathlib import Path

import aiosqlite


BASE_DIR = Path(__file__).resolve().parent
DB_PATH = BASE_DIR / "data" / "annotator.db"


async def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)

    async with aiosqlite.connect(DB_PATH) as db:
        await db.execute("PRAGMA foreign_keys = ON")
        await db.executescript(
            """
            CREATE TABLE IF NOT EXISTS sources (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT,
                file_path TEXT,
                created_at DATETIME
            );

            CREATE TABLE IF NOT EXISTS blocks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_id INTEGER NOT NULL,
                block_index INTEGER,
                content TEXT,
                FOREIGN KEY (source_id) REFERENCES sources(id)
                    ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS annotations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                source_id INTEGER NOT NULL,
                block_id INTEGER NOT NULL,
                parent_id INTEGER,
                start_offset INTEGER,
                end_offset INTEGER,
                quote TEXT,
                content TEXT,
                created_at DATETIME,
                FOREIGN KEY (source_id) REFERENCES sources(id)
                    ON DELETE CASCADE,
                FOREIGN KEY (block_id) REFERENCES blocks(id)
                    ON DELETE CASCADE,
                FOREIGN KEY (parent_id) REFERENCES annotations(id)
                    ON DELETE CASCADE
            );
            """
        )
        await db.commit()
