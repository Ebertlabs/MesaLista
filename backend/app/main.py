"""API de MesaLista. Fase 1: salud del servicio, sesión y hogar propio del usuario."""

import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timezone

from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_clerk_id
from app.config import cors_origins
from app.db import Base, engine, get_session
from app.models import Household, HouseholdMember, User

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


@app.get("/me")
def me(request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user = _current_user(clerk_id, session)
    # Cada usuario tiene al menos un hogar propio; luego podrá unirse a otros por invitación.
    membership = session.scalar(select(HouseholdMember).where(HouseholdMember.user_id == user.id))
    if membership is None:
        household = Household(id=str(uuid.uuid4()), name="Mi mesa", owner_id=user.id)
        session.add(household)
        session.add(HouseholdMember(id=str(uuid.uuid4()), household_id=household.id, user_id=user.id, role="owner"))
        session.flush()
        membership = session.scalar(select(HouseholdMember).where(HouseholdMember.user_id == user.id))
    session.commit()
    households = session.scalars(
        select(Household).join(HouseholdMember, HouseholdMember.household_id == Household.id).where(HouseholdMember.user_id == user.id)
    ).all()
    return {
        "id": user.id,
        "households": [{"id": h.id, "name": h.name} for h in households],
        "active_household_id": membership.household_id,
    }
