from __future__ import annotations

import argparse
import asyncio
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import settings
from app.database import AsyncSessionLocal, init_db
from app.services.egr_service import sync_egr_bulk


def parse_states(value: str) -> tuple[int, ...]:
    states: list[int] = []
    for part in value.split(","):
        part = part.strip()
        if not part:
            continue
        states.append(int(part))
    return tuple(dict.fromkeys(states)) or (1, 2)


async def main() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")  # type: ignore[attr-defined]
    except Exception:
        pass

    parser = argparse.ArgumentParser(
        description="Массовая загрузка субъектов ЕГР (egr.gov.by) с адресами"
    )
    parser.add_argument(
        "--states",
        default="1,2",
        help="Коды состояний через запятую: 1 — действующие, 2 — исключённые (по умолчанию 1,2)",
    )
    parser.add_argument("--workers", type=int, default=settings.egr_bulk_workers)
    parser.add_argument("--limit", type=int, default=None, help="Ограничить число субъектов (для проверки)")
    parser.add_argument(
        "--delay",
        type=float,
        default=settings.egr_bulk_delay,
        help="Пауза между HTTP-запросами в секундах",
    )
    parser.add_argument(
        "--ved",
        dest="ved",
        action="store_true",
        default=settings.egr_bulk_fetch_ved,
        help="Догружать ОКЭД (только для действующих)",
    )
    parser.add_argument("--no-ved", dest="ved", action="store_false", help="Не догружать ОКЭД")
    parser.add_argument(
        "--refresh",
        action="store_true",
        help="Перезаписывать уже существующие записи, а не пропускать их",
    )
    args = parser.parse_args()

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )
    logging.getLogger("httpx").setLevel(logging.WARNING)
    settings.egr_bulk_workers = args.workers
    settings.egr_bulk_delay = args.delay

    states = parse_states(args.states)
    await init_db()
    async with AsyncSessionLocal() as session:
        stats = await sync_egr_bulk(
            session,
            states=states,
            workers=args.workers,
            limit=args.limit,
            with_ved=args.ved,
            refresh=args.refresh,
        )

    print(
        "Синхронизация ЕГР завершена:\n"
        f"  - Состояния: {states}\n"
        f"  - Найдено уникальных субъектов: {stats['unique']}\n"
        f"  - Обработано: {stats['processed']}\n"
        f"  - Добавлено: {stats['added']}\n"
        f"  - Обновлено: {stats['updated']}\n"
        f"  - Пропущено (уже в БД): {stats['skipped_existing']}\n"
        f"  - Без полного адреса: {stats['without_address']}\n"
        f"  - Ошибок: {stats['errors']}"
    )


if __name__ == "__main__":
    asyncio.run(main())
