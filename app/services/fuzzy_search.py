from __future__ import annotations

import re

from rapidfuzz import fuzz
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only, selectinload

from app.config import settings
from app.models.building import Building
from app.models.organization import Organization
from app.schemas.building import SearchResultItem

_PUNCT_RE = re.compile(r"[^\w\s-]", re.UNICODE)
_WHITESPACE_RE = re.compile(r"\s+")
_QUERY_MAX_LENGTH = 200


def normalize_query(text: str | None) -> str:
    """Приводит запрос к единому виду: нижний регистр, ё→е, без пунктуации."""
    if not text:
        return ""
    value = str(text).strip().lower().replace("ё", "е")
    value = _PUNCT_RE.sub(" ", value)
    value = _WHITESPACE_RE.sub(" ", value).strip()
    return value[:_QUERY_MAX_LENGTH]


def normalize_text(text: str | None) -> str:
    """Нормализует произвольное поле для нечёткого сравнения (без обрезки запроса)."""
    if not text:
        return ""
    value = str(text).strip().lower().replace("ё", "е")
    value = _PUNCT_RE.sub(" ", value)
    return _WHITESPACE_RE.sub(" ", value).strip()


def score_text(query_norm: str, value: str | None) -> float:
    """Оценка релевантности 0–100 с бустом за точное/подстрочное совпадение."""
    if not query_norm:
        return 0.0
    text_norm = normalize_text(value)
    if not text_norm:
        return 0.0

    if query_norm == text_norm:
        boost = 100.0
    elif text_norm.startswith(query_norm):
        boost = 97.0
    elif query_norm in text_norm:
        boost = 93.0
    else:
        boost = 0.0

    ratio = float(fuzz.WRatio(query_norm, text_norm))
    token_ratio = float(fuzz.token_set_ratio(query_norm, text_norm))
    partial_ratio = float(fuzz.partial_ratio(query_norm, text_norm)) if len(query_norm) >= 4 else 0.0

    return max(boost, ratio, token_ratio, partial_ratio)


def _best_building_score(query_norm: str, building: Building) -> float:
    weighted_fields = (
        (building.name, 1.0),
        (building.full_address, 1.0),
        (building.address_street, 0.95),
        (building.address_housenumber, 1.0),
        (building.address_city, 0.9),
        (building.address_district, 0.85),
        (building.address_region, 0.8),
        (building.building_type, 0.7),
    )
    return max(
        (score_text(query_norm, value) * weight for value, weight in weighted_fields),
        default=0.0,
    )


def _best_organization_score(query_norm: str, org: Organization, building: Building) -> float:
    weighted_fields = (
        (org.name, 1.0),
        (org.unp, 1.0),
        (org.category, 0.85),
        (org.subcategory, 0.8),
        (org.description, 0.7),
        (building.full_address, 0.85),
        (building.address_street, 0.8),
        (building.address_housenumber, 0.85),
    )
    return max(
        (score_text(query_norm, value) * weight for value, weight in weighted_fields),
        default=0.0,
    )


def _token_filter(tokens: list[str]):
    conditions = []
    for token in tokens:
        like = f"%{token}%"
        for column in (
            Building.name,
            Building.address_street,
            Building.address_housenumber,
            Building.address_city,
            Building.address_district,
            Building.address_region,
            Building.building_type,
        ):
            conditions.append(column.ilike(like))
        conditions.append(Building.organizations.any(Organization.name.ilike(like)))
        conditions.append(Building.organizations.any(Organization.category.ilike(like)))
        conditions.append(Building.organizations.any(Organization.unp.ilike(like)))
    return or_(*conditions) if conditions else None


def _base_statement(city: str | None, extra_filter=None):
    stmt = select(Building).options(
        load_only(
            Building.id,
            Building.name,
            Building.building_type,
            Building.address_region,
            Building.address_district,
            Building.address_city,
            Building.address_street,
            Building.address_housenumber,
            Building.center_lat,
            Building.center_lon,
        ),
        selectinload(Building.organizations).load_only(
            Organization.id,
            Organization.building_id,
            Organization.name,
            Organization.category,
            Organization.subcategory,
            Organization.unp,
            Organization.floor,
            Organization.description,
        ),
    )
    if city:
        stmt = stmt.where(Building.address_city == city)
    if extra_filter is not None:
        stmt = stmt.where(extra_filter)
    return stmt


