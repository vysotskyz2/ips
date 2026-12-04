from __future__ import annotations

import pytest
from sqlalchemy import delete, select

from app.database import AsyncSessionLocal, init_db
from app.models.egr_record import EgrRecord
from app.services import egr_service


class FakeResponse:
    def __init__(self, status_code: int, payload=None):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload


def _address(city: str, street: str, house: str) -> list[dict]:
    return [
        {
            "cact": "+",
            "ngrn": 1,
            "dfrom": "2024-01-01T00:00:00.000+00:00",
            "vnp": city,
            "nsi00226": {"vntulk": "ул."},
            "vulitsa": street,
            "vdom": house,
            "vregion": "Минская область",
            "nsi00239": {"vntnpk": "г."},
        }
    ]


def _short(name: str, nksost: int, status: str) -> list[dict]:
    return [
        {
            "ngrn": 1,
            "vn": name,
            "vnaim": f"Полное {name}",
            "dfrom": "2024-01-01T00:00:00.000+00:00",
            "nsi00219": {"nksost": nksost, "vnsostk": status},
        }
    ]


@pytest.fixture(autouse=True)
async def prepare_database():
    await init_db()
    async with AsyncSessionLocal() as session:
        await session.execute(delete(EgrRecord))
        await session.commit()


@pytest.mark.asyncio
async def test_sync_egr_bulk_keeps_only_addresses_and_is_resumable(monkeypatch):
    routes = {
        "getRegNumByState/1": FakeResponse(200, [{"ngrn": 100}, {"ngrn": 101}]),
        "getRegNumByState/2": FakeResponse(200, [{"ngrn": 200}, {"ngrn": 201}]),
        "getAddressByRegNum/100": FakeResponse(200, _address("Минск", "Ленина", "1")),
        "getAddressByRegNum/101": FakeResponse(200, [{"vnp": "Минск"}]),
        "getAddressByRegNum/200": FakeResponse(200, _address("Гродно", "Советская", "2")),
        "getAddressByRegNum/201": FakeResponse(200, _address("Брест", "Гоголя", "3")),
        "getShortInfoByRegNum/100": FakeResponse(200, _short("ООО Актив", 1, "Действующий")),
        "getShortInfoByRegNum/200": FakeResponse(200, _short("ООО Исключён", 2, "Исключен из ЕГР")),
        "getShortInfoByRegNum/201": FakeResponse(200, []),
    }

    async def fake_get(_client, url, **_kwargs):
        key = url.rsplit("/api/v2/egr/", 1)[-1]
        return routes.get(key)

    monkeypatch.setattr(egr_service, "_egr_get", fake_get)

    async with AsyncSessionLocal() as session:
        stats = await egr_service.sync_egr_bulk(
            session, states=(1, 2), workers=2, with_ved=False
        )

    assert stats["added"] == 2
    assert stats["without_address"] == 2

    async with AsyncSessionLocal() as session:
        records = {
            record.unp: record
            for record in (await session.execute(select(EgrRecord))).scalars().all()
        }
    assert set(records) == {"100", "200"}
    assert records["100"].status_label == "Действующий"
    assert records["100"].norm_house
    assert records["200"].status_label == "Исключен из ЕГР"
    assert records["200"].norm_city

    async with AsyncSessionLocal() as session:
        second = await egr_service.sync_egr_bulk(
            session, states=(1, 2), workers=2, with_ved=False
        )
    assert second["added"] == 0
    assert second["skipped_existing"] == 2
