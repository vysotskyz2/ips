/* Клиентское приложение Кадастровой карты Республики Беларусь (MapLibre GL JS + MVT) */

const BELARUS_BOUNDS = [
    [22.8, 51.1], // Юго-Запад РБ
    [33.1, 56.3], // Северо-Восток РБ
];

const NEUTRAL_BUILDING_COLOR = "#a9a8a4";
const NO_BUILDINGS_FILTER = ["==", ["get", "id"], -1];
const BUILDING_FOOTPRINT_LAYERS = ["cadastral-buildings-footprint", "journal-buildings-footprint"];
const BUILDING_INTERACTIVE_LAYERS = [...BUILDING_FOOTPRINT_LAYERS, "cadastral-markers-circle"];
const AREA_BUILDING_COLORS = [
    "match", ["get", "building_type"],
    "retail", "#f59e0b",
    "office", "#0ea5e9",
    "commercial", "#06b6d4",
    "public", "#ec4899",
    "university", "#a855f7",
    "#3b82f6",
];

const BUILDING_TYPE_LABELS = {
    yes: "Здание",
    true: "Здание",
    building: "Здание",
    house: "Жилой дом",
    detached: "Отдельно стоящий жилой дом",
    residential: "Жилое здание",
    apartments: "Многоквартирный жилой дом",
    apartment: "Многоквартирный жилой дом",
    terrace: "Рядовой жилой дом",
    dormitory: "Общежитие",
    garage: "Гараж",
    garages: "Гаражи",
    carport: "Навес для автомобиля",
    parking: "Паркинг",
    parking_garage: "Многоуровневый паркинг",
    shed: "Сарай / хозяйственная постройка",
    hut: "Временное строение",
    greenhouse: "Теплица",
    barn: "Амбар / склад",
    farm: "Сельскохозяйственное строение",
    farm_auxiliary: "Вспомогательное сельхозстроение",
    stable: "Конюшня",
    sty: "Свинарник",
    cowshed: "Коровник",
    warehouse: "Склад",
    industrial: "Производственное здание",
    factory: "Заводское здание",
    manufacture: "Промышленное здание",
    commercial: "Коммерческое здание",
    retail: "Торговое здание",
    office: "Офисное здание",
    kiosk: "Киоск",
    supermarket: "Супермаркет",
    mall: "Торговый центр",
    hotel: "Гостиница",
    church: "Церковь",
    chapel: "Часовня",
    cathedral: "Собор",
    mosque: "Мечеть",
    synagogue: "Синагога",
    temple: "Храм",
    religious: "Религиозное здание",
    school: "Школа",
    university: "Университет",
    college: "Колледж",
    kindergarten: "Детский сад",
    hospital: "Больница",
    clinic: "Поликлиника",
    doctors: "Медицинское учреждение",
    gym: "Спортивный зал",
    sports_hall: "Спортивный зал",
    sports_centre: "Спортивный комплекс",
    stadium: "Стадион",
    swimming_pool: "Бассейн",
    government: "Государственное учреждение",
    public: "Общественное здание",
    civic: "Общественное здание",
    train_station: "Железнодорожный вокзал",
    transportation: "Транспортное здание",
    airport: "Аэровокзал",
    terminal: "Терминал",
    hangar: "Ангар",
    military: "Военное строение",
    bunker: "Бункер",
    ruins: "Руины",
    construction: "Строящееся здание",
    roof: "Навес / кровля",
    bridge: "Мост",
    tower: "Башня",
    water_tower: "Водонапорная башня",
    lighthouse: "Маяк",
    castle: "Замок",
    fort: "Крепость",
    museum: "Музей",
    library: "Библиотека",
    theatre: "Театр",
    cinema: "Кинотеатр",
    community_centre: "Общественный центр",
    fire_station: "Пожарная часть",
    police: "Полицейский участок",
    post_office: "Почтовое отделение",
    bank: "Банк",
    service: "Сервисное здание",
    utility: "Коммунальное строение",
    transformer_tower: "Трансформаторная подстанция",
    water_works: "Водонапорное сооружение",
    sewage_treatment_plant: "Очистные сооружения",
    silo: "Силос",
    storage_tank: "Резервуар",
    digester: "Биогазовый реактор",
    slaughterhouse: "Бойня",
    brewery: "Пивоварня",
    bakery: "Пекарня",
    data_center: "Дата-центр",
};

function formatBuildingType(value) {
    const key = String(value || "").trim();
    if (!key) return "Здание";
    return BUILDING_TYPE_LABELS[key] || "Здание";
}

function aggregateBuildingTypes(data) {
    const result = {};
    Object.entries(data || {}).forEach(([key, count]) => {
        const label = formatBuildingType(key);
        result[label] = (result[label] || 0) + Number(count || 0);
    });
    return result;
}

let map = null;
let currentBuilding = null;
let selectedCategoryFilter = "ALL";
let is3DEnabled = true;
let isDistrictsVisible = true;
let hoverPopup = null;
let districtPopup = null;
let journalEntries = [];
let activeJournalEntry = null;
let journalEntryRequestId = 0;
let buildingDetailZoom = 15;
let buildingFeatures = [];

let isAreaDrawing = false;
let areaDrawMode = null;
let areaRectStart = null;
let areaRectEnd = null;
let areaPolygonVertices = [];
let areaCursorPoint = null;
let areaPreviousPitch = 45;
let areaIgnoreClickUntil = 0;
let areaImportRequestId = 0;
let areaImportController = null;

document.addEventListener("DOMContentLoaded", async () => {
    initUIHandlers();
    initSearchGeography();
    if (typeof maplibregl !== "undefined") initMap();
});

function initMap() {
    map = new maplibregl.Map({
        container: "map",
        style: "https://tiles.openfreemap.org/styles/liberty",
        center: [27.5615, 53.9045], // Минск по умолчанию (или вся РБ)
        zoom: 12.2,
        pitch: 45,
        bearing: -10,
        maxBounds: BELARUS_BOUNDS,
        attributionControl: true,
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: "metric" }), "bottom-right");
    new ResizeObserver(() => map.resize()).observe(map.getContainer());

    hoverPopup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 12,
    });

    districtPopup = new maplibregl.Popup({
        closeButton: false,
        closeOnClick: false,
        offset: 10,
    });

    map.on("error", (event) => {
        console.error("Ошибка карты MapLibre:", event && event.error ? event.error : event);
    });

    // События выделения области не должны зависеть от загрузки GeoJSON-слоёв.
    registerAreaDrawingEvents();

    map.getCanvas().addEventListener("mouseleave", () => {
        if (districtPopup) districtPopup.remove();
    });

    map.on("mousemove", (e) => {
        const lat = e.lngLat.lat.toFixed(5);
        const lon = e.lngLat.lng.toFixed(5);
        document.getElementById("cursor-coords").textContent = `Ш: ${lat}°, Д: ${lon}° (WGS84)`;
    });

    map.on("zoom", () => {
        document.getElementById("map-zoom-indicator").textContent = `Масштаб: Z${map.getZoom().toFixed(1)}`;
    });

    map.on("load", async () => {
        await setupCadastralLayers();
    });
}

