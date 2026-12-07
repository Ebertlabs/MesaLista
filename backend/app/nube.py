"""Rutas de sincronización: menús y ensaladas del hogar, invitaciones y enlaces para compartir un menú."""

import json
import secrets
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth import require_clerk_id
from app.db import get_session
from app.models import Household, HouseholdInvite, HouseholdMember, Menu, MenuPhoto, MenuShare
from app.papelera import DIAS_EN_PAPELERA, fecha_limite
from app.services import as_utc, current_user, ensure_household, member_ids, require_member, utc_now

router = APIRouter()

MENU_MAX_CHARS = 200_000  # Un menú con su receta y sin fotos cabe de sobra.
LINK_DAYS = 14
CURSOR_MARGIN_SECONDS = 30
EPOCH = datetime(1970, 1, 1, tzinfo=timezone.utc)


def _menu_out(menu: Menu) -> dict:
    data = json.loads(menu.data)
    return {
        **data,
        "id": menu.id,
        "kind": menu.kind,
        "updated_at": as_utc(menu.updated_at).isoformat(),
        "deleted": menu.deleted,
    }


def _clean_data(body: dict) -> str:
    # Los campos de sincronización los pone el servidor, no el teléfono.
    data = {key: value for key, value in body.items() if key not in {"id", "updated_at", "deleted"}}
    text = json.dumps(data, ensure_ascii=False)
    if len(text) > MENU_MAX_CHARS:
        raise HTTPException(status_code=413, detail="El menú es demasiado grande.")
    return text


def _kind(body: dict) -> str:
    kind = body.get("kind", "plato")
    if kind not in {"plato", "ensalada"}:
        raise HTTPException(status_code=400, detail="Tipo de menú inválido.")
    return kind


def _active_household(clerk_id: str, session: Session) -> tuple:
    user = current_user(clerk_id, session)
    household_id = ensure_household(user, session)
    return user, household_id


def _live_menu(household_id: str, menu_id: str, session: Session) -> Menu | None:
    menu = session.get(Menu, menu_id)
    if menu is None or menu.household_id != household_id:
        return None
    return menu


# ---- Menús ----

@router.get("/menus")
def listar_menus(
    request: Request,
    desde: datetime | None = Query(default=None, description="Solo menús cambiados después de esta fecha (ISO)."),
    session: Session = Depends(get_session),
) -> dict:
    clerk_id = require_clerk_id(request)
    _, household_id = _active_household(clerk_id, session)
    session.commit()
    stmt = select(Menu).where(Menu.household_id == household_id)
    if desde is not None:
        stmt = stmt.where(Menu.updated_at > as_utc(desde))
    menus = session.scalars(stmt.order_by(Menu.updated_at)).all()
    # El cursor va con margen: un cambio guardado con hora anterior pero confirmado después no se pierde.
    cursor = utc_now() - timedelta(seconds=CURSOR_MARGIN_SECONDS)
    return {"menus": [_menu_out(menu) for menu in menus], "ahora": cursor.isoformat(), "hogar_id": household_id}


@router.put("/menus/{menu_id}")
def guardar_menu(
    menu_id: str,
    request: Request,
    body: dict = Body(...),
    session: Session = Depends(get_session),
) -> dict:
    clerk_id = require_clerk_id(request)
    _, household_id = _active_household(clerk_id, session)
    kind = _kind(body)
    data = _clean_data(body)
    menu = _live_menu(household_id, menu_id, session)
    if menu is None:
        # Si el id existe en otro hogar, no lo tocamos: responde como si no existiera.
        if session.get(Menu, menu_id) is not None:
            raise HTTPException(status_code=404, detail="No encontrado.")
        menu = Menu(id=menu_id, household_id=household_id)
        session.add(menu)
    menu.kind = kind
    menu.data = data
    menu.deleted = False
    menu.deleted_at = None
    menu.updated_at = utc_now()
    session.commit()
    return _menu_out(menu)


