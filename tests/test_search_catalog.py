
from httpx import ASGITransport, AsyncClient
import pytest

from app.config import settings
from app.main import app


@pytest.mark.asyncio
async def test_catalog_search_filters_and_opens_unimported_building(tmp_path, monkeypatch):
    pytest.importorskip("osmium")
    from scripts.build_search_catalog import build

    osm = tmp_path / "test.osm"
    osm.write_text(
        """<osm version="0.6">
          <node id="1" lat="53.9040" lon="27.5610" />
          <node id="2" lat="53.9040" lon="27.5612" />
          <node id="3" lat="53.9042" lon="27.5612" />
          <node id="4" lat="53.9042" lon="27.5610" />
          <node id="5" lat="53.9041" lon="27.5611">
            <tag k="name" v="Аптека Липа" /><tag k="amenity" v="pharmacy" />
          </node>
          <way id="73112">
            <nd ref="1" /><nd ref="2" /><nd ref="3" /><nd ref="4" /><nd ref="1" />
            <tag k="building" v="yes" /><tag k="name" v="Дом Липа" />
            <tag k="addr:city" v="Минск" /><tag k="addr:street" v="Тестовая" />
            <tag k="addr:housenumber" v="9" />
          </way>
        </osm>""",
        encoding="utf-8",
    )
    catalog = tmp_path / "catalog.sqlite3"
    build(osm, catalog, None)
    monkeypatch.setattr(settings, "search_catalog_path", str(catalog))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        geo = (await client.get("/api/v1/search/geography")).json()
        assert geo["ready"] is True
        minsk = next(row for row in geo["rows"] if row["city_name"] == "Минск")
        hits = (await client.get("/api/v1/search", params={"q": "аптека липа", "city": minsk["city"]})).json()
        assert hits[0]["object_ref"] == "node:5"
        assert hits[0]["building_id"] is None
        empty = await client.get("/api/v1/search", params={"q": "аптека липа", "region": "Брестская область"})
        assert empty.json() == []
        opened = await client.get("/api/v1/search/catalog/node:5")
        clicked = await client.get("/api/v1/search/catalog/by-coords", params={"lat": 53.9041, "lon": 27.5611})
        assert opened.status_code == clicked.status_code == 200
        assert opened.json() == clicked.json()
        assert opened.json()["osm_id"] == 73112
        assert opened.json()["organizations"][0]["name"] == "Аптека Липа"
