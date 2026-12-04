"""Build and atomically publish a search snapshot from a Geofabrik OSM extract."""

import argparse
import json
import math
from pathlib import Path
import sqlite3
import sys
import tempfile

import osmium
from shapely.geometry import Point, shape
from shapely.strtree import STRtree
from shapely.prepared import prep

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import settings
from app.services.address_matcher import canonicalize_city_name, normalize_city, normalize_housenumber, normalize_street
from app.services.cadastral_service import _classify_osm_poi, _extract_poi_name, _is_poi_element
from app.services.fuzzy_search import normalize_text
from app.services.geo_locator import DISTRICTS_PATH, REGION_DEFS, REGIONS_PATH
from app.services.search_catalog import INDEXES, SCHEMA


def address_key(city, street, house, corpus=None):
    if all((city, street, house)):
        parts = (normalize_city(city), normalize_street(street), normalize_housenumber(house, corpus))
        if all(parts):
            return "|".join(parts)
    return ""


def json_text(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


class Boundaries:
    def __init__(self):
        features = json.loads(DISTRICTS_PATH.read_text(encoding="utf-8"))["features"]
        for feature in json.loads(REGIONS_PATH.read_text(encoding="utf-8"))["features"]:
            region = REGION_DEFS.get(feature["properties"].get("shapeName"))
            if region:
                feature["properties"] = {"kind": "region", "region_ru": region[0]}
                features.append(feature)
        self.properties = [item["properties"] for item in features]
        geometries = [shape(item["geometry"]) for item in features]
        self.index = STRtree(geometries)
        self.prepared = [prep(geometry) for geometry in geometries]

    def locate(self, point):
        by_kind = {}
        for index in sorted(self.index.query(point)):
            props = self.properties[index]
            if props["kind"] not in by_kind and self.prepared[index].covers(point):
                by_kind[props["kind"]] = props
        city_district = by_kind.get("city_district", {})
        city = by_kind.get("city") or by_kind.get("city_fallback") or {}
        district = by_kind.get("district", {}) if not city else {}
        region = by_kind.get("region", {})
        city_name = city_district.get("city_ru") or city.get("city_ru") or city.get("name_ru", "")
        region_name = region.get("region_ru") or city_district.get("region_ru") or city.get("region_ru") or district.get("region_ru", "")
        if normalize_city(city_name) == "минск":
            region_name = "г. Минск"
        return region_name, district.get("name_ru", ""), city_name, city_district.get("name_ru", "")



class Writer(osmium.SimpleHandler):
    def __init__(self, db):
        super().__init__()
        self.db = db
        self.bounds = Boundaries()
        self.factory = osmium.geom.GeoJSONFactory()
        self.cities = []
        self.pending = []
        self.pending_bounds = {}
        self.count = 0

    def add(self, ref, kind, name, category, tags, point=None, geometry=None, parent=None, unp="", corpus=None):
        region, district, boundary_city, city_district = self.bounds.locate(point) if point is not None else ("", "", "", "")
        if point is None:
            region = tags.get("_region") or ""
            district = tags.get("_district") or ""
        city_name = canonicalize_city_name(
            boundary_city or tags.get("addr:city:ru") or tags.get("addr:city") or tags.get("addr:town")
            or tags.get("addr:village") or tags.get("addr:municipality") or tags.get("addr:place")
        )
        street = tags.get("addr:street:ru") or tags.get("addr:street") or tags.get("addr:place") or ""
        house = tags.get("addr:housenumber", "")
        address = ", ".join(filter(None, (city_name, street if street != city_name else "", house)))
        search_text = normalize_text(" ".join(dict.fromkeys(filter(None, (
            name, tags.get("name:ru"), tags.get("name:be"), tags.get("name"), tags.get("brand"),
            address, region, district, city_district, category, unp,
        )))))
        if not (name or street or house):
            search_text = ""
        key = address_key(city_name, street, house, corpus)
        self.pending.append((
            ref, kind, name, address, category, region, district, self.city_key(city_name, region, district),
            city_district, city_name, street, house, key, point.y if point is not None else None,
            point.x if point is not None else None, json_text(tags), json_text(geometry.__geo_interface__) if geometry is not None else None,
            parent, unp, search_text,
        ))
        if kind == "building" and geometry is not None:
            self.pending_bounds[ref] = geometry.bounds
        elif kind == "organization" and point is not None:
            self.pending_bounds[ref] = point.bounds
        if len(self.pending) >= 5000:
            self.flush()

    @staticmethod
    def city_key(name, region, district):
        return f"{region}|{district}|{normalize_city(name)}" if name else ""

    def flush(self):
        for row in self.pending:
            cursor = self.db.execute(
                """INSERT OR IGNORE INTO objects (
                ref,kind,name,address,category,region,district,city,city_district,city_name,street,house,
                address_key,lat,lon,details,geometry,parent_ref,unp,search_text
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""", row
            )
            if cursor.rowcount:
                self.count += 1
                if bounds := self.pending_bounds.get(row[0]):
                    minx, miny, maxx, maxy = bounds
                    self.db.execute("INSERT INTO object_bounds VALUES (?,?,?,?,?)",
                                    (cursor.lastrowid, minx, maxx, miny, maxy))
        self.db.commit()
        if self.count % 100000 < len(self.pending):
            print(f"Записано {self.count:,} объектов", flush=True)
        self.pending.clear()
        self.pending_bounds.clear()

    def node(self, node):
        if not len(node.tags) or not node.location.valid():
            return
        tags = dict(node.tags)
        has_poi = _is_poi_element(tags)
        has_address = tags.get("addr:housenumber") and (tags.get("addr:street") or tags.get("addr:place"))
        if not (has_poi or has_address):
            return
        point = Point(node.lon, node.lat)
        name = _extract_poi_name(tags) if has_poi else None
        if name:
            self.add(f"node:{node.id}", "organization", name, _classify_osm_poi(tags)[0], tags, point,
                     unp=tags.get("ref:unp") or tags.get("ref:vatin") or "")
        if has_address:
            self.add(f"node:{node.id}:address", "address", "", "Адрес", tags, point)

    def area(self, obj):
        tags = dict(obj.tags)
        building = tags.get("building")
        poi = _is_poi_element(tags)
        locality = tags.get("place") in {"city", "town", "village"}
        if not (building or poi or locality):
            return
        try:
            geometry = shape(json.loads(self.factory.create_multipolygon(obj)))
        except (RuntimeError, ValueError):
            return
        if geometry.is_empty:
            return
        ref = f"{'way' if obj.from_way() else 'relation'}:{obj.orig_id()}"
        point = geometry.representative_point()
        name = tags.get("name:ru") or tags.get("name") or tags.get("name:be") or ""
        if locality and name:
            self.cities.append((geometry, canonicalize_city_name(name)))
        if building and building != "no":
            tags["_area"] = round(geometry.area * 111132 * 111320 * math.cos(math.radians(geometry.centroid.y)), 1)
            self.add(ref, "building", name, building if building != "yes" else "building", tags, point, geometry)
        poi_name = _extract_poi_name(tags)
        if poi and poi_name:
            self.add(f"{ref}:poi", "organization", poi_name, _classify_osm_poi(tags)[0], tags, point, geometry,
                     parent=ref if building and building != "no" else None,
                     unp=tags.get("ref:unp") or tags.get("ref:vatin") or "")

    def fill_localities(self):
        if not self.cities:
            return
        geometries, names = zip(*self.cities)
        index = STRtree(geometries)
        max_id = self.db.execute("SELECT max(id) FROM objects").fetchone()[0] or 0
        for start in range(0, max_id + 1, 10000):
            updates = []
            for item in self.db.execute(
                """SELECT id,region,district,street,house,lon,lat,search_text FROM objects
                   WHERE id>? AND id<=? AND city='' AND lon IS NOT NULL AND search_text<>''""", (start, start + 10000)
            ):
                rowid, region, district, street, house, lon, lat, text = item
                matches = index.query(Point(lon, lat), predicate="covered_by")
                if len(matches):
                    city = names[min(matches, key=lambda match: geometries[match].area)]
                    updates.append((self.city_key(city, region, district), city,
                                    ", ".join(filter(None, (city, street, house))),
                                    address_key(city, street, house), f"{text} {normalize_text(city)}", rowid))
            self.db.executemany("UPDATE objects SET city=?,city_name=?,address=?,address_key=?,search_text=? WHERE id=?", updates)
        self.db.commit()

    def import_egr(self, source):
        if source is None or not source.is_file():
            return
        geography = {}
        for city_name, region, district in self.db.execute(
            "SELECT DISTINCT city_name,region,district FROM objects WHERE city<>'' AND region<>''"
        ):
            geography.setdefault(normalize_city(city_name), set()).add((region, district))
        with sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True) as db:
            db.row_factory = sqlite3.Row
            for row in db.execute("SELECT * FROM egr_records WHERE short_name IS NOT NULL AND trim(short_name)<>''"):
                raw = dict(row)
                key = "|".join((row["norm_city"], row["norm_street"], row["norm_house"]))
                building = self.db.execute(
                    """SELECT ref,lon,lat FROM objects WHERE address_key<>'' AND address_key=?
                       AND kind='building' LIMIT 2""", (key,)
                ).fetchall()
                point = Point(building[0][1:]) if len(building) == 1 else None
                places = geography.get(row["norm_city"], set())
                region, district = next(iter(places)) if len(places) == 1 else ("", "")
                tags = {"addr:city": row["city"] if "city" in raw else row["norm_city"],
                        "_region": region, "_district": district,
                        "addr:street": raw.get("street") or row["norm_street"],
                        "addr:housenumber": raw.get("housenumber") or row["norm_house"],
                        "status": row["status_label"], "oked_code": row["oked_code"],
                        "description": row["oked_name"], "phone": row["phone"], "website": row["website"],
                        "email": row["email"], "room": row["room"]}
                self.add(f"egr:{row['unp']}", "organization", row["short_name"], row["category"],
                         tags, point, parent=building[0][0] if point is not None else None, unp=row["unp"])
        self.flush()


