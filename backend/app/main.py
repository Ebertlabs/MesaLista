"""API de MesaLista: salud, sesión, hogares, fotos y sincronización de menús."""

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
from app.models import Household, MenuPhoto
from app.nube import router as nube_router
from app.services import current_user, ensure_household, member_ids

# Tipos y tamaño máximo de foto. La app reduce las fotos antes de subirlas.
PHOTO_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
PHOTO_MAX_BYTES = 5 * 1024 * 1024


@asynccontextmanager
async def lifespan(_: FastAPI):
    # Las migraciones de Alembic son la vía oficial; esto solo asegura tablas en desarrollo.
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(title="MesaLista API", version="0.2.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Dev-User"],
)
app.include_router(nube_router)


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "time": datetime.now(timezone.utc).isoformat()}


@app.get("/me")
def me(request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user = current_user(clerk_id, session)
    active_id = ensure_household(user, session)
    session.commit()
    households = session.scalars(select(Household).where(Household.id.in_(member_ids(user, session)))).all()
    return {
        "id": user.id,
        "households": [{"id": h.id, "name": h.name} for h in households],
        "active_household_id": active_id,
    }


def _storage_error(exc: storage.StorageNotConfigured) -> HTTPException:
    return HTTPException(status_code=503, detail=str(exc))


@app.post("/fotos", status_code=201)
def subir_foto(
    request: Request,
    archivo: UploadFile = File(...),
    session: Session = Depends(get_session),
) -> dict:
    clerk_id = require_clerk_id(request)
    user = current_user(clerk_id, session)
    household_id = ensure_household(user, session)

    content_type = (archivo.content_type or "").lower()
    extension = PHOTO_TYPES.get(content_type)
    if extension is None:
        raise HTTPException(status_code=415, detail="Solo se aceptan fotos JPG, PNG o WebP.")
    data = archivo.file.read(PHOTO_MAX_BYTES + 1)
    if len(data) > PHOTO_MAX_BYTES:
        raise HTTPException(status_code=413, detail="La foto pasa de 5 MB.")
    if not data:
        raise HTTPException(status_code=400, detail="La foto está vacía.")

    # La clave empieza por el hogar; el acceso real lo decide la fila MenuPhoto.
    key = f"{household_id}/{uuid.uuid4().hex}.{extension}"
    try:
        storage.put_photo(key, data, content_type)
        url = storage.photo_url(key)
    except storage.StorageNotConfigured as exc:
        raise _storage_error(exc) from exc
    session.add(
        MenuPhoto(
            household_id=household_id,
            key=key,
            name=(archivo.filename or "")[:200],
            content_type=content_type,
            size=len(data),
        )
    )
    session.commit()
    return {"key": key, "url": url, "household_id": household_id}


@app.get("/fotos/{hogar_id}/{nombre}")
def leer_foto(hogar_id: str, nombre: str, request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user = current_user(clerk_id, session)
    key = f"{hogar_id}/{nombre}"
    photo = session.scalar(
        select(MenuPhoto).where(MenuPhoto.key == key, MenuPhoto.household_id.in_(member_ids(user, session)))
    )
    session.commit()
    if photo is None:
        raise HTTPException(status_code=404, detail="Foto no encontrada.")
    try:
        url = storage.photo_url(key)
    except storage.StorageNotConfigured as exc:
        raise _storage_error(exc) from exc
    return {"key": key, "url": url}
