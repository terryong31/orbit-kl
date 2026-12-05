from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from app.api import attendee, intake, places, runs, venues
from app.config import settings
from app.db.repository import get_repository
from app.ml.predictor import get_predictor
from app.security import HardeningMiddleware


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Preload LightGBM Model A & Model B + repository on startup for <10ms runtime inference
    get_predictor()
    get_repository()
    yield


app = FastAPI(
    title="OrbitKL API",
    description="Post-Event Multimodal Transit Dispersal Digital Twin",
    version="0.1.0",
    lifespan=lifespan,
    # No Swagger UI, ReDoc or OpenAPI schema on the public deployment
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None if settings.is_production else "/redoc",
    openapi_url=None if settings.is_production else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    # Any localhost port is only accepted while developing
    allow_origin_regex=None if settings.is_production else r"^https?://(localhost|127\.0\.0\.1)(:\d+)?$",
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept", "Cache-Control", "Last-Event-ID"],
)
# Rejects requests whose Host header is not ours (blocks DNS-rebinding attacks on 127.0.0.1)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=settings.allowed_host_list)
app.add_middleware(HardeningMiddleware)

app.include_router(venues.router)
app.include_router(places.router)
app.include_router(intake.router)
app.include_router(runs.router)
app.include_router(attendee.router)


@app.get("/api/health")
def health_check():
    repo = get_repository()
    if settings.is_production:
        return {"status": "ok"}
    return {
        "status": "ok",
        "supabase_connected": repo.supabase_available,
        "models": {
            "fast": settings.gemini_fast_model,
            "report": settings.gemini_report_model,
            "fallback": settings.gemini_fallback_model,
        },
    }
