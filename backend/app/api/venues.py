from fastapi import APIRouter, HTTPException
from app.db.repository import get_repository

router = APIRouter(prefix="/api/venues", tags=["venues"])


@router.get("")
def list_venues():
    return get_repository().list_venues()


@router.get("/{venue_id}")
def get_venue(venue_id: str):
    venue = get_repository().get_venue(venue_id)
    if not venue:
        raise HTTPException(status_code=404, detail=f"Venue '{venue_id}' not found")
    return venue
