"""Modelos: usuarios, hogares compartidos, menús y fotos, invitaciones y enlaces para compartir un menú."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _new_id() -> str:
    return str(uuid.uuid4())


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    # Identificador de Clerk (`sub` del token). No guardamos correo ni nombre.
    clerk_id: Mapped[str] = mapped_column(String(120), unique=True, index=True)
    # Hogar que usa la app por defecto. Al aceptar una invitación pasa a ser el compartido.
    active_household_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Household(Base):
    __tablename__ = "households"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    name: Mapped[str] = mapped_column(String(80), default="Mi mesa")
    owner_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class HouseholdMember(Base):
    __tablename__ = "household_members"
    __table_args__ = (UniqueConstraint("household_id", "user_id", name="uq_household_member"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    household_id: Mapped[str] = mapped_column(ForeignKey("households.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    role: Mapped[str] = mapped_column(String(10), default="member")  # owner | member
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Menu(Base):
    """Menú o ensalada. `data` guarda el JSON de la app (sin archivos); las fotos van en MenuPhoto."""

    __tablename__ = "menus"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    household_id: Mapped[str] = mapped_column(ForeignKey("households.id"), index=True)
    kind: Mapped[str] = mapped_column(String(12), default="plato")  # plato | ensalada
    data: Mapped[str] = mapped_column(Text)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, index=True)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)
    # Cuándo entró a la papelera. Pasados 7 días se borra de verdad (ver papelera.py).
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class MenuPhoto(Base):
    """Foto guardada en R2. El acceso se comprueba con esta fila: un hogar solo lee sus fotos.
    Una copia compartida tiene otra fila con la misma clave en otro hogar."""

    __tablename__ = "menu_photos"
    __table_args__ = (UniqueConstraint("household_id", "key", name="uq_menu_photo_household_key"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_new_id)
    household_id: Mapped[str] = mapped_column(ForeignKey("households.id"), index=True)
    key: Mapped[str] = mapped_column(String(200), index=True)
    name: Mapped[str] = mapped_column(String(200), default="")
    content_type: Mapped[str] = mapped_column(String(40))
    size: Mapped[int] = mapped_column(Integer, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class HouseholdInvite(Base):
    __tablename__ = "household_invites"

    code: Mapped[str] = mapped_column(String(40), primary_key=True)
    household_id: Mapped[str] = mapped_column(ForeignKey("households.id"), index=True)
    created_by: Mapped[str] = mapped_column(String(36))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class MenuShare(Base):
    __tablename__ = "menu_shares"

    code: Mapped[str] = mapped_column(String(40), primary_key=True)
    menu_id: Mapped[str] = mapped_column(String(36), index=True)
    household_id: Mapped[str] = mapped_column(ForeignKey("households.id"), index=True)
    created_by: Mapped[str] = mapped_column(String(36))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
