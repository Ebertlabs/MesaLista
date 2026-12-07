"""Papelera de menús: un menú borrado se guarda 7 días y luego se elimina de verdad, con sus fotos."""

import json
import logging
from datetime import datetime, timedelta

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app import storage
from app.models import Menu, MenuPhoto
from app.services import utc_now

logger = logging.getLogger("mesalista.papelera")

DIAS_EN_PAPELERA = 7


def fecha_limite(ahora: datetime | None = None) -> datetime:
    """Los menús borrados antes de esta fecha ya cumplieron 7 días."""
    return (ahora or utc_now()) - timedelta(days=DIAS_EN_PAPELERA)


def claves_de_fotos(data: str) -> list[str]:
    media = json.loads(data).get("media") or []
    return [item["key"] for item in media if item.get("key")]


def purgar_vencidos(session: Session, ahora: datetime | None = None, borrar_foto=None) -> int:
    """Borra de verdad los menús que llevan más de 7 días en la papelera. Devuelve cuántos borró."""
    borrar_foto = borrar_foto or storage.delete_photo
    vencidos = session.scalars(
        select(Menu).where(Menu.deleted.is_(True), Menu.deleted_at < fecha_limite(ahora))
    ).all()
    borrados = 0
    for menu in vencidos:
        try:
            _purgar_menu(session, menu, borrar_foto)
            session.commit()
            borrados += 1
        except Exception:
            # Si falla R2 u otra cosa, se deshace este menú y se reintenta en la próxima pasada.
            session.rollback()
            logger.exception("No se pudo purgar el menú %s", menu.id)
    return borrados


def _purgar_menu(session: Session, menu: Menu, borrar_foto) -> None:
    claves = claves_de_fotos(menu.data)
    household_id = menu.household_id
    session.delete(menu)
    session.flush()
    for key in claves:
        # La foto solo se conserva si otro menu del hogar (en papelera o no) la sigue usando.
        usos_en_hogar = session.scalar(
            select(func.count()).select_from(Menu).where(Menu.household_id == household_id, Menu.data.contains(key))
        )
        if not usos_en_hogar:
            session.execute(delete(MenuPhoto).where(MenuPhoto.household_id == household_id, MenuPhoto.key == key))
        # Si ningún hogar tiene ya una fila con esa clave, el archivo sobra en R2.
        otra_fila = session.scalar(select(MenuPhoto.id).where(MenuPhoto.key == key).limit(1))
        if otra_fila is None:
            borrar_foto(key)
