import io

import pytest
from fastapi.testclient import TestClient

from app import storage
from app.main import app

JPEG = b"\xff\xd8\xff\xe0" + b"0" * 100


class FakeR2:
    def __init__(self):
        self.objects: dict[str, tuple[bytes, str]] = {}

    def put(self, key, data, content_type):
        self.objects[key] = (data, content_type)

    def url(self, key):
        return f"https://fake-r2.test/{key}?signed=1"


@pytest.fixture()
def fake_r2(monkeypatch):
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


def _plato(menu_id: str, **extra) -> dict:
    return {"id": menu_id, "kind": "plato", "name": "Sopa", "categories": ["almuerzo"], "allSalads": False, "saladIds": [], "media": [], **extra}


def _ensalada(menu_id: str) -> dict:
    return {"id": menu_id, "kind": "ensalada", "name": "Verde", "media": []}


def test_guardar_y_listar_menu(client):
    response = client.put("/menus/m-uno", headers=_h("nube_a1"), json=_plato("m-uno"))
    assert response.status_code == 200
    assert response.json()["id"] == "m-uno"

    menus = client.get("/menus", headers=_h("nube_a1")).json()["menus"]
    assert [m["id"] for m in menus] == ["m-uno"]
    assert menus[0]["name"] == "Sopa"
    assert menus[0]["deleted"] is False


def test_no_se_puede_pisar_menu_de_otro_hogar(client):
    client.put("/menus/m-ajeno", headers=_h("nube_b1"), json=_plato("m-ajeno"))
    response = client.put("/menus/m-ajeno", headers=_h("nube_c1"), json=_plato("m-ajeno", name="Robado"))
    assert response.status_code == 404
    menus = client.get("/menus", headers=_h("nube_b1")).json()["menus"]
    assert next(m for m in menus if m["id"] == "m-ajeno")["name"] == "Sopa"


def test_borrado_se_ve_en_la_sincronizacion(client):
    client.put("/menus/m-borrar", headers=_h("nube_d1"), json=_plato("m-borrar"))
    antes = client.get("/menus", headers=_h("nube_d1")).json()["ahora"]
    client.delete("/menus/m-borrar", headers=_h("nube_d1"))
    cambios = client.get("/menus", headers=_h("nube_d1"), params={"desde": antes}).json()["menus"]
    assert [(m["id"], m["deleted"]) for m in cambios] == [("m-borrar", True)]


def test_menu_demasiado_grande_se_rechaza(client):
    response = client.put("/menus/m-grande", headers=_h("nube_e1"), json=_plato("m-grande", receta="x" * 250_000))
    assert response.status_code == 413


def test_invitacion_comparte_todos_los_menus(client):
    client.put("/menus/m-casa", headers=_h("nube_f1"), json=_plato("m-casa"))
    code = client.post("/hogar/invitacion", headers=_h("nube_f1")).json()["code"]

    aceptado = client.post(f"/invitaciones/{code}/aceptar", headers=_h("nube_f2"))
    assert aceptado.status_code == 200
    me = client.get("/me", headers=_h("nube_f2")).json()
    assert me["active_household_id"] == aceptado.json()["household"]["id"]

    ids = [m["id"] for m in client.get("/menus", headers=_h("nube_f2")).json()["menus"]]
    assert "m-casa" in ids


def test_invitacion_invalida_responde_404(client):
    response = client.post("/invitaciones/no-existe/aceptar", headers=_h("nube_g1"))
    assert response.status_code == 404


def test_compartir_un_menu_copia_menu_y_ensaladas(client):
    client.put("/menus/s-1", headers=_h("nube_h1"), json=_ensalada("s-1"))
    client.put("/menus/s-2", headers=_h("nube_h1"), json=_ensalada("s-2"))
    client.put("/menus/p-1", headers=_h("nube_h1"), json=_plato("p-1", saladIds=["s-1"]))
    code = client.post("/menus/p-1/compartir", headers=_h("nube_h1")).json()["code"]

    copia = client.post(f"/compartidos/{code}/aceptar", headers=_h("nube_h2")).json()["menus"]
    assert sorted(m["kind"] for m in copia) == ["ensalada", "plato"]
    plato = next(m for m in copia if m["kind"] == "plato")
    salad = next(m for m in copia if m["kind"] == "ensalada")
    assert plato["id"] not in ("p-1",)
    assert plato["saladIds"] == [salad["id"]]
    assert plato["allSalads"] is False

    # Solo llegan el plato y la ensalada que combina; la otra ensalada se queda en el hogar de origen.
    recibidas = client.get("/menus", headers=_h("nube_h2")).json()["menus"]
    assert sorted(m["name"] for m in recibidas) == ["Sopa", "Verde"]
    assert "s-2" not in [m["id"] for m in recibidas]


def test_foto_compartida_se_puede_leer_y_otro_no(client, fake_r2):
    subida = client.post("/fotos", headers=_h("nube_i1"), files={"archivo": ("foto.jpg", io.BytesIO(JPEG), "image/jpeg")})
    assert subida.status_code == 201
    key = subida.json()["key"]
    hogar_id, nombre = key.split("/", 1)

    client.put("/menus/f-1", headers=_h("nube_i1"), json=_plato("f-1", media=[{"id": "x", "name": "foto.jpg", "type": "image/jpeg", "size": len(JPEG), "key": key}]))
    code = client.post("/menus/f-1/compartir", headers=_h("nube_i1")).json()["code"]
    client.post(f"/compartidos/{code}/aceptar", headers=_h("nube_i2"))

    assert client.get(f"/fotos/{hogar_id}/{nombre}", headers=_h("nube_i2")).status_code == 200
    assert client.get(f"/fotos/{hogar_id}/{nombre}", headers=_h("nube_i3")).status_code == 404


def test_subir_foto_sin_configurar_r2_responde_503(client, monkeypatch):
    monkeypatch.delenv("R2_ACCOUNT_ID", raising=False)
    response = client.post("/fotos", headers=_h("nube_j1"), files={"archivo": ("foto.jpg", io.BytesIO(JPEG), "image/jpeg")})
    assert response.status_code == 503


def test_unirse_a_hogar_lleva_los_menus_propios(client):
    client.put("/menus/propio-1", headers=_h("nube_k2"), json=_plato("propio-1", name="Mi receta"))
    code = client.post("/hogar/invitacion", headers=_h("nube_k1")).json()["code"]
    client.put("/menus/casa-k1", headers=_h("nube_k1"), json=_plato("casa-k1", name="De la casa"))

    client.post(f"/invitaciones/{code}/aceptar", headers=_h("nube_k2"))

    nombres = sorted(m["name"] for m in client.get("/menus", headers=_h("nube_k2")).json()["menus"])
    assert "Mi receta" in nombres and "De la casa" in nombres
    # La copia tiene id nuevo; el original sigue en el hogar de origen.
    ids_k2 = [m["id"] for m in client.get("/menus", headers=_h("nube_k2")).json()["menus"]]
    assert "propio-1" not in ids_k2
    # El original no se mueve: nunca aparece en el hogar de quien invitó.
    assert "propio-1" not in [m["id"] for m in client.get("/menus", headers=_h("nube_k1")).json()["menus"]]
