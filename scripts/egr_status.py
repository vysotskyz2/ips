from __future__ import annotations

import argparse
import os
import re
import sqlite3
import sys
import time
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings


def sqlite_path() -> Path:
    url = settings.database_url
    prefix = "sqlite+aiosqlite:///"
    if url.startswith(prefix):
        return Path(url[len(prefix) :])
    return Path("cadastral_rb.db")


def read_progress(log_path: Path) -> tuple[int, int] | None:
    if not log_path.is_file():
        return None
    text = log_path.read_text(encoding="utf-8", errors="replace")
    matches = re.findall(r"(\d+)/(\d+)", text)
    if not matches:
        return None
    processed, total = matches[-1]
    return int(processed), int(total)


def render(status: dict[str, object], log_path: Path) -> str:
    lines = [
        f"ЕГР на {datetime.now():%d.%m.%Y %H:%M:%S}",
        "",
        f"  Всего записей:      {status['total']:,}",
        f"  Действующие:        {status['active']:,}",
        f"  Исключённые/прочие: {status['excluded']:,}",
        f"  С полным адресом:   {status['with_address']:,}",
        f"  С ОКЭД:             {status['with_oked']:,}",
    ]
    if status["by_status"]:
        lines.append("")
        lines.append("  По статусам:")
        for label, count in status["by_status"]:
            lines.append(f"    {label}: {count:,}")

    progress = read_progress(log_path)
    lines.append("")
    if progress is None:
        lines.append(f"  Прогресс импорта: лог {log_path} пока пуст")
    else:
        processed, total = progress
        percent = (processed / total * 100) if total else 0.0
        lines.append(f"  Прогресс импорта: {processed:,}/{total:,} ({percent:.1f}%)")
        if log_path.is_file():
            updated = datetime.fromtimestamp(log_path.stat().st_mtime)
            lines.append(f"  Лог обновлён:     {updated:%H:%M:%S}")
    lines.append("")
    lines.append("Обновить: uv run python scripts/egr_status.py")
    lines.append("Следить:  uv run python scripts/egr_status.py --watch 30")
    return "\n".join(lines)


def collect(db_path: Path) -> dict[str, object]:
    connection = sqlite3.connect(f"file:{db_path.as_posix()}?mode=ro", uri=True, timeout=10)
    try:
        total = connection.execute("SELECT count(*) FROM egr_records").fetchone()[0]
        active = connection.execute(
            "SELECT count(*) FROM egr_records WHERE status_label LIKE '%Действ%'"
        ).fetchone()[0]
        with_address = connection.execute(
            "SELECT count(*) FROM egr_records "
            "WHERE norm_city<>'' AND norm_street<>'' AND norm_house<>''"
        ).fetchone()[0]
        with_oked = connection.execute(
            "SELECT count(*) FROM egr_records WHERE oked_code IS NOT NULL AND oked_code<>''"
        ).fetchone()[0]
        by_status = connection.execute(
            "SELECT status_label, count(*) FROM egr_records "
            "GROUP BY status_label ORDER BY 2 DESC"
        ).fetchall()
    finally:
        connection.close()
    return {
        "total": total,
        "active": active,
        "excluded": total - active,
        "with_address": with_address,
        "with_oked": with_oked,
        "by_status": by_status,
    }


def latest_log() -> Path:
    candidates = list(Path("data").glob("egr_bulk*.err.log"))
    if not candidates:
        return Path("data/egr_bulk.err.log")
    return max(candidates, key=lambda path: path.stat().st_mtime)


def main() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass

    parser = argparse.ArgumentParser(description="Прогресс загрузки ЕГР в cadastral_rb.db")
    parser.add_argument("--log", type=Path, default=None)
    parser.add_argument("--watch", type=int, default=0, help="Обновлять каждые N секунд")
    args = parser.parse_args()

    db_path = sqlite_path()
    if not db_path.is_file():
        raise SystemExit(f"База не найдена: {db_path}")

    log_path = args.log or latest_log()
    while True:
        if args.watch:
            os.system("cls" if os.name == "nt" else "clear")
        print(render(collect(db_path), log_path))
        if not args.watch:
            break
        time.sleep(max(1, args.watch))


if __name__ == "__main__":
    main()
