"""Read-only search and spatial lookup over the published country snapshot."""

from collections import Counter
from contextlib import contextmanager
import json
from pathlib import Path
import re
import sqlite3

from shapely.geometry import Point, shape

from app.config import settings
from app.schemas.building import BuildingDetail, SearchResultItem
from app.schemas.organization import OrganizationRead
from app.services.address_matcher import has_address_conflict
from app.services.fuzzy_search import normalize_query, score_text

FILTERS = ("region", "district", "city", "city_district")
SCHEMA = """
CREATE TABLE objects (
    id INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL,
    name TEXT NOT NULL, address TEXT NOT NULL, category TEXT NOT NULL,
    region TEXT NOT NULL, district TEXT NOT NULL, city TEXT NOT NULL,
    city_district TEXT NOT NULL, city_name TEXT NOT NULL,
    street TEXT NOT NULL, house TEXT NOT NULL, address_key TEXT NOT NULL,
    lat REAL, lon REAL, details TEXT NOT NULL, geometry TEXT,
    parent_ref TEXT, unp TEXT NOT NULL, search_text TEXT NOT NULL
);
CREATE VIRTUAL TABLE object_bounds USING rtree(id,min_lon,max_lon,min_lat,max_lat);
CREATE VIRTUAL TABLE terms USING fts5(search_text, tokenize='unicode61', content='');
CREATE VIRTUAL TABLE trigrams USING fts5(search_text, tokenize='trigram', content='');
"""
INDEXES = """
CREATE INDEX objects_unp ON objects (unp) WHERE unp <> '';
CREATE INDEX objects_address ON objects (address_key) WHERE address_key <> '';
CREATE INDEX objects_parent ON objects (parent_ref) WHERE parent_ref IS NOT NULL;
CREATE INDEX objects_geography ON objects (region, district, city, city_district);
CREATE INDEX objects_city ON objects (city);
CREATE TABLE geography AS
SELECT DISTINCT region,district,city,city_name,city_district FROM objects;
"""


@contextmanager
def _catalog():
    path = Path(settings.search_catalog_path).resolve()
    if not path.is_file():
        yield None
        return
    connection = sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)
    connection.row_factory = sqlite3.Row
    try:
        yield connection
    finally:
        connection.close()


def catalog_filters():
    with _catalog() as db:
        if db is None:
            return None
        return [dict(row) for row in db.execute("SELECT * FROM geography")]


def _where(filters, category):
    clauses, values = [], []
    for field in FILTERS:
        if value := filters.get(field):
            if field == "city" and "|" not in value:
                clauses.append("o.city_name = ?")
            else:
                clauses.append(f"o.{field} = ?")
            values.append(value)
    if category:
        clauses.append("o.category = ?")
        values.append(category)
    return "".join(f" AND {clause}" for clause in clauses), values


def search_catalog(query, filters, category, limit):
    with _catalog() as db:
        if db is None:
            return None
        normalized = normalize_query(query)
        conditions, values = _where(filters, category)
        columns = """
            o.id, o.ref, o.kind, o.name, o.address, o.category, o.city_name,
            o.region, o.district, o.city_district, o.lat, o.lon, o.unp, o.search_text
        """
        matches = {}
        words = re.findall(r"[^\W_]+", normalized)
        if normalized.isdecimal():
            for row in db.execute(
                f"SELECT {columns} FROM objects o WHERE o.unp <> '' AND o.unp = ?{conditions}",
                [normalized, *values],
            ):
                matches[row["id"]] = row

        if words:
            expressions = [("terms", " AND ".join(f'"{word}"*' for word in words))]
            grams = dict.fromkeys(word[i:i+3] for word in words for i in range(len(word) - 2))
            if len(normalized) >= 4 and grams:
                expressions.append(("trigrams", " OR ".join(f'"{gram}"' for gram in list(grams)[:48])))
            for index, expression in expressions:
                rows = db.execute(
                    f"""SELECT {columns} FROM {index} JOIN objects o ON o.id = {index}.rowid
                        WHERE {index} MATCH ?{conditions} ORDER BY {index}.rank LIMIT ?""",
                    [expression, *values, max(80, limit * 4)],
                )
                matches.update((row["id"], row) for row in rows)
        elif not normalized:
            rows = db.execute(
                f"SELECT {columns} FROM objects o WHERE o.name <> ''{conditions} LIMIT ?",
                [*values, limit],
            )
            matches.update((row["id"], row) for row in rows)

        ranked = []
        for row in matches.values():
            score = max(score_text(normalized, row[key]) for key in ("name", "address", "search_text"))
            if normalized and normalized == row["unp"]:
                score = 103
            elif normalized and normalized == normalize_query(row["name"]):
                score = 102
            elif normalized and normalized == normalize_query(row["address"]):
                score = 101
            if normalized and score < settings.search_min_score:
                continue
            ranked.append((score, row))
        ranked.sort(key=lambda hit: (-hit[0], hit[1]["name"], hit[1]["ref"]))
        return [
            SearchResultItem(
                result_type=row["kind"], id=row["id"], object_ref=row["ref"],
                title=row["name"] or row["address"],
                subtitle=" · ".join(dict.fromkeys(filter(None, (row["address"], row["city_district"] or row["district"], row["region"])))),
                category=row["category"], city=row["city_name"],
                lat=row["lat"], lon=row["lon"], score=min(100, round(score, 1)),
            )
            for score, row in ranked[:limit]
        ]