async function setupCadastralLayers() {
    const basemapBuildings = map.getStyle().layers.filter(
        (layer) => layer["source-layer"] === "building"
    );
    const basemapBuildingLayer = basemapBuildings[0]?.id;
    const detailZooms = basemapBuildings
        .filter((layer) => layer.type === "fill" || layer.type === "fill-extrusion")
        .map((layer) => layer.minzoom ?? 0);
    if (detailZooms.length) buildingDetailZoom = Math.min(...detailZooms);

    // Источник и слои для выделенной пользователем области (прямоугольник/полигон).
    // Добавляем их до любых сетевых запросов, чтобы рисование не зависело от GeoJSON.
    map.addSource("area-selection-source", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
    });

    map.addLayer({
        id: "area-selection-fill",
        type: "fill",
        source: "area-selection-source",
        paint: {
            "fill-color": "#22d3ee",
            "fill-opacity": 0.16,
        },
    }, basemapBuildingLayer);

    map.addLayer({
        id: "area-selection-outline",
        type: "line",
        source: "area-selection-source",
        paint: {
            "line-color": "#22d3ee",
            "line-width": 2.5,
            "line-dasharray": [1.5, 1],
        },
    });

    // GeoJSON-источники зданий и реальных границ районов РБ.
    // Ошибка загрузки одного слоя не должна ломать карту и выделение области.
    const emptyFeatureCollection = { type: "FeatureCollection", features: [] };
    const loadGeoJSON = async (url) => {
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            return await response.json();
        } catch (error) {
            console.error(`Не удалось загрузить GeoJSON ${url}:`, error);
            return emptyFeatureCollection;
        }
    };
    const [buildingsGeoJSON, districtsGeoJSON] = await Promise.all([
        loadGeoJSON("/api/v1/geojson/buildings"),
        loadGeoJSON("/api/v1/geojson/districts"),
    ]);
    buildingFeatures = buildingsGeoJSON.features;

    map.addSource("belarus-districts-geojson", {
        type: "geojson",
        data: districtsGeoJSON,
    });

    map.addSource("cadastral-buildings-geojson", {
        type: "geojson",
        data: buildingsGeoJSON,
    });

    map.addSource("selected-building-source", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
    });

    map.addSource("journal-building-markers", {
        type: "geojson",
        data: emptyFeatureCollection,
    });

    // Города областного подчинения — fallback там, где нет внутренних районов
    map.addLayer({
        id: "belarus-cities-fill",
        type: "fill",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "city_fallback"],
        paint: {
            "fill-color": "#64748b",
            "fill-opacity": 0.14,
            "fill-antialias": false,
        },
    }, basemapBuildingLayer);

    map.addLayer({
        id: "belarus-cities-outline",
        type: "line",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "city_fallback"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
            "line-color": "#64748b",
            "line-width": 1.4,
            "line-dasharray": [4, 3],
            "line-opacity": 0.8,
            "line-blur": 0,
        },
    });

    // Реальные границы районов областей (актуальные OSM admin_level=6)
    map.addLayer({
        id: "belarus-rayons-fill",
        type: "fill",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "district"],
        paint: {
            "fill-color": ["coalesce", ["get", "fill_color"], "#60a5fa"],
            "fill-opacity": 0.18,
            "fill-antialias": false,
        },
    }, basemapBuildingLayer);

    map.addLayer({
        id: "belarus-rayons-outline",
        type: "line",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "district"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
            "line-color": "#94a3b8",
            "line-width": ["interpolate", ["linear"], ["zoom"], 6, 1.2, 12, 2.2],
            "line-opacity": 0.9,
            "line-blur": 0,
        },
    });

    // Реальные границы районов внутри городов (OSM admin_level=9)
    map.addLayer({
        id: "belarus-city-districts-fill",
        type: "fill",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "city_district"],
        paint: {
            "fill-color": ["coalesce", ["get", "fill_color"], "#f59e0b"],
            "fill-opacity": 0.24,
            "fill-antialias": false,
        },
    }, basemapBuildingLayer);

    map.addLayer({
        id: "belarus-city-districts-outline",
        type: "line",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "city_district"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: {
            "line-color": "#f59e0b",
            "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1.8, 14, 3.0],
            "line-opacity": 0.95,
            "line-blur": 0,
        },
    });

    // Плоский 2D-слой контуров зданий для точного определения клика по основанию здания (без искажений 3D-экструзии)
    const buildingFootprint = {
        id: "cadastral-buildings-footprint",
        type: "fill",
        source: "cadastral-buildings-geojson",
        minzoom: buildingDetailZoom,
        paint: { "fill-opacity": 0 },
    };
    map.addLayer(buildingFootprint);
    map.addLayer({
        ...buildingFootprint,
        id: "journal-buildings-footprint",
        minzoom: 0,
        filter: NO_BUILDINGS_FILTER,
    });

    // Слой 3D/2D кадастровых зданий из нашей БД
    const buildingExtrusion = {
        id: "cadastral-buildings-3d",
        type: "fill-extrusion",
        source: "cadastral-buildings-geojson",
        minzoom: buildingDetailZoom,
        paint: {
            "fill-extrusion-color": NEUTRAL_BUILDING_COLOR,
            "fill-extrusion-height": [
                "*",
                ["coalesce", ["get", "floors"], 3],
                4.2,
            ],
            "fill-extrusion-base": 0,
            "fill-extrusion-opacity": 0.88,
        },
    };
    map.addLayer(buildingExtrusion);
    map.addLayer({
        ...buildingExtrusion,
        id: "journal-buildings-3d",
        minzoom: 0,
        filter: NO_BUILDINGS_FILTER,
        paint: { ...buildingExtrusion.paint, "fill-extrusion-color": AREA_BUILDING_COLORS },
    });

    // Контур выбранного пользователем здания
    map.addLayer({
        id: "selected-building-highlight",
        type: "line",
        source: "selected-building-source",
        minzoom: buildingDetailZoom,
        paint: {
            "line-color": "#404040",
            "line-width": 2.5,
        },
    });

    // На обзорном масштабе контур небольшого здания может быть меньше пикселя.
    // Точки сохраняют видимость каждого здания открытой области.
    map.addLayer({
        id: "cadastral-markers-circle",
        type: "circle",
        source: "journal-building-markers",
        maxzoom: buildingDetailZoom,
        paint: {
            "circle-radius": [
                "interpolate", ["linear"], ["zoom"],
                5, 2,
                12, 5,
            ],
            "circle-color": AREA_BUILDING_COLORS,
            "circle-stroke-width": 0.6,
            "circle-stroke-color": "#ffffff",
        },
    });

    map.addLayer({
        id: "cadastral-markers-count",
        type: "symbol",
        source: "journal-building-markers",
        minzoom: Math.max(0, Math.min(11, buildingDetailZoom - 1)),
        maxzoom: buildingDetailZoom,
        layout: {
            "text-field": ["to-string", ["get", "org_count"]],
            "text-size": 10,
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
        },
        paint: {
            "text-color": "#ffffff",
        },
    });
    updateJournalBuildingLayers();

    // Подписи районов — выше зданий и маркеров
    map.addLayer({
        id: "belarus-rayons-labels",
        type: "symbol",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "district"],
        minzoom: 7.2,
        layout: {
            "text-field": ["coalesce", ["get", "name_ru"], ["get", "shapeName"]],
            "text-size": ["interpolate", ["linear"], ["zoom"], 7, 9, 10, 12],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-allow-overlap": false,
            "text-padding": 6,
        },
        paint: {
            "text-color": "#e2e8f0",
            "text-halo-color": "#0f172a",
            "text-halo-width": 1.5,
            "text-opacity": 0.92,
        },
    });

    map.addLayer({
        id: "belarus-city-districts-labels",
        type: "symbol",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "city_district"],
        minzoom: 9.5,
        layout: {
            "text-field": ["get", "name_ru"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 9.5, 10, 13, 13],
            "text-font": ["Open Sans Bold", "Arial Unicode MS Bold"],
            "text-allow-overlap": false,
            "text-padding": 5,
        },
        paint: {
            "text-color": "#fdba74",
            "text-halo-color": "#0f172a",
            "text-halo-width": 1.8,
            "text-opacity": 0.95,
        },
    });

    map.addLayer({
        id: "belarus-cities-labels",
        type: "symbol",
        source: "belarus-districts-geojson",
        filter: ["==", ["get", "kind"], "city_fallback"],
        minzoom: 9.5,
        layout: {
            "text-field": ["get", "name_ru"],
            "text-size": ["interpolate", ["linear"], ["zoom"], 9.5, 10, 13, 12],
            "text-font": ["Open Sans Regular", "Arial Unicode MS Regular"],
            "text-allow-overlap": false,
            "text-padding": 6,
        },
        paint: {
            "text-color": "#cbd5e1",
            "text-halo-color": "#0f172a",
            "text-halo-width": 1.4,
            "text-opacity": 0.9,
        },
    });

    // Подсказка при наведении на район / город
    const districtFillLayers = [
        "belarus-city-districts-fill",
        "belarus-rayons-fill",
        "belarus-cities-fill",
    ].filter((layerId) => map.getLayer(layerId));

    map.on("mousemove", (e) => {
        if (isAreaDrawing) {
            districtPopup.remove();
            hoverPopup.remove();
            return;
        }
        if (!districtPopup) return;
        const buildingHit = map.queryRenderedFeatures(e.point, {
            layers: BUILDING_INTERACTIVE_LAYERS,
        });
        if (buildingHit.length > 0) {
            districtPopup.remove();
            return;
        }
        const districtHit = map.queryRenderedFeatures(e.point, {
            layers: districtFillLayers,
        });
        if (!districtHit.length) {
            districtPopup.remove();
            return;
        }
        const props = districtHit[0].properties || {};
        const title = props.name_ru || props.shapeName || "Район";
        let kindLabel = "Район области";
        if (props.kind === "city_district") {
            kindLabel = "Район города";
            if (props.city_ru) kindLabel += ` • ${props.city_ru}`;
        } else if (props.kind === "city" || props.kind === "city_fallback") {
            kindLabel = "Город областного подчинения";
        } else if (props.region_ru) {
            kindLabel += ` • ${props.region_ru}`;
        }
        districtPopup
            .setLngLat(e.lngLat)
            .setHTML(
                `<div>
                    <strong>${escapeHtml(title)}</strong><br/>
                    <span style="color:#cbd5e1; font-size:11px;">${escapeHtml(kindLabel)}</span>
                </div>`
            )
            .addTo(map);
    });

    // Наведение курсора на кадастровые здания
    BUILDING_INTERACTIVE_LAYERS.forEach((layerId) => {
        map.on("mouseenter", layerId, (e) => {
            if (isAreaDrawing) return;
            map.getCanvas().style.cursor = "pointer";
            if (e.features && e.features.length > 0) {
                const props = e.features[0].properties;
                const title = props.name || props.label || "Капитальное строение";
                const addr = props.full_address || [props.address_street, props.address_housenumber].filter(Boolean).join(", ");
                const orgCount = props.org_count ?? 0;
                hoverPopup
                    .setLngLat(e.lngLat)
                    .setHTML(
                        `<div>
                            <strong>${escapeHtml(title)}</strong><br/>
                            ${addr ? `<span style="color:#cbd5e1">${escapeHtml(addr)}</span><br/>` : ""}
                            <span style="color:#34d399">Организаций внутри: <b>${orgCount}</b> (нажмите для просмотра)</span>
                        </div>`
                    )
                    .addTo(map);
            }
        });

        map.on("mouseleave", layerId, () => {
            if (isAreaDrawing) return;
            map.getCanvas().style.cursor = "";
            hoverPopup.remove();
        });
    });

    // Универсальный клик по карте:
    // 1) Сначала проверяем точное попадание клика в 2D-основание зарегистрированного здания
    // 2) На обзорном масштабе доступны маркеры открытой области
    // 3) Если кликнули по ЛЮБОМУ другому зданию на карте Беларуси — инспектируем его точно по координатам клика!
    map.on("click", async (e) => {
        if (isAreaDrawing || Date.now() < areaIgnoreClickUntil) return;
        const clickLon = e.lngLat.lng;
        const clickLat = e.lngLat.lat;
        const detailedZoom = map.getZoom() >= buildingDetailZoom;
        if (detailedZoom && catalogSearch.ready) {
            const detail = await fetchCatalogDetail(`by-coords?lat=${clickLat}&lon=${clickLon}`);
            if (detail) {
                renderBuildingDrawer(detail, false);
                return;
            }
        }

        const hitFootprints = map.queryRenderedFeatures(e.point, {
            layers: BUILDING_FOOTPRINT_LAYERS,
        });

        // Ищем здание, внутри полигона которого реально находится точка клика (clickLon, clickLat)
        const exactFootprint = hitFootprints.find(
            (f) => f.geometry && isPointInsideGeoJSON(clickLon, clickLat, f.geometry)
        ) || hitFootprints[0];

        if (exactFootprint && exactFootprint.properties && exactFootprint.properties.id) {
            await selectBuildingById(exactFootprint.properties.id, false);
            return;
        }

        if (!detailedZoom) {
            const hitMarkers = map.queryRenderedFeatures(e.point, {
                layers: ["cadastral-markers-circle"],
            });
            if (hitMarkers.length > 0 && hitMarkers[0].properties.id) {
                await selectBuildingById(hitMarkers[0].properties.id, true);
            }
            return;
        }

        // Проверяем векторный слой зданий базовой карты (OpenFreeMap) СТРОГО по вхождению точки клика в полигон здания.
        // Клик по пустому месту, дороге, парку или воде игнорируется и не создает никаких объектов!
        const allRendered = map.queryRenderedFeatures(e.point);
        const osmBuildingFeature = allRendered.find((f) => {
            if (!f.geometry || (f.geometry.type !== "Polygon" && f.geometry.type !== "MultiPolygon")) {
                return false;
            }
            const srcLayer = (f.sourceLayer || "").toLowerCase();
            const lid = (f.layer?.id || "").toLowerCase();
            const isBuildingLayer =
                srcLayer.includes("building") ||
                lid.includes("building") ||
                (f.properties && f.properties.building);
            if (!isBuildingLayer) return false;
            return isPointInsideGeoJSON(clickLon, clickLat, f.geometry);
        });

        if (osmBuildingFeature) {
            const props = osmBuildingFeature.properties || {};
            await inspectBuildingAtCoords(clickLat, clickLon, props, osmBuildingFeature.geometry);
        }
    });
}

function isPointInRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const xi = ring[i][0], yi = ring[i][1];
        const xj = ring[j][0], yj = ring[j][1];
        const intersect =
            yi > lat !== yj > lat &&
            lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

function isPointInsideGeoJSON(lon, lat, geometry) {
    if (!geometry || !geometry.coordinates) return false;
    if (geometry.type === "Polygon") {
        return geometry.coordinates[0] && isPointInRing(lon, lat, geometry.coordinates[0]);
    }
    if (geometry.type === "MultiPolygon") {
        return geometry.coordinates.some((poly) => poly[0] && isPointInRing(lon, lat, poly[0]));
    }
    return false;
}

function setAreaSelectionGeometry(geometry) {
    if (!map || !map.getSource("area-selection-source")) return;
    map.getSource("area-selection-source").setData(
        geometry
            ? {
                  type: "FeatureCollection",
                  features: [{ type: "Feature", geometry, properties: {} }],
              }
            : { type: "FeatureCollection", features: [] }
    );
}

function rectangleAreaGeometry(start, end) {
    const [x1, y1] = start;
    const [x2, y2] = end;
    return {
        type: "Polygon",
        coordinates: [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]],
    };
}

function buildAreaPreviewGeometry() {
    if (areaDrawMode === "rectangle" && areaRectStart && areaRectEnd) {
        return rectangleAreaGeometry(areaRectStart, areaRectEnd);
    }
    if (areaDrawMode === "polygon") {
        const points = areaPolygonVertices.slice();
        if (areaCursorPoint) points.push(areaCursorPoint);
        if (points.length < 2) return null;
        if (points.length < 3) {
            return { type: "LineString", coordinates: points };
        }
        const ring = points.map((p) => [p[0], p[1]]);
        const first = ring[0];
        const last = ring[ring.length - 1];
        if (first[0] !== last[0] || first[1] !== last[1]) {
            ring.push([first[0], first[1]]);
        }
        return { type: "Polygon", coordinates: [ring] };
    }
    return null;
}

function updateAreaPreview() {
    setAreaSelectionGeometry(buildAreaPreviewGeometry());
}

function sanitizeAreaRing(points) {
    const epsilon = 1e-9;
    const cleaned = [];
    for (const point of points || []) {
        const lon = Number(point[0]);
        const lat = Number(point[1]);
        if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue;
        const prev = cleaned[cleaned.length - 1];
        if (prev && Math.abs(prev[0] - lon) < epsilon && Math.abs(prev[1] - lat) < epsilon) {
            continue;
        }
        cleaned.push([lon, lat]);
    }
    if (cleaned.length > 1) {
        const first = cleaned[0];
        const last = cleaned[cleaned.length - 1];
        if (Math.abs(first[0] - last[0]) < epsilon && Math.abs(first[1] - last[1]) < epsilon) {
            cleaned.pop();
        }
    }
    return cleaned;
}

function orientation(a, b, c) {
    const value = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (Math.abs(value) < 1e-12) return 0;
    return value > 0 ? 1 : 2;
}

function pointOnSegment(a, b, c) {
    return (
        b[0] <= Math.max(a[0], c[0]) + 1e-12 &&
        b[0] >= Math.min(a[0], c[0]) - 1e-12 &&
        b[1] <= Math.max(a[1], c[1]) + 1e-12 &&
        b[1] >= Math.min(a[1], c[1]) - 1e-12
    );
}

function segmentsIntersect(p1, q1, p2, q2) {
    const o1 = orientation(p1, q1, p2);
    const o2 = orientation(p1, q1, q2);
    const o3 = orientation(p2, q2, p1);
    const o4 = orientation(p2, q2, q1);
    if (o1 !== o2 && o3 !== o4) return true;
    if (o1 === 0 && pointOnSegment(p1, p2, q1)) return true;
    if (o2 === 0 && pointOnSegment(p1, q2, q1)) return true;
    if (o3 === 0 && pointOnSegment(p2, p1, q2)) return true;
    if (o4 === 0 && pointOnSegment(p2, q1, q2)) return true;
    return false;
}

