from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.database import get_db
from app.schemas.building import BuildingDetail, CadastralStats, SearchResultItem
from app.services.cadastral_service import get_stats, search_cadastral
from app.services.search_catalog import catalog_detail, catalog_detail_at, catalog_filters, search_catalog

router = APIRouter(tags=["Поиск и статистика"])


@router.get(
    "/search",
    response_model=list[SearchResultItem],
    summary="Нечёткий поиск объектов и организаций с географическими фильтрами",
)
async def search_objects(
    q: str = Query(default="", description="Адрес, название объекта или организации, УНП"),
    city: str | None = Query(default=None, description="Фильтр по городу РБ"),
    region: str | None = None,
    district: str | None = None,
    city_district: str | None = None,
    category: str | None = Query(default=None, description="Фильтр по категории организации"),
    limit: int = Query(default=25, ge=1, le=100),
    session: AsyncSession = Depends(get_db),
) -> list[SearchResultItem]:
    filters = {"region": region, "district": district, "city": city, "city_district": city_district}
    results = await run_in_threadpool(search_catalog, q, filters, category, limit)
    if results is not None:
        return results
    if region or district or city_district:
        return []
    return await search_cadastral(
        session=session,
        query=q,
        city=city,
        category=category,
        limit=limit,
    )


@router.get("/search/geography")
def search_geography():
    rows = catalog_filters()
    return {"ready": rows is not None, "rows": rows or []}


@router.get("/search/catalog/by-coords", response_model=BuildingDetail)
def catalog_at(lat: float = Query(ge=-90, le=90), lon: float = Query(ge=-180, le=180)) -> BuildingDetail:
    detail = catalog_detail_at(lon, lat)
    if detail is None:
        raise HTTPException(404, "Здание не найдено в поисковом каталоге")
    return detail


@router.get("/search/catalog/{object_ref}", response_model=BuildingDetail)
def open_catalog_object(object_ref: str) -> BuildingDetail:
    detail = catalog_detail(object_ref)
    if detail is None:
        raise HTTPException(404, "Объект не найден в поисковом каталоге")
    return detail


@router.get(
    "/stats",
    response_model=CadastralStats,
    summary="Сводная статистика кадастровой карты РБ",
)
async def get_cadastral_statistics(
    session: AsyncSession = Depends(get_db),
) -> CadastralStats:
    return await get_stats(session)