def build(pbf, output, egr):
    output.parent.mkdir(parents=True, exist_ok=True)
    locations = output.parent / f".{output.name}.locations"
    for stale in output.parent.glob(f"{locations.name}*"):
        try:
            stale.unlink()
        except OSError:
            pass
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        tmp = Path(temp) / "catalog.sqlite3"
        db = sqlite3.connect(tmp)
        try:
            db.executescript("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF;" + SCHEMA)
            writer = Writer(db)
            writer.apply_file(str(pbf), idx=f"sparse_file_array,{locations}")
            writer.flush()
            if writer.count == 0:
                raise ValueError("Дамп не содержит объектов для поискового каталога")
            print(f"OSM: {writer.count:,} объектов", flush=True)
            writer.fill_localities()
            db.execute("CREATE INDEX objects_address ON objects (address_key) WHERE address_key <> ''")
            writer.import_egr(egr)
            db.execute("DROP INDEX objects_address")
            db.executescript(INDEXES)
            for index in ("terms", "trigrams"):
                db.execute(f"INSERT INTO {index}(rowid,search_text) SELECT id,search_text FROM objects WHERE search_text<>''")
            db.commit()
        finally:
            db.close()
        tmp.replace(output)
    try:
        locations.unlink()
    except OSError:
        pass
    print(f"Готово: {writer.count:,} объектов в {output}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pbf", type=Path, default=Path("data/belarus-latest.osm.pbf"))
    parser.add_argument("--output", type=Path, default=Path(settings.search_catalog_path))
    parser.add_argument("--egr", type=Path, default=Path("cadastral_rb.db"))
    args = parser.parse_args()
    build(args.pbf, args.output, args.egr)
