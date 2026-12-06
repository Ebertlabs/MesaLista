"""API de MesaLista. Fase 1: salud del servicio, sesión y hogar propio del usuario."""

import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import storage
from app.auth import require_clerk_id
from app.config import cors_origins
from app.db import Base, engine, get_session
from app.models import Household, HouseholdMember, User

# Tipos y tamaño máximo de foto. La app reduce las fotos antes de subirlas.
PHOTO_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
PHOTO_MAX_BYTES = 5 * 1024 * 1024

@asynccontextmanager
async def lifespan(_: FastAPI):
    # Las migraciones de Alembic son la vía oficial; esto solo asegura tablas en desarrollo.
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(title="MesaLista API", version="0.1.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Dev-User"],
)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "time": datetime.now(timezone.utc).isoformat()}


def _current_user(clerk_id: str, session: Session) -> User:
    user = session.scalar(select(User).where(User.clerk_id == clerk_id))
    if user is None:
        user = User(id=str(uuid.uuid4()), clerk_id=clerk_id)
        session.add(user)
        session.flush()
    return user


def _ensure_household(user: User, session: Session) -> HouseholdMember:
    # Cada usuario tiene al menos un hogar propio; luego podrá unirse a otros por invitación.
    membership = session.scalar(select(HouseholdMember).where(HouseholdMember.user_id == user.id))
    if membership is None:
        household = Household(id=str(uuid.uuid4()), name="Mi mesa", owner_id=user.id)
        session.add(household)
        membership = HouseholdMember(id=str(uuid.uuid4()), household_id=household.id, user_id=user.id, role="owner")
        session.add(membership)
        session.flush()
    return membership


@app.get("/me")
def me(request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user = _current_user(clerk_id, session)
    membership = _ensure_household(user, session)
    session.commit()
    households = session.scalars(
        select(Household).join(HouseholdMember, HouseholdMember.household_id == Household.id).where(HouseholdMember.user_id == user.id)
    ).all()
    return {
        "id": user.id,
        "households": [{"id": h.id, "name": h.name} for h in households],
        "active_household_id": membership.household_id,
    }


def _member_household_ids(clerk_id: str, session: Session) -> tuple[User, list[str]]:
    user = _current_user(clerk_id, session)
    _ensure_household(user, session)
    ids = session.scalars(select(HouseholdMember.household_id).where(HouseholdMember.user_id == user.id)).all()
    return user, list(ids)


def _storage_error(exc: storage.StorageNotConfigured) -> HTTPException:
    return HTTPException(status_code=503, detail=str(exc))


@app.post("/fotos", status_code=201)
def subir_foto(
    request: Request,
    archivo: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> dict:
    clerk_id = require_clerk_id(request)
    user, household_ids = _member_household_ids(clerk_id, session)
    session.commit()
    if not household_ids:
        raise HTTPException(status_code=403, detail="No tienes un hogar.")

    content_type = (archivo.content_type or "").lower()
    extension = PHOTO_TYPES.get(content_type)
    if extension is None:
        raise HTTPException(status_code=415, detail="Solo se aceptan fotos JPG, PNG o WebP.")
    data = archivo.file.read(PHOTO_MAX_BYTES + 1)
    if len(data) > PHOTO_MAX_BYTES:
        raise HTTPException(status_code=413, detail="La foto pasa de 5 MB.")
    if not data:
        raise HTTPException(status_code=400, detail="La foto está vacía.")

    # La clave empieza por el hogar: así se comprueba el acceso al leerla.
    household_id = household_ids[0]
    key = f"{household_id}/{uuid.uuid4().hex}.{extension}"
    try:
        storage.put_photo(key, data, content_type)
        url = storage.photo_url(key)
    except storage.StorageNotConfigured as exc:
        raise _storage_error(exc) from exc
    return {"key": key, "url": url, "household_id": household_id}


@app.get("/fotos/{hogar_id}/{nombre}")
def leer_foto(
    hogar_id: str,
    nombre: str,
    request: Request,
    session: Session = Depends(get_session),
) -> dict:
    clerk_id = require_clerk_id(request)
    _, household_ids = _member_household_ids(clerk_id, session)
    session.commit()
    if hogar_id not in household_ids:
        raise HTTPException(status_code=404, detail="Foto no encontrada.")
    key = f"{hogar_id}/{nombre}"
    try:
        url = storage.photo_url(key)
    except storage.StorageNotConfigured as exc:
        raise _storage_error(exc) from exc
    return {"key": key, "url": url}