function ringSelfIntersects(ring) {
    const count = ring.length;
    if (count < 4) return false;
    for (let i = 0; i < count; i += 1) {
        const a = ring[i];
        const b = ring[(i + 1) % count];
        for (let j = i + 1; j < count; j += 1) {
            if (j === i || j === (i + 1) % count || (j + 1) % count === i) continue;
            const c = ring[j];
            const d = ring[(j + 1) % count];
            if (segmentsIntersect(a, b, c, d)) return true;
        }
    }
    return false;
}

function ringArea(ring) {
    let area = 0;
    for (let index = 0; index < ring.length; index += 1) {
        const current = ring[index];
        const next = ring[(index + 1) % ring.length];
        area += current[0] * next[1] - next[0] * current[1];
    }
    return Math.abs(area) / 2;
}

function polygonValidationMessage(vertices) {
    const ring = sanitizeAreaRing(vertices);
    if (ring.length < 3) {
        return "Для полигона нужно минимум 3 вершины.";
    }
    if (ringSelfIntersects(ring)) {
        return "Полигон самопересекается. Уберите пересечение линий и попробуйте снова.";
    }
    if (ringArea(ring) < 1e-12) {
        return "Площадь полигона слишком мала. Добавьте вершины, чтобы получилась область.";
    }
    return null;
}

function rectangleIntersectsBelarus(start, end) {
    const [[minLon, minLat], [maxLon, maxLat]] = BELARUS_BOUNDS;
    const west = Math.min(start[0], end[0]);
    const east = Math.max(start[0], end[0]);
    const south = Math.min(start[1], end[1]);
    const north = Math.max(start[1], end[1]);
    return east >= minLon && west <= maxLon && north >= minLat && south <= maxLat;
}

function abortAreaImport() {
    if (areaImportController) {
        areaImportController.abort();
        areaImportController = null;
    }
}

function setAreaModeActive(mode) {
    document.querySelectorAll("[data-area-mode]").forEach((btn) => {
        const active = btn.dataset.areaMode === mode;
        btn.classList.toggle("active", active);
        btn.setAttribute("aria-pressed", String(active));
    });
}

function setAreaModeButtonsDisabled(disabled) {
    document.querySelectorAll("[data-area-mode]").forEach((btn) => {
        btn.disabled = disabled;
    });
}

function showAreaHint(text) {    const hint = document.getElementById("area-draw-hint");
    if (!hint) return;
    hint.textContent = text;
    hint.classList.remove("hidden");
}

function hideAreaHint() {
    const hint = document.getElementById("area-draw-hint");
    if (hint) hint.classList.add("hidden");
}

function restoreAreaMapInteractions() {
    if (!map) return;
    map.dragPan.enable();
    map.boxZoom.enable();
    map.doubleClickZoom.enable();
    map.getCanvas().style.cursor = "";
}

function startAreaDrawing(mode) {
    if (!map || isAreaDrawing) return;
    clearJournalArea();
    areaImportRequestId += 1;
    abortAreaImport();
    isAreaDrawing = true;
    areaDrawMode = mode;
    areaPreviousPitch = map.getPitch();
    areaRectStart = null;
    areaRectEnd = null;
    areaPolygonVertices = [];
    areaCursorPoint = null;
    areaIgnoreClickUntil = 0;

    map.dragPan.disable();
    map.boxZoom.disable();
    map.doubleClickZoom.disable();
    map.easeTo({ pitch: 0, duration: 300 });
    map.getCanvas().style.cursor = "crosshair";

    setAreaSelectionGeometry(null);
    document.getElementById("building-drawer").classList.add("hidden");
    document.getElementById("area-stats-panel").classList.add("hidden");
    document.getElementById("cancel-area-btn").classList.remove("hidden");
    setAreaModeActive(mode);
    showAreaHint(
        mode === "rectangle"
            ? "Протяните мышью прямоугольник на карте. Esc — отмена."
            : "Кликайте по вершинам полигона. Двойной клик или Enter — завершить, Esc — отмена."
    );
}

function cancelAreaDrawing() {
    clearJournalArea();
    areaImportRequestId += 1;
    abortAreaImport();
    const wasDrawing = isAreaDrawing;
    isAreaDrawing = false;
    areaDrawMode = null;
    areaRectStart = null;
    areaRectEnd = null;
    areaPolygonVertices = [];
    areaCursorPoint = null;
    restoreAreaMapInteractions();
    if (wasDrawing && map) map.easeTo({ pitch: areaPreviousPitch, duration: 300 });
    setAreaSelectionGeometry(null);
    hideAreaHint();
    document.getElementById("cancel-area-btn").classList.add("hidden");
    setAreaModeActive(null);
}

function finishAreaDrawing(geometry) {
    if (!geometry) {
        cancelAreaDrawing();
        return;
    }
    isAreaDrawing = false;
    areaDrawMode = null;
    areaRectStart = null;
    areaRectEnd = null;
    areaPolygonVertices = [];
    areaCursorPoint = null;
    areaIgnoreClickUntil = Date.now() + 450;
    restoreAreaMapInteractions();
    if (map) map.easeTo({ pitch: areaPreviousPitch, duration: 300 });
    setAreaSelectionGeometry(geometry);
    hideAreaHint();
    document.getElementById("cancel-area-btn").classList.add("hidden");
    setAreaModeActive(null);
    runAreaImport(geometry);
}

function finishPolygonDrawing() {
    const vertices = sanitizeAreaRing(areaPolygonVertices);
    const validationMessage = polygonValidationMessage(vertices);
    if (validationMessage) {
        showAreaHint(`${validationMessage} Продолжайте кликать по карте.`);
        return;
    }
    const ring = vertices.map((p) => [p[0], p[1]]);
    ring.push([vertices[0][0], vertices[0][1]]);
    finishAreaDrawing({ type: "Polygon", coordinates: [ring] });
}

function registerAreaDrawingEvents() {
    if (!map) return;

    map.on("mousedown", (e) => {
        if (!isAreaDrawing || areaDrawMode !== "rectangle") return;
        areaRectStart = [e.lngLat.lng, e.lngLat.lat];
        areaRectEnd = [e.lngLat.lng, e.lngLat.lat];
        updateAreaPreview();
    });

    map.on("mousemove", (e) => {
        if (!isAreaDrawing) return;
        if (areaDrawMode === "rectangle" && areaRectStart) {
            areaRectEnd = [e.lngLat.lng, e.lngLat.lat];
            updateAreaPreview();
        } else if (areaDrawMode === "polygon" && areaPolygonVertices.length) {
            areaCursorPoint = [e.lngLat.lng, e.lngLat.lat];
            updateAreaPreview();
        }
    });

    map.on("mouseup", (e) => {
        if (!isAreaDrawing || areaDrawMode !== "rectangle" || !areaRectStart) return;
        areaRectEnd = [e.lngLat.lng, e.lngLat.lat];
        const width = Math.abs(areaRectEnd[0] - areaRectStart[0]);
        const height = Math.abs(areaRectEnd[1] - areaRectStart[1]);
        if (width < 1e-5 || height < 1e-5) {
            showAreaHint("Слишком маленькая область. Протяните прямоугольник большего размера.");
            areaRectStart = null;
            areaRectEnd = null;
            return;
        }
        if (!rectangleIntersectsBelarus(areaRectStart, areaRectEnd)) {
            showAreaHint("Область вне территории Беларуси. Выделите область в пределах карты РБ.");
            areaRectStart = null;
            areaRectEnd = null;
            return;
        }
        finishAreaDrawing(rectangleAreaGeometry(areaRectStart, areaRectEnd));
    });

    map.on("click", (e) => {
        if (!isAreaDrawing || areaDrawMode !== "polygon") return;
        areaPolygonVertices.push([e.lngLat.lng, e.lngLat.lat]);
        areaCursorPoint = null;
        updateAreaPreview();
    });

    map.on("dblclick", (e) => {
        if (!isAreaDrawing || areaDrawMode !== "polygon") return;
        if (e.preventDefault) e.preventDefault();
        finishPolygonDrawing();
    });

    document.addEventListener("keydown", (e) => {
        if (!isAreaDrawing) return;
        if (e.key === "Enter" && areaDrawMode === "polygon") {
            e.preventDefault();
            finishPolygonDrawing();
        } else if (e.key === "Escape") {
            e.preventDefault();
            cancelAreaDrawing();
        }
    });
}

