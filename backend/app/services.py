"""Usuario, hogares y permisos. Lo usan las rutas de la API."""

import uuid
from datetime import datetime, timezone

from fastapi import HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Household, HouseholdMember, User


def current_user(clerk_id: str, session: Session) -> User:
    user = session.scalar(select(User).where(User.clerk_id == clerk_id))
    if user is None:
        user = User(id=str(uuid.uuid4()), clerk_id=clerk_id)
        session.add(user)
        session.flush()
    return user


def member_ids(user: User, session: Session) -> list[str]:
    """Hogares del usuario, el más antiguo primero."""
    return list(
        session.scalars(
            select(HouseholdMember.household_id)
            .where(HouseholdMember.user_id == user.id)
            .order_by(HouseholdMember.created_at, HouseholdMember.id)
        ).all()
    )


def ensure_household(user: User, session: Session) -> str:
    """Devuelve el hogar activo. Crea "Mi mesa" si el usuario todavía no tiene ninguno."""
    ids = member_ids(user, session)
    if not ids:
        household = Household(id=str(uuid.uuid4()), name="Mi mesa", owner_id=user.id)
        session.add(household)
        session.add(HouseholdMember(id=str(uuid.uuid4()), household_id=household.id, user_id=user.id, role="owner"))
        session.flush()
        ids = [household.id]
    if user.active_household_id not in ids:
        user.active_household_id = ids[0]
        session.flush()
    return user.active_household_id


def require_member(user: User, household_id: str, session: Session) -> None:
    if household_id not in member_ids(user, session):
        raise HTTPException(status_code=404, detail="No encontrado.")


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def as_utc(value: datetime) -> datetime:
    # SQLite devuelve fechas sin zona horaria y no convierte desfases; en la base guardamos siempre UTC.
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)