@router.delete("/menus/{menu_id}")
def borrar_menu(menu_id: str, request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    _, household_id = _active_household(clerk_id, session)
    menu = _live_menu(household_id, menu_id, session)
    if menu is None or menu.deleted:
        raise HTTPException(status_code=404, detail="No encontrado.")
    # Va a la papelera: los demás teléfonos lo quitan, y se puede recuperar 7 días (ver papelera.py).
    ahora = utc_now()
    menu.deleted = True
    menu.deleted_at = ahora
    menu.updated_at = ahora
    session.commit()
    return _menu_out(menu)


@router.get("/menus/papelera")
def ver_papelera(request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    _, household_id = _active_household(clerk_id, session)
    session.commit()
    menus = session.scalars(
        select(Menu)
        .where(Menu.household_id == household_id, Menu.deleted.is_(True), Menu.deleted_at >= fecha_limite())
        .order_by(Menu.deleted_at.desc())
    ).all()
    salida = []
    for menu in menus:
        vence = as_utc(menu.deleted_at) + timedelta(days=DIAS_EN_PAPELERA)
        salida.append({
            "id": menu.id,
            "name": json.loads(menu.data).get("name", ""),
            "kind": menu.kind,
            "deleted_at": as_utc(menu.deleted_at).isoformat(),
            "vence_at": vence.isoformat(),
        })
    return {"menus": salida, "dias": DIAS_EN_PAPELERA}


@router.post("/menus/{menu_id}/restaurar")
def restaurar_menu(menu_id: str, request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    _, household_id = _active_household(clerk_id, session)
    menu = _live_menu(household_id, menu_id, session)
    if menu is None or not menu.deleted or menu.deleted_at is None or as_utc(menu.deleted_at) < fecha_limite():
        raise HTTPException(status_code=404, detail="Ese menú ya no está en la papelera.")
    menu.deleted = False
    menu.deleted_at = None
    menu.updated_at = utc_now()
    session.commit()
    return _menu_out(menu)


# ---- Invitaciones: compartir todos los menús con el hogar ----

@router.post("/hogar/invitacion", status_code=201)
def crear_invitacion(request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user, household_id = _active_household(clerk_id, session)
    invite = HouseholdInvite(
        code=secrets.token_urlsafe(18),
        household_id=household_id,
        created_by=user.id,
        expires_at=utc_now() + timedelta(days=LINK_DAYS),
    )
    session.add(invite)
    session.commit()
    return {"code": invite.code, "expires_at": as_utc(invite.expires_at).isoformat()}


@router.post("/invitaciones/{code}/aceptar")
def aceptar_invitacion(code: str, request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user = current_user(clerk_id, session)
    invite = session.get(HouseholdInvite, code)
    if invite is None or as_utc(invite.expires_at) < utc_now():
        raise HTTPException(status_code=404, detail="La invitación ya no es válida.")
    previous_id = ensure_household(user, session)
    if invite.household_id not in member_ids(user, session):
        session.add(HouseholdMember(id=str(uuid.uuid4()), household_id=invite.household_id, user_id=user.id, role="member"))
        session.flush()
        if previous_id != invite.household_id:
            # Los menús que la persona ya tenía viajan con ella al hogar compartido.
            previous_menus = session.scalars(
                select(Menu).where(Menu.household_id == previous_id, Menu.deleted.is_(False))
            ).all()
            _copiar_menus(session, list(previous_menus), invite.household_id, todas_las_ensaladas=True)
    user.active_household_id = invite.household_id
    household = session.get(Household, invite.household_id)
    session.commit()
    return {"household": {"id": household.id, "name": household.name}}


# ---- Compartir un menú (con sus ensaladas y fotos) ----

@router.post("/menus/{menu_id}/compartir", status_code=201)
def crear_enlace_menu(menu_id: str, request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user, household_id = _active_household(clerk_id, session)
    menu = _live_menu(household_id, menu_id, session)
    if menu is None or menu.deleted:
        raise HTTPException(status_code=404, detail="No encontrado.")
    share = MenuShare(
        code=secrets.token_urlsafe(18),
        menu_id=menu.id,
        household_id=household_id,
        created_by=user.id,
        expires_at=utc_now() + timedelta(days=LINK_DAYS),
    )
    session.add(share)
    session.commit()
    return {"code": share.code, "expires_at": as_utc(share.expires_at).isoformat()}


@router.post("/compartidos/{code}/aceptar")
def aceptar_menu_compartido(code: str, request: Request, session: Session = Depends(get_session)) -> dict:
    clerk_id = require_clerk_id(request)
    user, target_id = _active_household(clerk_id, session)
    share = session.get(MenuShare, code)
    if share is None or as_utc(share.expires_at) < utc_now():
        raise HTTPException(status_code=404, detail="El enlace ya no es válido.")
    source = session.get(Menu, share.menu_id)
    if source is None or source.deleted:
        raise HTTPException(status_code=404, detail="El menú ya no está disponible.")

    source_data = json.loads(source.data)
    # Ensaladas que combina el menú: todas (si `allSalads`) o las escogidas.
    salads = [
        menu
        for menu in session.scalars(
            select(Menu).where(Menu.household_id == share.household_id, Menu.kind == "ensalada", Menu.deleted.is_(False))
        ).all()
        if source_data.get("allSalads") or menu.id in (source_data.get("saladIds") or [])
    ]

    # Al compartir un menú, llegan solo sus ensaladas: `allSalads` se convierte en una lista fija.
    copied = _copiar_menus(session, [source, *salads], target_id, todas_las_ensaladas=False)
    session.commit()
    return {"menus": [_menu_out(menu) for menu in copied]}


def _copiar_menus(session: Session, items: list[Menu], target_id: str, todas_las_ensaladas: bool) -> list[Menu]:
    """Copia menús y ensaladas a otro hogar con ids nuevos y reescribe sus referencias.

    `todas_las_ensaladas=True` (al unirse a un hogar) conserva `allSalads` porque se copian todas.
    """
    id_map = {item.id: str(uuid.uuid4()) for item in items}
    copied = []
    now = utc_now()
    for item in items:
        data = json.loads(item.data)
        if item.kind == "plato":
            data["saladIds"] = [id_map[salad_id] for salad_id in data.get("saladIds") or [] if salad_id in id_map]
            if not todas_las_ensaladas:
                data["allSalads"] = False
        for photo in data.get("media") or []:
            _copy_photo(photo, target_id, session)
        new_menu = Menu(id=id_map[item.id], household_id=target_id, kind=item.kind, data=json.dumps(data, ensure_ascii=False), updated_at=now)
        session.add(new_menu)
        copied.append(new_menu)
    session.flush()
    return copied


def _copy_photo(photo: dict, household_id: str, session: Session) -> None:
    key = photo.get("key")
    if not key:
        return
    exists = session.scalar(select(MenuPhoto).where(MenuPhoto.household_id == household_id, MenuPhoto.key == key))
    if exists is None:
        session.add(
            MenuPhoto(
                household_id=household_id,
                key=key,
                name=photo.get("name", ""),
                content_type=photo.get("type", "image/jpeg"),
                size=int(photo.get("size") or 0),
            )
        )
        # Para que la siguiente comprobación vea la fila aunque aún no se haya guardado.
        session.flush()