async def _fetch_candidates(
    session: AsyncSession,
    city: str | None,
    extra_filter,
    max_candidates: int,
) -> list[Building]:
    stmt = _base_statement(city, extra_filter).order_by(Building.id).limit(max_candidates)
    result = await session.execute(stmt)
    return list(result.scalars().all())


def _category_matches(org: Organization, category: str | None) -> bool:
    if not category:
        return True
    return (org.category or "").strip().lower() == category.strip().lower()


def _building_result(building: Building, score: float) -> SearchResultItem:
    title = building.name or building.full_address
    subtitle = f"{building.full_address} • Организаций внутри: {len(building.organizations)}"
    return SearchResultItem(
        result_type="building",
        id=building.id,
        building_id=building.id,
        title=title,
        subtitle=subtitle,
        cadastral_number=None,
        category=building.building_type,
        city=building.address_city,
        lat=building.center_lat,
        lon=building.center_lon,
        score=round(min(score, 100.0), 1),
    )


def _organization_result(building: Building, org: Organization, score: float) -> SearchResultItem:
    unp_tag = f" [УНП {org.unp}]" if org.unp else ""
    return SearchResultItem(
        result_type="organization",
        id=org.id,
        building_id=building.id,
        title=f"{org.name}{unp_tag}",
        subtitle=(
            f"{org.category} ({org.floor or 'этаж не указан'}) — "
            f"{building.name or building.full_address} ({building.full_address})"
        ),
        cadastral_number=None,
        category=org.category,
        city=building.address_city,
        lat=building.center_lat,
        lon=building.center_lon,
        score=round(min(score, 100.0), 1),
    )


async def _list_buildings(
    session: AsyncSession,
    city: str | None,
    category: str | None,
    limit: int,
) -> list[SearchResultItem]:
    candidates = await _fetch_candidates(session, city, None, settings.search_max_candidates)
    results: list[SearchResultItem] = []
    for building in candidates:
        if category and not any(_category_matches(org, category) for org in building.organizations):
            continue
        results.append(_building_result(building, 0.0))
        if len(results) >= limit:
            break
    return results


async def fuzzy_search_cadastral(
    session: AsyncSession,
    query: str,
    city: str | None = None,
    category: str | None = None,
    limit: int = 25,
) -> list[SearchResultItem]:
    """
    Поиск по зданиям и организациям с устойчивостью к опечаткам и ранжированием.

    Сначала выполняется дешёвый SQL-префильтр по токенам, затем (если совпадений
    слишком мало) — проекционный скан с ограничением числа кандидатов, чтобы
    нечёткое сравнение оставалось быстрым на растущей базе.
    """
    query_norm = normalize_query(query)
    safe_limit = max(1, min(int(limit), 100))

    if not query_norm:
        return await _list_buildings(session, city, category, safe_limit)

    tokens = [token for token in query_norm.split() if len(token) >= 2] or [query_norm]
    max_candidates = max(settings.search_max_candidates, safe_limit)

    candidates = await _fetch_candidates(
        session,
        city,
        _token_filter(tokens),
        max_candidates,
    )
    if len(candidates) < max(safe_limit * 2, 50):
        candidates = await _fetch_candidates(session, city, None, max_candidates)

    min_score = float(settings.search_min_score)
    results: list[SearchResultItem] = []

    for building in candidates:
        matching_orgs = [
            org for org in building.organizations if _category_matches(org, category)
        ]
        if category and not matching_orgs:
            continue

        building_score = _best_building_score(query_norm, building)
        if building_score >= min_score:
            results.append(_building_result(building, building_score))

        for org in matching_orgs:
            org_score = _best_organization_score(query_norm, org, building)
            if org_score >= min_score:
                results.append(_organization_result(building, org, org_score))

    results.sort(key=lambda item: item.score, reverse=True)
    return results[:safe_limit]