async function runAreaImport(geometry) {
    const panel = document.getElementById("area-stats-panel");
    const sub = document.getElementById("area-stats-sub");
    const body = document.getElementById("area-stats-body");
    const requestId = ++areaImportRequestId;

    abortAreaImport();
    const controller = new AbortController();
    areaImportController = controller;

    document.getElementById("building-drawer").classList.add("hidden");
    document.getElementById("journal-panel").classList.remove("journal-in-front");
    panel.classList.remove("hidden");
    sub.textContent = "Импорт объектов и расчёт статистики...";
    body.innerHTML = '<div class="area-stats-loading">Загрузка данных OpenStreetMap и ЕГР РБ...</div>';
    setAreaModeButtonsDisabled(true);

    try {
        const resp = await fetch("/api/v1/areas/import-and-stats", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ geometry }),
            signal: controller.signal,
        });
        if (requestId !== areaImportRequestId) return;
        if (!resp.ok) {
            const rawBody = await resp.text();
            let message = rawBody.trim() || resp.statusText || "Не удалось выполнить импорт области";
            try {
                const errorPayload = JSON.parse(rawBody);
                if (errorPayload && errorPayload.detail) {
                    message =
                        typeof errorPayload.detail === "string"
                            ? errorPayload.detail
                            : JSON.stringify(errorPayload.detail);
                }
            } catch (err) {
                console.debug("Ответ с ошибкой не является JSON:", err);
            }
            if (requestId !== areaImportRequestId) return;
            renderAreaError(`HTTP ${resp.status}: ${message}`);
            return;
        }
        const stats = await resp.json();
        if (requestId !== areaImportRequestId) return;
        renderAreaStats(stats);
        await refreshGeoJSONSources();
        await loadJournalEntries();
    } catch (err) {
        if (err && err.name === "AbortError") return;
        console.error("Ошибка импорта выделенной области:", err);
        if (requestId === areaImportRequestId) {
            renderAreaError(
                "Сетевая ошибка при импорте области. Проверьте соединение и повторите попытку."
            );
        }
    } finally {
        if (areaImportController === controller) areaImportController = null;
        setAreaModeButtonsDisabled(false);
    }
}

function renderAreaError(message) {
    document.getElementById("journal-panel").classList.remove("journal-in-front");
    document.getElementById("area-stats-panel").classList.remove("hidden");
    document.getElementById("area-stats-sub").textContent = "Ошибка импорта";
    document.getElementById("area-stats-body").innerHTML =
        `<div class="area-warning">${escapeHtml(message)}</div>`;
}

function formatNumber(value) {
    return Number(value || 0).toLocaleString("ru-RU");
}

function formatAreaKm2(value) {
    return Number(value || 0).toLocaleString("ru-RU", { maximumFractionDigits: 3 });
}

