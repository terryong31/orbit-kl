from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str = ""
    gemini_fast_model: str = "gemini-3.5-flash-lite"
    gemini_report_model: str = "gemini-3.5-flash-lite"
    gemini_fallback_model: str = "gemini-4-hydrogen"

    supabase_url: str = "http://127.0.0.1:54321"
    supabase_anon_key: str = ""
    supabase_service_role_key: str = ""

    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000"
    sumo_cohort_scale: int = 40

    # "production" turns off the API docs, trusts only ALLOWED_HOSTS and tightens CORS
    environment: str = "development"
    allowed_hosts: str = "localhost,127.0.0.1,testserver"
    # Optimise/refine runs are CPU- and Gemini-heavy: cap how many run at once and per client
    max_concurrent_runs: int = 2
    runs_per_client_per_10min: int = 20
    max_request_body_mb: int = 11

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def allowed_host_list(self) -> list[str]:
        return [h.strip() for h in self.allowed_hosts.split(",") if h.strip()]

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def data_dir(self) -> Path:
        return BASE_DIR / "data"

    @property
    def sumo_dir(self) -> Path:
        return self.data_dir / "sumo"

    @property
    def ml_dir(self) -> Path:
        return self.data_dir / "ml_models"

    @property
    def store_dir(self) -> Path:
        return self.data_dir / "store"


settings = Settings()
