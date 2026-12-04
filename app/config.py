from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Геоинформационная система кадастрового мониторинга застройки и организаций Республики Беларусь"
    app_version: str = "1.0.0"
    database_url: str = "sqlite+aiosqlite:///./cadastral_rb.db"
    enable_live_osm_enrichment: bool = True
    enable_live_reverse_geocoding: bool = True
    enable_live_egr_verification: bool = False
    enable_egr_enrichment: bool = True
    area_import_tile_size_deg: float = 0.008
    area_import_max_tiles: int = 120
    area_import_max_fetch_concurrency: int = 1
    search_catalog_path: str = "data/search_catalog.sqlite3"
    search_max_candidates: int = 5000
    search_min_score: float = 55.0
    egr_bulk_workers: int = 8
    egr_bulk_delay: float = 0.0
    egr_bulk_timeout: float = 20.0
    egr_bulk_commit_batch: int = 250
    egr_bulk_fetch_ved: bool = True
    overpass_api_url: str = "https://overpass-api.de/api/interpreter"
    geofabrik_belarus_pbf_url: str = "https://download.geofabrik.de/europe/belarus/belarus-latest.osm.pbf"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")


settings = Settings()