def _building_at(db, lon, lat):
    point = Point(lon, lat)
    candidates = db.execute(
        """SELECT o.* FROM object_bounds b JOIN objects o ON o.id=b.id
           WHERE b.min_lon<=? AND b.max_lon>=? AND b.min_lat<=? AND b.max_lat>=?
             AND o.kind='building'""",
        (lon, lon, lat, lat),
    )
    best, area = None, float("inf")
    for row in candidates:
        polygon = shape(json.loads(row["geometry"]))
        if polygon.area < area and polygon.covers(point):
            best, area = row, polygon.area
    return best


def _organization(row, building_id):
    tags = json.loads(row["details"])
    return OrganizationRead(
        id=row["id"], building_id=building_id, name=row["name"], category=row["category"],
        unp=row["unp"] or None, lat=row["lat"], lon=row["lon"],
        floor=tags.get("level") or tags.get("addr:floor"),
        room=tags.get("addr:unit") or tags.get("room"), opening_hours=tags.get("opening_hours"),
        phone=tags.get("contact:phone") or tags.get("phone"),
        website=tags.get("contact:website") or tags.get("website"),
        email=tags.get("contact:email") or tags.get("email"),
        description=tags.get("description"),
        metadata_json={"source": "ЕГР Минюста РБ" if row["ref"].startswith("egr:") else "OpenStreetMap РБ",
                       "status": tags.get("status"), "oked_code": tags.get("oked_code")},
    )


def _address_conflict(building, candidate):
    return has_address_conflict(
        building["city_name"], building["street"], building["house"],
        candidate["city_name"], candidate["street"], candidate["house"],
    )


def _detail(db, row):
    selected = row if row["kind"] == "organization" else None
    if selected and row["parent_ref"]:
        row = db.execute("SELECT * FROM objects WHERE ref=?", (row["parent_ref"],)).fetchone() or row
    if row["kind"] in {"address", "organization"} and row["lat"] is not None and not row["ref"].startswith("egr:"):
        building = _building_at(db, row["lon"], row["lat"])
        if building and not _address_conflict(building, row):
            row = building
    if row["kind"] == "address" and row["address_key"]:
        matches = db.execute(
            "SELECT * FROM objects WHERE address_key<>'' AND address_key=? AND kind='building' LIMIT 2",
            (row["address_key"],),
        ).fetchall()
        if len(matches) == 1:
            row = matches[0]
    tags = json.loads(row["details"])

    organizations = {}
    if row["kind"] == "building":
        for org in db.execute("SELECT * FROM objects WHERE parent_ref=? AND kind='organization'", (row["ref"],)):
            organizations[org["id"]] = _organization(org, row["id"])
        polygon = shape(json.loads(row["geometry"]))
        minx, miny, maxx, maxy = polygon.bounds
        for org in db.execute(
            """SELECT o.* FROM object_bounds b JOIN objects o ON o.id=b.id
               WHERE b.max_lon>=? AND b.min_lon<=? AND b.max_lat>=? AND b.min_lat<=?
                 AND o.kind='organization' AND o.parent_ref IS NULL AND o.ref NOT LIKE 'egr:%'""",
            (minx, maxx, miny, maxy),
        ):
            if polygon.covers(Point(org["lon"], org["lat"])) and not _address_conflict(row, org):
                nearest = _building_at(db, org["lon"], org["lat"])
                if nearest and nearest["id"] == row["id"]:
                    organizations[org["id"]] = _organization(org, row["id"])
    if selected:
        organizations[selected["id"]] = _organization(selected, row["id"])
    geometry = json.loads(row["geometry"]) if row["geometry"] else None
    source = "ЕГР Минюста РБ" if row["ref"].startswith("egr:") else "OpenStreetMap (ODbL)"
    levels = re.match(r"^\d+$", tags.get("building:levels", ""))
    year = re.match(r"^\d{4}", tags.get("start_date", ""))
    return BuildingDetail(
        id=row["id"], osm_id=int(row["ref"].split(":")[1]) if source.startswith("OpenStreetMap") else None,
        name=row["name"] or None, building_type=row["category"], address_region=row["region"] or None,
        address_district=row["city_district"] or row["district"] or None, address_city=row["city_name"],
        address_street=row["street"] or None, address_housenumber=row["house"] or None,
        full_address=row["address"] or "—", postal_code=tags.get("addr:postcode"),
        floors=int(levels[0]) if levels else 0, year_built=int(year[0]) if year else None,
        wall_material=tags.get("building:material"), area_sqm=tags.get("_area", 0.0),
        center_lat=row["lat"], center_lon=row["lon"], geometry=geometry,
        source=source, organizations_count=len(organizations),
        categories_summary=dict(Counter(org.category for org in organizations.values())),
        organizations=list(organizations.values()),
    )


def catalog_detail(ref):
    with _catalog() as db:
        if db is None:
            return None
        row = db.execute("SELECT * FROM objects WHERE ref=?", (ref,)).fetchone()
        return _detail(db, row) if row else None


def catalog_detail_at(lon, lat):
    with _catalog() as db:
        if db is None:
            return None
        row = _building_at(db, lon, lat)
        return _detail(db, row) if row else None