function renderAreaDict(title, data) {
    const entries = Object.entries(data || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
    const content = entries.length
        ? `<div class="area-list">${entries
              .map(
                  ([key, value]) =>
                      `<div class="area-list-row"><span>${escapeHtml(key)}</span><strong>${formatNumber(
                          value
                      )}</strong></div>`
              )
              .join("")}</div>`
        : '<div class="area-empty">Нет данных</div>';
    return `<section class="area-section"><h3>${escapeHtml(title)}</h3>${content}</section>`;
}

function renderAreaKv(rows) {
    return rows
        .map(
            ([label, value]) =>
                `<div class="area-kv"><span>${escapeHtml(label)}</span><strong>${escapeHtml(
                    String(value)
                )}</strong></div>`
        )
        .join("");
}

function renderAreaStats(stats, savedAt = null) {
    const counters = stats.import_stats || {};
    const scopeLabel = stats.data_scope === "full" ? "полные данные" : "частичные данные";
    const savedLabel = savedAt || stats.journal_created_at;
    const subParts = [
        `${formatAreaKm2(stats.area_km2)} км²`,
        scopeLabel,
    ];
    if (savedLabel) subParts.push(`сохранено ${formatDateTime(savedLabel)}`);
    document.getElementById("area-stats-sub").textContent = subParts.join(" • ");

    const warnings = (stats.warnings || [])
        .map((warning) => `<div class="area-warning">${escapeHtml(warning)}</div>`)
        .join("");
    const typesByRussianLabel = aggregateBuildingTypes(stats.buildings_by_type);

    const body = document.getElementById("area-stats-body");
    body.innerHTML = `
        <div class="area-stat-grid">
            <div class="area-stat-card"><span>Площадь области</span><strong>${formatAreaKm2(
                stats.area_km2
            )} км²</strong></div>
            <div class="area-stat-card"><span>Зданий в БД</span><strong>${formatNumber(
                stats.buildings_total
            )}</strong></div>
            <div class="area-stat-card"><span>Организаций</span><strong>${formatNumber(
                stats.organizations_total
            )}</strong></div>
            <div class="area-stat-card"><span>ЕГР: действующие</span><strong>${formatNumber(
                stats.egr_active
            )}</strong></div>
        </div>
        ${warnings ? `<div class="area-warning-list">${warnings}</div>` : ""}
        <section class="area-section">
            <h3>Импорт из OpenStreetMap</h3>
            ${renderAreaKv([
                ["Добавлено зданий", formatNumber(counters.buildings_added)],
                ["Обновлено зданий", formatNumber(counters.buildings_updated)],
                ["Добавлено организаций", formatNumber(counters.organizations_added)],
                ["Запрошено тайлов OSM", formatNumber(counters.tiles_requested)],
                ["Успешно загружено тайлов", formatNumber(counters.tiles_ok)],
                ["Ошибок загрузки тайлов", formatNumber(counters.tiles_failed)],
            ])}
        </section>
        <section class="area-section">
            <h3>Здания</h3>
            ${renderAreaKv([
                ["Всего зданий", formatNumber(stats.buildings_total)],
                ["С организациями", formatNumber(stats.buildings_with_organizations)],
                ["Без организаций", formatNumber(stats.buildings_without_organizations)],
            ])}
            <div class="area-list-title">Типы зданий</div>
            <div class="area-list">
                ${Object.entries(typesByRussianLabel)
                    .sort((a, b) => Number(b[1]) - Number(a[1]))
                    .map(
                        ([key, value]) =>
                            `<div class="area-list-row"><span>${escapeHtml(
                                key
                            )}</span><strong>${formatNumber(value)}</strong></div>`
                    )
                    .join("")}
            </div>
        </section>
        <section class="area-section">
            <h3>Организации по источникам</h3>
            ${renderAreaKv([
                ["Всего организаций", formatNumber(stats.organizations_total)],
                ["OpenStreetMap", formatNumber(stats.organizations_osm)],
                ["ЕГР РБ", formatNumber(stats.organizations_egr)],
                ["Прочие источники", formatNumber(stats.organizations_other)],
            ])}
        </section>
        ${renderAreaDict("Организации по категориям", stats.organizations_by_category)}
        <section class="area-section">
            <h3>Статусы ЕГР РБ</h3>
            ${renderAreaKv([
                ["Действующие", formatNumber(stats.egr_active)],
                ["Исключённые", formatNumber(stats.egr_excluded)],
                ["Прочие статусы", formatNumber(stats.egr_other)],
            ])}
        </section>
        ${renderAreaDict("Здания по городам", stats.buildings_by_city)}
        ${renderAreaDict("Здания по районам", stats.buildings_by_district)}
    `;
}

async function selectBuildingById(buildingId, flyToBuilding = true) {
    try {
        const resp = await fetch(`/api/v1/buildings/${buildingId}`);
        if (!resp.ok) return;
        const building = await resp.json();
        renderBuildingDrawer(building, flyToBuilding);
    } catch (err) {
        console.error("Ошибка загрузки здания:", err);
    }
}

async function inspectBuildingAtCoords(lat, lon, props = {}, geometry = null) {
    try {
        const payload = {
            lat,
            lon,
            name: props.name || props["name:ru"] || null,
            street: props["addr:street"] || props.street || null,
            housenumber: props["addr:housenumber"] || props.housenumber || null,
            city: props["addr:city"] || props.city || null,
            building_type: props.building || props.class || null,
            osm_id: null,
            geometry: geometry,
        };

        const resp = await fetch("/api/v1/buildings/inspect", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!resp.ok) return;
        const building = await resp.json();
        renderBuildingDrawer(building, false);
        await refreshGeoJSONSources();
    } catch (err) {
        console.error("Ошибка инспекции здания на карте:", err);
    }
}

async function refreshGeoJSONSources() {
    if (!map) return;
    try {
        const buildingsGeoJSON = await fetch("/api/v1/geojson/buildings").then((r) => r.json());
        const bSrc = map.getSource("cadastral-buildings-geojson");
        if (bSrc && Array.isArray(buildingsGeoJSON.features)) {
            buildingFeatures = buildingsGeoJSON.features;
            bSrc.setData(buildingsGeoJSON);
            if (activeJournalEntry) updateJournalBuildingLayers();
        }
    } catch (e) {
        console.debug("Обновление слоев пропущено:", e);
    }
}

function renderBuildingDrawer(building, shouldFly = true) {
    clearJournalArea();
    currentBuilding = building;
    selectedCategoryFilter = "ALL";
    document.getElementById("inner-org-search").value = "";

    const areaPanel = document.getElementById("area-stats-panel");
    if (areaPanel) areaPanel.classList.add("hidden");

    const drawer = document.getElementById("building-drawer");
    document.getElementById("journal-panel").classList.remove("journal-in-front");
    drawer.classList.remove("hidden");

    // Подсветка выбранного полигона здания на карте
    if (map && map.getSource("selected-building-source")) {
        map.getSource("selected-building-source").setData({
            type: "FeatureCollection",
            features: building.geometry ? [
                {
                    type: "Feature",
                    geometry: building.geometry,
                    properties: { id: building.id },
                },
            ] : [],
        });
    }

    if (shouldFly && map && building.center_lon != null && building.center_lat != null) {
        map.flyTo({
            center: [building.center_lon, building.center_lat],
            zoom: Math.max(map.getZoom(), 16.2),
            pitch: is3DEnabled ? 50 : 0,
            duration: 1100,
        });
    }

    document.getElementById("b-type-badge").textContent = formatBuildingType(
        building.building_type
    );
    document.getElementById("b-city-badge").textContent = formatCityLabel(building.address_city);
    document.getElementById("b-title").textContent = building.name || building.full_address;
    document.getElementById("b-address").textContent = building.full_address;

    document.getElementById("b-metric-orgs").textContent = String(building.organizations_count);
    document.getElementById("b-metric-floors").textContent =
        building.floors > 0 ? `${building.floors} эт.` : "—";
    document.getElementById("b-metric-area").textContent = `${building.area_sqm.toLocaleString("ru-RU")} м²`;
    document.getElementById("tab-org-count").textContent = String(building.organizations_count);

    renderCategoryChips(building);
    renderOrganizationsList();
    renderObjectPassport(building);
}

function renderCategoryChips(building) {
    const container = document.getElementById("org-category-chips");
    container.innerHTML = "";

    const allChip = document.createElement("button");
    allChip.className = `cat-chip ${selectedCategoryFilter === "ALL" ? "active" : ""}`;
    allChip.textContent = `Все (${building.organizations_count})`;
    allChip.onclick = () => {
        selectedCategoryFilter = "ALL";
        renderCategoryChips(building);
        renderOrganizationsList();
    };
    container.appendChild(allChip);

    Object.entries(building.categories_summary || {}).forEach(([cat, count]) => {
        const btn = document.createElement("button");
        btn.className = `cat-chip ${selectedCategoryFilter === cat ? "active" : ""}`;
        btn.textContent = `${cat} (${count})`;
        btn.onclick = () => {
            selectedCategoryFilter = cat;
            renderCategoryChips(building);
            renderOrganizationsList();
        };
        container.appendChild(btn);
    });
}

function renderOrganizationsList() {
    const listEl = document.getElementById("organizations-list");
    listEl.innerHTML = "";

    if (!currentBuilding) return;

    const filterText = (document.getElementById("inner-org-search").value || "").trim().toLowerCase();
    const orgs = (currentBuilding.organizations || []).filter((org) => {
        if (selectedCategoryFilter !== "ALL" && org.category !== selectedCategoryFilter) {
            return false;
        }
        if (!filterText) return true;
        const hay = [
            org.name,
            org.category,
            org.subcategory,
            org.description,
            org.floor,
            org.room,
            org.unp,
            org.phone,
        ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
        return hay.includes(filterText);
    });

    if (orgs.length === 0) {
        listEl.innerHTML = `
            <div class="org-empty">
                Организации по заданному фильтру не найдены.
            </div>
        `;
        return;
    }

    orgs.forEach((org) => {
        const card = document.createElement("div");
        card.className = "org-card";

        const floorRoom = [org.floor, org.room].filter(Boolean).join(", ") || "этаж не указан";
        const metaSource = (org.metadata_json && org.metadata_json.source) || "OpenStreetMap / ЕГР РБ";
        const isEgr = metaSource.toLowerCase().includes("егр");
        const egrStatus = (org.metadata_json && org.metadata_json.status) || "";
        const isExcluded = /исключ|прекращ|ликвид/i.test(egrStatus);
        const sourceTagHtml = isEgr
            ? `<span class="org-source org-source-egr${isExcluded ? " org-source-excluded" : ""}">${isExcluded ? "✕" : "✓"} ЕГР РБ: ${escapeHtml(
                  egrStatus || "статус не указан"
              )}</span>`
            : '<span class="org-source">OSM РБ</span>';
        const websiteHtml = org.website
            ? `<a href="${escapeHtml(org.website)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
                  org.website.replace(/^https?:\/\//, "")
              )}</a>`
            : "—";
        const egrLinkHtml =
            org.unp && /^\d+$/.test(String(org.unp))
                ? `<a class="org-egr-link" href="https://egr.gov.by/egrmobile/information?pan=${encodeURIComponent(
                      org.unp
                  )}" target="_blank" rel="noopener noreferrer">Доп. информация ↗</a>`
                : "";

        card.innerHTML = `
            <div class="org-card-top">
                <div class="org-name">${escapeHtml(org.name)}</div>
                <span class="org-floor-badge">${escapeHtml(floorRoom)}</span>
            </div>
            <div class="org-cat-line">
                <span>${escapeHtml(org.category)}</span>
                ${sourceTagHtml}
            </div>
            ${org.description ? `<div class="org-desc">${escapeHtml(org.description)}</div>` : ""}
            <div class="org-details-grid">
                <div class="org-detail-item">Режим: <strong>${escapeHtml(org.opening_hours || "—")}</strong></div>
                <div class="org-detail-item">УНП: <strong>${escapeHtml(org.unp || "—")}</strong></div>
                <div class="org-detail-item">Тел.: <strong>${escapeHtml(org.phone || "—")}</strong></div>
                <div class="org-detail-item">Сайт: ${websiteHtml}</div>
                ${egrLinkHtml ? `<div class="org-detail-item org-egr-action">ЕГР: ${egrLinkHtml}</div>` : ""}
            </div>
        `;
        listEl.appendChild(card);
    });
}

function renderObjectPassport(b) {
    const bDl = document.getElementById("building-passport-dl");
    const rows = [
        ["Наименование", b.name || "—"],
        ["Тип объекта", formatBuildingType(b.building_type)],
        ["OSM ID", b.osm_id || "—"],
        ["Область / Регион", b.address_region || "—"],
        ["Район", b.address_district || "—"],
        ["Адрес объекта", b.full_address],
        ["Почтовый индекс", b.postal_code || "—"],
        ["Количество этажей", b.floors > 0 ? `${b.floors}` : "—"],
        ["Год постройки", b.year_built ? `${b.year_built} г.` : "—"],
        ["Материал стен", b.wall_material || "—"],
        ["Площадь по контуру OSM", `${b.area_sqm.toLocaleString("ru-RU")} м²`],
        ["Координаты центра", b.center_lat != null && b.center_lon != null ? `${b.center_lat.toFixed(5)}°, ${b.center_lon.toFixed(5)}°` : "—"],
        ["Источник данных", b.source || "OpenStreetMap (ODbL)"],
    ];

    bDl.innerHTML = rows
        .map(([k, v]) => `<dt>${escapeHtml(k)}</dt><dd>${escapeHtml(String(v))}</dd>`)
        .join("");
}

async function loadJournalEntries() {
    try {
        const resp = await fetch("/api/v1/areas/journal?limit=100");
        if (!resp.ok) return;
        journalEntries = await resp.json();
        renderJournalList();
    } catch (e) {
        console.error("Не удалось загрузить журнал областей:", e);
    }
}

function renderJournalList() {
    const listEl = document.getElementById("journal-list");
    if (!listEl) return;
    listEl.innerHTML = "";

    if (!journalEntries.length) {
        listEl.innerHTML = `
            <div class="journal-empty">
                Журнал пока пуст.<br/>
                Выделите прямоугольник или полигон — статистика сохранится автоматически.
            </div>
        `;
        return;
    }

    journalEntries.forEach((entry) => {
        const card = document.createElement("div");
        card.className = "journal-card";
        card.innerHTML = `
            <div class="journal-card-actions">
                <button type="button" class="journal-card-title" title="Открыть сохранённую область">${escapeHtml(formatDateTime(entry.created_at))}</button>
                <button type="button" class="journal-delete-btn">Удалить</button>
            </div>
            <div class="journal-card-meta">
                <span>Площадь: <strong>${formatAreaKm2(entry.area_km2)} км²</strong></span>
                <span>Зданий: <strong>${formatNumber(entry.buildings_total)}</strong></span>
                <span>Орг.: <strong>${formatNumber(entry.organizations_total)}</strong></span>
            </div>
        `;
        card.addEventListener("click", () => {
            openJournalEntry(entry.id);
        });
        card.querySelector(".journal-delete-btn").addEventListener("click", async (event) => {
            event.stopPropagation();
            await deleteJournalEntry(entry.id);
        });
        listEl.appendChild(card);
    });
}

async function openJournalEntry(entryId) {
    if (isAreaDrawing) cancelAreaDrawing();
    const requestId = ++journalEntryRequestId;
    areaImportRequestId += 1;
    abortAreaImport();
    try {
        const resp = await fetch(`/api/v1/areas/journal/${entryId}`);
        if (!resp.ok) return;
        const entry = await resp.json();
        if (requestId !== journalEntryRequestId) return;

        activeJournalEntry = entry;
        updateJournalBuildingLayers();
        map?.getSource("selected-building-source")?.setData({ type: "FeatureCollection", features: [] });
        document.getElementById("building-drawer").classList.add("hidden");
        document.getElementById("cancel-area-btn").classList.add("hidden");
        document.getElementById("journal-panel").classList.remove("journal-in-front");
        document.getElementById("area-stats-panel").classList.remove("hidden");
        setAreaModeActive(null);
        setAreaSelectionGeometry(entry.geometry);
        fitAreaGeometry(entry.geometry);
        renderAreaStats(entry.stats, entry.created_at);
    } catch (e) {
        console.error("Не удалось открыть запись журнала:", e);
    }
}

function updateJournalBuildingLayers() {
    const buildingIds = activeJournalEntry?.building_ids ?? [];
    document.getElementById("app-layout").classList.toggle("saved-area-active", buildingIds.length > 0);
    if (!map?.getLayer("journal-buildings-3d")) return;

    const savedFilter = buildingIds.length
        ? ["match", ["get", "id"], buildingIds, true, false]
        : NO_BUILDINGS_FILTER;
    for (const layer of ["journal-buildings-3d", "journal-buildings-footprint"]) {
        map.setFilter(layer, savedFilter);
    }
    for (const layer of ["cadastral-buildings-3d", "cadastral-buildings-footprint"]) {
        map.setFilter(layer, ["!", savedFilter]);
    }

    const savedIds = new Set(buildingIds);
    const markers = buildingFeatures
        .filter(({ properties }) =>
            savedIds.has(properties.id) &&
            Number.isFinite(properties.center_lon) &&
            Number.isFinite(properties.center_lat)
        )
        .map(({ properties }) => ({
            type: "Feature",
            geometry: { type: "Point", coordinates: [properties.center_lon, properties.center_lat] },
            properties,
        }));
    map.getSource("journal-building-markers").setData({
        type: "FeatureCollection",
        features: markers,
    });
}

function clearJournalArea() {
    journalEntryRequestId += 1;
    if (!activeJournalEntry) return;
    activeJournalEntry = null;
    updateJournalBuildingLayers();
    setAreaSelectionGeometry(null);
}

async function deleteJournalEntry(entryId) {
    if (!window.confirm("Удалить сохранённую область из журнала?")) return;
    try {
        const resp = await fetch(`/api/v1/areas/journal/${entryId}`, { method: "DELETE" });
        if (!resp.ok) return;
        if (activeJournalEntry?.id === entryId) {
            document.getElementById("area-stats-panel").classList.add("hidden");
            clearJournalArea();
        }
        await loadJournalEntries();
    } catch (e) {
        console.error("Не удалось удалить запись журнала:", e);
    }
}

function flattenGeometryCoordinates(geometry, output = []) {
    if (!geometry || !geometry.coordinates) return output;
    if (geometry.type === "Polygon") {
        geometry.coordinates.forEach((ring) => ring.forEach((point) => output.push(point)));
    } else if (geometry.type === "MultiPolygon") {
        geometry.coordinates.forEach((polygon) =>
            polygon.forEach((ring) => ring.forEach((point) => output.push(point)))
        );
    } else if (geometry.type === "LineString") {
        geometry.coordinates.forEach((point) => output.push(point));
    }
    return output;
}

function fitAreaGeometry(geometry) {
    if (!map) return;
    const coordinates = flattenGeometryCoordinates(geometry);
    if (!coordinates.length) return;
    const bounds = new maplibregl.LngLatBounds();
    coordinates.forEach(([lon, lat]) => bounds.extend([lon, lat]));
    if (bounds.isEmpty()) return;
    map.fitBounds(bounds, {
        padding: 80,
        maxZoom: 17,
        duration: 900,
        pitch: 0,
    });
}

function formatDateTime(value) {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return date.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
    });
}

