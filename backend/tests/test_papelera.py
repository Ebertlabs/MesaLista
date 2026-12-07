import io
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import storage
from app.db import SessionLocal
from app.main import app
from app.models import Menu, MenuPhoto
from app.papelera import purgar_vencidos
from app.services import as_utc

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100


class FakeR2:
    def __init__(self):
        self.objects: dict[str, bytes] = {}
        self.deleted: list[str] = []

    def put(self, key, data, content_type):
        self.objects[key] = data

    def url(self, key):
        return f"https://fake-r2.test/{key}?signed=1"

    def delete(self, key):
        self.deleted.append(key)
        self.objects.pop(key, None)


@pytest.fixture()
def r2(monkeypatch):
    fake = FakeR2()
    monkeypatch.setattr(storage, "put_photo", fake.put)
    monkeypatch.setattr(storage, "photo_url", fake.url)
    return fake


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as test_client:
        yield test_client


def _h(user: str) -> dict:
    return {"X-Dev-User": user}


def _menu_con_foto(client, user: str, menu_id: str, key: str) -> None:
    client.put(
        f"/menus/{menu_id}",
        headers=_h(user),
        json={"kind": "plato", "name": f"Menú {menu_id}", "categories": ["cena"], "media": [{"id": "m1", "name": "f.jpg", "type": "image/jpeg", "size": 10, "key": key}]},
    )


def _envejecer(menu_id: str, dias: int) -> None:
    with SessionLocal() as session:
        menu = session.get(Menu, menu_id)
        menu.deleted_at = datetime.now(timezone.utc) - timedelta(days=dias)
        session.commit()


def _subir_foto(client, user: str) -> str:
    response = client.post("/fotos", headers=_h(user), files={"archivo": ("f.jpg", io.BytesIO(JPEG), "image/jpeg")})
    assert response.status_code == 201
    return response.json()["key"]


def test_borrar_manda_a_papelera_y_conserva_la_foto(client, r2):
    user = "papelera_1"
    key = _subir_foto(client, user)
    _menu_con_foto(client, user, "pap-1", key)

    client.delete("/menus/pap-1", headers=_h(user))

    en_papelera = client.get("/menus/papelera", headers=_h(user)).json()["menus"]
    assert [m["id"] for m in en_papelera] == ["pap-1"]
    assert en_papelera[0]["name"] == "Menú pap-1"
    assert r2.deleted == []
    with SessionLocal() as session:
        assert session.query(MenuPhoto).filter_by(key=key).count() == 1


def test_restaurar_devuelve_el_menu(client, r2):
    user = "papelera_2"
    _menu_con_foto(client, user, "pap-2", _subir_foto(client, user))
    client.delete("/menus/pap-2", headers=_h(user))

    response = client.post("/menus/pap-2/restaurar", headers=_h(user))
    assert response.status_code == 200
    assert response.json()["deleted"] is False
    assert client.get("/menus/papelera", headers=_h(user)).json()["menus"] == []
    activos = [m["id"] for m in client.get("/menus", headers=_h(user)).json()["menus"] if not m["deleted"]]
    assert "pap-2" in activos


def test_restaurar_un_menu_que_no_esta_en_papelera_da_404(client):
    user = "papelera_3"
    client.put("/menus/pap-3", headers=_h(user), json={"kind": "plato", "name": "Vivo", "media": []})
    assert client.post("/menus/pap-3/restaurar", headers=_h(user)).status_code == 404


def test_borrar_dos_veces_no_reinicia_el_plazo(client):
    user = "papelera_4"
    client.put("/menus/pap-4", headers=_h(user), json={"kind": "plato", "name": "Dos veces", "media": []})
    client.delete("/menus/pap-4", headers=_h(user))
    _envejecer("pap-4", 3)
    assert client.delete("/menus/pap-4", headers=_h(user)).status_code == 404
    with SessionLocal() as session:
        assert as_utc(session.get(Menu, "pap-4").deleted_at) < datetime.now(timezone.utc) - timedelta(days=2)


def test_despues_de_7_dias_no_aparece_ni_se_puede_restaurar(client):
    user = "papelera_5"
    client.put("/menus/pap-5", headers=_h(user), json={"kind": "plato", "name": "Viejo", "media": []})
    client.delete("/menus/pap-5", headers=_h(user))
    _envejecer("pap-5", 8)

    assert client.get("/menus/papelera", headers=_h(user)).json()["menus"] == []
    assert client.post("/menus/pap-5/restaurar", headers=_h(user)).status_code == 404


def test_purga_borra_menu_y_foto_vencidos(client, r2):
    user = "papelera_6"
    key = _subir_foto(client, user)
    _menu_con_foto(client, user, "pap-6", key)
    client.delete("/menus/pap-6", headers=_h(user))
    _envejecer("pap-6", 8)

    with SessionLocal() as session:
        # Puede haber vencidos de pruebas anteriores; se comprueba el de esta prueba.
        assert purgar_vencidos(session, borrar_foto=r2.delete) >= 1
        assert session.get(Menu, "pap-6") is None
        assert session.query(MenuPhoto).filter_by(key=key).count() == 0
    assert r2.deleted == [key]


def test_purga_conserva_la_foto_si_otro_menu_la_usa(client, r2):
    user = "papelera_7"
    key = _subir_foto(client, user)
    _menu_con_foto(client, user, "pap-7a", key)
    _menu_con_foto(client, user, "pap-7b", key)
    client.delete("/menus/pap-7a", headers=_h(user))
    _envejecer("pap-7a", 8)

    with SessionLocal() as session:
        assert purgar_vencidos(session, borrar_foto=r2.delete) >= 1
        assert session.get(Menu, "pap-7a") is None
        assert session.get(Menu, "pap-7b") is not None
        assert session.query(MenuPhoto).filter_by(key=key).count() == 1
    assert r2.deleted == []


def test_purga_no_toca_menus_recientes(client, r2):
    user = "papelera_8"
    client.put("/menus/pap-8", headers=_h(user), json={"kind": "plato", "name": "Reciente", "media": []})
    client.delete("/menus/pap-8", headers=_h(user))
    _envejecer("pap-8", 6)

    with SessionLocal() as session:
        purgar_vencidos(session, borrar_foto=r2.delete)
        assert session.get(Menu, "pap-8") is not None
