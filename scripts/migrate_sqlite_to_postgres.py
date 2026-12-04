"""Перенос данных из локальной SQLite в PostgreSQL/PostGIS (для Docker-стека)."""

from __future__ import annotations

import argparse
import asyncio
import json
import sqlite3
import sys
from pathlib import Path
from typing import Any

from sqlalchemy import insert, text

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings
from app.database import AsyncSessionLocal, init_db, sync_postgis_geometries
from app.models.area_journal import AreaJournalEntry
from app.models.building import Building
from app.models.egr_record import EgrRecord
from app.models.organization import Organization
from app.models.parcel import CadastralParcel

JSON_COLUMNS = {
    "organizations": {"metadata_json"},
    "area_journal_entries": {"geometry_json", "stats_json"},
}

TABLES = (
    ("cadastral_parcels", CadastralParcel.__table__),
    ("buildings", Building.__table__),
    ("organizations", Organization.__table__),
    ("egr_records", EgrRecord.__table__),
    ("area_journal_entries", AreaJournalEntry.__table__),
)


def _decode_row(table: str, row: sqlite3.Row) -> dict[str, Any]:
    data = dict(row)
    for column in JSON_COLUMNS.get(table, set()):
        value = data.get(column)
        if isinstance(value, str):
            data[column] = json.loads(value) if value.strip() else None
    return data


def _fit_to_schema(model_table, row: dict[str, Any]) -> dict[str, Any]:
    """SQLite не проверяет длину VARCHAR, PostgreSQL проверяет — аккуратно обрезаем."""
    fitted: dict[str, Any] = {}
    for key, value in row.items():
        column = model_table.columns.get(key)
        if column is not None and isinstance(value, str):
            length = getattr(column.type, "length", None)
            if length and len(value) > length:
                value = value[:length]
        fitted[key] = value
    return fitted


def _read_sqlite(source: Path) -> dict[str, list[dict[str, Any]]]:
    connection = sqlite3.connect(f"file:{source.as_posix()}?mode=ro", uri=True)
    connection.row_factory = sqlite3.Row
    try:
        result: dict[str, list[dict[str, Any]]] = {}
        for table, _ in TABLES:
            try:
                rows = connection.execute(f"SELECT * FROM {table}").fetchall()
            except sqlite3.OperationalError:
                rows = []
            result[table] = [_decode_row(table, row) for row in rows]
        return result
    finally:
        connection.close()


async def migrate(source: Path, chunk_size: int) -> None:
    if not settings.is_postgres:
        raise SystemExit(
            "Укажите DATABASE_URL на PostgreSQL, например:\n"
            "  $env:DATABASE_URL=\"postgresql+asyncpg://cadastral:cadastral_pass@localhost:5432/belarus_cadastral\""
        )
    if not source.is_file():
        raise SystemExit(f"SQLite-база не найдена: {source}")

    await init_db()
    data = _read_sqlite(source)

    async with AsyncSessionLocal() as session:
        await session.execute(
            text(
                "TRUNCATE TABLE area_journal_entries, organizations, buildings, "
                "egr_records, cadastral_parcels RESTART IDENTITY CASCADE"
            )
        )

        for table, model_table in TABLES:
            rows = data.get(table) or []
            for start in range(0, len(rows), chunk_size):
                chunk = [_fit_to_schema(model_table, row) for row in rows[start : start + chunk_size]]
                await session.execute(insert(model_table), chunk)
            print(f"{table}: перенесено {len(rows)}")

        await session.commit()

        for table, _ in TABLES:
            await session.execute(
                text(
                    f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
                    f"COALESCE((SELECT max(id) FROM {table}), 1), true)"
                )
            )
        await session.commit()
        await sync_postgis_geometries(session)

    print("Готово: данные SQLite перенесены в PostgreSQL.")


def main() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=Path("cadastral_rb.db"))
    parser.add_argument("--chunk-size", type=int, default=1000)
    args = parser.parse_args()
    asyncio.run(migrate(args.source, max(1, args.chunk_size)))


if __name__ == "__main__":
    main()