function initUIHandlers() {
    const compactLegend = window.matchMedia("(max-width: 900px), (max-height: 640px)").matches;
    document.querySelectorAll("[data-panel-label]").forEach((button) => {
        const body = document.getElementById(button.getAttribute("aria-controls"));
        const setExpanded = (expanded) => {
            button.setAttribute("aria-expanded", String(expanded));
            const label = `${expanded ? "Свернуть" : "Развернуть"} ${button.dataset.panelLabel}`;
            button.setAttribute("aria-label", label);
            button.title = label;
            body.classList.toggle("is-collapsed", !expanded);
            body.inert = !expanded;
        };
        setExpanded(button.id !== "legend-collapse-btn" || !compactLegend);
        button.addEventListener("click", () => {
            setExpanded(button.getAttribute("aria-expanded") === "false");
        });
    });

    // Быстрый перелет по областным центрам Беларуси
    const cityButtons = document.querySelectorAll(".city-btn");
    cityButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
            if (activeJournalEntry) document.getElementById("area-stats-panel").classList.add("hidden");
            clearJournalArea();
            cityButtons.forEach((button) => {
                button.classList.toggle("active", button === btn);
                if (button === btn) button.setAttribute("aria-current", "true");
                else button.removeAttribute("aria-current");
            });

            const lat = parseFloat(btn.dataset.lat);
            const lon = parseFloat(btn.dataset.lon);
            const zoom = parseFloat(btn.dataset.zoom);
            const pitch = parseFloat(btn.dataset.pitch || "0");

            if (map) {
                map.flyTo({
                    center: [lon, lat],
                    zoom,
                    pitch: is3DEnabled ? pitch : 0,
                    duration: 1200,
                });
            }
        });
    });

    // Переключение 3D / 2D режима зданий
    const btn3d = document.getElementById("toggle-3d-btn");
    btn3d.addEventListener("click", () => {
        is3DEnabled = !is3DEnabled;
        btn3d.classList.toggle("active", is3DEnabled);
        btn3d.setAttribute("aria-pressed", String(is3DEnabled));
        if (map) {
            map.easeTo({ pitch: is3DEnabled ? 48 : 0, duration: 600 });
        }
    });

    // Переключение видимости реальных границ районов РБ
    const btnDistricts = document.getElementById("toggle-districts-btn");
    btnDistricts.addEventListener("click", () => {
        isDistrictsVisible = !isDistrictsVisible;
        btnDistricts.classList.toggle("active", isDistrictsVisible);
        btnDistricts.setAttribute("aria-pressed", String(isDistrictsVisible));
        const vis = isDistrictsVisible ? "visible" : "none";
        if (map) {
            [
                "belarus-cities-fill",
                "belarus-cities-outline",
                "belarus-rayons-fill",
                "belarus-rayons-outline",
                "belarus-city-districts-fill",
                "belarus-city-districts-outline",
                "belarus-rayons-labels",
                "belarus-city-districts-labels",
                "belarus-cities-labels",
            ].forEach(
                (layerId) => {
                    if (map.getLayer(layerId)) {
                        map.setLayoutProperty(layerId, "visibility", vis);
                    }
                }
            );
        }
    });

    // Журнал сохранённых областей
    const journalPanel = document.getElementById("journal-panel");
    const btnJournal = document.getElementById("toggle-journal-btn");
    btnJournal.addEventListener("click", async () => {
        const isHidden = journalPanel.classList.toggle("hidden");
        journalPanel.classList.toggle("journal-in-front", !isHidden);
        btnJournal.classList.toggle("active", !isHidden);
        btnJournal.setAttribute("aria-expanded", String(!isHidden));
        if (!isHidden) await loadJournalEntries();
    });

    document.getElementById("close-journal-btn").addEventListener("click", () => {
        journalPanel.classList.add("hidden");
        journalPanel.classList.remove("journal-in-front");
        btnJournal.classList.remove("active");
        btnJournal.setAttribute("aria-expanded", "false");
    });

    // Выделение области и аналитика
    document.querySelectorAll("[data-area-mode]").forEach((btn) => {
        btn.addEventListener("click", () => {
            if (isAreaDrawing) cancelAreaDrawing();
            startAreaDrawing(btn.dataset.areaMode);
        });
    });

    document.getElementById("cancel-area-btn").addEventListener("click", () => {
        document.getElementById("area-stats-panel").classList.add("hidden");
        cancelAreaDrawing();
    });

    document.getElementById("close-area-stats-btn").addEventListener("click", () => {
        document.getElementById("area-stats-panel").classList.add("hidden");
        cancelAreaDrawing();
    });

    // Закрытие карточки здания
    document.getElementById("close-drawer-btn").addEventListener("click", () => {
        document.getElementById("building-drawer").classList.add("hidden");
        if (map && map.getSource("selected-building-source")) {
            map.getSource("selected-building-source").setData({
                type: "FeatureCollection",
                features: [],
            });
        }
    });

    // Переключение вкладок внутри карточки здания
    const tabButtons = document.querySelectorAll(".tab-btn");
    tabButtons.forEach((btn) => {
        btn.addEventListener("click", () => {
            tabButtons.forEach((button) => {
                const active = button === btn;
                button.classList.toggle("active", active);
                button.setAttribute("aria-pressed", String(active));
            });
            document.querySelectorAll(".tab-content").forEach((c) => {
                c.classList.add("hidden");
                c.classList.remove("active");
            });
            const target = document.getElementById(btn.dataset.tab);
            target.classList.remove("hidden");
            target.classList.add("active");
        });
    });

    // Фильтр организаций внутри открытого здания
    document.getElementById("inner-org-search").addEventListener("input", () => {
        renderOrganizationsList();
    });

    // Глобальный поиск по кадастровому номеру, адресу и организациям
    const searchInput = document.getElementById("global-search-input");
    const clearBtn = document.getElementById("search-clear-btn");
    const dropdown = document.getElementById("search-results-dropdown");
    let debounceTimer = null;
    searchInput.addEventListener("input", () => {
        clearTimeout(debounceTimer);
        cancelGlobalSearch();
        clearBtn.classList.toggle("hidden", !searchInput.value.trim());
        dropdown.classList.add("hidden");
        debounceTimer = setTimeout(executeGlobalSearch, 220);
    });
    searchInput.addEventListener("focus", executeGlobalSearch);
    clearBtn.addEventListener("click", () => {
        searchInput.value = "";
        searchInput.dispatchEvent(new Event("input"));
        searchInput.focus();
    });
    document.addEventListener("click", (event) => {
        if (!event.target.closest(".search-container")) {
            cancelGlobalSearch();
            dropdown.classList.add("hidden");
        }
    });
}

const catalogSearch = {ready: false, rows: [], request: null};
const geographyFields = ["region", "district", "city", "city_district"];
const geographyLabels = ["Все области", "Все районы области", "Все города", "Все районы города"];

function geographySelect(field) {
    return document.getElementById(`search-${field}`);
}

function geographySelections() {
    return Object.fromEntries(geographyFields.map(field => [field, geographySelect(field).value]));
}

function updateGeographyOptions(changed) {
    const changedIndex = geographyFields.indexOf(changed);
    if (changedIndex >= 0) {
        geographyFields.slice(changedIndex + 1).forEach(field => { geographySelect(field).value = ""; });
    }
    const selected = geographySelections();
    geographyFields.forEach((field, index) => {
        const options = new Map();
        for (const row of catalogSearch.rows) {
            if (!row[field] || geographyFields.slice(0, index).some(parent => selected[parent] && selected[parent] !== row[parent])) continue;
            const label = field === "city" ? row.city_name : row[field];
            options.set(row[field], field === "city" && !selected.region ? `${label} · ${row.district || row.region}` : label);
        }
        const select = geographySelect(field);
        const defaultLabel = field === "city_district" && !selected.city ? "Сначала выберите город" : geographyLabels[index];
        select.replaceChildren(new Option(defaultLabel, ""));
        if (field !== "city_district" || selected.city) {
            for (const [value, label] of [...options].sort((a, b) => a[1].localeCompare(b[1], "ru"))) {
                select.add(new Option(label, value));
            }
        }
        select.value = options.has(selected[field]) ? selected[field] : "";
        select.disabled = select.options.length === 1;
    });
}

async function initSearchGeography() {
    try {
        const response = await fetch("/api/v1/search/geography");
        if (!response.ok) return;
        const {ready, rows} = await response.json();
        if (!ready) return;
        Object.assign(catalogSearch, {ready, rows});
        updateGeographyOptions();
        document.getElementById("search-geography").hidden = false;
        geographyFields.forEach(field => geographySelect(field).addEventListener("change", () => {
            updateGeographyOptions(field);
            executeGlobalSearch();
        }));
        document.getElementById("reset-search-geography").addEventListener("click", () => {
            geographyFields.forEach(field => { geographySelect(field).value = ""; });
            updateGeographyOptions();
            executeGlobalSearch();
        });
    } catch (error) {
        console.error("Не удалось загрузить фильтры поиска", error);
    }
}

function cancelGlobalSearch() {
    catalogSearch.request?.abort();
}

async function fetchCatalogDetail(path) {
    try {
        const response = await fetch(`/api/v1/search/catalog/${path}`);
        return response.ok ? await response.json() : null;
    } catch (error) {
        console.error("Не удалось загрузить объект", error);
        return null;
    }
}

async function executeGlobalSearch() {
    const dropdown = document.getElementById("search-results-dropdown");
    const query = document.getElementById("global-search-input").value.trim();
    const geography = geographySelections();
    cancelGlobalSearch();
    if (!query && !Object.values(geography).some(Boolean)) {
        dropdown.classList.add("hidden");
        return;
    }
    const params = new URLSearchParams({q: query, limit: 15});
    Object.entries(geography).forEach(([key, value]) => { if (value) params.set(key, value); });
    const request = new AbortController();
    catalogSearch.request = request;
    dropdown.innerHTML = '<div class="search-status">Поиск…</div>';
    dropdown.classList.remove("hidden");
    try {
        const response = await fetch(`/api/v1/search?${params}`, {signal: request.signal});
        if (!response.ok) throw new Error(String(response.status));
        const items = await response.json();
        if (request.signal.aborted) return;
        dropdown.replaceChildren();
        if (!items.length) {
            dropdown.innerHTML = '<div class="search-status">Ничего не найдено</div>';
            return;
        }
        for (const item of items) {
            const row = document.createElement("button");
            row.type = "button";
            row.className = "search-result-item";
            const isOrg = item.result_type === "organization";
            const label = {building: "Здание", organization: "Организация", address: "Адрес"}[item.result_type] || "Объект";
            row.innerHTML = `
                <div>
                    <div class="search-result-title">${escapeHtml(item.title)}</div>
                    <div class="search-result-sub">${escapeHtml(item.subtitle)}</div>
                </div>
                <span class="search-type-tag ${isOrg ? "tag-organization" : "tag-building"}">${label}</span>
            `;
            row.onclick = async () => {
                dropdown.classList.add("hidden");
                if (item.object_ref) {
                    const detail = await fetchCatalogDetail(encodeURIComponent(item.object_ref));
                    if (detail) renderBuildingDrawer(detail);
                } else if (item.building_id) {
                    await selectBuildingById(item.building_id, true);
                }
            };
            dropdown.appendChild(row);
        }
    } catch (error) {
        if (error.name !== "AbortError") dropdown.innerHTML = '<div class="search-status">Поиск временно недоступен</div>';
    }
}

function formatCityLabel(city) {
    const value = String(city || "").trim();
    if (!value || value === "—" || value === "-") return "—";
    const lower = value.toLowerCase();
    if (lower === "республика беларусь" || lower === "рб" || lower === "беларусь") return "—";
    if (/(область|район)$/i.test(value)) return "—";
    if (/^(г\.|город)\s/i.test(value)) {
        return value;
    }
    return `г. ${value}`;
}

function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
